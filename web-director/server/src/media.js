import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { WORKSPACE, resolveMediaRoot, safeMediaPath } from './db.js';
import { getConfig } from './config.js';
import { resolveActive, getWorkflowFile, getPlatformSettings, listAudioChoices, isVoiceCloneAudio } from './platform-settings.js';
import { emitProgress } from './events.js';

const execFileAsync = promisify(execFile);
const MEDIA_ROOT = path.join(WORKSPACE, 'media');
function mediaRootFor(projectId = '') { return path.join(resolveMediaRoot(projectId), 'media'); }

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
}

function wrap(text, max = 46, maxLines = 4) {
  const out = [];
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    let line = rawLine;
    while (line.length > max && out.length < maxLines) { out.push(line.slice(0, max)); line = line.slice(max); }
    if (line && out.length < maxLines) out.push(line);
  }
  return out;
}

function svgTextLines(lines, x, y, size, fill, lineHeight = 1.5) {
  return lines.map((t, i) => `<text x="${x}" y="${y + i * size * lineHeight}" font-size="${size}" fill="${fill}">${esc(t)}</text>`).join('');
}

function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); return dir; }
function relPath(abs, projectId = '') { return path.relative(mediaRootFor(projectId), abs).replace(/\\/g, '/'); }
function mediaUrl(rel) { return '/api/media/' + String(rel || '').replace(/^\/?media\//, ''); }
function safeId(id) { return String(id || 'item').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'item'; }

/**
 * 从成片视频中抽取一帧（首帧或尾帧）保存到 generated/frames，返回相对媒体根目录的路径。
 * 不依赖 ffprobe：尾帧用 ffmpeg 的 -sseof 从文件末尾回退定位，逐级回退保证短视频也能抽到。
 */
export async function extractVideoFrame(videoAbs, opts = {}) {
  if (!videoAbs || !fs.existsSync(videoAbs)) return '';
  const which = ['first', 'last', 'prelast', 'at'].includes(opts.which) ? opts.which : 'last';
  const atSeconds = Number(opts.atSeconds);
  if (which === 'at' && (!Number.isFinite(atSeconds) || atSeconds < 0)) return '';
  const projectId = opts.projectId || '';
  const shotId = opts.shotId || opts.shot_id || '';
  const dir = ensureDir(path.join(mediaRootFor(projectId), 'generated', 'frames'));
  const prefix = which === 'first' ? 'head' : which === 'at' ? 'at' : which === 'prelast' ? 'pretail' : 'tail';
  const suffix = opts.unique ? `-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` : '';
  const out = path.join(dir, `${prefix}-${safeId(shotId)}${suffix}.jpg`);
  const tmp = path.join(dir, `${prefix}-${safeId(shotId)}${suffix}.${process.pid}.${Date.now()}.tmp.jpg`);
  const ffmpeg = getConfig().ffmpeg?.path || 'ffmpeg';
  const tries = which === 'first'
    ? [['-i', videoAbs, '-frames:v', '1', '-q:v', '2']]
    : which === 'prelast'
      ? [
          ['-sseof', '-0.6', '-i', videoAbs, '-frames:v', '1', '-q:v', '2'],
          ['-sseof', '-0.35', '-i', videoAbs, '-frames:v', '1', '-q:v', '2'],
          ['-sseof', '-0.18', '-i', videoAbs, '-frames:v', '1', '-q:v', '2'],
        ]
      : which === 'at'
        ? [
            ['-ss', String(atSeconds), '-i', videoAbs, '-frames:v', '1', '-q:v', '2'],
            ['-i', videoAbs, '-ss', String(atSeconds), '-frames:v', '1', '-q:v', '2'],
          ]
      : [
          ['-sseof', '-0.05', '-i', videoAbs, '-frames:v', '1', '-q:v', '2'],
          ['-sseof', '-0.3', '-i', videoAbs, '-frames:v', '1', '-q:v', '2'],
          ['-sseof', '-1', '-i', videoAbs, '-frames:v', '1', '-q:v', '2'],
        ];
  let ok = false;
  for (const inputArgs of tries) {
    try {
      if (fs.existsSync(tmp)) { try { fs.unlinkSync(tmp); } catch {} }
      await execFileAsync(ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', ...inputArgs, tmp], { timeout: 30000, maxBuffer: 1024 * 1024 });
      if (fs.existsSync(tmp) && fs.statSync(tmp).size > 0) { ok = true; break; }
    } catch { /* 尝试下一档回退 */ }
  }
  if (!ok) {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
    return '';
  }
  try { fs.renameSync(tmp, out); } catch { try { fs.unlinkSync(out); fs.renameSync(tmp, out); } catch {} }
  if (!fs.existsSync(out) || fs.statSync(out).size <= 0) return '';
  return relPath(out, projectId);
}

/** 将本地图片读成 data URL，供远程 H3 等不支持本地路径的 Provider 使用首/尾帧。 */
export function frameAsDataUrl(abs) {
  if (!abs || !fs.existsSync(abs)) return '';
  const ext = path.extname(abs).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : ext === '.bmp' ? 'image/bmp' : 'image/jpeg';
  return `data:${mime};base64,${fs.readFileSync(abs).toString('base64')}`;
}

/**
 * 轻量本地画面相似度（0..1）：用 ffmpeg 把两张图缩到同一小尺寸 RGB 后逐像素比较。
 * 无需额外依赖或模型，用于边界关键帧一致性校验；值越高越相似，1 表示像素完全一致。
 */
export async function compareImageSimilarity(fileA, fileB, opts = {}) {
  if (!fileA || !fs.existsSync(fileA)) throw new Error(`图片不存在：${fileA || '(空)'}`);
  if (!fileB || !fs.existsSync(fileB)) throw new Error(`图片不存在：${fileB || '(空)'}`);
  const width = Math.max(8, Math.min(128, Math.round(Number(opts.width) || 32)));
  const height = Math.max(8, Math.min(128, Math.round(Number(opts.height) || 18)));
  const ffmpeg = getConfig().ffmpeg?.path || 'ffmpeg';
  const decode = (file) => execFileAsync(ffmpeg, [
    '-v', 'error', '-i', file, '-frames:v', '1',
    '-vf', `scale=${width}:${height}:flags=area,format=rgb24`,
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
  ], { encoding: 'buffer', maxBuffer: 4 * 1024 * 1024, timeout: 30000 });
  const [aRes, bRes, dimsA, dimsB] = await Promise.all([
    decode(fileA), decode(fileB), probeImageDimensions(fileA), probeImageDimensions(fileB),
  ]);
  const a = aRes.stdout;
  const b = bRes.stdout;
  const expected = width * height * 3;
  if (!a || !b || a.length < expected || b.length < expected) {
    throw new Error('ffmpeg 未能解码出足够的图像像素用于相似度计算');
  }
  let sum = 0;
  for (let i = 0; i < expected; i++) sum += Math.abs(a[i] - b[i]);
  const mae = sum / expected;
  // 只比较 32×18 像素会把任意竖图/多格图强行压成横向，制造“高相似度”假阳性。
  // 宽高比不一致时按比例差扣分：轻微差异（H3 成片 576×320 vs 16:9 关键帧）不扣，
  // 竖版 9:16 对横向 16:9 会直接降为不通过。
  const aspectA = dimsA.width / dimsA.height;
  const aspectB = dimsB.width / dimsB.height;
  const aspectRatio = Math.min(aspectA, aspectB) / Math.max(aspectA, aspectB);
  const aspectPenalty = aspectRatio >= 0.98 ? 1 : Math.max(0.1, Number((aspectRatio * aspectRatio).toFixed(4)));
  const pixelSimilarity = Math.max(0, Math.min(1, 1 - mae / 255));
  const similarity = pixelSimilarity * aspectPenalty;
  return {
    similarity: Number(Math.max(0, Math.min(1, similarity)).toFixed(4)),
    pixelSimilarity: Number(pixelSimilarity.toFixed(4)),
    aspectPenalty,
    mae: Number(mae.toFixed(2)), width, height,
    imageA: { width: dimsA.width, height: dimsA.height },
    imageB: { width: dimsB.width, height: dimsB.height },
  };
}

/** 用 ffmpeg 的输入信息探测图片像素尺寸（不依赖 ffprobe）。 */
export async function probeImageDimensions(file) {
  if (!file || !fs.existsSync(file)) throw new Error(`图片不存在：${file || '(空)'}`);
  const ffmpeg = getConfig().ffmpeg?.path || 'ffmpeg';
  let stderr = '';
  try {
    const res = await execFileAsync(ffmpeg, ['-hide_banner', '-i', file], { timeout: 15000, maxBuffer: 1024 * 1024 });
    stderr = String(res.stderr || '');
  } catch (e) {
    stderr = String(e?.stderr || e?.message || '');
  }
  const line = stderr.split(/\r?\n/).find(l => /Stream #\d+:\d+.*: Video:/.test(l)) || stderr;
  const m = line.match(/(\d{2,5})x(\d{2,5})(?=[,\s\]]|$)/);
  if (!m) throw new Error('ffmpeg 未能读出图片尺寸');
  return { width: Number(m[1]), height: Number(m[2]) };
}

const SIZE_TO_RATIO = {
  landscape: '16:9', wide: '16:9', horizontal: '16:9', hd: '16:9',
  portrait: '9:16', vertical: '9:16', tall: '9:16',
  square: '1:1', cover: '9:16',
};

// ComfyUI ResolutionSelector 的选项文案（经 /object_info/ResolutionSelector 核对）。
const RESOLUTION_RATIO_OPTIONS = {
  '1:1': '1:1 (Square)',
  '2:3': '2:3 (Portrait Photo)',
  '3:2': '3:2 (Photo)',
  '3:4': '3:4 (Portrait Standard)',
  '4:3': '4:3 (Standard)',
  '9:16': '9:16 (Portrait Widescreen)',
  '16:9': '16:9 (Widescreen)',
  '21:9': '21:9 (Ultrawide)',
};

/**
 * 把调用方的 size/aspectRatio 落进工作流的 ResolutionSelector.aspect_ratio。
 * media.js 以前只写提示词，导致 image workflow 无论调用方传什么都按默认 9:16 出图。
 */
export function applyImageAspectRatio(workflow, active, opts = {}) {
  if (!workflow) return { applied: false, ratio: '', value: '' };
  const raw = String(opts.aspectRatio || opts.aspect || SIZE_TO_RATIO[String(opts.size || '').toLowerCase()] || '').trim();
  const m = raw.match(/^(\d+(?:\.\d+)?)\s*[:：\/xX]\s*(\d+(?:\.\d+)?)$/);
  const ratio = m ? `${Number(m[1])}:${Number(m[2])}` : raw;
  const value = RESOLUTION_RATIO_OPTIONS[ratio];
  if (!value) return { applied: false, ratio, value: '' };

  // 优先看平台保存的候选参数（未暴露给用户但属于该工作流的可填参数）。
  const candidates = active?.workflow?.candidates || [];
  for (const p of candidates) {
    const key = p?.inputKey || '';
    const hay = `${key} ${p?.label || ''} ${p?.classType || ''}`;
    if (!/aspect_ratio|aspectRatio|resolution|ratio/i.test(hay)) continue;
    const node = workflow[p.nodeId];
    if (node?.inputs && typeof node.inputs[key] === 'string') {
      node.inputs[key] = value;
      return { applied: true, ratio, value, nodeId: String(p.nodeId), inputKey: key };
    }
  }
  // 兜底：按节点类型识别 ResolutionSelector（即便候选清单未同步）。
  for (const [nodeId, node] of Object.entries(workflow)) {
    if (!node?.inputs) continue;
    if (node.class_type === 'ResolutionSelector' && typeof node.inputs.aspect_ratio === 'string') {
      node.inputs.aspect_ratio = value;
      return { applied: true, ratio, value, nodeId, inputKey: 'aspect_ratio' };
    }
  }
  // 普通宽高工作流：若没有被节点引用、直接写死的宽高，也一并按比例设置。
  if (Number(workflow.width) > 0 && Number(workflow.height) > 0 && !active?.workflow?.file) {
    const [w, h] = ratio.split(':').map(Number);
    if (w > 0 && h > 0) {
      workflow.width = w >= h ? 1280 : 720;
      workflow.height = w >= h ? Math.round(1280 * h / w / 8) * 8 : Math.round(720 * w / h / 8) * 8;
      return { applied: true, ratio, value, nodeId: '', inputKey: '' };
    }
  }
  return { applied: false, ratio, value };
}

function comfyFirstFrameParam(p) {
  const label = [p?.label, p?.name, p?.id, p?.inputKey].filter(Boolean).join(' ');
  return /首帧|起始帧|first[_\s-]?(frame|image)|start[_\s-]?(frame|image)|init[_\s-]?image/i.test(label);
}
function comfyLastFrameParam(p) {
  const label = [p?.label, p?.name, p?.id, p?.inputKey].filter(Boolean).join(' ');
  return /尾帧|结束帧|末帧|last[_\s-]?(frame|image)|end[_\s-]?(frame|image)|tail[_\s-]?(frame|image)/i.test(label);
}

/** Upload a local image/audio file into ComfyUI's input directory and return the filename to reference in a workflow. */
async function uploadComfyFile(base, abs) {
  const ext = path.extname(abs).toLowerCase() || '.png';
  const isAudio = ['.wav', '.mp3', '.flac', '.m4a', '.ogg', '.aac'].includes(ext);
  const form = new FormData();
  const buf = fs.readFileSync(abs);
  const mime = isAudio ? 'audio/wav' : (ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png');
  form.append('image', new Blob([buf], { type: mime }), path.basename(abs));
  form.append('type', 'input');
  form.append('overwrite', 'true');
  const res = await fetch(base + '/upload/image', { method: 'POST', body: form, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`ComfyUI /upload/image HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json().catch(() => ({}));
  const name = data.name || data.filename;
  if (!name) throw new Error('ComfyUI /upload/image 未返回文件名');
  return data.subfolder ? `${data.subfolder}/${name}` : name;
}
const uploadComfyImage = uploadComfyFile;

/**
 * Whether a BanZhang H3 workflow loads fl2va-capable weights. CSGlideCastCS 只有切到
 * fl2va 模式才会读取 slots.first / slots.last（或 first_frame / last_frame 端口）；
 * ref2va 多参考模式会静默忽略首尾帧。这里只在模型配置里找 fl2va 权重，避免把
 * 提示词或备注里的同名文字误判为能力。
 */
function workflowSupportsH3Fl2va(workflow) {
  for (const node of Object.values(workflow || {})) {
    const inputs = node?.inputs;
    if (!inputs || typeof inputs !== 'object') continue;
    for (const [key, val] of Object.entries(inputs)) {
      if (key === 'h3_data' || key === 'desk_data' || key === 'rack_data' || key === 'dial_config') continue;
      if (typeof val === 'string' && /fl2va/i.test(val) && /\.(safetensors|gguf|ckpt|pt|bin)\b/i.test(val)) return true;
    }
  }
  return false;
}

/** Whether a ComfyUI workflow is a BanZhang H3 desk/cast workflow (uses the H3 prompt spec). */
export function isH3ComfyWorkflow(workflow) {
  return Object.values(workflow || {}).some(n => n?.class_type === 'CSGlideDeskCS' || n?.class_type === 'CSGlideCastCS');
}

const compatibleGuideFrames = (frames = 22) => {
  const raw = Number(frames);
  if (!Number.isFinite(raw) || raw < 5) return 0;
  let n = Math.floor(raw);
  while (n % 17 !== 5) n--;
  return n >= 5 ? n : 0;
};

/**
 * H3 的原生首尾帧节点只把最后一张图钉在最后一帧，画面会在片尾突然跳变。
 * 在 CSGlideCastCS 之后插入官方 MiniMaxH3AddGuide：把尾帧重复为一段
 * (17k+5 帧，默认 22 帧 ≈ 0.9s) 的 guide clip 锚在片尾，让模型提前收束到尾帧。
 * 只改本次提交的内存工作流；返回 true 表示已接管尾帧，调用方不应再把尾帧塞进
 * CSGlideCastCS 的单帧 slots.last（否则同一帧会被重复锚定）。
 */
export function injectH3TailGuideClip(workflow, { h3Id, lastUploaded, frames = 22 } = {}) {
  const amount = compatibleGuideFrames(frames);
  if (!workflow || !h3Id || !lastUploaded || !amount) return null;
  const h3 = workflow[h3Id];
  if (!h3 || h3.class_type !== 'CSGlideCastCS' || !Array.isArray(h3.inputs?.vae)) return null;
  // 找消费该 CSGlideCastCS 正面条件与潜空间的采样器，把正面条件改由 AddGuide 输出。
  const samplers = Object.entries(workflow).filter(([id, node]) => {
    const inputs = node?.inputs;
    return id !== h3Id && inputs && Array.isArray(inputs.positive)
      && String(inputs.positive[0]) === String(h3Id) && Number(inputs.positive[1]) === 1
      && Array.isArray(inputs.latent_image)
      && String(inputs.latent_image[0]) === String(h3Id);
  });
  if (!samplers.length) return null;
  const numericIds = Object.keys(workflow).map(Number).filter(Number.isFinite);
  const nextId = (Math.max(0, ...numericIds) + 1).toString();
  const loadId = nextId, repeatId = String(Number(nextId) + 1), guideId = String(Number(nextId) + 2);
  workflow[loadId] = { class_type: 'LoadImage', inputs: { image: lastUploaded } };
  workflow[repeatId] = { class_type: 'RepeatImageBatch', inputs: { image: [loadId, 0], amount } };
  workflow[guideId] = {
    class_type: 'MiniMaxH3AddGuide',
    inputs: {
      positive: [h3Id, 1], latent: [h3Id, 3], vae: h3.inputs.vae,
      image: [repeatId, 0], frame_idx: -amount,
    },
  };
  for (const [, sampler] of samplers) sampler.inputs.positive = [guideId, 0];
  return { amount, node: guideId };
}

const h3GuideNodeCache = new Map();
async function comfySupportsGuideNode(base) {
  if (h3GuideNodeCache.get(base)) return true;
  try {
    const res = await fetch(base + '/object_info/MiniMaxH3AddGuide', { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return false;
    const data = await res.json();
    const ok = !!(data && data.MiniMaxH3AddGuide);
    if (ok) h3GuideNodeCache.set(base, true);
    return ok;
  } catch {
    return false;
  }
}

export function renderShotSvg(shot, index, project = {}) {
  const visual = wrap(shot.visual || shot.prompt || '（无画面描述）', 42, 5);
  const dialogue = wrap(shot.dialogue || '', 46, 3);
  const prompt = wrap(String(shot.prompt || '').replace(/\s+/g, ' '), 58, 2);
  const dur = Number(shot.duration_sec || 3);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0d1626"/><stop offset="60%" stop-color="#15243a"/><stop offset="100%" stop-color="#1d2b3f"/>
    </linearGradient>
    <linearGradient id="gold" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#e8c98a"/><stop offset="100%" stop-color="#b98d4b"/>
    </linearGradient>
  </defs>
  <rect width="1280" height="720" fill="url(#bg)"/>
  <rect x="40" y="40" width="1200" height="640" rx="18" fill="none" stroke="#e8c98a" stroke-opacity="0.45" stroke-width="2"/>
  <rect x="40" y="40" width="1200" height="6" fill="url(#gold)"/>
  <text x="76" y="108" font-family="sans-serif" font-size="30" font-weight="bold" fill="#e8c98a">SHOT ${String(index + 1).padStart(3, '0')}</text>
  <text x="1204" y="108" text-anchor="end" font-family="sans-serif" font-size="24" fill="#9fb3cc">${dur}s · ${esc(shot.mode || 'r2v')} · ${esc(project.name || '导演大师')}</text>
  <line x1="76" y1="132" x2="1204" y2="132" stroke="#e8c98a" stroke-opacity="0.25"/>
  <text x="76" y="180" font-family="sans-serif" font-size="20" fill="#e8c98a" letter-spacing="2">画面 VISUAL</text>
  <g font-family="sans-serif">${svgTextLines(visual, 76, 225, 30, '#f1f4f8', 1.55)}</g>
  <rect x="76" y="420" width="1128" height="110" rx="10" fill="#0a1220" fill-opacity="0.7" stroke="#e8c98a" stroke-opacity="0.2"/>
  <text x="96" y="454" font-family="sans-serif" font-size="18" fill="#e8c98a">对白 / 旁白</text>
  <g font-family="sans-serif">${svgTextLines(dialogue.length ? dialogue : ['（无对白）'], 96, 488, 24, '#dbe6f2', 1.4)}</g>
  <text x="76" y="590" font-family="sans-serif" font-size="16" fill="#7f95b2">PROMPT</text>
  <g font-family="sans-serif">${svgTextLines(prompt, 76, 618, 16, '#7f95b2', 1.4)}</g>
  <text x="1204" y="658" text-anchor="end" font-family="sans-serif" font-size="14" fill="#5f7694">Director Web Studio · 离线分镜预览</text>
</svg>`;
}

export function renderAssetSvg(asset) {
  const desc = wrap(asset.description || '', 26, 4);
  const pr = wrap(asset.image_prompt || '', 28, 4);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="#111c2e"/>
  <rect x="20" y="20" width="472" height="472" rx="14" fill="none" stroke="#e8c98a" stroke-opacity="0.5" stroke-width="2"/>
  <text x="44" y="74" font-family="sans-serif" font-size="22" fill="#e8c98a">${esc((asset.type || 'asset').toUpperCase())}</text>
  <text x="44" y="130" font-family="sans-serif" font-size="32" font-weight="bold" fill="#f1f4f8">${esc(String(asset.name || '').slice(0, 14))}</text>
  <g font-family="sans-serif">${svgTextLines(desc, 44, 180, 20, '#c6d5e6', 1.5)}</g>
  <text x="44" y="310" font-family="sans-serif" font-size="16" fill="#e8c98a">参考图提示词</text>
  <g font-family="sans-serif">${svgTextLines(pr, 44, 342, 17, '#8ea4c0', 1.45)}</g>
</svg>`;
}

/** Generate offline SVG storyboard frames + a self-contained HTML timeline player. */
export function generateStoryboard(studio, opts = {}) {
  const project = studio.project || {};
  const shots = studio.shots || [];
  const projectId = project.id || opts.projectId || '';
  const dir = ensureDir(path.join(mediaRootFor(projectId), 'storyboard', safeId(projectId)));
  const files = [];
  shots.forEach((s, i) => {
    const name = `shot-${String(s.number || i + 1).padStart(3, '0')}.svg`;
    fs.writeFileSync(path.join(dir, name), renderShotSvg(s, i, project), 'utf8');
    files.push({ shot_id: s.id, number: s.number || i + 1, duration_sec: Number(s.duration_sec || 3), path: relPath(path.join(dir, name), projectId) });
  });
  const playerHtml = renderPlayerHtml(project, files, shots);
  const playerPath = path.join(dir, 'player.html');
  fs.writeFileSync(playerPath, playerHtml, 'utf8');
  return { dir: relPath(dir, projectId), files, player: relPath(playerPath, projectId), playerUrl: mediaUrl(relPath(playerPath, projectId)) };
}

function renderPlayerHtml(project, files, shots) {
  const frames = files.map((f, i) => ({
    src: mediaUrl(f.path), duration: f.duration_sec,
    number: f.number, dialogue: shots[i]?.dialogue || '', visual: shots[i]?.visual || '',
  }));
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>${esc(project.name || '分镜预览')} · 离线播放器</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#080d16;color:#f1f4f8;font-family:system-ui,"Microsoft YaHei",sans-serif}
.wrap{max-width:1280px;margin:auto;padding:20px}h1{color:#e8c98a;font-size:22px;margin:0 0 12px}
.stage{position:relative;aspect-ratio:16/9;background:#111c2e;border:1px solid #e8c98a55;border-radius:12px;overflow:hidden}
.stage img{width:100%;height:100%;object-fit:contain;display:none}.stage img.active{display:block}
.bar{display:flex;gap:8px;align-items:center;margin-top:14px;flex-wrap:wrap}
button{background:#e8c98a;color:#111c2e;border:0;border-radius:6px;padding:8px 18px;font-weight:600;cursor:pointer}
button.alt{background:#20304a;color:#e8c98a}input[type=range]{flex:1;min-width:180px;accent-color:#e8c98a}
.meta{color:#9fb3cc;font-size:13px;margin-top:10px;line-height:1.6}
.timeline{display:flex;gap:4px;margin-top:12px;height:8px}.seg{background:#263954;border-radius:4px;cursor:pointer;flex:1}
.seg.active{background:#e8c98a}
</style></head><body><div class="wrap">
<h1>${esc(project.name || '分镜预览')} · 离线时间轴播放器</h1>
<div class="stage" id="stage">${frames.map((f, i) => `<img src="${f.src}" data-i="${i}" class="${i === 0 ? 'active' : ''}">`).join('')}</div>
<div class="bar">
<button id="play">▶ 播放</button><button class="alt" id="prev">上一镜</button><button class="alt" id="next">下一镜</button>
<input type="range" id="seek" min="0" max="${Math.max(frames.length - 1, 0)}" value="0">
<span id="counter" style="color:#e8c98a;font-size:14px">1 / ${frames.length}</span>
<label style="color:#9fb3cc;font-size:13px"><input type="checkbox" id="tts"> 朗读对白</label>
</div>
<div class="timeline" id="timeline">${frames.map((f, i) => `<div class="seg ${i === 0 ? 'active' : ''}" data-i="${i}" title="镜 ${f.number} · ${f.duration}s"></div>`).join('')}</div>
<div class="meta" id="meta"></div>
</div><script>
const frames=${JSON.stringify(frames)};let cur=0,timer=null;
const imgs=[...document.querySelectorAll('#stage img')],segs=[...document.querySelectorAll('.seg')];
const counter=document.getElementById('counter'),meta=document.getElementById('meta'),seek=document.getElementById('seek'),play=document.getElementById('play');
function show(i){cur=Math.max(0,Math.min(frames.length-1,i));imgs.forEach((e,k)=>e.classList.toggle('active',k===cur));segs.forEach((e,k)=>e.classList.toggle('active',k===cur));seek.value=cur;counter.textContent=(cur+1)+' / '+frames.length;
const f=frames[cur];meta.textContent='镜头 '+f.number+' · '+f.duration+'s'+(f.dialogue?' · 对白：'+f.dialogue:'');
if(document.getElementById('tts').checked && f.dialogue && 'speechSynthesis' in window){speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(f.dialogue);u.lang='zh-CN';speechSynthesis.speak(u);}}
function stop(){clearTimeout(timer);timer=null;play.textContent='▶ 播放';}
function step(){if(cur>=frames.length-1){stop();return;}show(cur+1);timer=setTimeout(step,frames[cur].duration*1000);}
play.onclick=()=>{if(timer){stop();return;}play.textContent='⏸ 暂停';if(cur>=frames.length-1)show(0);step();};
document.getElementById('prev').onclick=()=>{stop();show(cur-1)};document.getElementById('next').onclick=()=>{stop();show(cur+1)};
seek.oninput=e=>{stop();show(Number(e.target.value))};segs.forEach(s=>s.onclick=()=>{stop();show(Number(s.dataset.i))});
show(0);
</script></body></html>`;
}

export function generateAssetCard(asset) {
  const projectId = asset.project_id || '';
  const dir = ensureDir(path.join(mediaRootFor(projectId), 'assets'));
  const name = `${safeId(asset.id)}.svg`;
  const abs = path.join(dir, name);
  fs.writeFileSync(abs, renderAssetSvg(asset), 'utf8');
  return relPath(abs, projectId);
}

async function probeHost(url, timeout = 2500) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeout) });
    return res.ok || res.status < 500;
  } catch { return false; }
}

export async function probeMediaCapabilities() {
  const cfg = getConfig();
  const ps = getPlatformSettings();
  const imageActive = ps.available ? resolveActive('image') : null;
  const audioActive = ps.available ? resolveActive('audio') : null;
  const videoActive = ps.available ? resolveActive('video') : null;
  const base = (imageActive?.provider?.baseUrl || cfg.comfyui.baseUrl || '').replace(/\/+$/, '');
  const comfy = base ? await probeHost(base + '/system_stats') : false;
  let ffmpeg = false, ffmpegVersion = '';
  try {
    const { stdout } = await execFileAsync(cfg.ffmpeg.path || 'ffmpeg', ['-version'], { timeout: 3000 });
    ffmpeg = true; ffmpegVersion = String(stdout).split('\n')[0];
  } catch {}
  return {
    platformSettings: { available: ps.available, dbPath: ps.dbPath },
    active: {
      image: imageActive ? { provider: imageActive.provider?.name, kind: imageActive.provider?.kind, workflow: imageActive.workflow?.name } : null,
      audio: audioActive ? { provider: audioActive.provider?.name, kind: audioActive.provider?.kind, workflow: audioActive.workflow?.name } : null,
      video: videoActive ? { provider: videoActive.provider?.name, kind: videoActive.provider?.kind } : null,
    },
    comfyui: { configured: !!base, online: comfy, baseUrl: base },
    h3: { configured: !!(cfg.h3.baseUrl && cfg.h3.apiKey) },
    ffmpeg: { configured: !!cfg.ffmpeg.path, available: ffmpeg, version: ffmpegVersion },
    offlineStoryboard: true,
  };
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

/** ComfyUI /prompt -> /history/{id} -> /view download. */
export async function comfyGenerateImage(prompt, opts = {}) {
  const cfg = getConfig();
  const active = resolveActive('image');
  const base = (active?.provider?.baseUrl || cfg.comfyui.baseUrl || '').replace(/\/+$/, '');
  if (!base) throw new Error('ComfyUI 未配置（在设置→图片服务中配置 ComfyUI 服务商）');
  let workflow = opts.workflow;
  if (!workflow && active?.workflow?.file) {
    const doc = getWorkflowFile('image', active.workflow.file);
    if (doc) {
      workflow = JSON.parse(JSON.stringify(doc));
      const seed = Math.floor(Math.random() * 2 ** 31);
      for (const p of active.workflow.parameters || []) {
        const node = workflow[p.nodeId];
        if (!node?.inputs) continue;
        if (p.promptRole === 'negative' || /negative/i.test(p.label || '')) node.inputs[p.inputKey] = opts.negativePrompt || '';
        else if (p.auto || /^(prompt|text|positive)$/i.test(p.label || '')) node.inputs[p.inputKey] = prompt.slice(0, 3000);
        else if (p.random || /seed/i.test(p.label || '')) node.inputs[p.inputKey] = opts.seed ?? seed;
      }
      // 兜底：工作流若未标注自动提示词，写入首个文本类输入
      if (!Object.values(workflow).some(n => String(n?.inputs?.prompt || n?.inputs?.text || '').includes(prompt.slice(0, 20)))) {
        for (const n of Object.values(workflow)) {
          if (n?.inputs && typeof n.inputs.prompt === 'string') { n.inputs.prompt = prompt.slice(0, 3000); break; }
        }
      }
    }
  }
  workflow = workflow || {
    prompt: prompt.slice(0, 3000),
    negative_prompt: '',
    width: 1024, height: 1024, seed: Math.floor(Math.random() * 2 ** 31), steps: 20, cfg: 7,
  };
  const ratioInfo = applyImageAspectRatio(workflow, active, opts);
  const res = await fetch(base + '/prompt', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: workflow, client_id: 'director-web' }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`ComfyUI /prompt HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const { prompt_id } = await res.json();
  if (!prompt_id) throw new Error('ComfyUI 未返回 prompt_id');
  for (let i = 0; i < (opts.maxPoll || 60); i++) {
    if (opts.isCancelled?.()) throw new Error('任务已取消');
    await sleep(1000);
    const h = await fetch(`${base}/history/${prompt_id}`, { signal: AbortSignal.timeout(10000) });
    if (!h.ok) continue;
    const hist = await h.json();
    const entry = hist[prompt_id];
    const out = entry?.outputs && Object.values(entry.outputs).find(o => Array.isArray(o.images) && o.images.length);
    if (!out) continue;
    const img = out.images[0];
    const view = await fetch(`${base}/view?filename=${encodeURIComponent(img.filename)}&subfolder=${encodeURIComponent(img.subfolder || '')}&type=${encodeURIComponent(img.type || 'output')}`);
    if (!view.ok) throw new Error(`ComfyUI /view HTTP ${view.status}`);
    const projectId = opts.projectId || '';
    const dir = ensureDir(path.join(mediaRootFor(projectId), 'generated'));
    const abs = path.join(dir, `${safeId(prompt_id)}.png`);
    fs.writeFileSync(abs, Buffer.from(await view.arrayBuffer()));
    return { path: relPath(abs, projectId), prompt_id, filename: img.filename, aspectRatio: ratioInfo.applied ? ratioInfo.value : '' };
  }
  throw new Error('ComfyUI 生成超时');
}

/** ComfyUI audio workflow (/prompt -> /history -> /view), aligned with original Qwen3-TTS / IndexTTS2 / YuE2 workflows. */
export async function comfyGenerateAudio(text, opts = {}) {
  const cfg = getConfig();
  const choice = opts.choiceId ? listAudioChoices().choices.find(c => c.id === opts.choiceId) : null;
  const active = choice ? { provider: { id: choice.providerId, name: choice.providerName, baseUrl: choice.baseUrl }, workflow: { id: choice.workflowId, name: choice.name, file: choice.file, parameters: choice.parameters, candidates: choice.candidates } } : resolveActive('audio');
  const imageActive = resolveActive('image');
  const base = (active?.provider?.baseUrl || imageActive?.provider?.baseUrl || cfg.comfyui.baseUrl || '').replace(/\/+$/, '');
  if (!base) throw new Error('音频服务未配置（在设置→音频服务中配置 ComfyUI 音频工作流）');
  let workflow = opts.workflow;
  if (!workflow && active?.workflow?.file) {
    const doc = getWorkflowFile('audio', active.workflow.file);
    if (doc) {
      workflow = JSON.parse(JSON.stringify(doc));
      const seed = Math.floor(Math.random() * 2 ** 31);
      const exposed = active.workflow.parameters || [];
      const params = [...exposed, ...(active.workflow.candidates || [])];
      const setInput = (p, value) => {
        const node = workflow[p.nodeId];
        if (node?.inputs && p.inputKey) node.inputs[p.inputKey] = value;
      };
      const matchParam = key => params.find(p => p.id === key || p.name === key || p.label === key || p.inputKey === key
        || String(p.id || '').split(':')[1] === key
        || String(p.name || '').endsWith('_' + key) || String(p.label || '').toLowerCase() === String(key).toLowerCase());
      const manual = new Set();
      for (const [key, raw] of Object.entries(opts.workflowValues || {})) {
        if (raw === undefined || raw === null || raw === '') continue;
        const p = matchParam(key);
        if (p) { setInput(p, typeof raw === 'object' ? raw : String(raw)); manual.add(p); }
      }
      let textBound = false;
      // 自动绑定只处理 exposed 参数；candidates（language/model/path 等）保持工作流默认值，除非用户在 workflowValues 中显式指定
      for (const p of exposed) {
        if (manual.has(p)) continue;
        const label = String(p.label || ''), name = String(p.name || '');
        const last = name.split('_').pop();
        if (p.promptRole === 'negative' || /negative/i.test(label)) setInput(p, opts.negativePrompt || '');
        // 音色克隆的 ref_text 是参考音频的逐字稿，不能当成朗读文本 text 绑定
        else if (p.promptRole === 'ref_text' || p.inputKey === 'ref_text') setInput(p, String(opts.refText || '').slice(0, 3000));
        // instruct 也标了 auto:true；只按 label / 末段名匹配，避免把 Qwen3VoiceDesign_language 当成 instruct
        else if (/instruct|voice.?design|style|emotion/i.test(label) || /(^|_)(instruct|voice.?design|style|emotion)$/i.test(last)) setInput(p, opts.instruct || '');
        else if (p.promptRole === 'positive' || p.auto || /^(prompt|text|positive)$/i.test(label)) {
          setInput(p, String(text || '').slice(0, 3000)); textBound = true;
        } else if (p.random || /seed/i.test(label + ' ' + name)) setInput(p, opts.seed ?? seed);
      }
      if (!textBound) {
        for (const n of Object.values(workflow)) {
          if (n?.inputs && typeof n.inputs.text === 'string') { n.inputs.text = String(text || '').slice(0, 3000); break; }
        }
      }
    }
  }
  if (!workflow) throw new Error(`音频工作流不可用：${active?.workflow?.name || active?.provider?.name || '未选择'}`);
  // Qwen3-TTS 音色克隆：上传参考音频并填入 LoadAudio，ref_text 必填（除非使用已保存的 QWEN3_PROMPT）
  const cloneNodes = Object.entries(workflow).filter(([, n]) => /Qwen3VoiceClone/i.test(String(n?.class_type || '')));
  if (cloneNodes.length) {
    const refRel = String(opts.refAudio || '').replace(/\\/g, '/').replace(/^\/+/, '');
    // 资产 voicePath 通常记作 "generated/xxx.flac"（相对 media/），上传接口则记作 "media/generated/xxx.flac"
    const refAudioAbs = refRel
      ? (safeMediaPath(refRel, opts.projectId || '') || safeMediaPath('media/' + refRel, opts.projectId || '') || '')
      : '';
    if (refAudioAbs && fs.existsSync(refAudioAbs)) {
      const uploaded = await uploadComfyFile(base, refAudioAbs);
      const refLink = cloneNodes.flatMap(([, n]) => [n?.inputs?.ref_audio]).find(v => Array.isArray(v));
      let target = refLink ? workflow[String(refLink[0])] : null;
      if (!target) target = Object.values(workflow).find(n => /LoadAudio/i.test(String(n?.class_type || '')));
      if (target?.inputs) target.inputs.audio = uploaded;
    }
    for (const [nodeId, n] of cloneNodes) {
      if (!n?.inputs) continue;
      const hasStoredPrompt = Array.isArray(n.inputs.prompt) || (opts.workflowValues && Object.entries(opts.workflowValues).some(([k, v]) => /prompt/i.test(k) && v !== ''));
      if (!n.inputs.ref_text && !hasStoredPrompt) {
        const refText = String(opts.refText || '').trim();
        if (!refText) throw new Error(`音色克隆节点 ${nodeId} 缺少参考音频逐字稿 ref_text（请填写与参考音频内容一致的文字）`);
        n.inputs.ref_text = refText.slice(0, 3000);
      }
    }
  }
  const res = await fetch(base + '/prompt', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: workflow, client_id: 'director-web' }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`ComfyUI /prompt HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const { prompt_id } = await res.json();
  if (!prompt_id) throw new Error('ComfyUI 未返回 prompt_id');
  for (let i = 0; i < (opts.maxPoll || 90); i++) {
    if (opts.isCancelled?.()) throw new Error('任务已取消');
    await sleep(1000);
    const h = await fetch(`${base}/history/${prompt_id}`, { signal: AbortSignal.timeout(10000) });
    if (!h.ok) continue;
    const hist = await h.json();
    const entry = hist[prompt_id];
    const out = entry?.outputs && Object.values(entry.outputs).find(o =>
      (Array.isArray(o.audio) && o.audio.length) || (Array.isArray(o.gifs) && o.gifs.length));
    const file = out?.audio?.[0] || out?.gifs?.[0];
    if (!file) continue;
    const view = await fetch(`${base}/view?filename=${encodeURIComponent(file.filename)}&subfolder=${encodeURIComponent(file.subfolder || '')}&type=${encodeURIComponent(file.type || 'output')}`);
    if (!view.ok) throw new Error(`ComfyUI /view HTTP ${view.status}`);
    const ext = /\.([a-z0-9]{2,5})$/i.exec(file.filename || '')?.[1] || 'wav';
    const projectId = opts.projectId || '';
    const dir = ensureDir(path.join(mediaRootFor(projectId), 'generated'));
    const abs = path.join(dir, `${safeId(prompt_id)}.${ext}`);
    fs.writeFileSync(abs, Buffer.from(await view.arrayBuffer()));
    return { path: relPath(abs, projectId), prompt_id, filename: file.filename, abs };
  }
  throw new Error('ComfyUI 音频生成超时');
}

/** ComfyUI 视频工作流（/prompt -> /history -> /view），对齐原版 Director 的「视频服务」ComfyUI 工作流。 */
export async function comfyGenerateVideo(prompt, opts = {}) {
  const cfg = getConfig();
  const active = opts.active || resolveActive('video');
  const imageActive = resolveActive('image');
  const base = (active?.provider?.baseUrl || imageActive?.provider?.baseUrl || cfg.comfyui.baseUrl || '').replace(/\/+$/, '');
  if (!base) throw new Error('视频服务未配置（在设置→视频服务中配置 ComfyUI 工作流）');
  const wf = active?.workflow;
  if (!wf?.file) throw new Error(`ComfyUI 视频工作流不可用：当前默认视频服务 ${active?.provider?.name || '未设置'} 未关联工作流文件`);
  const doc = getWorkflowFile('video', wf.file);
  if (!doc) throw new Error(`ComfyUI 视频工作流文件不存在：${wf.file}`);
  const workflow = JSON.parse(JSON.stringify(doc));
  const exposed = wf.parameters || [];
  const params = [...exposed, ...(wf.candidates || [])];
  const seed = opts.seed ?? Math.floor(Math.random() * 2 ** 31);
  const text = String(prompt || '').slice(0, 7000);
  const shotId = opts.shotId || '';
  const duration = Math.max(1, Number(opts.duration || 5));
  const setInput = (p, value) => {
    const node = workflow[p.nodeId];
    if (node?.inputs && p.inputKey) node.inputs[p.inputKey] = value;
  };
  const matchParam = key => params.find(p => p.id === key || p.name === key || p.label === key || p.inputKey === key
    || String(p.id || '').split(':')[1] === key
    || String(p.name || '').endsWith('_' + key) || String(p.label || '').toLowerCase() === String(key).toLowerCase());
  const manual = new Set();
  for (const [key, raw] of Object.entries(opts.workflowValues || {})) {
    if (raw === undefined || raw === null || raw === '') continue;
    const p = matchParam(key);
    if (p) { setInput(p, typeof raw === 'object' ? raw : String(raw)); manual.add(p); }
  }
  // BanZhang H3 工作流：desk_data 存分镜音画时间线文案，h3_data 存帧长，rack_data 存参考素材位。
  // 三采/续拍归档的 Ticket 与段落档案强制要求 chain.name（工程名）非空，且 clip/shot 至少一个非空：
  // 以 Director 项目 ID 派生稳定的工程名，以镜头 ID 作为分段 uid，由 ComfyUI 首次执行时按 shot 自登记 clip。
  const chainName = `Director-${String(opts.projectId || 'standalone').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64) || 'standalone'}`;
  const chainShot = String(shotId || 'local-default').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 96) || 'local-default';
  const h3Targets = [];
  for (const [nodeId, node] of Object.entries(workflow)) {
    if (!node?.inputs || typeof node.inputs !== 'object') continue;
    if (node.class_type === 'CSGlideDeskCS' && typeof node.inputs.desk_data === 'string') {
      try {
        const d = JSON.parse(node.inputs.desk_data);
        const clip = d.cur || d.chain?.clip || 'clip_0001';
        d.segs = d.segs || {};
        d.segs[clip] = text;
        d.chain = { ...(d.chain || {}), name: chainName, clip, shot: chainShot };
        node.inputs.desk_data = JSON.stringify(d);
      } catch { node.inputs.desk_data = text; }
    } else if (node.class_type === 'CSGlideCastCS' && typeof node.inputs.h3_data === 'string') {
      try {
        const d = JSON.parse(node.inputs.h3_data);
        if (Number(d.fps || workflow['467']?.inputs?.['⏱️ 帧率'] || 24)) {
          const fps = Number(d.fps || workflow['467']?.inputs?.['⏱️ 帧率'] || 24);
          d.length = Math.max(1, Math.round(duration * fps));
        }
        // 提交时清空 clip：让 CSGlideCastCS 按工程名 + shot uid 查找已有分段或安全自登记新段，
        // 不携带从别处导入的旧 clip_xxxx（否则会触发 _SegBindingLost）。
        d.chain = { ...(d.chain || {}), name: chainName, clip: '', shot: chainShot };
        node.inputs.h3_data = JSON.stringify(d);
        h3Targets.push({ id: nodeId, node, data: d });
      } catch {}
    }
  }
  // 首/尾帧注入：
  //   1) BanZhang CSGlideCastCS 工作流：自动切到 fl2va 模式并写入 h3_data.slots.first/last；
  //      1224「minimax h3-三采」等使用 hybrid_fl2va_ref2va 权重的工作流即可真正使用首尾帧。
  //      模型不支持 fl2va 时明确记为跳过，不假装已注入。
  //   2) 其他工作流：仅对当前已启用（exposed）且语义明确匹配的参数生效，不猜测未知自定义槽位。
  const frameInput = {
    firstRequested: !!opts.firstFrame, lastRequested: !!opts.lastFrame,
    firstApplied: false, lastApplied: false, skipped: [],
  };
  let h3Mode = 'none';
  const uploadFrame = async (frameAbs, key) => {
    try {
      return await uploadComfyImage(base, frameAbs);
    } catch (e) {
      throw new Error(`ComfyUI ${key === 'first' ? '首帧' : '尾帧'}上传失败：${String(e.message || e).slice(0, 240)}`);
    }
  };
  if (h3Targets.length && (opts.firstFrame || opts.lastFrame)) {
    if (!workflowSupportsH3Fl2va(workflow)) {
      h3Mode = 'unsupported';
      frameInput.skipped.push(`${opts.firstFrame ? 'first' : 'last'}:h3_ref2va_only`);
    } else {
      const uploaded = { first: '', last: '' };
      for (const [key, frameAbs] of [['first', opts.firstFrame], ['last', opts.lastFrame]]) {
        if (!frameAbs) continue;
        if (!fs.existsSync(frameAbs)) { frameInput.skipped.push(`${key}:missing_file`); continue; }
        uploaded[key] = await uploadFrame(frameAbs, key);
      }
      if (uploaded.first || uploaded.last) {
        h3Mode = 'fl2va';
        const tailGuideFrames = compatibleGuideFrames(opts.h3TailGuideFrames ?? 22);
        const guideSupported = !!(uploaded.last && tailGuideFrames && await comfySupportsGuideNode(base));
        let tailGuideApplied = null;
        for (const { id, node, data: d } of h3Targets) {
          // h3_data 已在上面按镜头更新了 length / chain.shot，这里只改模式与首尾帧槽位。
          d.mode = 'fl2va';
          d.slots = d.slots && typeof d.slots === 'object' ? d.slots : {};
          d.slots.first = uploaded.first ? { file: uploaded.first } : {};
          // 能插入片尾 guide clip 时接管尾帧，不再同时写单帧槽位以免重复锚定同一帧。
          let guide = null;
          if (uploaded.last && guideSupported) {
            guide = injectH3TailGuideClip(workflow, { h3Id: id, lastUploaded: uploaded.last, frames: tailGuideFrames });
            if (guide) {
              tailGuideApplied = { applied: true, frames: guide.amount, node: guide.node };
              frameInput.tailGuide = tailGuideApplied;
            }
          }
          d.slots.last = uploaded.last && !guide ? { file: uploaded.last } : {};
          node.inputs.h3_data = JSON.stringify(d);
        }
        if (uploaded.first) {
          frameInput.firstApplied = true;
          frameInput.firstUploaded = uploaded.first;
        }
        if (uploaded.last) {
          frameInput.lastApplied = true;
          frameInput.lastUploaded = uploaded.last;
        }
      }
    }
  }
  if (h3Mode !== 'none') frameInput.h3 = { mode: h3Mode, nodes: h3Targets.length };
  // H3 音频参考：把先期合成的角色克隆对白上传到媒体架 @音频1，
  // 让视频模型沿用该音色而不是自行生成乱语；时长至少覆盖片长，避免 5 秒截断。
  const audioRefInput = { requested: !!opts.audioRef, uploaded: '', applied: false };
  if (h3Targets.length && opts.audioRef && fs.existsSync(opts.audioRef)) {
    const uploadedAudio = await uploadComfyFile(base, opts.audioRef);
    audioRefInput.uploaded = uploadedAudio;
    for (const node of Object.values(workflow)) {
      if (node?.class_type === 'CSGlideH3MediaRackCS' && typeof node.inputs?.rack_data === 'string') {
        try {
          const r = JSON.parse(node.inputs.rack_data);
          r.slots = r.slots && typeof r.slots === 'object' ? r.slots : {};
          r.slots.audios = [{ file: uploadedAudio, start: 0 }];
          r.ref_audio_seconds = Math.max(Number(r.ref_audio_seconds) || 0, duration);
          node.inputs.rack_data = JSON.stringify(r);
          audioRefInput.applied = true;
        } catch {}
      }
    }
    for (const { node, data: d } of h3Targets) {
      d.slots = d.slots && typeof d.slots === 'object' ? d.slots : {};
      d.slots.audios = [{ file: uploadedAudio, start: 0 }];
      node.inputs.h3_data = JSON.stringify(d);
    }
  }
  const applyFrame = async (frameAbs, matcher, key) => {
    if (!frameAbs) return;
    // 已由 H3 结构化槽位处理（成功注入或明确不支持），不再尝试普通 exposed 参数。
    if (h3Targets.length) return;
    if (!fs.existsSync(frameAbs)) { frameInput.skipped.push(`${key}:missing_file`); return; }
    const p = exposed.find(matcher);
    if (!p) { frameInput.skipped.push(`${key}:workflow_not_supported`); return; }
    try {
      const uploaded = await uploadFrame(frameAbs, key);
      setInput(p, uploaded);
      manual.add(p);
      frameInput[key === 'first' ? 'firstApplied' : 'lastApplied'] = true;
      frameInput[key === 'first' ? 'firstUploaded' : 'lastUploaded'] = uploaded;
    } catch (e) {
      throw new Error(`ComfyUI ${key === 'first' ? '首帧' : '尾帧'}上传失败：${String(e.message || e).slice(0, 240)}`);
    }
  };
  await applyFrame(opts.firstFrame, comfyFirstFrameParam, 'first');
  await applyFrame(opts.lastFrame, comfyLastFrameParam, 'last');
  for (const p of exposed) {
    if (manual.has(p)) continue;
    const label = String(p.label || ''), name = String(p.name || '');
    if (/^(desk_data|rack_data)$/i.test(label)) continue; // 由结构化节点逻辑处理，勿用纯文本覆盖
    if (p.random || /seed/i.test(label + ' ' + name)) setInput(p, seed);
    else if (/^(prompt|text|positive)$/i.test(label) || p.auto) setInput(p, text);
    else if (/^(duration|时长|seconds)$/i.test(label) && p.type === 'number') setInput(p, duration);
  }
  const res = await fetch(base + '/prompt', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: workflow, client_id: 'director-web' }),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`ComfyUI 视频 /prompt HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const { prompt_id } = await res.json();
  if (!prompt_id) throw new Error('ComfyUI 未返回 prompt_id');
  const started = Date.now();
  for (let i = 0; i < (opts.maxPoll || 3600); i++) {
    if (opts.isCancelled?.()) throw new Error('任务已取消');
    await sleep(1500);
    let hist;
    try {
      // ComfyUI 加载大模型时主线程可能数秒不响应；短暂超时不应中断整次生成。
      const h = await fetch(`${base}/history/${prompt_id}`, { signal: AbortSignal.timeout(45000) });
      if (!h.ok) continue;
      hist = await h.json();
    } catch (e) {
      if (opts.isCancelled?.()) throw new Error('任务已取消');
      if (String(e?.name || '') === 'AbortError' || /aborted|timeout|fetch failed/i.test(String(e?.message || e))) continue;
      continue;
    }
    const entry = hist[prompt_id];
    if (!entry) {
      opts.onProgress?.(`ComfyUI 渲染中（已运行 ${Math.round((Date.now() - started) / 1000)}s）…`);
      continue;
    }
    opts.onProgress?.(`ComfyUI 渲染中（已运行 ${Math.round((Date.now() - started) / 1000)}s）…`);
    if (entry.status?.status_str === 'error' || entry.status?.completed === false) {
      const msgs = (entry.status?.messages || []).filter(m => m?.[0] === 'execution_error').map(m => m[1]?.exception_message || '').filter(Boolean);
      throw new Error(`ComfyUI 视频工作流执行失败：${msgs.join('; ').slice(0, 400) || '未知错误'}`);
    }
    // BanZhang 合并节点使用自定义输出键 painter_output，其他视频工作流可能是
    // gifs/videos/images 或任意自定义键，按后缀在所有输出列表中找视频文件。
    const outputs = Object.values(entry.outputs || {});
    const keys = ['gifs', 'videos', 'painter_output', 'images'];
    const allKeys = Array.from(new Set([...keys, ...outputs.flatMap(o => Object.keys(o || {}))]));
    let file = null;
    for (const key of allKeys) {
      for (const out of outputs) {
        const list = out?.[key];
        if (!Array.isArray(list)) continue;
        file = list.find(f => f?.filename && /\.(mp4|webm|mov|mkv)$/i.test(f.filename));
        if (file) break;
      }
      if (file) break;
    }
    if (!file) continue;
    const view = await fetch(`${base}/view?filename=${encodeURIComponent(file.filename)}&subfolder=${encodeURIComponent(file.subfolder || '')}&type=${encodeURIComponent(file.type || 'output')}`, { signal: AbortSignal.timeout(60000) });
    if (!view.ok) throw new Error(`ComfyUI /view HTTP ${view.status}`);
    const ext = /\.([a-z0-9]{2,5})$/i.exec(file.filename || '')?.[1] || 'mp4';
    const projectId = opts.projectId || '';
    const dir = ensureDir(path.join(mediaRootFor(projectId), 'generated'));
    const abs = path.join(dir, `${safeId(prompt_id)}.${ext}`);
    fs.writeFileSync(abs, Buffer.from(await view.arrayBuffer()));
    return { path: relPath(abs, projectId), prompt_id, filename: file.filename, workflowId: wf.id, frameInput, audioRefInput };
  }
  throw new Error('ComfyUI 视频生成超时（工作流长时间未返回结果）');
}

/** MiniMax H3-compatible /v2/video_generation polling adapter. */
export async function h3GenerateVideo(prompt, opts = {}) {
  const cfg = getConfig();
  const base = (cfg.h3.baseUrl || '').replace(/\/+$/, '');
  if (!base || !cfg.h3.apiKey) throw new Error('H3 视频 Provider 未配置（在设置页填写 H3 Base URL 与 API Key）');
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.h3.apiKey}` };
  const payload = {
    model: cfg.h3.model, prompt: prompt.slice(0, 7000),
    first_frame_image: opts.firstFrame || undefined,
    last_frame_image: opts.lastFrame || undefined,
    duration: Number(opts.duration || 6),
  };
  const res = await fetch(base + '/video_generation', { method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`H3 /video_generation HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  const taskId = data.task_id || data.id;
  for (let i = 0; i < (opts.maxPoll || 90); i++) {
    if (opts.isCancelled?.()) throw new Error('任务已取消');
    await sleep(2000);
    const q = await fetch(`${base}/video_generation/${taskId}`, { headers, signal: AbortSignal.timeout(15000) });
    if (!q.ok) continue;
    const st = await q.json();
    if (st.status === 'Success' || st.status === 'completed') {
      const url = st.file?.video_url || st.video_url || st.output?.[0]?.url;
      if (!url) throw new Error('H3 成功但未提供视频地址');
      const v = await fetch(url);
      if (!v.ok) throw new Error(`下载 H3 视频失败 HTTP ${v.status}`);
      const projectId = opts.projectId || '';
      const dir = ensureDir(path.join(mediaRootFor(projectId), 'generated'));
      const abs = path.join(dir, `${safeId(taskId)}.mp4`);
      fs.writeFileSync(abs, Buffer.from(await v.arrayBuffer()));
      return { path: relPath(abs, projectId), task_id: taskId, remote_url: url };
    }
    if (st.status === 'Failed' || st.status === 'failed') throw new Error(st.error?.message || 'H3 生成失败');
  }
  throw new Error('H3 生成超时');
}

/**
 * Local Tela engine shot video generation (`tela render` CLI).
 * Uses the configured video provider's binPath / modelDir / checkpoint / textEncoder
 * and adapts VRAM budget to the currently free GPU memory (CPU spill when low).
 */
export async function telaGenerateVideo(prompt, opts = {}) {
  const provider = opts.provider || resolveActive('video')?.provider || null;
  const cfg = getConfig();
  const binPath = String(provider?.binPath || '').trim();
  if (!binPath || !fs.existsSync(binPath)) throw new Error('Tela 引擎未配置或 tela.exe 不存在（设置→视频服务→binPath）');
  const modelDir = String(provider?.modelDir || '').trim();
  const cpCfg = String(provider?.models?.checkpoint || provider?.checkpoint || '').trim();
  let checkpoint = cpCfg && path.isAbsolute(cpCfg) && fs.existsSync(cpCfg) ? cpCfg : '';
  if (!checkpoint && cpCfg && modelDir) {
    const guess = path.join(modelDir, 'diffusion_models', path.basename(cpCfg));
    if (fs.existsSync(guess)) checkpoint = guess;
  }
  if (!checkpoint && modelDir) {
    const dir = path.join(modelDir, 'diffusion_models');
    if (fs.existsSync(dir)) checkpoint = fs.readdirSync(dir).find(f => f.endsWith('.safetensors')) || '';
    if (checkpoint) checkpoint = path.join(dir, checkpoint);
  }
  if (!checkpoint) throw new Error('未找到 Tela 模型 checkpoint（设置→视频服务→models.checkpoint）');

  const teCfg = String(provider?.tela?.textEncoder || '').trim();
  let textEncoder = teCfg && fs.existsSync(teCfg) ? teCfg : '';
  if (!textEncoder && modelDir) {
    const roots = [path.join(modelDir, 'text_encoders', 'MiniMax-H3'), path.join(modelDir, 'text_encoders')];
    for (const root of roots) {
      if (!fs.existsSync(root)) continue;
      const found = fs.readdirSync(root).filter(f => /32b.*int8.*convrot/i.test(f) && f.endsWith('.safetensors')).sort();
      if (found.length) { textEncoder = path.join(root, found[0]); break; }
    }
  }
  if (!textEncoder) throw new Error('未找到匹配 H3（hidden dim 5120）的 32B int8 convrot 文本编码器，请在 Tela 配置里填写 tela.textEncoder');

  // Tela requires width/height to be positive multiples of 32.
  const [rw, rh] = String(opts.size || provider?.tela?.size || '672x384').split('x').map(Number);
  const size = `${Math.max(320, Math.round((rw || 672) / 32) * 32)}x${Math.max(192, Math.round((rh || 384) / 32) * 32)}`;
  const frames = Math.max(25, Math.min(241, Number(opts.frames || Math.round((opts.duration || 3) * 24)) || 25));
  const steps = Number(provider?.tela?.steps) || 12;
  const sampler = String(provider?.tela?.sampler || 'euler');
  const crf = Number(provider?.tela?.crf) || 16;

  // Inspect free GPU memory so the render still works while ComfyUI / the desktop app hold VRAM.
  let vramBudget = String(provider?.vramBudget || provider?.tela?.vramBudget || '').trim();
  if (!vramBudget || vramBudget === 'auto') {
    let freeMiB = 0;
    try {
      const { stdout } = await execFileAsync('nvidia-smi', ['--query-gpu=memory.free', '--format=csv,noheader,nounits'], { timeout: 5000 });
      freeMiB = Number(String(stdout).trim().split(/\r?\n/)[0]) || 0;
    } catch {}
    const gb = Math.max(1, Math.min(12, Math.floor((freeMiB || 1500) / 1024)));
    vramBudget = `${gb}gb`;
  }

  const projectId = opts.projectId || '';
  const outDir = ensureDir(path.join(mediaRootFor(projectId), 'generated'));
  const outAbs = path.join(outDir, `tela-${safeId(opts.shotId || 'shot')}-${Date.now()}.mp4`);
  // 成片声音：与原版「成片声音」三选一一致（''/generate → 生成 32kHz 立体声，
  // forced → 沿用参考视频/音轨原声，可附 :START-END 锁定区间，none → 无声）。
  const telaCfg = provider?.tela || {};
  const audioRaw = String(telaCfg.audio ?? '').trim();
  let audioArg = 'generate';
  if (audioRaw === 'none') audioArg = 'none';
  else if (audioRaw === 'forced' || audioRaw.startsWith('forced:') || /[:\\/]/.test(audioRaw)) {
    audioArg = audioRaw;
    if (audioRaw === 'forced') {
      const hasStart = telaCfg.audioStart !== null && telaCfg.audioStart !== undefined && telaCfg.audioStart !== '';
      const hasEnd = telaCfg.audioEnd !== null && telaCfg.audioEnd !== undefined && telaCfg.audioEnd !== '';
      if (hasStart || hasEnd) {
        const start = hasStart ? Number(telaCfg.audioStart) : 0;
        const end = hasEnd ? Number(telaCfg.audioEnd) : Math.round((frames / 24) * 100) / 100;
        if (Number.isFinite(start) && Number.isFinite(end)) audioArg = `forced:${start}-${end}`;
      }
    }
  }
  const args = [
    'render', '--prompt', String(prompt || '').slice(0, 7000),
    '--frames', String(frames), '--size', size, '--steps', String(steps), '--sampler', sampler,
    '--audio', audioArg, '--vram-budget', vramBudget,
    '--text-encoder', textEncoder, '--models', modelDir, '--checkpoint', checkpoint,
    '--crf', String(crf),
  ];
  // 与原版一致：ramBudget 选「自动」时不传 --ram-budget（默认 auto，按物理内存自适应）
  const ramBudget = String(telaCfg.ramBudget || '').trim();
  if (ramBudget && ramBudget !== 'auto') args.push('--ram-budget', ramBudget);
  // 绑定资产参考图（角色/场景/道具）与角色音色，保证成片身份、场景与声音一致
  for (const ref of (Array.isArray(opts.refImages) ? opts.refImages : []).slice(0, 6)) {
    if (ref && fs.existsSync(ref)) args.push('--ref', String(ref).replace(/\\/g, '/'));
  }
  if (opts.firstFrame && fs.existsSync(opts.firstFrame)) args.push('--first-frame', String(opts.firstFrame).replace(/\\/g, '/'));
  if (opts.lastFrame && fs.existsSync(opts.lastFrame)) args.push('--last-frame', String(opts.lastFrame).replace(/\\/g, '/'));
  if (opts.audioFile && fs.existsSync(opts.audioFile)) {
    const idx = args.indexOf('--audio');
    if (idx >= 0) args[idx + 1] = String(opts.audioFile).replace(/\\/g, '/');
  }
  if (telaCfg.seedMode === 'fixed' && telaCfg.seed !== null && telaCfg.seed !== undefined && telaCfg.seed !== '') {
    args.push('--seed', String(telaCfg.seed));
  }
  if (telaCfg.cfg !== null && telaCfg.cfg !== undefined && telaCfg.cfg !== '') args.push('--cfg', String(telaCfg.cfg));
  if (String(telaCfg.shift || '').trim()) args.push('--shift', String(telaCfg.shift).trim());
  args.push('-o', outAbs);
  const env = { ...process.env };
  if (modelDir) env.TELA_MODELS = modelDir;
  if (provider?.comfyModels) env.COMFYUI_MODELS = provider.comfyModels;
  else if (modelDir) env.COMFYUI_MODELS = modelDir;
  if (cfg.ffmpeg?.path) {
    env.TELA_FFMPEG = cfg.ffmpeg.path;
    const probe = path.join(path.dirname(cfg.ffmpeg.path), 'ffprobe.exe');
    if (fs.existsSync(probe)) env.TELA_FFPROBE = probe;
  }
  const t0 = Date.now();
  const proc = execFileAsync(binPath, args, {
    env, timeout: opts.timeoutMs || 600000, maxBuffer: 20 * 1024 * 1024, windowsHide: true,
  });
  let lastLine = '';
  const note = (chunk) => {
    const lines = String(chunk || '').split(/\r?\n/).map(s => s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').trim()).filter(Boolean);
    if (lines.length) lastLine = lines[lines.length - 1].slice(-80);
  };
  if (proc.child?.stderr) proc.child.stderr.on('data', note);
  if (proc.child?.stdout) proc.child.stdout.on('data', note);
  // 取消时立即终止 tela.exe，避免队列被已取消的渲染长期占用；同时回报实时进度。
  const isCancelled = () => { try { return Boolean(opts.isCancelled?.()); } catch { return true; } };
  const timer = setInterval(() => {
    if (isCancelled()) {
      try { proc.child?.kill(); } catch {}
    } else if (opts.onProgress) {
      const el = Math.round((Date.now() - t0) / 1000);
      opts.onProgress(`Tela 渲染中（${el}s）${lastLine ? ' · ' + lastLine : ''}`);
    }
  }, 3000);
  let stderr = '', stdout = '';
  try {
    ({ stderr, stdout } = await proc);
  } catch (e) {
    stderr = stderr || String(e?.stderr || '');
    stdout = stdout || String(e?.stdout || '');
    const detail = (stderr || stdout || '').trim()
      || String(e?.message || e).split(/\r?\n/).slice(-6).join('\n');
    throw new Error(`Tela 渲染失败（exit ${e?.code ?? '?'}）：${detail.slice(-1500)}`);
  } finally {
    clearInterval(timer);
  }
  if (!fs.existsSync(outAbs) || fs.statSync(outAbs).size < 1024) {
    throw new Error(`Tela 未生成视频文件：${String(stderr || stdout).slice(-500)}`);
  }
  return {
    path: relPath(outAbs, projectId), url: mediaUrl(relPath(outAbs, projectId)),
    engine: 'tela', size, frames, steps, vramBudget, checkpoint: path.basename(checkpoint),
    seconds: Math.round((Date.now() - t0) / 1000),
    bytes: fs.statSync(outAbs).size,
  };
}

/** Rasterize an SVG frame to PNG via headless Edge (cached alongside the SVG). */
export async function rasterizeSvg(absSvg) {
  const png = absSvg.replace(/\.svg$/i, '.png');
  if (fs.existsSync(png) && fs.statSync(png).size > 1000) return png;
  const candidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  const edge = candidates.find(p => fs.existsSync(p));
  if (!edge) return null;
  const url = 'file:///' + absSvg.replace(/\\/g, '/');
  await execFileAsync(edge, [
    '--headless', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
    `--screenshot=${png}`, '--window-size=1280,720', url,
  ], { timeout: 30000 });
  return fs.existsSync(png) ? png : null;
}

/** Assemble shot media with ffmpeg (normalized filter_complex concat, optional audio). */
/** Overlay exact dialogue TTS onto a rendered shot while keeping its ambient/music track. */
export async function mixAudioIntoVideo(videoAbs, audioAbs, opts = {}) {
  const cfg = getConfig();
  const ffmpeg = cfg.ffmpeg?.path || 'ffmpeg';
  if (!ffmpeg || !fs.existsSync(videoAbs) || !fs.existsSync(audioAbs)) return videoAbs;
  const duration = Math.max(0.5, Number(opts.duration || 5));
  const delay = Math.max(0, Number(opts.delayMs ?? 300));
  const out = videoAbs.replace(/\.([^.]+)$/, '') + '.voiced.mp4';
  const hasBg = hasAudioStream(videoAbs, ffmpeg);
  const filter = [
    `[1:a]adelay=${delay}|${delay},apad,atrim=0:${duration},volume=${opts.voiceVolume ?? 1.2}[vo]`,
    hasBg && !opts.replaceBg ? `[0:a]volume=${opts.bgVolume ?? 0.45}[bg];[bg][vo]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]`
      : `[vo]anull[aout]`,
  ].join(';');
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', videoAbs, '-i', audioAbs,
    '-filter_complex', filter, '-map', '0:v:0', '-map', '[aout]', '-c:v', 'copy', '-c:a', 'aac',
    '-ar', '48000', '-ac', '2', '-shortest', out];
  try {
    await execFileAsync(ffmpeg, args, { timeout: 120000, maxBuffer: 2 * 1024 * 1024 });
    fs.renameSync(out, videoAbs);
    return videoAbs;
  } catch (e) {
    try { if (fs.existsSync(out)) fs.unlinkSync(out); } catch {}
    throw new Error(`对白混音失败：${String(e.stderr || e.message).slice(-400)}`);
  }
}

function clipDuration(shot) {
  return Math.max(0.5, Math.min(60, Number(shot?.duration_sec || 3)));
}

/**
 * 把分镜的自由文本转场意图映射为可用的 xfade 转场；空值/“无”/“硬切”等返回 cut。
 * 原生支持：淡入淡出、溶解/叠化、黑场/白场、左右上下擦除、滑动、圆形展开/收起、像素化、径向。
 */
export function parseTransition(raw) {
  const text = String(raw || '').trim();
  if (!text) return { kind: 'cut', duration: 0, raw: text };
  const t = text.toLowerCase();
  // 单字「切」是 Agent 拆镜最常见的转场写法，必须识别为硬切，不能回退成淡化。
  if (/硬切|直切|跳切|切至|切到|直接切换|无转场|^切$|^cut$|^none$|^无$/.test(t)) return { kind: 'cut', duration: 0, raw: text };
  const rules = [
    [/黑场|黑屏|渐黑|fadeblack|dip[_\s-]?to[_\s-]?black|dip[_\s-]?black/, 'fadeblack'],
    [/白场|白屏|闪白|fadewhite/, 'fadewhite'],
    [/向右擦除|右擦|wipe[_\s-]?right/, 'wiperight'],
    [/向左擦除|左擦|wipe[_\s-]?left/, 'wipeleft'],
    [/向上擦除|上擦|wipe[_\s-]?up/, 'wipeup'],
    [/向下擦除|下擦|wipe[_\s-]?down/, 'wipedown'],
    [/向左滑动|左滑|slide[_\s-]?left/, 'slideleft'],
    [/向右滑动|右滑|slide[_\s-]?right/, 'slideright'],
    [/向上滑动|上滑|slide[_\s-]?up/, 'slideup'],
    [/向下滑动|下滑|slide[_\s-]?down/, 'slidedown'],
    [/圆形展开|圆开|circle[_\s-]?open/, 'circleopen'],
    [/圆形收起|圆闭|circle[_\s-]?close/, 'circleclose'],
    [/像素化|pixelize/, 'pixelize'],
    [/径向|radial/, 'radial'],
    [/左擦|wip.*left/, 'wipeleft'],
    [/右擦|wip.*right/, 'wiperight'],
    [/溶解|叠化|叠影|交叉淡化|淡化|淡入淡出|渐变|fade|dissolve/, 'fade'],
  ];
  for (const [re, kind] of rules) if (re.test(t)) return { kind, duration: 0, raw: text };
  // 非空但未识别（例如模型写的“推近”）：退化为最稳妥的淡化转场，并保留原文供界面核对。
  return { kind: 'fade', duration: 0, raw: text, fallback: true };
}

/**
 * 计算每个镜头的入点转场（第一个镜头始终为 cut）。
 * autoTransition: 对原本硬切、但上一镜/本镜连续性校验存在残留跳变的接缝，
 * 自动补一段短淡化（0.25s）掩盖接缝；已显式指定转场的镜头不受影响。
 */
export function transitionPlan(shots, opts = {}) {
  const list = Array.isArray(shots) ? shots : [];
  const defaultDur = Number(opts.transitionDuration ?? 0.4);
  const autoOn = opts.autoTransition !== false && opts.useTransitions !== false;
  const autoDur = Math.max(0.1, Math.min(0.4, Number(opts.autoTransitionDuration) || 0.25));
  return list.map((s, i) => {
    if (i === 0 || opts.useTransitions === false) return { kind: 'cut', duration: 0, raw: String(s?.transition || '') };
    const parsed = parseTransition(s?.transition);
    if (parsed.kind === 'cut') {
      const check = s?.extra?.continuity_check || s?.extra?.videoGen?.continuity_check || null;
      const seam = s?.extra?.continuity || null;
      const lowSmooth = check?.smoothness?.passed === false
        || (check?.smoothness_score != null && Number(check.smoothness_score) < 0.8);
      const weakBoundary = check?.status && check.status !== 'pass' && check.status !== 'skipped';
      const roughSeam = seam?.seam_mode === 'chain' && check?.head_similarity != null && Number(check.head_similarity) < 0.8;
      if (autoOn && (lowSmooth || weakBoundary || roughSeam)) {
        const prevDur = clipDuration(list[i - 1]);
        const curDur = clipDuration(s);
        const dur = Math.min(autoDur, prevDur / 2, curDur / 2);
        if (dur >= 0.1) {
          const plan = { kind: 'fade', duration: Number(dur.toFixed(3)), raw: parsed.raw, auto: true, reason: 'seam_smoothness' };
          return plan;
        }
      }
      return { ...parsed };
    }
    const prevDur = clipDuration(list[i - 1]);
    const curDur = clipDuration(s);
    const custom = Number(s?.setup?.transitionSec ?? s?.transition_sec ?? 0);
    let dur = custom > 0 ? custom : (defaultDur > 0 ? defaultDur : 0.4);
    dur = Math.max(0.1, Math.min(1.5, dur, prevDur / 2, curDur / 2));
    return { ...parsed, duration: Number(dur.toFixed(3)) };
  });
}

export async function ffmpegAssemble(studio, opts = {}) {
  const cfg = getConfig();
  const shots = opts.shots?.length ? opts.shots : (studio.shots || []);
  if (!shots.length) throw new Error('没有可合成的镜头');
  const projectId = studio.project?.id || opts.projectId || '';
  const outDir = ensureDir(path.join(mediaRootFor(projectId), 'exports'));
  const name = opts.name || `episode-${safeId(studio.project?.id)}-${Date.now()}`;
  const outAbs = path.join(outDir, `${name}.mp4`);
  const tmpAbs = path.join(outDir, `${name}.exporting.mp4`);
  const plans = transitionPlan(shots, opts);
  const totalSec = shots.reduce((sum, s, i) => sum + clipDuration(s) - (i > 0 && plans[i].kind !== 'cut' ? plans[i].duration : 0), 0);
  const [W, H] = resolveOutputSize(studio, opts);
  const notify = (percent, label) => emitProgress('film_progress', {
    projectId, taskId: opts.taskId || '', percent: Math.min(100, Math.max(0, Math.round(percent))), label,
  });
  notify(0, '正在导出成片');
  const inputs = [], filters = [], vLabels = [], aLabels = [];
  for (let i = 0; i < shots.length; i++) {
    const s = shots[i];
    const dur = Math.max(0.5, Math.min(60, Number(s.duration_sec || 3)));
    const raw = (s.extra?.video_path || s.extra?.videoGen?.slotPaths?.video || s.video_path || s.start_image || '')
      .replace(/^\/?api\/media\//, '');
    let abs = raw ? (safeMediaPath(raw, projectId) || safeMediaPath('media/' + raw, projectId)) : '';
    if (!abs && raw && path.isAbsolute(raw) && fs.existsSync(raw)) abs = raw;
    if (!abs && raw) console.warn(`[film] 镜头 ${s.number || i + 1} 媒体文件未找到：${raw}`);
    if (abs && /\.svg$/i.test(abs)) {
      try { abs = (await rasterizeSvg(abs)) || ''; } catch { abs = ''; }
    }
    const ext = (abs ? path.extname(abs).toLowerCase() : '');
    const isVideo = ['.mp4', '.mov', '.webm', '.mkv', '.avi'].includes(ext);
    const isImage = ['.png', '.jpg', '.jpeg', '.webp', '.bmp'].includes(ext);
    const withAudio = isVideo && hasAudioStream(abs, cfg.ffmpeg.path || 'ffmpeg');
    if (isImage) inputs.push('-loop', '1', '-framerate', '24', '-t', String(dur), '-i', abs);
    else if (isVideo) inputs.push('-t', String(dur), '-i', abs);
    else inputs.push('-f', 'lavfi', '-t', String(dur), '-i', 'color=c=0x111c2e:s=1280x720:r=24');
    const vLabel = `v${i}`, aLabel = `a${i}`;
    filters.push(
      `[${i}:v]scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,fps=24,format=yuv420p,trim=duration=${dur},tpad=stop_mode=clone:stop_duration=${dur},trim=duration=${dur},setpts=PTS-STARTPTS,settb=AVTB[${vLabel}]`
    );
    // 有音轨的视频保留原声（旁白/对白），无音轨镜头补静音，保证 concat 音画同步
    filters.push(withAudio
      ? `[${i}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,apad,atrim=duration=${dur},asetpts=PTS-STARTPTS[${aLabel}]`
      : `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=${dur},asetpts=PTS-STARTPTS[${aLabel}]`);
  }
  // 按镜头顺序拼接：硬切走 concat（不重叠）；带转场的相邻镜头走 xfade/acrossfade（音画同步重叠）。
  if (shots.length === 1) {
    filters.push(`[v0]null[outv]`);
    filters.push(`[a0]anull[outa]`);
  } else {
    let curV = '[v0]', curA = '[a0]', curDur = clipDuration(shots[0]);
    for (let i = 1; i < shots.length; i++) {
      const isLast = i === shots.length - 1;
      const p = plans[i];
      const curClip = clipDuration(shots[i]);
      const canCross = p.kind !== 'cut' && curDur > p.duration && curClip > p.duration;
      if (canCross) {
        const off = Math.max(0, Math.min(curDur - p.duration, curDur - p.duration));
        const vOut = isLast ? 'outv' : `fxv${i}`;
        const aOut = isLast ? 'outa' : `fxa${i}`;
        filters.push(`${curV}[v${i}]xfade=transition=${p.kind}:duration=${p.duration}:offset=${off.toFixed(3)}[${vOut}]`);
        filters.push(`${curA}[a${i}]acrossfade=d=${p.duration}:c1=tri:c2=tri[${aOut}]`);
        curV = `[${vOut}]`; curA = `[${aOut}]`;
        curDur = curDur + curClip - p.duration;
      } else {
        const vOut = isLast ? 'outv' : `cxv${i}`;
        const aOut = isLast ? 'outa' : `cxa${i}`;
        filters.push(`${curV}${curA}[v${i}][a${i}]concat=n=2:v=1:a=1[${vOut}][${aOut}]`);
        curV = `[${vOut}]`; curA = `[${aOut}]`;
        curDur += curClip;
      }
    }
  }
  const args = [
    '-y', ...inputs, '-filter_complex', filters.join(';'),
    '-map', '[outv]', '-map', '[outa]',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '24',
    '-c:a', 'aac', '-movflags', '+faststart',
    '-nostats', '-progress', 'pipe:1', tmpAbs,
  ];
  try {
    await runFfmpegWithProgress(cfg.ffmpeg.path || 'ffmpeg', args, {
      timeoutMs: opts.timeoutMs || 300000,
      totalSec: Math.max(1, totalSec),
      isCancelled: opts.isCancelled,
      notify,
    });
    fs.renameSync(tmpAbs, outAbs);
  } catch (e) {
    try { if (fs.existsSync(tmpAbs)) fs.unlinkSync(tmpAbs); } catch {}
    throw e.message === '已取消导出' ? e : new Error(`ffmpeg 合成失败：${String(e.stderr || e.message).slice(-600)}`);
  }
  return {
    path: relPath(outAbs, projectId), url: mediaUrl(relPath(outAbs, projectId)), shots: shots.length,
    transitions: plans.slice(1).filter(p => p.kind !== 'cut').map(p => ({ kind: p.kind, duration: p.duration })),
    auto_transitions: plans.slice(1).filter(p => p.auto).map(p => ({ duration: p.duration, reason: p.reason })),
    duration_sec: Number(totalSec.toFixed(3)),
  };
}

function resolveOutputSize(studio, opts = {}) {
  if (Number(opts.width) > 0 && Number(opts.height) > 0) return [opts.width, opts.height];
  const extra = studio.project?.extra || {};
  if (Number(studio.project?.width) > 0 && Number(studio.project?.height) > 0) {
    return [Number(studio.project.width), Number(studio.project.height)];
  }
  if (studio.project?.aspect === '9:16' || /9\s*[:：]\s*16/.test(String(studio.project?.aspect || ''))) return [720, 1280];
  const text = JSON.stringify({ topic: extra.topic || {}, notes: extra.notes || '' });
  if (/9\s*[:：]\s*16|竖屏/.test(text)) return [720, 1280];
  return [1280, 720];
}

const audioProbeCache = new Map();
function hasAudioStream(abs, ffmpegBin) {
  if (!abs || !fs.existsSync(abs)) return false;
  if (audioProbeCache.has(abs)) return audioProbeCache.get(abs);
  let found = false;
  try {
    execFileSync(ffmpegBin, ['-hide_banner', '-i', abs], { timeout: 8000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    const info = String((e.stderr || '') + (e.stdout || ''));
    found = /Stream #\d+:\d+[^:]*: Audio:/i.test(info);
  }
  audioProbeCache.set(abs, found);
  return found;
}

function runFfmpegWithProgress(bin, args, { timeoutMs, totalSec, isCancelled, notify }) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '', stdout = '', settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true; child.kill('SIGTERM');
      reject(new Error(`ffmpeg 合成超时（${Math.round(timeoutMs / 1000)}s）`));
    }, timeoutMs);
    const cancelTimer = setInterval(() => {
      if (isCancelled?.() && !settled) {
        settled = true; child.kill('SIGTERM');
        clearTimeout(timer); clearInterval(cancelTimer);
        reject(new Error('已取消导出'));
      }
    }, 400);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      const lines = stdout.split(/\r?\n/);
      stdout = lines.pop() || '';
      for (const line of lines) {
        const m = line.match(/^out_time=(?:(\d+):)?(\d{2}):(\d{2})\.(\d+)/);
        if (m) {
          const sec = (Number(m[1] || 0) * 3600) + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1e6;
          notify(Math.min(99, (sec / totalSec) * 100), `正在导出成片 ${Math.min(99, Math.round((sec / totalSec) * 100))}%`);
        }
      }
    });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk.toString('utf8')).slice(-8000); });
    child.on('error', (err) => {
      if (settled) return;
      settled = true; clearTimeout(timer); clearInterval(cancelTimer);
      reject(err);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true; clearTimeout(timer); clearInterval(cancelTimer);
      if (code === 0) { notify(100, '成片已导出'); resolve(); }
      else reject(new Error(stderr || `ffmpeg 退出码 ${code}`));
    });
  });
}
