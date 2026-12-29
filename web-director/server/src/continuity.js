import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { get, run, parseJson, safeMediaPath } from './db.js';
import { getConfig } from './config.js';
import { compareImageSimilarity, extractVideoFrame } from './media.js';
import { resolveShotKeyframeTargets } from './keyframes.js';

const execFileAsync = promisify(execFile);

/**
 * 通用连续性配置（平台级，不绑定任何具体项目或镜头）。
 * 预设给出可直接理解的意图；单镜可用 setup.seam_mode / params.seam_mode 覆盖。
 */
export const CONTINUITY_PRESETS = {
  smooth: {
    preset: 'smooth', seamMode: 'auto', threshold: 0.72, retries: 2,
    strictCompatibility: 0.60, tailGuideFrames: 0,
    smoothnessCheck: true, autoDowngrade: true, autoTransition: true, autoLinkPrev: true,
  },
  strict: {
    preset: 'strict', seamMode: 'strict', threshold: 0.80, retries: 2,
    strictCompatibility: 0.60, tailGuideFrames: 22,
    smoothnessCheck: true, autoDowngrade: true, autoTransition: true, autoLinkPrev: true,
  },
  free: {
    preset: 'free', seamMode: 'free', threshold: 0.60, retries: 1,
    strictCompatibility: 0, tailGuideFrames: 0,
    smoothnessCheck: false, autoDowngrade: false, autoTransition: false, autoLinkPrev: false,
  },
  custom: {
    preset: 'custom', seamMode: 'auto', threshold: 0.72, retries: 2,
    strictCompatibility: 0.60, tailGuideFrames: 0,
    smoothnessCheck: true, autoDowngrade: true, autoTransition: true, autoLinkPrev: true,
  },
};

export const DEFAULT_CONTINUITY_CONFIG = CONTINUITY_PRESETS.smooth;
const VALID_SEAM_MODES = new Set(['auto', 'strict', 'chain', 'free']);
const clamp = (n, lo, hi, fallback) => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback;
};

export function normalizeContinuityConfig(raw = {}) {
  const presetName = raw?.preset ? (CONTINUITY_PRESETS[raw.preset] ? raw.preset : 'custom') : 'smooth';
  const base = CONTINUITY_PRESETS[presetName];
  const seamMode = VALID_SEAM_MODES.has(raw?.seamMode) ? raw.seamMode : VALID_SEAM_MODES.has(raw?.seam_mode) ? raw.seam_mode : base.seamMode;
  return {
    preset: presetName,
    seamMode,
    threshold: clamp(raw?.threshold ?? raw?.consistency_threshold, 0.1, 0.99, base.threshold),
    retries: Math.round(clamp(raw?.retries ?? raw?.max_retries, 0, 4, base.retries)),
    strictCompatibility: clamp(raw?.strictCompatibility, 0.1, 0.99, base.strictCompatibility),
    tailGuideFrames: Math.round(clamp(raw?.tailGuideFrames, 0, 39, base.tailGuideFrames)),
    smoothnessCheck: raw?.smoothnessCheck !== undefined ? Boolean(raw.smoothnessCheck) : base.smoothnessCheck,
    autoDowngrade: raw?.autoDowngrade !== undefined ? Boolean(raw.autoDowngrade) : base.autoDowngrade,
    autoTransition: raw?.autoTransition !== undefined ? Boolean(raw.autoTransition) : base.autoTransition,
    autoLinkPrev: raw?.autoLinkPrev !== undefined ? Boolean(raw.autoLinkPrev) : base.autoLinkPrev,
  };
}

export function getProjectContinuityConfig(projectId) {
  const row = projectId ? get('SELECT extra FROM dm_projects WHERE id=?', [projectId]) : null;
  const raw = parseJson(row?.extra, {}).continuity_config || {};
  return normalizeContinuityConfig(raw);
}

export function setProjectContinuityConfig(projectId, patch = {}) {
  if (!projectId) throw new Error('缺少项目 ID');
  const row = get('SELECT extra FROM dm_projects WHERE id=?', [projectId]);
  if (!row) throw new Error('项目不存在');
  const extra = parseJson(row.extra, {});
  // 选择预设时先重置为该预设的默认值，再叠加本次显式覆盖项。
  const presetChanged = patch.preset && patch.preset !== extra.continuity_config?.preset;
  const base = presetChanged ? { ...CONTINUITY_PRESETS[patch.preset] } : (extra.continuity_config || {});
  const config = normalizeContinuityConfig({ ...base, ...patch });
  extra.continuity_config = config;
  run('UPDATE dm_projects SET extra=?, updated_at=? WHERE id=?', [JSON.stringify(extra), Date.now(), projectId]);
  return config;
}

