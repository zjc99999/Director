import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { get, run, parseJson, resolveMediaRoot, safeMediaPath } from './db.js';
import { comfyGenerateImage, extractVideoFrame, compareImageSimilarity, probeImageDimensions } from './media.js';
import { loadStudio } from './actions.js';

export const DEFAULT_CONSISTENCY_THRESHOLD = 0.72;
export const DEFAULT_CONSISTENCY_RETRIES = 2;
export const MAX_CONSISTENCY_ATTEMPTS = 5;

export function normalizeThreshold(v) {
  if (v === undefined || v === null || v === '') return DEFAULT_CONSISTENCY_THRESHOLD;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : DEFAULT_CONSISTENCY_THRESHOLD;
}

export function normalizeRetries(v) {
  if (v === undefined || v === null || v === '') return DEFAULT_CONSISTENCY_RETRIES;
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.max(0, Math.min(MAX_CONSISTENCY_ATTEMPTS - 1, n)) : DEFAULT_CONSISTENCY_RETRIES;
}

const mediaBase = (projectId) => path.join(resolveMediaRoot(projectId), 'media');
const relUnderMedia = (abs, projectId = '') => path.relative(mediaBase(projectId), path.resolve(abs)).replace(/\\/g, '/');
const safePart = (s) => String(s || 'item').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'item';

