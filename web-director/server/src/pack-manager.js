import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { WORKSPACE, parseJson, resolveMediaRoot } from './db.js';
import { loadStudio } from './actions.js';
import { emitProgress } from './events.js';

const PACK_ROOT = path.join(WORKSPACE, 'director-packs');
fs.mkdirSync(PACK_ROOT, { recursive: true });

function safeName(name) {
  return String(name || 'pack').replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 120) || 'pack';
}

function nextFreeName(base, ext, dir = PACK_ROOT) {
  let candidate = `${base}${ext}`, n = 2;
  while (fs.existsSync(path.join(dir, candidate))) candidate = `${base} (${n++})${ext}`;
  return candidate;
}

function scopeFromName(name, data = null) {
  const mEp = name.match(/^E(\d+)\.mmxpack\.zip$/i);
  if (mEp) return { type: 'episode', episodeNumber: Number(mEp[1]), scopeText: `第 ${Number(mEp[1])} 集 · 全部分镜` };
  const mShot = name.match(/^S(\d+)[-_](\d+)\.mmxpack\.zip$/i) || name.match(/^E(\d+)[-_]S(\d+)\.mmxpack\.zip$/i);
  if (mShot) {
    const ep = Number(mShot[1]), shot = Number(mShot[2]);
    return { type: 'shot', episodeNumber: ep, shotNumber: shot, scopeText: `第 ${ep} 集 · 镜 ${String(shot).padStart(2, '0')}` };
  }
  const epShots = Array.isArray(data?.shots) ? data.shots : [];
  const epNums = [...new Set(epShots.map(s => Number(s.episodeNumber || s.episode_number)).filter(Boolean))];
  if (epNums.length === 1) {
    const only = epShots[0];
    if (epShots.length === 1 && only?.code) {
      const m = String(only.code).match(/S(\d+)[-_](\d+)/i);
      if (m) return { type: 'shot', episodeNumber: Number(m[1]), shotNumber: Number(m[2]), scopeText: `第 ${Number(m[1])} 集 · 镜 ${String(Number(m[2])).padStart(2, '0')}` };
    }
    return { type: 'episode', episodeNumber: epNums[0], scopeText: `第 ${epNums[0]} 集 · 全部分镜` };
  }
  return { type: 'project', scopeText: '全项目 · 全部分镜' };
}

export function listPacks() {
  let files = [];
  try { files = fs.readdirSync(PACK_ROOT); } catch { return []; }
  return files
    .filter(f => /\.(json|md|zip)$/i.test(f) && !f.endsWith('.exporting.zip'))
    .map(f => {
      const fp = path.join(PACK_ROOT, f);
      const st = fs.statSync(fp);
      let summary = '', scope = scopeFromName(f), data = null;
      try {
        if (f.endsWith('.json')) {
          data = parseJson(fs.readFileSync(fp, 'utf8'), {});
          const c = data.counts || {};
          summary = `${c.episodes ?? data.episodes?.length ?? 0} 集 · ${c.shots ?? data.shots?.length ?? 0} 镜`;
          scope = scopeFromName(f, data);
        } else if (f.endsWith('.zip')) {
          const buf = fs.readFileSync(fp);
          const entry = readZipEntry(buf, 'index.json');
          if (entry) {
            data = parseJson(entry, {});
            const c = data.counts || {};
            summary = `${c.episodes ?? data.episodes?.length ?? 0} 集 · ${c.shots ?? data.shots?.length ?? 0} 镜${Array.isArray(data.missing) && data.missing.length ? ` · 缺 ${data.missing.length} 素材` : ''}`;
            scope = scopeFromName(f, data);
          } else summary = 'H3 导演包';
        } else summary = '说明文档';
      } catch { summary = '无法读取'; }
      return {
        name: f, size: st.size, mtime: st.mtimeMs,
        summary, scopeText: scope.scopeText, scope,
        url: `/api/packs/${encodeURIComponent(f)}/download`,
      };
    })
    .sort((a, b) => b.mtime - a.mtime);
}

export function findPack(name) {
  const base = path.basename(String(name || ''));
  if (!base || base !== name || !/\.(json|md|zip)$/i.test(base)) return null;
  const fp = path.join(PACK_ROOT, base);
  if (!fs.existsSync(fp)) return null;
  return { name: base, path: fp, size: fs.statSync(fp).size };
}

export function packPath(_projectId, name) {
  return findPack(name)?.path || null;
}

export function packPreview(name) {
  const p = findPack(name);
  if (!p) return null;
  try {
    if (p.name.endsWith('.zip')) return readZipEntry(fs.readFileSync(p.path), 'index.json') || null;
    return fs.readFileSync(p.path, 'utf8');
  } catch { return null; }
}