/** 评估两张边界图是否适合作为同一镜头的首尾双端锚点。 */
export async function assessBoundaryCompatibility(fileA, fileB, opts = {}) {
  if (!fileA || !fileB) return { compatibility: null, fine: null, coarse: null, compatible: false, reason: 'missing_frame' };
  try {
    const [fine, coarse] = await Promise.all([
      compareImageSimilarity(fileA, fileB, { width: 64, height: 36 }),
      compareImageSimilarity(fileA, fileB, { width: 16, height: 9 }),
    ]);
    const compatibility = Number((0.6 * fine.similarity + 0.4 * coarse.similarity).toFixed(4));
    const threshold = Number(opts.threshold ?? 0.60);
    return {
      compatibility, fine: fine.similarity, coarse: coarse.similarity,
      aspectPenalty: Math.min(fine.aspectPenalty, coarse.aspectPenalty),
      compatible: compatibility >= threshold, threshold,
    };
  } catch (e) {
    return { compatibility: null, fine: null, coarse: null, compatible: false, reason: String(e?.message || e).slice(0, 160) };
  }
}

/**
 * 决定某镜头的衔接模式：
 * - strict：有入镜边界锚首帧、有出镜边界锚尾帧（仅当边界构图兼容且时长足够；首镜无入镜边界时也可仅锚尾帧）
 * - chain：只锚定首帧（优先上一镜成片尾帧），不钉尾帧，下一镜顺势承接
 * - free：不钉首尾帧
 * 纯函数，便于测试与复用。
 */
export function decideSeamMode({
  config = DEFAULT_CONTINUITY_CONFIG, explicitMode = '',
  hasIncomingBoundary = false, hasOutgoingBoundary = false,
  hasPrevVideo = false, compatibility = null, durationSec = 5,
} = {}) {
  const cfg = normalizeContinuityConfig(config);
  const requested = VALID_SEAM_MODES.has(explicitMode) ? explicitMode : cfg.seamMode;
  if (requested === 'free') return { mode: 'free', reason: 'explicit_free', tailGuideFrames: 0 };
  const compatible = compatibility != null && compatibility >= cfg.strictCompatibility;
  // 显式严格模式尊重用户选择，只按边界兼容性降级；自动模式还要求时长足够容纳双端锚定。
  const canStrict = (hasIncomingBoundary || hasOutgoingBoundary) && compatible
    && (requested === 'strict' || Number(durationSec) >= 5);
  if (requested === 'strict') {
    if (canStrict) return { mode: 'strict', reason: 'explicit_strict_compatible', tailGuideFrames: cfg.tailGuideFrames };
    if (cfg.autoDowngrade) {
      const reason = !compatible && compatibility != null ? 'boundary_incompatible' : 'strict_prerequisites_missing';
      return { mode: 'chain', reason, tailGuideFrames: 0 };
    }
    return { mode: 'strict', reason: 'explicit_strict_forced', tailGuideFrames: cfg.tailGuideFrames };
  }
  if (requested === 'chain' || requested === 'auto') {
    if (canStrict) return { mode: 'strict', reason: 'boundaries_compatible', tailGuideFrames: cfg.tailGuideFrames };
    if (hasIncomingBoundary || hasOutgoingBoundary || hasPrevVideo || requested === 'chain') {
      const reason = compatibility != null && !compatible ? 'boundary_incompatible' : 'chain_by_default';
      return { mode: 'chain', reason, tailGuideFrames: 0 };
    }
    return { mode: 'free', reason: 'no_seam', tailGuideFrames: 0 };
  }
  return { mode: 'chain', reason: 'fallback', tailGuideFrames: 0 };
}

const ffmpegPath = () => getConfig().ffmpeg?.path || 'ffmpeg';

/** 通过 ffmpeg -i 的 stderr 解析视频时长（不依赖 ffprobe）。 */
export async function probeVideoDuration(videoAbs) {
  if (!videoAbs || !fs.existsSync(videoAbs)) return 0;
  let stderr = '';
  try {
    const res = await execFileAsync(ffmpegPath(), ['-hide_banner', '-i', videoAbs], { timeout: 15000, maxBuffer: 1024 * 1024 });
    stderr = String(res.stderr || '');
  } catch (e) {
    stderr = String(e?.stderr || e?.message || '');
  }
  const m = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  return m ? (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) : 0;
}