/** Resolve a path relative to the project's media root (e.g. generated/keyframes/x.png). */
function absUnderMedia(rel, projectId = '') {
  const raw = String(rel || '').trim().replace(/^\/?api\/media\//, '');
  if (!raw || /^https?:\/\//i.test(raw) || /^data:/i.test(raw)) return '';
  const stripped = raw.replace(/^\/?media\//, '');
  return safeMediaPath('media/' + stripped, projectId) || safeMediaPath(stripped, projectId) || '';
}

function isBoundaryLink(shot) {
  return Boolean(shot?.setup?.linkPrev ?? shot?.extra?.linkPrev);
}

function boundaryId(prev, next) {
  return `kb_${prev.id}__${next.id}`;
}

function shotPromptText(shot) {
  return String(shot?.visual || shot?.prompt?.prompt || shot?.prompt || shot?.setup?.title || '').trim();
}

/** visual 常用“0–3s：…”或“首态：…中段：…尾态：…”描述整镜动作；边界帧需要开场构图锚点与收尾瞬间。 */
function beatTexts(shot) {
  const raw = shotPromptText(shot);
  const re = /(?:^|[。；\n])\s*(?:\d+(?:\.\d+)?\s*(?:s|秒)?\s*[–—~～至到-]\s*\d+(?:\.\d+)?\s*(?:s|秒)?\s*[：:]|(?:首态|起始|开始|前段|中段|尾态|结尾|结束)\s*[：:])\s*/g;
  const hits = [];
  let m;
  while ((m = re.exec(raw))) hits.push({ contentStart: m.index + m[0].length, start: m.index });
  const texts = hits.map((h, i) => raw.slice(h.contentStart, i + 1 < hits.length ? hits[i + 1].start : raw.length).trim()).filter(Boolean);
  return texts.length ? texts : [raw];
}

function finalBeatText(shot) {
  const beats = beatTexts(shot);
  // 只取最后一拍的最终动作/结果；前一拍多是过程（走来、摇晃、伸手），混入反而会让收尾帧回退到动作前状态。
  return beats[beats.length - 1].slice(0, 280) || '保持上一镜画面';
}

function openingBeatText(shot) {
  // 「首态：…中段：…尾态：…」本身就含入场与过程动作；场景/机位锚点已由场景资产锁定，
  // 再把首态写进提示词会让单幅图同时出现入场姿态与收尾姿态（典型表现为角色重复）。
  if (/(?:^|[。；\n])\s*(?:首态|起始|开始|前段)\s*[：:]/.test(shotPromptText(shot))) return '';
  const beats = beatTexts(shot);
  return beats.length > 1 ? beats[0].slice(0, 260) : '';
}

function identityLocks(studio, shots) {
  const assets = new Map((studio?.assets || []).map(a => [a.id, a]));
  const parts = [];
  const seen = new Set();
  for (const s of shots) {
    for (const id of [s.scene_asset_id, ...(s.character_ids || []), ...(s.prop_ids || [])]) {
      if (!id || seen.has(id)) continue;
      const a = assets.get(id);
      if (!a) continue;
      seen.add(id);
      let lock = String(a.extra?.identityLock || a.attrs?.identityLock || a.description || a.image_prompt || '').trim();
      // 资产图常是四格定妆卡：只取角色外观描述，避免把「四格/多格/两种状态」写进单幅边界帧。
      if (!a.extra?.identityLock && !a.attrs?.identityLock && !a.description && /四格|多格|定妆卡|版面为/.test(lock)) {
        lock = lock.replace(/【[^】]*】/g, '').split(/版面为|负面词|两种状态/)[0].trim();
      }
      lock = lock.slice(0, 140);
      const noun = a.type === 'character' ? '角色' : a.type === 'scene' ? '场景' : a.type === 'prop' ? '道具' : '资产';
      parts.push(`${noun}「${a.name}」${lock ? '（' + lock + '）' : ''}`);
    }
  }
  return parts;
}

/**
 * Build the shared boundary keyframe prompt. 边界帧就是“上一镜的最后一帧”，
 * 因此只以 prev 的画面/角色/场景为准；next 只是将来从这张图继续开演。
 * 把 next 的后续动作也写进来会提前泄露下一镜的角色与事件（例如上一镜只有
 * 一只小鸟，下一镜才登场的狼和猫却出现在尾帧），H3 只能在最后几帧硬切过去。
 */
export function buildBoundaryKeyframePrompt(studio, prev, next) {
  const project = studio?.project || {};
  const locks = identityLocks(studio, [prev]);
  const lines = [
    '一幅完整的电影画面静帧，横向 16:9 宽银幕构图；全幅只有一个连续场景、一个机位、一个瞬间，不是分镜表、不是多张剧照。',
    '画面必须是一张普通的单幅横图；禁止四格/多格拼图、漫画格、故事板、上下分屏、左右分屏、画中画，禁止文字、水印和边框。',
    `项目整体风格：${String(project.style_lock || project.name || '电影感写实').slice(0, 300)}。`,
    '项目风格只约束画风与笔触；光线阶段与色调以本镜收尾描述为准（例如写明暖光尚未出现时，不得提前加入灯光或暖光晕）。',
    locks.length ? `身份、服装、道具与场景布局锁定：${locks.join('；')}。` : '',
    openingBeatText(prev) ? `先沿用第 ${prev.number ?? '?'} 镜开场已确立的场景、构图、机位、站位区域与光线色调（仅作场景/机位锚点，不是要画的动作）：${openingBeatText(prev)}。` : '',
    `以第 ${prev.number ?? '?'} 镜（上一镜）的画面为准，生成它结束瞬间的“边界关键帧”，这一张图也将是下一镜（第 ${next?.number ?? '?'} 镜）的开头画面。收尾阶段只画最后一个瞬间的最终状态：${finalBeatText(prev)}。把此前拍的动作收束为静止结果，不要画出完整动作过程。`,
    '只画这一镜收尾时已经出现在画面中的角色、道具与场景状态。下一镜才登场的角色、物件、后续动作和尚未发生的剧情不得提前出现，也不要把下一镜的镜头角度或站位拼进来。',
    '同一角色在画面中只出现一次，以收尾瞬间的单一姿态呈现；画面只描绘这一个时刻，不叠加动作过程或前后不同阶段的姿态。画面应停留在一个自然、稳定的收尾瞬间，便于下一镜从同一画面继续运动。',
    '角色外貌、服装、发型、道具、年龄感、场景布局、光线方向与色调必须与本镜一致；只输出一幅完整画面，不切换场景或机位。',
    '最终成品是单张 16:9 横幅剧照，宽高比约 1.78:1，画面铺满整张图；不是竖向长图、不是多格拼图、不是两半拼接。',
  ];
  return lines.filter(Boolean).join('\n');
}

/** 边界关键帧必须是横向 16:9 的单幅画面（拒绝竖图/多格长图混入首尾帧链路）。 */
export function validateBoundaryFrameSize(dims, tolerance = 0.06) {
  const width = Number(dims?.width) || 0;
  const height = Number(dims?.height) || 0;
  if (width <= 0 || height <= 0) return { ok: false, error: '无法读取生成关键帧的像素尺寸' };
  const target = 16 / 9;
  const actual = width / height;
  const ok = actual >= target * (1 - tolerance) && actual <= target * (1 + tolerance);
  return {
    ok, width, height,
    aspect: Number(actual.toFixed(4)),
    error: ok ? '' : `生成的边界关键帧不是横向 16:9 单幅画面（实际 ${width}×${height}，宽高比 ${actual.toFixed(2)}）；请检查图片工作流的 ResolutionSelector.aspect_ratio 是否生效`,
  };
}

/** All continuous boundaries (shot[i+1] has “接上一镜” enabled), sorted by shot number. */
export function listBoundaries(studio, episodeId = '') {
  // 分镜编号在每个分集内独立递增；未指定分集时必须按分集分组，避免把不同分集的相邻镜号误判为连续镜头。
  const groups = new Map();
  for (const s of (studio?.shots || [])) {
    if (episodeId && s.episode_id !== episodeId) continue;
    const key = String(s.episode_id || '');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  const out = [];
  for (const list of groups.values()) {
    const shots = [...list].sort((a, b) => Number(a.number) - Number(b.number));
    for (let i = 1; i < shots.length; i++) {
      const prev = shots[i - 1];
      const next = shots[i];
      if (!isBoundaryLink(next)) continue;
      const prompt = buildBoundaryKeyframePrompt(studio, prev, next);
      const promptHash = crypto.createHash('sha1').update(prompt).digest('hex').slice(0, 12);
      out.push({ id: boundaryId(prev, next), prev, next, prompt, prompt_hash: promptHash });
    }
  }
  return out;
}

function kfOf(shot, role) {
  return shot?.extra?.[role === 'head' ? 'keyframe_head' : 'keyframe_tail'] || null;
}

/** Whether a boundary's shared keyframe exists on disk and matches the current shots. */
export function boundaryStatus(boundary, projectId = '') {
  const base = { boundary_id: boundary.id, ready: false, stale: false, reason: 'missing', path: '', abs: '' };
  const tail = kfOf(boundary.prev, 'tail');
  const head = kfOf(boundary.next, 'head');
  if (!tail?.path || !head?.path) {
    if (tail?.status === 'failed' || head?.status === 'failed') return { ...base, reason: 'generation_failed' };
    return base;
  }
  if (tail.boundary_id !== boundary.id || head.boundary_id !== boundary.id || tail.path !== head.path) return base;
  const abs = absUnderMedia(tail.path, projectId);
  if (!abs) return { ...base, path: tail.path, reason: 'file_missing' };
  if (tail.status !== 'ready' || head.status !== 'ready') return { ...base, path: tail.path, reason: 'not_ready' };
  if (tail.prompt_hash !== boundary.prompt_hash || head.prompt_hash !== boundary.prompt_hash) {
    return { ...base, stale: true, path: tail.path, reason: 'stale' };
  }
  return { ...base, ready: true, reason: 'ready', path: tail.path, abs };
}

export function summarizeBoundaries(studio, episodeId = '', projectId = studio?.project?.id || '') {
  return listBoundaries(studio, episodeId).map(b => {
    const st = boundaryStatus(b, projectId);
    return {
      id: b.id, prev_shot_id: b.prev.id, next_shot_id: b.next.id,
      prev_number: b.prev.number, next_number: b.next.number,
      ready: st.ready, stale: st.stale, reason: st.reason, path: st.path,
    };
  });
}

/** Ready boundary keyframes that apply to this shot as its head and/or tail target. */
export function resolveShotKeyframeTargets(studio, shotId, projectId = studio?.project?.id || '') {
  const result = { head: null, tail: null };
  for (const b of listBoundaries(studio, '')) {
    const st = boundaryStatus(b, projectId);
    if (!st.ready) continue;
    const common = {
      keyframe: st.path, boundary_id: b.id,
      prev_shot_id: b.prev.id, prev_shot_number: b.prev.number,
      next_shot_id: b.next.id, next_shot_number: b.next.number,
    };
    if (b.next.id === shotId) result.head = { role: 'head', ...common };
    if (b.prev.id === shotId) result.tail = { role: 'tail', ...common };
  }
  return result;
}

function patchShotExtra(shotId, mutator) {
  const row = get('SELECT extra FROM dm_shots WHERE id=?', [shotId]);
  if (!row) return;
  const extra = mutator({ ...parseJson(row.extra, {}) });
  run('UPDATE dm_shots SET extra=? WHERE id=?', [JSON.stringify(extra), shotId]);
}

function writeBoundaryKeyframe(prevId, nextId, tailValue, headValue) {
  patchShotExtra(prevId, (extra) => {
    const next = { ...extra, keyframe_tail: tailValue };
    delete next.continuity_check;
    return next;
  });
  patchShotExtra(nextId, (extra) => {
    const next = { ...extra, keyframe_head: headValue };
    delete next.continuity_check;
    return next;
  });
}

function markKeyframeFailure(boundary, error) {
  const base = {
    boundary_id: boundary.id, status: 'failed', path: '', error: String(error || '').slice(0, 300),
    prompt_hash: boundary.prompt_hash, updated_at: Date.now(),
    prev_shot_id: boundary.prev.id, next_shot_id: boundary.next.id,
    prev_number: boundary.prev.number, next_number: boundary.next.number,
  };
  writeBoundaryKeyframe(boundary.prev.id, boundary.next.id, { ...base, role: 'tail' }, { ...base, role: 'head' });
}

function boundaryResult(boundary, pathValue, extra = {}) {
  return {
    boundary_id: boundary.id, path: pathValue, prompt: boundary.prompt,
    prev_shot_id: boundary.prev.id, next_shot_id: boundary.next.id,
    prev_number: boundary.prev.number, next_number: boundary.next.number,
    ...extra,
  };
}

/**
 * Ensure the shared keyframe for prev → next exists. Reuses a fresh keyframe unless force=true.
 * Failure never throws to the caller (except cancellation): video generation can still fall back to P0.
 * opts.generateImage is injectable for tests.
 */
export async function ensureBoundaryKeyframe(studio, prevId, nextId, opts = {}) {
  const projectId = opts.projectId || studio?.project?.id || '';
  const boundary = listBoundaries(studio, '').find(b => b.prev.id === prevId && b.next.id === nextId);
  if (!boundary) {
    return { ok: false, code: 'not_boundary', error: `镜「${nextId}」未开启「接上一镜」或找不到前一镜` };
  }
  const st = boundaryStatus(boundary, projectId);
  if (st.ready && !opts.force) {
    return boundaryResult(boundary, st.path, { ok: true, reused: true });
  }
  const generator = opts.generateImage || comfyGenerateImage;
  let generated;
  let frameDims = null;
  try {
    generated = await generator(boundary.prompt, {
      projectId, isCancelled: opts.isCancelled, seed: opts.seed,
      size: 'landscape', aspectRatio: '16:9',
    });
    if (opts.isCancelled?.()) throw new Error('任务已取消');
    const preAbs = absUnderMedia(String(generated?.path || ''), projectId);
    if (!preAbs || !/\.(png|jpe?g|webp)$/i.test(preAbs)) {
      throw new Error('图片生成服务未返回可用的 PNG/JPG/WebP 关键帧文件');
    }
    // 生成服务可能不认 aspectRatio（或用户换成了不支持分辨率选择的工作流）。
    // 复制/登记前校验实际像素尺寸，避免竖图四格长图进入边界首尾帧链路。
    const inspect = opts.inspectImage || probeImageDimensions;
    const dims = await inspect(preAbs);
    const check = validateBoundaryFrameSize(dims);
    if (!check.ok) throw new Error(check.error);
    frameDims = { width: check.width, height: check.height, aspect: check.aspect };
  } catch (e) {
    if (opts.isCancelled?.()) throw e;
    const error = String(e?.message || e).slice(0, 300);
    if (st.ready) return boundaryResult(boundary, st.path, { ok: false, kept_existing: true, error });
    markKeyframeFailure(boundary, error);
    return boundaryResult(boundary, '', { ok: false, error });
  }
  const srcRel = String(generated?.path || '');
  const srcAbs = absUnderMedia(srcRel, projectId);
  if (!srcAbs || !/\.(png|jpe?g|webp)$/i.test(srcAbs)) {
    const error = '图片生成服务未返回可用的 PNG/JPG/WebP 关键帧文件';
    if (st.ready) return boundaryResult(boundary, st.path, { ok: false, kept_existing: true, error });
    markKeyframeFailure(boundary, error);
    return boundaryResult(boundary, '', { ok: false, error });
  }
  const ext = path.extname(srcAbs).toLowerCase() === '.jpeg' ? '.jpg' : path.extname(srcAbs).toLowerCase();
  const dir = path.join(mediaBase(projectId), 'generated', 'keyframes');
  fs.mkdirSync(dir, { recursive: true });
  const dstAbs = path.join(dir, `boundary-${safePart(boundary.prev.id)}-${safePart(boundary.next.id)}-${boundary.prompt_hash}${ext}`);
  if (path.resolve(srcAbs) !== path.resolve(dstAbs)) fs.copyFileSync(srcAbs, dstAbs);
  const rel = relUnderMedia(dstAbs, projectId);
  const base = {
    boundary_id: boundary.id, status: 'ready', path: rel,
    prompt_hash: boundary.prompt_hash, prompt: boundary.prompt,
    width: frameDims?.width || null, height: frameDims?.height || null, aspect: frameDims?.aspect || null,
    backend: opts.backend || 'comfyui', created_at: Date.now(),
    prev_shot_id: boundary.prev.id, next_shot_id: boundary.next.id,
    prev_number: boundary.prev.number, next_number: boundary.next.number,
  };
  writeBoundaryKeyframe(boundary.prev.id, boundary.next.id, { ...base, role: 'tail' }, { ...base, role: 'head' });
  return boundaryResult(boundary, rel, { ok: true, reused: false, width: frameDims?.width || null, height: frameDims?.height || null });
}

function manualError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

/**
 * 人工拟合过渡：从已有成片视频中抽取首帧、尾帧或指定时间点的一帧，
 * 直接设为 prev → next 的共享边界关键帧（同时成为上一镜的出镜边界与下一镜的入镜边界）。
 * 失败时不改动已有边界；成功时清掉两端旧的连续性校验结果，等待重新校验或重生成。
 * opts.extractFrame / opts.inspectImage 可注入用于测试。
 */
export async function setManualBoundaryKeyframe(studio, prevId, nextId, opts = {}) {
  const projectId = opts.projectId || studio?.project?.id || '';
  const boundary = listBoundaries(studio, '').find(b => b.prev.id === prevId && b.next.id === nextId);
  if (!boundary) throw manualError(400, '找不到对应的连续镜头边界（下一镜需开启「接上一镜」）');

  const which = ['first', 'last', 'at'].includes(opts.which)
    ? opts.which
    : (opts.source_shot_id === boundary.next.id ? 'first' : 'last');
  const sourceId = String(opts.source_shot_id || (which === 'first' ? boundary.next.id : boundary.prev.id)).trim();
  const sourceRow = get('SELECT s.id, s.number, s.extra, e.project_id FROM dm_shots s JOIN dm_episodes e ON e.id=s.episode_id WHERE s.id=?', [sourceId]);
  if (!sourceRow) throw manualError(400, '找不到抽帧来源镜头');
  if (sourceRow.project_id !== projectId) throw manualError(400, '抽帧来源镜头不属于当前项目');
  const sourceExtra = parseJson(sourceRow.extra, {});
  const rawRef = String(sourceExtra.video_path || sourceExtra.videoGen?.slotPaths?.video || '')
    .replace(/^\/?api\/media\//, '').replace(/\\/g, '/');
  const videoAbs = absUnderMedia(rawRef, projectId);
  if (!videoAbs) throw manualError(400, `镜 ${sourceRow.number ?? sourceId} 还没有可用的成片视频，无法抽帧`);

  const atSeconds = which === 'at' ? Number(opts.at_seconds ?? opts.atSeconds) : undefined;
  if (which === 'at' && (!Number.isFinite(atSeconds) || atSeconds < 0)) throw manualError(400, '指定时间点必须是非负秒数');

  const extract = opts.extractFrame || extractVideoFrame;
  const inspect = opts.inspectImage || probeImageDimensions;
  const extractedRel = await extract(videoAbs, { which, atSeconds, projectId, shotId: sourceRow.id, unique: true });
  if (!extractedRel) throw manualError(500, '从成片抽帧失败，请检查 ffmpeg 是否可用或指定时间点是否超出视频长度');
  const extractedAbs = absUnderMedia(extractedRel, projectId);
  if (!extractedAbs) throw manualError(500, '抽取的帧路径无效');
  const dims = await inspect(extractedAbs);
  const check = validateBoundaryFrameSize(dims);
  if (!check.ok) throw manualError(400, check.error.replace(/^生成的边界关键帧/, '抽取的成片帧'));

  const dir = path.join(mediaBase(projectId), 'generated', 'keyframes');
  fs.mkdirSync(dir, { recursive: true });
  const dstAbs = path.join(dir, `boundary-${safePart(boundary.prev.id)}-${safePart(boundary.next.id)}-manual-${Date.now()}.jpg`);
  fs.copyFileSync(extractedAbs, dstAbs);
  const rel = relUnderMedia(dstAbs, projectId);
  const source = {
    backend: 'manual', source: 'manual_video_frame',
    source_shot_id: sourceRow.id, source_number: sourceRow.number,
    source_video: rawRef, source_which: which,
    ...(which === 'at' ? { source_at_seconds: atSeconds } : {}),
  };
  const base = {
    boundary_id: boundary.id, status: 'ready', path: rel,
    prompt_hash: boundary.prompt_hash, prompt: boundary.prompt,
    width: check.width, height: check.height, aspect: check.aspect,
    ...source, created_at: Date.now(),
    prev_shot_id: boundary.prev.id, next_shot_id: boundary.next.id,
    prev_number: boundary.prev.number, next_number: boundary.next.number,
  };
  writeBoundaryKeyframe(boundary.prev.id, boundary.next.id, { ...base, role: 'tail' }, { ...base, role: 'head' });
  return boundaryResult(boundary, rel, {
    ok: true, reused: false, width: check.width, height: check.height,
    aspect: check.aspect, source, extracted_path: extractedRel,
  });
}

/**
 * Compare a shot's extracted boundary frames against the planned keyframe targets.
 * 尾帧目标会额外校验“出镜前约 0.6s 的一帧”：H3 fl2va 把尾帧锚在最后一帧，
 * 只看最后一帧无法识别“前面完全没靠近、最后一帧突然跳过去”的假通过。
 */
export async function evaluateShotContinuity({ projectId = '', headFrame = '', tailFrame = '', preTailFrame, targets = [], threshold, compare } = {}) {
  const th = normalizeThreshold(threshold);
  const list = Array.isArray(targets) ? targets : [];
  if (!list.length) {
    return { status: 'skipped', passed: true, score: null, threshold: th, targets: [], reason: 'no_boundary_keyframe' };
  }
  const cmp = compare || ((a, b) => compareImageSimilarity(a, b));
  const rows = [];
  let failed = false;
  let errored = false;
  for (const t of list) {
    const role = t.role === 'head' ? 'head' : 'tail';
    const checks = [{ role, extracted: role === 'head' ? headFrame : tailFrame }];
    if (role === 'tail' && preTailFrame !== undefined && preTailFrame !== null) {
      checks.push({ role: 'tail_pre', extracted: preTailFrame });
    }
    for (const spec of checks) {
      const row = {
        role: spec.role, boundary_id: t.boundary_id || '',
        keyframe: t.keyframe || '', extracted: spec.extracted || '', similarity: null, passed: false,
      };
      const kAbs = absUnderMedia(t.keyframe, projectId);
      const eAbs = absUnderMedia(spec.extracted, projectId);
      if (!kAbs) { row.error = 'boundary_keyframe_missing'; failed = true; rows.push(row); continue; }
      if (!eAbs) {
        row.error = spec.role === 'tail_pre' ? 'pre_tail_frame_extract_failed' : 'frame_extract_failed';
        failed = true; rows.push(row); continue;
      }
      try {
        const r = await cmp(eAbs, kAbs);
        const sim = Number(r?.similarity);
        if (!Number.isFinite(sim)) throw new Error('相似度结果无效');
        row.similarity = Number(Math.max(0, Math.min(1, sim)).toFixed(4));
        row.passed = row.similarity >= th;
        if (!row.passed) failed = true;
        if (r?.imageA || r?.imageB) {
          row.image_a = r.imageA || null;
          row.image_b = r.imageB || null;
          if (r.aspectPenalty != null) row.aspect_penalty = r.aspectPenalty;
        }
      } catch (e) {
        row.error = String(e?.message || e).slice(0, 180);
        errored = true;
      }
      rows.push(row);
    }
  }
  const numeric = rows.map(r => r.similarity).filter(v => typeof v === 'number');
  const score = numeric.length ? Number(Math.min(...numeric).toFixed(4)) : null;
  const status = errored ? 'error' : failed ? 'fail' : 'pass';
  const reason = status === 'error'
    ? (rows.find(r => r.error)?.error || 'compare_failed')
    : status === 'fail'
      ? (rows.find(r => !r.passed)?.error || 'similarity_below_threshold')
      : '';
  return { status, passed: status === 'pass', score, threshold: th, targets: rows, reason };
}

/** Re-extract the current video's boundary frames and re-run validation against the planned keyframes. */
export async function recheckShotContinuity(shotId) {
  const row = get('SELECT s.id, s.extra, e.project_id FROM dm_shots s JOIN dm_episodes e ON e.id=s.episode_id WHERE s.id=?', [shotId]);
  if (!row) {
    const err = new Error('shot not found'); err.statusCode = 404; throw err;
  }
  const extra = { ...parseJson(row.extra, {}) };
  let targets = Array.isArray(extra.continuity_check?.targets)
    ? extra.continuity_check.targets.map(t => ({ role: t.role, boundary_id: t.boundary_id || '', keyframe: t.keyframe || '' }))
    : [];
  if (!targets.length) {
    const studio = loadStudio(row.project_id);
    const resolved = resolveShotKeyframeTargets(studio, shotId, row.project_id);
    targets = [resolved.head, resolved.tail].filter(Boolean);
  }
  if (!targets.length) {
    const err = new Error('该镜头还没有可校验的边界关键帧，请先预生成边界关键帧'); err.statusCode = 400; throw err;
  }
  const rawRef = String(extra.video_path || '').replace(/^\/?api\/media\//, '').replace(/\\/g, '/');
  const videoAbs = absUnderMedia(rawRef, row.project_id);
  if (!videoAbs) {
    const err = new Error('镜头成片文件不存在，无法校验'); err.statusCode = 400; throw err;
  }
  let headFrame = extra.head_frame || '';
  let tailFrame = extra.tail_frame || '';
  let preTailFrame = extra.pre_tail_frame || '';
  if (targets.some(t => t.role === 'head')) {
    const f = await extractVideoFrame(videoAbs, { which: 'first', projectId: row.project_id, shotId });
    if (!f) { const err = new Error('抽取成片首帧失败，请检查 ffmpeg 是否可用'); err.statusCode = 500; throw err; }
    headFrame = f; extra.head_frame = f; extra.head_frame_at = Date.now();
  }
  if (targets.some(t => t.role === 'tail')) {
    const f = await extractVideoFrame(videoAbs, { which: 'last', projectId: row.project_id, shotId });
    if (!f) { const err = new Error('抽取成片尾帧失败，请检查 ffmpeg 是否可用'); err.statusCode = 500; throw err; }
    tailFrame = f; extra.tail_frame = f; extra.tail_frame_video = rawRef; extra.tail_frame_at = Date.now();
    const pf = await extractVideoFrame(videoAbs, { which: 'prelast', projectId: row.project_id, shotId });
    if (pf) {
      preTailFrame = pf; extra.pre_tail_frame = pf; extra.pre_tail_frame_video = rawRef; extra.pre_tail_frame_at = Date.now();
    } else {
      preTailFrame = '';
      delete extra.pre_tail_frame;
    }
  }
  const prevCheck = extra.continuity_check || {};
  const result = await evaluateShotContinuity({
    projectId: row.project_id, headFrame, tailFrame, preTailFrame, targets,
    threshold: normalizeThreshold(prevCheck.threshold),
  });
  extra.continuity_check = {
    ...result,
    attempts: prevCheck.attempts || 1,
    max_attempts: prevCheck.max_attempts || 1,
    auto_retried: Boolean(prevCheck.auto_retried),
    manual_decision: null,
    attempt_log: prevCheck.attempt_log || [],
    rechecked_at: Date.now(), updated_at: Date.now(),
  };
  run('UPDATE dm_shots SET extra=? WHERE id=?', [JSON.stringify(extra), shotId]);
  return { continuity_check: extra.continuity_check, extra };
}

/** Manual decision: accept the current video despite a failed/error consistency check. */
export function acceptShotContinuity(shotId) {
  const row = get('SELECT extra FROM dm_shots WHERE id=?', [shotId]);
  if (!row) {
    const err = new Error('shot not found'); err.statusCode = 404; throw err;
  }
  const extra = { ...parseJson(row.extra, {}) };
  if (!extra.video_path) {
    const err = new Error('该镜头还没有成片视频，无法确认'); err.statusCode = 400; throw err;
  }
  if (!extra.continuity_check || extra.continuity_check.status === 'skipped') {
    const err = new Error('该镜头暂无可人工确认的边界校验结果'); err.statusCode = 400; throw err;
  }
  extra.continuity_check = {
    ...extra.continuity_check, status: 'accepted', passed: false,
    manual_decision: 'accepted', accepted_at: Date.now(), updated_at: Date.now(),
  };
  run('UPDATE dm_shots SET extra=? WHERE id=?', [JSON.stringify(extra), shotId]);
  return { continuity_check: extra.continuity_check, extra };
}