export function deletePack(name) {
  const p = findPack(name);
  if (!p) return false;
  fs.unlinkSync(p.path);
  return true;
}

/** H3 导演包：index.json + 每镜 H3 提示词 + 实际引用的素材文件，打包成 .mmxpack.zip。 */
export function exportPack(projectId, opts = {}) {
  const studio = loadStudio(projectId);
  if (!studio) throw new Error('项目不存在');
  const notify = (percent, label) => emitProgress('pack_progress', {
    projectId, taskId: opts.taskId || '', percent, label,
  });
  const allShots = studio.shots || [];
  const shotIds = Array.isArray(opts.shot_ids) ? opts.shot_ids.filter(Boolean) : [];
  const shotId = opts.shot_id || (shotIds.length === 1 ? shotIds[0] : '');
  const wanted = new Set([...shotIds, shotId].filter(Boolean));
  let shots = wanted.size ? allShots.filter(s => wanted.has(s.id)) : allShots;
  if (opts.episode_id) shots = shots.filter(s => s.episode_id === opts.episode_id);
  const epIds = new Set(shots.map(s => s.episode_id));
  const episodes = (studio.episodes || []).filter(e => epIds.has(e.id));
  const epNum = episodes.length === 1 ? episodes[0].number : null;
  const epShots = (studio.shots || []).filter(s => epIds.has(s.episode_id) || (episodes.length === 1 && s.episode_id === episodes[0].id));
  const usedAssets = new Set();
  for (const s of shots) {
    for (const id of [s.character_ids, s.prop_ids].flat()) if (id) usedAssets.add(id);
  }
  const assets = (studio.assets || []).filter(a => !usedAssets.size || usedAssets.has(a.id));
  const episodesPayload = episodes.map(e => ({
    id: e.id, number: e.number, title: e.title, summary: e.summary,
    extra: parseJson(e.extra, {}),
    shots: epShots.filter(s => s.episode_id === e.id).map(s => ({
      id: s.id, code: s.code, number: s.number, title: s.title,
      duration_sec: s.duration_sec, dialogue: s.dialogue,
      video_prompt: s.prompt_detail?.video_prompt || s.video_prompt || '',
      extra: s.extra,
    })),
  }));
  const shotsPayload = shots.map(s => {
    const ep = episodes.find(e => e.id === s.episode_id);
    const code = s.code || `E${String(ep?.number || 1).padStart(2, '0')}-S${String(s.number).padStart(2, '0')}`;
    const setup = parseJson(s.setup, {});
    const videoGen = setup.videoGen || {};
    const prompt = s.prompt_detail?.video_prompt || s.video_prompt || '';
    return {
      id: s.id, code, number: s.number, episode_id: s.episode_id,
      episodeNumber: ep?.number || 1, title: s.title, duration_sec: s.duration_sec,
      dialogue: s.dialogue, setup, videoGen,
      prompt, h3Prompt: prompt,
      media: {
        start_image: s.start_image || s.extra?.start_image || '',
        end_image: s.end_image || s.extra?.end_image || '',
        video_path: s.extra?.video_path || s.video_path || '',
        audio_path: s.extra?.audio_path || s.audio_path || '',
        referencePaths: Object.values(videoGen.slotPaths || {}).filter(Boolean),
      },
    };
  });
  const payload = {
    format: 'mmxpack-v1',
    generatedAt: new Date().toISOString(),
    project: studio.project,
    episodes: episodesPayload,
    outline_episodes: studio.outlineEpisodes || [],
    scenes: (studio.scenes || []).filter(sc => epIds.has(sc.episode_id)),
    assets,
    shots: shotsPayload,
    counts: { episodes: episodes.length, shots: shots.length, assets: assets.length },
    missing: [],
  };
  const baseName = (() => {
    if (shotId && shots.length === 1) {
      const s = shots[0];
      const ep = episodes.find(e => e.id === s.episode_id);
      const m = String(s.code || '').match(/S(\d+)[-_](\d+)/i);
      return m
        ? `S${Number(m[1])}-${String(Number(m[2])).padStart(2, '0')}`
        : `S${String(ep?.number || 1).padStart(2, '0')}-${String(s.number).padStart(2, '0')}`;
    }
    if (epNum !== null && !shotId) return `E${String(epNum).padStart(2, '0')}`;
    return safeName(studio.project.name || 'director-pack');
  })();
  // 兼容旧版 JSON 导出（工具脚本依赖默认 .json 与 format=director-pack-v1）
  if (opts.format === 'json') {
    const jsonPayload = { format: 'director-pack-v1', generatedAt: payload.generatedAt, project: studio.project, episodes: episodesPayload, outline_episodes: payload.outline_episodes, scenes: payload.scenes, assets, shots: shotsPayload, counts: payload.counts };
    const fileName = nextFreeName(`director-pack-${Date.now()}${epNum !== null ? `-ep${epNum}` : ''}`, '.json');
    fs.writeFileSync(path.join(PACK_ROOT, fileName), JSON.stringify(jsonPayload, null, 2), 'utf8');
    const scope = scopeFromName(fileName, jsonPayload);
    return { name: fileName, fileName, size: fs.statSync(path.join(PACK_ROOT, fileName)).size, mtime: Date.now(), summary: `${episodes.length} 集 · ${shots.length} 镜`, scopeText: scope.scopeText, shotCount: shots.length, missing: [], url: `/api/packs/${encodeURIComponent(fileName)}/download` };
  }

  const entries = [];
  const seen = new Set();
  const addMedia = (p, folder = 'media') => {
    const raw = String(p || '').replace(/^\/?api\/media\//, '').replace(/^\/?media\//, '');
    if (!raw || seen.has(raw)) return;
    seen.add(raw);
    const roots = [path.join(resolveMediaRoot(projectId), 'media'), WORKSPACE];
    let abs = '';
    for (const root of roots) {
      const c = path.resolve(root, raw);
      if (c.startsWith(WORKSPACE) && fs.existsSync(c) && fs.statSync(c).isFile()) { abs = c; break; }
    }
    if (abs) {
      const zipName = `${folder}/${path.basename(abs)}`;
      entries.push({ name: zipName, data: fs.readFileSync(abs) });
    } else payload.missing.push(raw);
  };
  notify(5, '正在收集镜头与提示词');
  const total = shotsPayload.length + assets.length + 1;
  let done = 0;
  for (const s of shotsPayload) {
    addMedia(s.media.start_image, 'shots');
    addMedia(s.media.end_image, 'shots');
    addMedia(s.media.video_path, 'shots');
    addMedia(s.media.audio_path, 'shots');
    for (const p of s.media.referencePaths) addMedia(p, 'shots');
    entries.push({ name: `shots/${s.code}.h3.txt`, data: s.h3Prompt || `镜头 ${s.code} 暂无提示词` });
    if (++done % 4 === 0) notify(5 + Math.round((done / total) * 70), `正在打包镜头 ${done}/${shotsPayload.length}`);
  }
  for (const a of assets) {
    addMedia(a.extra?.image_path || a.data?.image_path || '', 'assets');
    addMedia(a.extra?.audio_path || a.data?.audio_path || '', 'assets');
    if (++done % 4 === 0) notify(5 + Math.round((done / total) * 70), '正在收集资产素材');
  }
  notify(82, '正在写入 H3 导演包');
  entries.unshift({ name: 'index.json', data: JSON.stringify(payload, null, 2) });
  const zipData = makeZip(entries);
  const fileName = nextFreeName(baseName, '.mmxpack.zip');
  const tmp = path.join(PACK_ROOT, `${fileName}.exporting.zip`);
  fs.writeFileSync(tmp, zipData);
  fs.renameSync(tmp, path.join(PACK_ROOT, fileName));
  notify(100, '导演包已导出');
  const scope = scopeFromName(fileName, payload);
  return {
    name: fileName, fileName, size: zipData.length, mtime: Date.now(),
    summary: `${episodes.length} 集 · ${shots.length} 镜${payload.missing.length ? ` · 缺 ${payload.missing.length} 素材` : ''}`,
    scopeText: scope.scopeText, scope, shotCount: shots.length, missing: payload.missing,
    url: `/api/packs/${encodeURIComponent(fileName)}/download`,
  };
}

// ---- Minimal ZIP writer/reader (no external dependencies) ----
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function makeZip(entries) {
  const local = [], central = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const raw = Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data ?? ''), 'utf8');
    const def = zlib.deflateRawSync(raw, { level: 6 });
    const useDeflate = def.length < raw.length;
    const body = useDeflate ? def : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(method, 8); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    local.push(lh, nameBuf, body);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt32LE(offset, 42);
    central.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + body.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, eocd]);
}
function readZipEntry(zip, target) {
  let off = 0;
  while (off + 30 <= zip.length && zip.readUInt32LE(off) === 0x04034b50) {
    const method = zip.readUInt16LE(off + 8);
    const size = zip.readUInt32LE(off + 18);
    const nlen = zip.readUInt16LE(off + 26);
    const elen = zip.readUInt16LE(off + 28);
    const name = zip.subarray(off + 30, off + 30 + nlen).toString('utf8');
    const start = off + 30 + nlen + elen;
    if (name === target) {
      const body = zip.subarray(start, start + size);
      return method === 8 ? zlib.inflateRawSync(body).toString('utf8') : body.toString('utf8');
    }
    off = start + size;
  }
  return null;
}