async function decodeRgb(file, width, height) {
  const r = await execFileAsync(ffmpegPath(), [
    '-v', 'error', '-i', file, '-frames:v', '1',
    '-vf', `scale=${width}:${height}:flags=area,format=rgb24`,
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
  ], { encoding: 'buffer', maxBuffer: 4 * 1024 * 1024, timeout: 20000 });
  const buf = r.stdout;
  if (!buf || buf.length < width * height * 3) return null;
  return buf;
}

/** 检测单帧是否为明显的上下/左右硬拼接（多格分镜图被裁切后的典型伪影）。 */
export async function detectSplitFrame(file, opts = {}) {
  const w = 64, h = 36;
  const rgb = await decodeRgb(file, w, h);
  if (!rgb) return null;
  const rowMean = [], colMean = [];
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = 0; x < w; x++) s += (rgb[(y * w + x) * 3] + rgb[(y * w + x) * 3 + 1] + rgb[(y * w + x) * 3 + 2]) / 3;
    rowMean.push(s / w);
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = 0; y < h; y++) s += (rgb[(y * w + x) * 3] + rgb[(y * w + x) * 3 + 1] + rgb[(y * w + x) * 3 + 2]) / 3;
    colMean.push(s / h);
  }
  const seam = (means, minIdx, maxIdx, threshold, otherMax) => {
    let best = { d: 0, index: -1 };
    for (let i = minIdx; i <= maxIdx; i++) {
      const d = Math.abs(means[i + 1] - means[i]);
      if (d > best.d) best = { d, index: i };
    }
    const others = means.slice(1).map((v, i) => Math.abs(v - means[i])).filter((_, i) => i !== best.index);
    const avgOther = others.length ? others.reduce((a, b) => a + b, 0) / others.length : 0;
    return best.d > threshold && best.d > avgOther * otherMax ? best.index : -1;
  };
  const horizontal = seam(rowMean, 4, h - 6, 68, 3.2);
  const vertical = seam(colMean, 4, w - 6, 68, 3.2);
  return horizontal >= 0 ? 'horizontal_split' : vertical >= 0 ? 'vertical_split' : null;
}

const SAMPLE_FRACTIONS = [0, 0.2, 0.4, 0.6, 0.8, 0.92, 1];

/**
 * 检测镜头内部的画面跳变（孤立帧间相似度陡降）与分屏伪影。
 * 与首尾边界相似度互补：边界分数高不代表中途没有硬切。
 */
export async function analyzeShotSmoothness(videoAbs, opts = {}) {
  if (!videoAbs || !fs.existsSync(videoAbs)) {
    return { status: 'skipped', passed: true, score: null, reason: 'video_missing' };
  }
  const duration = opts.durationSec > 0 ? Number(opts.durationSec) : await probeVideoDuration(videoAbs);
  if (!duration || duration <= 0) return { status: 'skipped', passed: true, score: null, reason: 'duration_unknown' };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'director-smooth-'));
  const files = [];
  try {
    for (let i = 0; i < SAMPLE_FRACTIONS.length; i++) {
      const f = SAMPLE_FRACTIONS[i];
      const t = Math.max(0, Math.min(Math.max(0, duration - 0.04), duration * f - (i === SAMPLE_FRACTIONS.length - 1 ? 0.04 : 0)));
      const out = path.join(dir, `f${i}.jpg`);
      await execFileAsync(ffmpegPath(), [
        '-y', '-hide_banner', '-loglevel', 'error', '-ss', t.toFixed(3), '-i', videoAbs,
        '-frames:v', '1', '-q:v', '3', out,
      ], { timeout: 20000, maxBuffer: 1024 * 1024 });
      // 极短视频或关键帧稀疏时，靠后的 -ss 可能落在末帧之后而不产出文件；跳过而非让校验整体报错。
      if (fs.existsSync(out)) files.push(out);
    }
    if (files.length < 2) return { status: 'skipped', passed: true, score: null, reason: 'too_few_frames' };
    const adjacent = [];
    for (let i = 1; i < files.length; i++) {
      const r = await compareImageSimilarity(files[i - 1], files[i], { width: 64, height: 36 });
      adjacent.push({ from: SAMPLE_FRACTIONS[i - 1], to: SAMPLE_FRACTIONS[i], similarity: r.similarity });
    }
    const jumpThreshold = Number(opts.jumpThreshold ?? 0.65);
    const neighborThreshold = Number(opts.neighborThreshold ?? 0.82);
    let jumpAt = null;
    for (let i = 0; i < adjacent.length; i++) {
      const cur = adjacent[i].similarity;
      const prev = i > 0 ? adjacent[i - 1].similarity : 1;
      const next = i < adjacent.length - 1 ? adjacent[i + 1].similarity : 1;
      if (cur < jumpThreshold && Math.min(prev, next) > neighborThreshold) {
        jumpAt = { from: adjacent[i].from, to: adjacent[i].to, similarity: cur };
        break;
      }
    }
    const splits = [];
    for (let i = 0; i < files.length; i++) {
      try {
        const kind = await detectSplitFrame(files[i]);
        if (kind) splits.push({ at: SAMPLE_FRACTIONS[i], kind });
      } catch { /* 单帧检测失败不阻断整体平滑度判定 */ }
    }
    const minAdjacent = adjacent.length ? Math.min(...adjacent.map(a => a.similarity)) : null;
    const meanAdjacent = adjacent.length ? adjacent.reduce((s, a) => s + a.similarity, 0) / adjacent.length : null;
    const score = minAdjacent != null ? Number(Math.min(minAdjacent, meanAdjacent).toFixed(4)) : null;
    const passed = !jumpAt && !splits.length && minAdjacent != null
      && minAdjacent >= Number(opts.minAdjacent ?? 0.55);
    return {
      status: passed ? 'pass' : 'fail', passed,
      score, min_adjacent: minAdjacent, mean_adjacent: Number((meanAdjacent ?? 0).toFixed(4)),
      jump_at: jumpAt, splits, adjacent, samples: SAMPLE_FRACTIONS.length,
      reason: jumpAt ? 'isolated_frame_jump' : splits.length ? 'split_frame_artifact' : minAdjacent < 0.55 ? 'large_frame_delta' : 'ok',
    };
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

const clipText = (s, max = 160) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max) + '…' : t;
};

function lastBeat(shot) {
  const tl = shot?.setup?.timeline;
  if (Array.isArray(tl) && tl.length) {
    const last = tl[tl.length - 1];
    return clipText(typeof last === 'string' ? last : (last?.visual || last?.description || last?.action || ''));
  }
  return clipText(shot?.setup?.hook || shot?.setup?.continuity || '');
}

function firstBeat(shot) {
  const tl = shot?.setup?.timeline;
  if (Array.isArray(tl) && tl.length) {
    const first = tl[0];
    return clipText(typeof first === 'string' ? first : (first?.visual || first?.description || first?.action || ''));
  }
  return clipText(shot?.setup?.continuity || '');
}

/**
 * 根据已选定的衔接模式与前后镜内容生成具体过渡约束。
 * 通用逻辑：不引用任何具体项目人物/剧情，只描述「首态→尾态」与运镜稳定性要求。
 */
export function buildContinuityPrompt({ mode = 'chain', prevShot = null, shot = null, nextShot = null, headSource = '', tailSource = '' } = {}) {
  const headState = clipText(lastBeat(prevShot) || headSource, 140);
  const tailState = clipText(firstBeat(nextShot) || tailSource, 140);
  const common = '全程保持同一机位、同一景别与人物站位，不出现硬切、跳切、分屏、拼图或突然换景。';
  if (mode === 'strict') {
    const parts = [];
    parts.push('镜头衔接：首帧固定为入镜边界关键帧，承接上一镜结尾状态'
      + (headState ? `（${headState}）` : '') + '；不要重演上一镜已完成的动作。');
    if (tailState) parts.push(`尾帧收束：在 ${Math.max(1, Number(shot?.duration_sec) || 5)} 秒内按节奏节拍从首帧状态平滑过渡到下一镜开场状态（${tailState}）`);
    else parts.push('尾帧收束：按节奏节拍平滑过渡到出镜边界关键帧的站位与光线，不突然定格');
    parts.push(common);
    return parts.join(' ');
  }
  if (mode === 'chain') {
    const parts = [];
    parts.push('镜头衔接：本镜首帧直接延续上一镜成片最后一帧'
      + (headState ? `（上一镜结尾：${headState}）` : '') + '，动作自然顺势而下，不重复上一镜已完成的动作。');
    if (tailState) parts.push(`结尾自然收束到下一镜开场状态（${tailState}），但不要被某张静态图强行定格`);
    parts.push(common);
    return parts.join(' ');
  }
  return '';
}

/** 合并边界校验与平滑度校验，保持旧字段兼容，同时暴露新模式与降级原因。 */
export function combineContinuityCheck({ boundary = null, smoothness = null, seamMode = 'chain', threshold = 0.72, downgraded = false } = {}) {
  const b = boundary || { status: 'skipped', passed: true, score: null, threshold, targets: [], reason: 'no_boundary_keyframe' };
  const s = smoothness || { status: 'skipped', passed: true, score: null, reason: 'disabled' };
  const boundaryPassed = b.status === 'pass' || b.status === 'skipped';
  const smoothPassed = s.status === 'pass' || s.status === 'skipped';
  const passed = boundaryPassed && smoothPassed;
  let status = passed ? (b.status === 'pass' || s.status === 'pass' ? 'pass' : 'skipped') : 'fail';
  let reason = passed ? 'ok' : (!boundaryPassed ? (b.reason || 'boundary_below_threshold') : (s.reason || 'smoothness_failed'));
  if (b.status === 'error' || s.status === 'error') { status = 'error'; reason = b.reason || s.reason || 'check_error'; }
  return {
    ...b,
    status, passed, reason,
    seam_mode: seamMode,
    downgraded: Boolean(downgraded),
    smoothness: s.status === 'skipped' ? null : {
      status: s.status, passed: s.passed, score: s.score,
      jump_at: s.jump_at, splits: s.splits, reason: s.reason,
    },
    smoothness_score: s.score ?? null,
    head_similarity: (b.targets || []).find(t => t.role === 'head')?.similarity ?? null,
    tail_similarity: (b.targets || []).find(t => t.role === 'tail')?.similarity ?? null,
  };
}

/** 为工作台「评估接缝」提供每条连续边界的兼容性判定与推荐模式。 */
export async function collectSeamAssessment(studio, projectId = '') {
  const config = getProjectContinuityConfig(projectId);
  const shots = (studio?.shots || []).slice().sort((a, b) => Number(a.number) - Number(b.number));
  const rows = [];
  for (let i = 1; i < shots.length; i++) {
    const prev = shots[i - 1], cur = shots[i];
    if (prev.episode_id !== cur.episode_id) continue;
    const curExtra = parseJson(cur.extra, {});
    const prevExtra = parseJson(prev.extra, {});
    const wantsLink = Boolean(cur.setup?.linkPrev ?? curExtra.linkPrev);
    if (!wantsLink) continue;
    const headTarget = resolveShotKeyframeTargets(studio, cur.id, projectId).head;
    const tailTarget = resolveShotKeyframeTargets(studio, prev.id, projectId).tail;
    const absOfTarget = (t) => {
      const raw = String(t?.keyframe || '');
      if (!raw) return '';
      return safeMediaPath(raw, projectId) || safeMediaPath('media/' + raw, projectId) || '';
    };
    const headAbs = absOfTarget(headTarget);
    const tailAbs = absOfTarget(tailTarget);
    const compat = (headAbs && tailAbs)
      ? await assessBoundaryCompatibility(tailAbs, headAbs, { threshold: config.strictCompatibility })
      : { compatibility: null, compatible: false, reason: 'boundary_missing' };
    const decision = decideSeamMode({
      config, explicitMode: cur.setup?.seam_mode || '',
      hasIncomingBoundary: !!headAbs, hasOutgoingBoundary: !!tailAbs,
      hasPrevVideo: !!prevExtra.video_path, compatibility: compat.compatibility,
      durationSec: Number(cur.duration_sec) || 5,
    });
    rows.push({
      prev_shot_id: prev.id, prev_number: prev.number, next_shot_id: cur.id, next_number: cur.number,
      compatibility: compat.compatibility, compatible: compat.compatible,
      recommended_mode: decision.mode, reason: decision.reason,
    });
  }
  return { config, seams: rows };
}

/** 从成片抽一帧并按指定用途生成文件名（供连续性复检复用）。 */
export async function sampleVideoFrame(videoAbs, which, projectId, shotId) {
  return extractVideoFrame(videoAbs, { which, projectId, shotId });
}
