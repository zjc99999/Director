import Fastify from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WORKSPACE, DB_PATH, TABLES, db, all, get, run, parseJson, now, uid, pickFields, updateRow, safeMediaPath, resolveMediaRoot, mediaRoots, tableStats } from './db.js';
import * as act from './actions.js';
import * as agent from './agent.js';
import { getConfig, saveConfig, publicConfig } from './config.js';
import * as queue from './queue.js';
import * as batchRunner from './batch-runner.js';
import { probeMediaCapabilities, comfyGenerateImage, extractVideoFrame } from './media.js';
import * as ps from './platform-settings.js';
import * as pm from './project-manager.js';
import * as am from './asset-manager.js';
import * as bm from './board-manager.js';
import * as kp from './pack-manager.js';
import { LLM_PRESETS, presetsForSection } from '../../web/src/common/providerPresets.js';
import { browseDirectories, createDirectory, openInExplorer } from './system.js';
import { extractScriptText, scriptStats } from './script-text.js';
import * as kf from './keyframes.js';
import * as continuity from './continuity.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, '../../web');
const DIST = path.join(WEB_ROOT, 'dist');
const PORT = Number(process.env.DIRECTOR_WEB_PORT || 3000);
const HOST = process.env.DIRECTOR_BIND || '127.0.0.1';

const app = Fastify({ logger: { level: 'warn' } });
await app.register(cors, { origin: true });

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.flac': 'audio/flac',
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8', '.srt': 'text/plain; charset=utf-8',
};

// ---- SSE clients ----
import { progressBus } from './events.js';
const sseClients = new Set();
for (const channel of ['film_progress', 'pack_progress']) {
  progressBus.on(channel, (payload) => {
    const data = `event: ${channel}\ndata: ${JSON.stringify({ ...payload, at: now() })}\n\n`;
    for (const res of sseClients) {
      try { res.write(data); } catch { sseClients.delete(res); }
    }
  });
}
let lastTaskSignature = '';
function taskSignature() {
  const rows = all('SELECT id, status, detail, finished_at FROM dm_tasks ORDER BY created_at DESC LIMIT 50');
  return JSON.stringify(rows);
}
setInterval(() => {
  if (!sseClients.size) { lastTaskSignature = taskSignature(); return; }
  const sig = taskSignature();
  if (sig === lastTaskSignature) return;
  lastTaskSignature = sig;
  const payload = `event: tasks\ndata: ${JSON.stringify({ tasks: all('SELECT * FROM dm_tasks ORDER BY created_at DESC LIMIT 100'), at: now() })}\n\n`;
  for (const res of sseClients) {
    try { res.write(payload); } catch { sseClients.delete(res); }
  }
}, 1500);

function bad(reply, msg, code = 400) { return reply.code(code).send({ error: msg }); }

// ---- Health & meta ----
app.get('/api/health', async () => ({
  ok: true,
  app: 'Director Web GUI',
  version: '0.1.0',
  workspace: WORKSPACE,
  db: DB_PATH,
  tables: TABLES.size,
  stats: tableStats(),
  provider: getConfig().engine === 'openai-compatible' ? `openai-compatible:${getConfig().llm.model}` : 'local-template',
}));

app.get('/api/actions', async () => ({
  implemented: [
    'loadStudio', 'listProjects', 'createProject', 'updateProject', 'listAssets', 'upsertAsset',
    'listShots', 'upsertShots', 'listTasks', 'listAgentSessions', 'chatAgent', 'applyProposal',
  ],
  totalDecodedIdentifiers: 293,
  note: 'POST /api/actions/:name dispatches implemented actions; generation actions arrive in stage 3.',
}));

// ---- Projects (lifecycle / settings / package) ----
app.get('/api/projects', async () => pm.listProjects());

app.post('/api/projects', async (req, reply) => {
  try { return reply.code(201).send(pm.createProject(req.body || {})); }
  catch (e) { return bad(reply, e.message, e.status || 400); }
});

app.post('/api/projects/import', async (req, reply) => {
  try { return reply.code(201).send(pm.importProjectPackage(req.body)); }
  catch (e) { return bad(reply, e.message, e.status || 400); }
});

app.get('/api/projects/:id', async (req, reply) => {
  const studio = act.loadStudio(req.params.id);
  if (!studio) return bad(reply, 'project not found', 404);
  return studio;
});

app.patch('/api/projects/:id', async (req, reply) => {
  const updated = pm.updateProject(req.params.id, req.body || {});
  if (!updated) return bad(reply, 'project not found', 404);
  return updated;
});

app.post('/api/projects/:id/workspace', async (req, reply) => {
  try {
    const dir = pm.validateWorkspaceDir(req.body?.workspace_dir);
    if (!dir) return bad(reply, '请选择工作空间目录');
    pm.ensureWorkspaceDirs(dir);
    const updated = pm.updateProject(req.params.id, { extra: { workspace_dir: dir } });
    if (!updated) return bad(reply, 'project not found', 404);
    return updated;
  } catch (e) { return bad(reply, e.message || '设置工作空间目录失败', e.status || 400); }
});

app.post('/api/projects/:id/duplicate', async (req, reply) => {
  const copy = pm.cloneProjectData(req.params.id);
  if (!copy) return bad(reply, 'project not found', 404);
  return reply.code(201).send(copy);
});

app.get('/api/projects/:id/export', async (req, reply) => {
  const pkg = pm.exportProjectPackage(req.params.id);
  if (!pkg) return bad(reply, 'project not found', 404);
  reply.header('Content-Disposition', `attachment; filename="${encodeURIComponent(pkg.manifest.projectName || 'project')}.dmproj.json"`);
  return pkg;
});

app.post('/api/projects/:id/cut/export', async (req, reply) => {
  const b = req.body || {};
  const ids = Array.isArray(b.shot_ids) ? b.shot_ids : [];
  const shotIds = ids.length ? ids : (b.shot_id ? [b.shot_id] : []);
  return reply.code(201).send(queue.enqueueTask({
    kind: 'episode_export', project_id: req.params.id, episode_id: b.episode_id || '',
    params: {
      shot_ids: shotIds, name: b.name || '',
      use_transitions: b.use_transitions !== false,
      transition_duration: b.transition_duration,
    },
  }));
});
app.get('/api/projects/:id/films', async (req) => all(
  "SELECT id, status, detail, error, params_json, created_at, finished_at FROM dm_tasks WHERE project_id=? AND kind='episode_export' ORDER BY created_at DESC",
  [req.params.id],
).map(r => {
  const m = String(r.detail || '').match(/((?:media|exports)\/[^\s:]+?\.(?:mp4|html))/i);
  const rel = m ? m[1] : '';
  const file = rel ? (safeMediaPath(rel, req.params.id) || safeMediaPath('media/' + rel, req.params.id)) : null;
  return {
    ...r,
    params: parseJson(r.params_json, {}),
    url: file ? '/api/media/' + rel.replace(/^media\//, '') : '',
    file_exists: !!file,
    file_size: file ? fs.statSync(file).size : 0,
    file_name: file ? path.basename(file) : '',
  };
}));
app.delete('/api/projects/:id/films/:taskId', async (req, reply) => {
  const row = get("SELECT id, detail FROM dm_tasks WHERE id=? AND project_id=? AND kind='episode_export'", [req.params.taskId, req.params.id]);
  if (!row) return bad(reply, 'export record not found', 404);
  const m = String(row.detail || '').match(/((?:media|exports)\/[^\s:]+?\.(?:mp4|html))/i);
  const rel = m ? m[1] : '';
  const file = rel ? (safeMediaPath(rel, req.params.id) || safeMediaPath('media/' + rel, req.params.id)) : null;
  if (file && /(^|[\\/])exports[\\/]/.test(file) && path.basename(file) === path.basename(rel)) {
    try { fs.unlinkSync(file); } catch {}
  }
  run('DELETE FROM dm_tasks WHERE id=?', [row.id]);
  return { ok: true, id: row.id };
});
app.post('/api/projects/:id/cut/confirm', async (req, reply) => {
  const status = (req.body || {}).status || 'confirmed';
  return pm.setStageStatus(req.params.id, 'cut', { status, manual: true }) || bad(reply, 'project not found', 404);
});

app.post('/api/projects/:id/pack/confirm', async (req, reply) => {
  const status = (req.body || {}).status || 'confirmed';
  return pm.setStageStatus(req.params.id, 'pack', { status, manual: true }) || bad(reply, 'project not found', 404);
});
app.get('/api/projects/:id/packs', async (req) => kp.listPacks(req.params.id));
app.post('/api/projects/:id/packs/export', async (req, reply) => {
  const b = req.body || {};
  const item = kp.exportPack(req.params.id, {
    episode_id: b.episode_id || '', shot_id: b.shot_id || '',
    shot_ids: Array.isArray(b.shot_ids) ? b.shot_ids : [],
    format: b.format || '', taskId: b.taskId || '',
  });
  if (!item) return bad(reply, 'project not found', 404);
  return reply.code(201).send(item);
});
app.get('/api/projects/:id/packs/:name/download', async (req, reply) => {
  const file = kp.packPath(req.params.id, req.params.name);
  if (!file) return bad(reply, 'pack not found', 404);
  reply.header('Content-Disposition', `attachment; filename="${encodeURIComponent(path.basename(file))}"`);
  return reply.type(MIME[path.extname(file)] || 'application/octet-stream').send(fs.createReadStream(file));
});
app.get('/api/projects/:id/packs/:name/preview', async (req, reply) => {
  const text = kp.packPreview(req.params.name);
  if (text === null) return bad(reply, 'pack not found', 404);
  return { text };
});
app.delete('/api/projects/:id/packs/:name', async (req, reply) => {
  return kp.deletePack(req.params.name) ? { ok: true } : bad(reply, 'pack not found', 404);
});
app.get('/api/packs/:name/download', async (req, reply) => {
  const file = kp.packPath('', req.params.name);
  if (!file) return bad(reply, 'pack not found', 404);
  reply.header('Content-Disposition', `attachment; filename="${encodeURIComponent(path.basename(file))}"`);
  return reply.type(MIME[path.extname(file)] || 'application/octet-stream').send(fs.createReadStream(file));
});
app.get('/api/packs/:name/preview', async (req, reply) => {
  const text = kp.packPreview(req.params.name);
  return text === null ? bad(reply, 'pack not found', 404) : { text };
});

app.get('/api/projects/:id/cover-history', async (req, reply) => pm.listCoverHistory(req.params.id));
app.post('/api/projects/:id/cover-history/:hid/restore', async (req, reply) => {
  const p = pm.restoreCover(req.params.id, req.params.hid);
  if (!p) return bad(reply, 'cover history not found', 404);
  return p;
});

app.put('/api/projects/:id/episodes/reconcile', async (req, reply) => {
  if (!get('SELECT id FROM dm_projects WHERE id=?', [req.params.id])) return bad(reply, 'project not found', 404);
  return pm.reconcileEpisodeCount(req.params.id, req.body?.episode_count);
});

app.put('/api/projects/:id/topic', async (req, reply) => {
  const p = pm.saveTopic(req.params.id, req.body || {});
  if (!p) return bad(reply, 'project not found', 404);
  return p;
});

app.put('/api/projects/:id/outline', async (req, reply) => {
  const p = pm.saveOutline(req.params.id, req.body || {});
  if (!p) return bad(reply, 'project not found', 404);
  return p;
});

app.post('/api/projects/:id/script/confirm', async (req, reply) => {
  const p = pm.confirmScript(req.params.id);
  if (!p) return bad(reply, 'project not found', 404);
  return p;
});

app.post('/api/projects/:id/stage-status', async (req, reply) => {
  const { stage, status = 'confirmed', manual = true, episode_id = '' } = req.body || {};
  try {
    const p = pm.setStageStatus(req.params.id, stage, { status, manual, episodeId: episode_id });
    if (!p) return bad(reply, 'project not found', 404);
    return p;
  } catch (e) { return bad(reply, e.message, e.status || 400); }
});

app.delete('/api/projects/:id', async (req, reply) => {
  const id = req.params.id;
  if (!get('SELECT id FROM dm_projects WHERE id=?', [id])) return bad(reply, 'project not found', 404);
  const tx = db.exec('BEGIN');
  try {
    for (const t of TABLES) {
      if (t === 'dm_projects') continue;
      const cols = db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
      if (cols.includes('project_id')) run(`DELETE FROM ${t} WHERE project_id=?`, [id]);
      if (cols.includes('episode_id')) run(`DELETE FROM ${t} WHERE episode_id IN (SELECT id FROM dm_episodes WHERE project_id=?)`, [id]);
      if (cols.includes('asset_id')) run(`DELETE FROM ${t} WHERE asset_id IN (SELECT id FROM dm_assets WHERE project_id=?)`, [id]);
      if (cols.includes('shot_id')) run(`DELETE FROM ${t} WHERE shot_id IN (SELECT id FROM dm_shots WHERE episode_id IN (SELECT id FROM dm_episodes WHERE project_id=?))`, [id]);
    }
    run('DELETE FROM dm_projects WHERE id=?', [id]);
    db.exec('COMMIT');
    return { deleted: id };
  } catch (e) {
    db.exec('ROLLBACK');
    return bad(reply, e.message, 500);
  }
});

// ---- Documents (topic / outline / meta) ----
for (const [route, table] of [['topic', 'dm_project_topic'], ['outline', 'dm_project_outline'], ['meta', 'dm_project_meta']]) {
  app.put(`/api/${route}/:projectId`, async (req, reply) => {
    const body = req.body || {};
    const data = body.data !== undefined ? body.data : body;
    return act.upsertJsonDoc(table, req.params.projectId, data);
  });
}

app.put('/api/outline-episodes/:projectId', async (req, reply) => {
  const { episode_number, ...rest } = req.body || {};
  const n = Number(episode_number);
  if (!n) return bad(reply, 'episode_number required');
  const t = now();
  const payload = JSON.stringify(rest.data || {});
  const existing = get('SELECT * FROM dm_project_outline_episodes WHERE project_id=? AND episode_number=?', [req.params.projectId, n]);
  if (existing) {
    run('UPDATE dm_project_outline_episodes SET title=?, synopsis=?, logline=?, data=?, updated_at=? WHERE project_id=? AND episode_number=?',
      [rest.title ?? existing.title, rest.synopsis ?? existing.synopsis, rest.logline ?? existing.logline, payload, t, req.params.projectId, n]);
  } else {
    run('INSERT INTO dm_project_outline_episodes (project_id, episode_number, title, synopsis, logline, data, updated_at) VALUES (?,?,?,?,?,?,?)',
      [req.params.projectId, n, rest.title || '', rest.synopsis || '', rest.logline || '', payload, t]);
  }
  return get('SELECT * FROM dm_project_outline_episodes WHERE project_id=? AND episode_number=?', [req.params.projectId, n]);
});
app.delete('/api/outline-episodes/:projectId/:number', async (req) => {
  const n = Number(req.params.number);
  run('DELETE FROM dm_project_outline_episodes WHERE project_id=? AND episode_number=?', [req.params.projectId, n]);
  return { ok: true };
});

// ---- Episodes / Scenes / Assets / Shots ----
app.get('/api/projects/:id/episodes', async (req) => all('SELECT * FROM dm_episodes WHERE project_id=? ORDER BY number', [req.params.id]));
app.put('/api/episodes/:id', async (req) => {
  const b = req.body || {};
  if (get('SELECT id FROM dm_episodes WHERE id=?', [req.params.id])) {
    return updateRow('dm_episodes', req.params.id, pickFields('dm_episodes', b), { updated_at: now() });
  }
  const t = now();
  const row = { id: req.params.id, project_id: b.project_id, number: Number(b.number) || 1, title: b.title || '',
    logline: '', synopsis: '', script_confirmed: 0, created_at: t, updated_at: t, script_source: '', ...pickFields('dm_episodes', b) };
  const keys = Object.keys(row);
  run(`INSERT INTO dm_episodes (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`, keys.map(k => row[k]));
  return get('SELECT * FROM dm_episodes WHERE id=?', [row.id]);
});

app.delete('/api/episodes/:id', async (req) => pm.deleteEpisodeCascade(req.params.id) || bad(reply, 'episode not found', 404));

app.get('/api/projects/:id/scenes', async (req) => all('SELECT * FROM dm_scenes WHERE episode_id IN (SELECT id FROM dm_episodes WHERE project_id=?) ORDER BY number', [req.params.id]));
app.put('/api/scenes/:id', async (req) => act.upsertScene({ ...(req.body || {}), id: req.params.id }));
app.post('/api/scenes', async (req, reply) => reply.code(201).send(act.upsertScene(req.body || {})));
app.delete('/api/scenes/:id', async (req) => pm.deleteSceneCascade(req.params.id));

app.get('/api/projects/:id/assets', async (req) => am.listAssets(req.params.id, req.query.type || ''));
app.put('/api/assets/:id', async (req) => am.saveAsset({ ...(req.body || {}), id: req.params.id }) || bad(reply, 'asset not found', 404));
app.post('/api/assets', async (req, reply) => reply.code(201).send(am.saveAsset(req.body || {})));
app.delete('/api/assets/:id', async (req) => am.deleteAsset(req.params.id) ? { deleted: req.params.id } : bad(reply, 'asset not found', 404));
app.get('/api/assets/:id', async (req) => am.getAsset(req.params.id) || bad(reply, 'asset not found', 404));
app.post('/api/projects/:id/assets/lock', async (req, reply) => am.setLock(req.params.id, { ...(req.body || {}), locked: true }));
app.post('/api/projects/:id/assets/unlock', async (req, reply) => am.setLock(req.params.id, { ...(req.body || {}), locked: false }));
app.post('/api/assets/:id/duplicate', async (req, reply) => am.duplicateAsset(req.params.id) || bad(reply, 'asset not found', 404));
app.post('/api/assets/:id/generate-image', async (req, reply) => {
  const a = am.getAsset(req.params.id);
  if (!a) return bad(reply, 'asset not found', 404);
  if (a.locked) return bad(reply, '已锁定，请先解锁再重新生成');
  const prompt = String((req.body || {}).prompt || a.image_prompt || a.attrs?.activeImagePrompt || a.description || a.name).trim();
  if (!prompt) return bad(reply, '请先填写出图提示词');
  try {
    const res = await comfyGenerateImage(prompt, { projectId: a.project_id, size: (req.body || {}).size || 'landscape' });
    const raw = typeof res === 'string' ? res : (res?.path || res?.url || '');
    if (!raw) return bad(reply, '图片服务未返回文件路径', 502);
    const clean = String(raw).replace(/\\/g, '/').replace(/^\/?(api\/media\/|media\/)/, '');
    const asset = am.saveAsset({ id: a.id, image_path: `media/${clean}`, image_prompt: prompt });
    return { asset, url: am.mediaUrl(asset.image_path) };
  } catch (e) { return bad(reply, e.message || '生成参考图失败', 502); }
});
app.post('/api/assets/:id/bind-voice', async (req, reply) => {
  const a = am.getAsset(req.params.id);
  if (!a) return bad(reply, 'asset not found', 404);
  if (a.locked) return bad(reply, '已锁定，请先解锁再更换音色');
  const audio = am.getAsset(req.body?.audioId);
  if (!audio || audio.type !== 'audio') return bad(reply, '音频资产不存在', 404);
  const path = audio.attrs?.voicePath || audio.extra?.voicePath || audio.image_path;
  if (!path) return bad(reply, '该音频还没有可用文件');
  const common = {
    voicePath: path,
    voiceNotes: audio.attrs?.voiceNotes || audio.extra?.voiceNotes || '',
    voicePrompt: audio.attrs?.voicePrompt || audio.image_prompt || '',
  };
  const updated = am.saveAsset({ id: a.id, attrs: { ...common, voiceName: audio.name, voiceOf: audio.id },
    extra: { ...(a.extra || {}), ...common, voiceName: audio.name, voiceOf: audio.id } });
  for (const row of all('SELECT * FROM dm_assets WHERE project_id=? AND type=?', [a.project_id, 'audio'])) {
    const e = parseJson(row.extra);
    if (e?.voiceOf === a.id && row.id !== audio.id) am.saveAsset({ id: row.id, extra: { ...e, voiceOf: '' } });
  }
  return { asset: updated, audio };
});
app.post('/api/assets/:id/generate-audio', async (req, reply) => {
  const a = am.getAsset(req.params.id);
  if (!a) return bad(reply, 'asset not found', 404);
  if (a.locked) return bad(reply, '已锁定，请先解锁再重新生成');
  const body = req.body || {};
  // 对齐原版 AudioGenDialog：正向提示词 = 朗读文本(text)，instruct = 音色设计说明(voiceNotes)
  const text = String(body.prompt ?? body.text ?? body.voicePrompt ?? a.attrs?.voicePrompt ?? a.extra?.voicePrompt ?? a.description ?? a.name ?? '').trim();
  if (!text) return bad(reply, '请先填写朗读文本 / 正向提示词');
  const choices = ps.listAudioChoices().choices;
  const choiceId = String(body.audioProviderId || body.choiceId || '').trim();
  if (choiceId && !choices.some(c => c.id === choiceId)) return bad(reply, '音频服务不可用，请先在设置→音频服务中配置工作流', 400);
  const wv = body.workflowValues && typeof body.workflowValues === 'object' ? body.workflowValues : {};
  const instruct = String(body.instruct ?? wv.instruct ?? a.attrs?.voiceNotes ?? a.extra?.voiceNotes ?? '').trim();
  const task = queue.enqueueTask({
    kind: 'asset_audio', project_id: a.project_id, asset_id: a.id,
    params: {
      text, voicePrompt: text, instruct,
      workflowValues: wv,
      audioProviderId: choiceId,
      refAudio: String(body.refAudio || a.attrs?.ref_audio || a.extra?.ref_audio || '').trim(),
      refText: String(body.refText || a.attrs?.ref_text || a.extra?.ref_text || '').trim(),
      name: String(body.name || '').trim(),
      characterId: body.characterId || (a.type === 'character' ? a.id : ''),
      jobId: body.jobId || '',
    },
  });
  return reply.code(201).send({ queued: 1, tasks: [task] });
});
app.post('/api/projects/:id/assets/generate-all-images', async (req, reply) => {
  const body = req.body || {};
  const wanted = Array.isArray(body.assetIds) ? body.assetIds.filter(Boolean) : [];
  const candidates = am.listAssets(req.params.id, body.type || '');
  const pool = wanted.length ? candidates.filter(a => wanted.includes(a.id)) : candidates;
  const runnable = pool.filter(a => !a.locked && (a.image_prompt || a.description || a.name));
  const skipped = pool.length - runnable.length;
  if (!runnable.length) return bad(reply, '没有可出图（未锁定）的资产');
  const tasks = runnable.map(a => queue.enqueueTask({
    kind: 'asset_image', project_id: req.params.id, asset_id: a.id,
    params: body.size ? { size: body.size } : {},
  }));
  return reply.code(201).send({ queued: tasks.length, skipped, tasks });
});
app.get('/api/assets/:id/image-history', async (req) => am.imageHistory(req.params.id));
app.get('/api/assets/:id/profile-history', async (req) => am.profileHistory(req.params.id));
app.post('/api/assets/:id/image-history/:hid/restore', async (req, reply) => am.restoreImageHistory(req.params.id, req.params.hid) || bad(reply, 'history not found', 404));

app.get('/api/projects/:id/shots', async (req) => bm.listShots(req.params.id, req.query.episode_id || ''));
app.get('/api/projects/:id/episodes/:eid/shots', async (req) => bm.listShots(req.params.id, req.params.eid));
app.put('/api/shots/:id', async (req) => bm.saveShot({ ...(req.body || {}), id: req.params.id }));
app.post('/api/shots', async (req, reply) => reply.code(201).send(bm.saveShot(req.body || {})));
app.post('/api/shots/:id/extract-frame', async (req, reply) => {
  const shot = get('SELECT s.id, s.extra, e.project_id FROM dm_shots s JOIN dm_episodes e ON e.id=s.episode_id WHERE s.id=?', [req.params.id]);
  if (!shot) return bad(reply, 'shot not found', 404);
  const extra = parseJson(shot.extra, {});
  const rawRef = String(extra.video_path || extra.videoGen?.slotPaths?.video || '').replace(/^\/?api\/media\//, '');
  if (!rawRef) return bad(reply, '该镜头还没有成片视频，无法抽取画面帧', 400);
  const stripped = rawRef.replace(/^\/?media\//, '');
  const videoAbs = safeMediaPath(rawRef, shot.project_id) || safeMediaPath('media/' + stripped, shot.project_id);
  if (!videoAbs) return bad(reply, '镜头成片文件不存在，无法抽取画面帧', 400);
  const which = (req.body || {}).which === 'first' ? 'first' : 'last';
  try {
    const rel = await extractVideoFrame(videoAbs, { which, projectId: shot.project_id, shotId: shot.id });
    if (!rel) return bad(reply, '抽取画面帧失败，请检查 ffmpeg 是否可用', 500);
    if (which === 'first') { extra.head_frame = rel; extra.head_frame_at = Date.now(); }
    else { extra.tail_frame = rel; extra.tail_frame_video = extra.video_path || rawRef; extra.tail_frame_at = Date.now(); }
    run('UPDATE dm_shots SET extra=? WHERE id=?', [JSON.stringify(extra), shot.id]);
    return { ok: true, which, path: rel, url: '/api/media/' + rel, extra };
  } catch (e) {
    return bad(reply, String(e.message || e).slice(0, 240), 500);
  }
});
// ---- P2：连续镜头边界关键帧、一致性校验与人工处理 ----
app.get('/api/projects/:id/keyframes', async (req, reply) => {
  const studio = act.loadStudio(req.params.id);
  if (!studio) return bad(reply, 'project not found', 404);
  const boundaries = kf.summarizeBoundaries(studio, req.query?.episode_id || '', req.params.id);
  return {
    boundaries, count: boundaries.length, ready: boundaries.filter(b => b.ready).length,
    defaults: { threshold: kf.DEFAULT_CONSISTENCY_THRESHOLD, retries: kf.DEFAULT_CONSISTENCY_RETRIES, continuity: continuity.getProjectContinuityConfig(req.params.id) },
  };
});
app.post('/api/projects/:id/keyframes/generate', async (req, reply) => {
  const studio = act.loadStudio(req.params.id);
  if (!studio) return bad(reply, 'project not found', 404);
  const b = req.body || {};
  const episodeId = b.episode_id || '';
  const force = Boolean(b.force);
  let preview = kf.summarizeBoundaries(studio, episodeId, req.params.id);
  const boundaryIds = Array.isArray(b.boundary_ids) ? b.boundary_ids.filter(Boolean) : [];
  const prevId = String(b.prev_shot_id || '').trim();
  const nextId = String(b.next_shot_id || '').trim();
  if (boundaryIds.length) preview = preview.filter(x => boundaryIds.includes(x.id));
  else if (prevId && nextId) preview = preview.filter(x => x.prev_shot_id === prevId && x.next_shot_id === nextId);
  if (!preview.length) return bad(reply, '当前分集没有匹配的连续镜头边界', 400);
  const queued = [];
  const skipped = [];
  for (const boundary of preview) {
    if (boundary.ready && !force) { skipped.push(boundary.id); continue; }
    const nextShot = studio.shots.find(s => s.id === boundary.next_shot_id);
    queued.push(queue.enqueueTask({
      kind: 'keyframe_generate', project_id: req.params.id,
      episode_id: nextShot?.episode_id || episodeId || '', shot_id: boundary.next_shot_id,
      params: { prev_shot_id: boundary.prev_shot_id, next_shot_id: boundary.next_shot_id, force },
    }));
  }
  return reply.code(201).send({
    ok: true, queued: queued.length, skipped: skipped.length, task_ids: queued.map(t => t.id),
    skipped_boundaries: skipped,
    boundaries: preview.map(x => ({ ...x, status: x.ready && !force ? 'ready' : 'queued' })),
  });
});
app.post('/api/projects/:id/keyframes/manual', async (req, reply) => {
  const studio = act.loadStudio(req.params.id);
  if (!studio) return bad(reply, 'project not found', 404);
  const b = req.body || {};
  try {
    return await kf.setManualBoundaryKeyframe(studio, String(b.prev_shot_id || '').trim(), String(b.next_shot_id || '').trim(), {
      projectId: req.params.id,
      source_shot_id: String(b.source_shot_id || '').trim(),
      which: b.which,
      at_seconds: b.at_seconds,
    });
  } catch (e) {
    return bad(reply, String(e.message || e).slice(0, 240), Number(e.statusCode) || 400);
  }
});
// ---- 通用平滑过渡配置 / 接缝评估 / 一键平滑优化 ----
app.get('/api/projects/:id/continuity-config', async (req, reply) => {
  const p = get('SELECT id FROM dm_projects WHERE id=?', [req.params.id]);
  if (!p) return bad(reply, 'project not found', 404);
  return { config: continuity.getProjectContinuityConfig(req.params.id), presets: continuity.CONTINUITY_PRESETS };
});
app.put('/api/projects/:id/continuity-config', async (req, reply) => {
  try {
    return { config: continuity.setProjectContinuityConfig(req.params.id, req.body || {}) };
  } catch (e) { return bad(reply, String(e.message || e).slice(0, 240), 400); }
});
app.post('/api/projects/:id/continuity/assess', async (req, reply) => {
  const studio = act.loadStudio(req.params.id);
  if (!studio) return bad(reply, 'project not found', 404);
  const episodeId = String(req.body?.episode_id || '');
  const scoped = episodeId ? { ...studio, shots: studio.shots.filter(s => s.episode_id === episodeId) } : studio;
  return continuity.collectSeamAssessment(scoped, req.params.id);
});
app.post('/api/projects/:id/continuity/optimize', async (req, reply) => {
  const studio = act.loadStudio(req.params.id);
  if (!studio) return bad(reply, 'project not found', 404);
  const episodeId = String(req.body?.episode_id || '');
  const shots = (studio.shots || []).filter(s => (!episodeId || s.episode_id === episodeId)
    && (s.extra?.video_path || s.video_path));
  const needsSmoothing = (s) => {
    const c = s.extra?.continuity_check;
    if (!c) return false;
    return c.status === 'fail' || c.smoothness?.passed === false
      || (c.smoothness_score != null && Number(c.smoothness_score) < 0.8)
      || (c.seam_mode === 'strict' && (c.head_similarity ?? 1) < 0.8);
  };
  const targets = shots.filter(needsSmoothing).sort((a, b) => Number(a.number) - Number(b.number));
  if (!targets.length) return reply.code(201).send({ ok: true, queued: 0, selected: [], task_ids: [] });
  const tasks = targets.map(s => queue.enqueueTask({
    kind: 'shot_video', project_id: req.params.id, episode_id: s.episode_id, shot_id: s.id,
    params: { shot_id: s.id },
  }));
  return reply.code(201).send({ ok: true, queued: tasks.length, selected: targets.map(s => s.id), task_ids: tasks.map(t => t.id) });
});
app.post('/api/shots/:id/continuity/check', async (req, reply) => {
  try { return { ok: true, ...(await kf.recheckShotContinuity(req.params.id)) }; }
  catch (e) { return bad(reply, e.message || '一致性校验失败', e.statusCode || 400); }
});
app.post('/api/shots/:id/continuity/accept', async (req, reply) => {
  try { return { ok: true, ...kf.acceptShotContinuity(req.params.id) }; }
  catch (e) { return bad(reply, e.message || '人工确认失败', e.statusCode || 400); }
});
app.delete('/api/shots/:id', async (req) => bm.deleteShot(req.params.id) ? { deleted: req.params.id } : bad(reply, 'shot not found', 404));
app.get('/api/shots/:id/setup', async (req) => get('SELECT * FROM dm_shot_setup WHERE shot_id=?', [req.params.id]));
app.post('/api/shots/merge', async (req, reply) => bm.mergeShots((req.body || {}).ids || []) || bad(reply, '请至少选择两镜'));
app.post('/api/shots/:id/history/:kind/:hid/restore', async (req, reply) => bm.restoreHistory(req.params.id, req.params.kind, req.params.hid) || bad(reply, 'history not found', 404));
app.post('/api/projects/:id/board/confirm', async (req, reply) => {
  const status = (req.body || {}).status || 'confirmed';
  const p = pm.setStageStatus(req.params.id, 'board', { status, manual: true });
  return p || bad(reply, 'project not found', 404);
});
app.post('/api/projects/:id/shots/generate', async (req, reply) => {
  const b = req.body || {};
  const ids = Array.isArray(b.shot_ids) ? b.shot_ids : [];
  const shots = bm.listShots(req.params.id, b.episode_id || '').filter(s => !ids.length || ids.includes(s.id));
  if (!shots.length) return bad(reply, '没有可生成的分镜');
  // 原版资产→分镜引用链：把镜头关联场景/首帧资产的真实图片路径传给视频服务
  const assetPaths = new Map(am.listAssets(req.params.id).map(a => [a.id, a.image_path || '']));
  const toFrame = (v) => {
    if (!v) return undefined;
    const key = String(v).replace(/^\/?(api\/media\/|media\/)/, '');
    return assetPaths.get(v) || (/^(https?:|\/api\/media\/|media\/)/.test(String(v)) ? am.mediaUrl(String(v).replace(/^\/?media\//, '')) : undefined);
  };
  const tasks = shots.map(s => queue.enqueueTask({
    kind: 'shot_video', project_id: req.params.id, episode_id: s.episode_id, shot_id: s.id,
    params: {
      engine: b.engine || '', prompt: s.prompt?.prompt || s.prompt || s.setup?.h3 || s.visual,
      firstFrame: toFrame(s.start_image || s.extra?.start_image || s.scene_asset_id || ''),
      endFrame: toFrame(s.end_image || s.extra?.end_image || ''),
    },
  }));
  return reply.code(201).send({ queued: tasks.length, tasks });
});

// ---- Agent sessions, messages, proposals ----
/** Per-call LLM override sent by the Agent dock (test-connected provider/model must be used for chat too). */
function llmOverride(body = {}) {
  const out = {};
  for (const k of ['providerId', 'provider', 'model', 'baseUrl', 'apiKey', 'api']) {
    if (body[k] !== undefined && body[k] !== null && body[k] !== '') out[k] = body[k];
  }
  return out;
}
/** Node/context fields mirrored from the original StageAgentPanel → agent request. */
function agentContext(body = {}) {
  const out = {};
  for (const k of ['stage', 'stageKey', 'op', 'action', 'opScope', 'assetKind', 'assetId', 'assetIds', 'batchPrompts', 'includeLocked', 'nodeAction',
    'shotId', 'episode_id', 'episodeId', 'episode_label', 'quick_label', 'phraseSet', 'webSearch', 'local', 'scriptOrigin', 'taskType', 'task_type', 'context', 'include', 'skillKey', 'promptSkillId']) {
    if (body[k] !== undefined && body[k] !== null && body[k] !== '') out[k] = body[k];
  }
  // 前端统一传 episodeId（camelCase），后端内部与提案落库使用 episode_id。
  if (body.episodeId && !out.episode_id) out.episode_id = body.episodeId;
  return out;
}
app.get('/api/agents/sessions/:id/messages', async (req) => act.listAgentMessages(req.params.id));
app.post('/api/agents/:sessionId/chat', async (req, reply) => {
  const body = req.body || {};
  const text = String(body.text || '');
  const ctx = agentContext(body);
  if (!text && !(ctx.action === 'lockAll' || body.action === 'lockAll')) return bad(reply, 'text required');
  const session = get('SELECT * FROM dm_agent_sessions WHERE id=?', [req.params.sessionId]);
  if (!session) return bad(reply, 'session not found', 404);
  return reply.code(201).send(await agent.runAgent({
    sessionId: session.id, projectId: body.project_id || session.project_id,
    episode_id: body.episode_id || body.episodeId || session.episode_id,
    skill_key: body.skill_key || session.skill_key,
    instruction: text,
    ...ctx,
    ...llmOverride(body),
  }));
});

app.post('/api/agents/generate', async (req, reply) => {
  const body = req.body || {};
  const ctx = agentContext(body);
  return reply.code(201).send(await agent.runAgent({
    projectId: body.project_id || '', episode_id: body.episode_id || '',
    skill_key: body.skill_key || 'drama-topic',
    instruction: String(body.instruction || ''),
    ...ctx,
    ...llmOverride(body),
  }));
});

app.get('/api/agents/skills', async (req) => agent.listSkills(req.query.stage));
app.get('/api/agents/sessions', async (req) => {
  const pid = req.query.project_id;
  return pid ? all('SELECT * FROM dm_agent_sessions WHERE project_id=? ORDER BY updated_at DESC', [pid])
             : all('SELECT * FROM dm_agent_sessions ORDER BY updated_at DESC LIMIT 100');
});
app.get('/api/agents/records', async (req) => agent.listAgentRecords(req.query.project_id || '', req.query.stage || ''));
app.post('/api/agents/sessions', async (req, reply) => reply.code(201).send(agent.createSession(req.body || {})));
app.post('/api/agents/sessions/:id/rename', async (req, reply) => {
  const s = get('SELECT * FROM dm_agent_sessions WHERE id=?', [req.params.id]);
  if (!s) return bad(reply, 'session not found', 404);
  const title = String(req.body?.title || '').trim().slice(0, 80);
  if (!title) return bad(reply, 'title required');
  run('UPDATE dm_agent_sessions SET title=?, updated_at=? WHERE id=?', [title, Date.now(), s.id]);
  return get('SELECT * FROM dm_agent_sessions WHERE id=?', [s.id]);
});
app.delete('/api/agents/sessions/:id', async (req, reply) => {
  const s = get('SELECT * FROM dm_agent_sessions WHERE id=?', [req.params.id]);
  if (!s) return bad(reply, 'session not found', 404);
  run('DELETE FROM dm_agent_messages WHERE session_id=?', [s.id]);
  run('DELETE FROM dm_agent_sessions WHERE id=?', [s.id]);
  return { ok: true, id: s.id };
});

// ---- Per-stage 创作约定 (saved in dm_projects.extra.stage_contracts) ----
app.get('/api/stage-contracts/:projectId', async (req) => {
  const p = get('SELECT extra FROM dm_projects WHERE id=?', [req.params.projectId]);
  return { contracts: p ? (parseJson(p.extra).stage_contracts || {}) : {} };
});
app.put('/api/stage-contracts/:projectId/:stage', async (req, reply) => {
  const p = get('SELECT extra FROM dm_projects WHERE id=?', [req.params.projectId]);
  if (!p) return bad(reply, 'project not found', 404);
  const extra = parseJson(p.extra);
  const text = String(req.body?.text || '').slice(0, 4000);
  extra.stage_contracts = { ...(extra.stage_contracts || {}), [req.params.stage]: text };
  run('UPDATE dm_projects SET extra=?, updated_at=? WHERE id=?', [JSON.stringify(extra), Date.now(), req.params.projectId]);
  return { ok: true, stage: req.params.stage, text };
});

// ---- Provider config (api key stored server-side only) ----
app.get('/api/config', async () => publicConfig());
app.put('/api/config', async (req, reply) => {
  const body = req.body || {};
  const llm = { ...(body.llm || {}) };
  if (llm.apiKey === '••••••' || llm.apiKey === undefined) delete llm.apiKey;
  return saveConfig({ ...body, llm });
});
app.post('/api/config/test', async (req) => agent.testLlmConnection(req.body || {}));
app.get('/api/config/models', async (req) => agent.listLlmModels(req.query || {}));
app.get('/api/llm/providers', async () => agent.listLlmProviderOptions());
app.post('/api/llm/test', async (req) => agent.testLlmConnection(req.body || {}));
app.get('/api/llm/models', async (req) => agent.listLlmModels(req.query || {}));
app.get('/api/agent/settings', async () => ps.getPlatformSettings()?.sections?.agent || ps.getAgentRuntimeSettings());
app.put('/api/agent/settings', async (req, reply) => {
  const b = req.body || {};
  const clamp = (v, min, max, def) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.min(max, Math.max(min, Math.round(n))) : def;
  };
  const patch = {};
  if (b.historyWindow !== undefined) patch.dm_agent_history_window = clamp(b.historyWindow, 8, 200, 40);
  if (b.recursionLimit !== undefined) patch.dm_agent_recursion_limit = clamp(b.recursionLimit, 4, 100, 16);
  if (b.concurrency !== undefined) patch.dm_agent_concurrency = clamp(b.concurrency, 1, 20, 1);
  if (b.timeoutSec !== undefined) patch.dm_llm_timeout_sec = clamp(b.timeoutSec, 60, 6000000, 1800);
  if (b.maxTokens !== undefined) patch.dm_llm_max_tokens = clamp(b.maxTokens, 1, 1000000, 32768);
  if (b.summaryMemory !== undefined) patch.dm_agent_summary_memory = b.summaryMemory ? '1' : '0';
  if (b.stageCards !== undefined) patch.dm_agent_stage_cards = b.stageCards ? '1' : '0';
  if (b.defaultProvider !== undefined) patch.dm_agent_default_provider = String(b.defaultProvider || '');
  try {
    const r = ps.updatePlatformSettings(patch);
    return { ...r, settings: ps.getPlatformSettings()?.sections?.agent };
  } catch (e) { return bad(reply, e.message, 400); }
});
app.post('/api/llm/select', async (req, reply) => {
  const b = req.body || {};
  const key = String(b.provider || '').trim();
  if (key.startsWith('preset:')) return bad(reply, '预设只是模板，请先「添加服务商」并填入 API Key，再将其设为默认', 400);
  const opts = agent.listLlmProviderOptions();
  const allProviders = [...opts.providers, ...opts.builtins, opts.configFallback];
  const p = key === 'config' ? opts.configFallback
    : allProviders.find(x => String(b.provider).replace(/^(custom|builtin):/, '') === x.id);
  if (!p) return bad(reply, 'unknown llm provider', 400);
  const model = b.model || p.model || p.expandModel || p.reverseModel || p.models?.[0] || '';
  if (key !== 'config') {
    const prefix = key.startsWith('builtin:') || ['zhipu', 'ollama'].includes(p.id) ? '' : 'custom:';
    try { ps.setDefault('llm', `${prefix}${p.id}`); } catch {}
    if (model) {
      // Persist the selected model on the configured provider so Agent actually uses it.
      const raw = (ps.getPlatformSettings()?.sections?.basic?.llmProviders || []).find(x => x.id === p.id);
      if (raw) {
        const models = Array.isArray(raw.models) ? raw.models : [];
        const nextModels = models.includes(model) || models.some(m => (typeof m === 'string' ? m : m?.name) === model)
          ? models : [...models, model];
        ps.upsertProvider('llm', { id: p.id, name: p.name, model, expandModel: model, models: nextModels });
      } else if (['zhipu', 'ollama'].includes(p.id)) {
        ps.updatePlatformSettings({ [`pm_${p.id}_expand_model`]: model });
      }
    }
  } else {
    try { ps.setDefault('llm', ''); } catch {}
    if (model) saveConfig({ llm: { model } });
  }
  return { ...agent.listLlmProviderOptions(), config: publicConfig(), selected: { provider: key, model } };
});
app.post('/api/config/test-h3', async () => {
  const cfg = getConfig();
  const base = (cfg.h3?.baseUrl || '').replace(/\/+$/, '');
  if (!base) return { ok: false, error: 'H3 Base URL 未填写', url: '' };
  const url = `${base}/models`;
  try {
    const res = await fetch(url, {
      headers: cfg.h3.apiKey ? { Authorization: `Bearer ${cfg.h3.apiKey}` } : {},
      signal: AbortSignal.timeout(10000),
    });
    const body = (await res.text()).slice(0, 300);
    return {
      ok: res.ok || res.status === 404 || res.status === 405,
      authRequired: res.status === 401 || res.status === 403,
      status: res.status, url, model: cfg.h3.model,
      error: res.status === 401 || res.status === 403 ? '端点可达，但鉴权失败，请检查 API Key' : '',
      body,
    };
  } catch (e) {
    return { ok: false, error: String(e.message || e), url };
  }
});

// ---- Original platform settings (prompt_master.db :: settings) ----
app.get('/api/provider-presets', async (req) => ({
  presets: req.query?.section ? presetsForSection(String(req.query.section)) : LLM_PRESETS,
}));
app.get('/api/platform/settings', async () => ps.getPlatformSettings());
app.put('/api/platform/settings', async (req, reply) => {
  try { return ps.updatePlatformSettings(req.body || {}); }
  catch (e) { return bad(reply, e.message, 400); }
});
app.post('/api/platform/settings/providers', async (req, reply) => {
  const b = req.body || {};
  try { return reply.code(201).send(ps.upsertProvider(b.section, b.provider || {})); }
  catch (e) { return bad(reply, e.message, 400); }
});
app.delete('/api/platform/settings/providers/:section/:id', async (req, reply) => {
  try { return ps.deleteProvider(req.params.section, req.params.id); }
  catch (e) { return bad(reply, e.message, 400); }
});
app.post('/api/platform/settings/default', async (req, reply) => {
  const b = req.body || {};
  try { return ps.setDefault(b.section, b.value); }
  catch (e) { return bad(reply, e.message, 400); }
});
app.post('/api/platform/settings/voice-usage', async (req, reply) => {
  try { return { voiceUsage: ps.setVoiceUsage(req.body || {}) }; }
  catch (e) { return bad(reply, e.message, 400); }
});
app.post('/api/platform/settings/workflows/import', async (req, reply) => {
  const b = req.body || {};
  try { return reply.code(201).send(ps.importWorkflow(b.section || 'image', b)); }
  catch (e) { return bad(reply, e.message, 400); }
});
app.post('/api/platform/settings/workflows/import-voice-clone', async (req, reply) => {
  try { return reply.code(201).send(ps.importVoiceCloneWorkflow()); }
  catch (e) { return bad(reply, e.message, 400); }
});
app.post('/api/platform/settings/workflows/:section/:id', async (req, reply) => {
  try { return ps.updateWorkflow(req.params.section, req.params.id, req.body || {}); }
  catch (e) { return bad(reply, e.message, 400); }
});
app.put('/api/platform/settings/workflows/:section/:id/graph', async (req, reply) => {
  try { return ps.saveWorkflowGraph(req.params.section, req.params.id, req.body?.content, Boolean(req.body?.syncParams)); }
  catch (e) { return bad(reply, e.message, 400); }
});
app.delete('/api/platform/settings/workflows/:section/:id', async (req, reply) => {
  try { return ps.deleteWorkflow(req.params.section, req.params.id); }
  catch (e) { return bad(reply, e.message, 400); }
});
app.get('/api/platform/workflows/:file', async (req, reply) => {
  const dirToSection = {
    'comfy-workflows': 'image',
    'audio-workflows': 'audio',
    'music-workflows': 'music',
    'video-workflows': 'video',
  };
  const section = dirToSection[req.query.dir] || 'image';
  const data = ps.getWorkflowFile(section, req.params.file);
  return data || bad(reply, 'workflow not found', 404);
});
app.get('/api/platform/audio-choices', async () => ps.listAudioChoices());
app.post('/api/platform/audio-choices/sync', async (req, reply) => {
  try { return ps.syncComfyWorkflowChoice(req.body?.id, req.body?.section || 'audio'); }
  catch (e) { return bad(reply, e.message, 400); }
});
app.post('/api/platform/settings/test', async (req, reply) => {
  try { return await ps.testProvider(req.body?.provider || {}); }
  catch (e) { return bad(reply, e.message, 400); }
});
app.post('/api/platform/settings/models', async (req, reply) => {
  try { return await ps.fetchProviderModels(req.body?.provider || {}); }
  catch (e) { return bad(reply, e.message, 400); }
});

// ---- Proposals (detached payloads preserved) ----
app.get('/api/proposals', async (req) => {
  const pid = req.query.project_id;
  const status = req.query.status;
  let sql = 'SELECT * FROM dm_agent_proposals WHERE 1=1';
  const params = [];
  if (pid) { sql += ' AND project_id=?'; params.push(pid); }
  if (status) { sql += ' AND status=?'; params.push(status); }
  sql += ' ORDER BY created_at DESC';
  return all(sql, params).map(p => ({ ...p, payload: act.getProposalPayload(p.id) || parseJson(p.payload) }));
});
app.get('/api/proposals/:id', async (req, reply) => {
  const p = get('SELECT * FROM dm_agent_proposals WHERE id=?', [req.params.id]);
  if (!p) return bad(reply, 'proposal not found', 404);
  return { ...p, payload: act.getProposalPayload(p.id) || parseJson(p.payload) };
});
app.post('/api/proposals/:id/apply', async (req, reply) => act.applyProposal(req.params.id, 'applied'));
app.post('/api/proposals/:id/reject', async (req, reply) => act.applyProposal(req.params.id, 'rejected'));

// ---- Tasks & SSE ----
app.get('/api/tasks', async (req) => {
  const pid = req.query.project_id;
  const status = req.query.status;
  let sql = 'SELECT * FROM dm_tasks WHERE 1=1';
  const params = [];
  if (pid) { sql += ' AND project_id=?'; params.push(pid); }
  if (status) { sql += ' AND status=?'; params.push(status); }
  sql += ' ORDER BY created_at DESC LIMIT 200';
  return all(sql, params);
});
app.get('/api/media/capabilities', async () => probeMediaCapabilities());
app.get('/api/system/browse', async (req) => browseDirectories(String(req.query?.path || '')));
app.post('/api/system/mkdir', async (req, reply) => {
  try {
    return reply.code(201).send({ path: createDirectory(req.body?.parent, req.body?.name) });
  } catch (e) { return bad(reply, e.message || '创建文件夹失败', e.status || 400); }
});
app.post('/api/system/open-dir', async (req, reply) => {
  try { return { path: openInExplorer(req.body?.path || '') }; }
  catch (e) { return bad(reply, e.message || '无法打开目录', e.status || 400); }
});
app.get('/api/tasks/stats', async () => queue.queueStats());
app.post('/api/tasks', async (req, reply) => reply.code(201).send(queue.enqueueTask(req.body || {})));
app.post('/api/tasks/:id/cancel', async (req, reply) => queue.cancelTask(req.params.id) || bad(reply, 'task not found', 404));
app.get('/api/tasks/stream', async (req, reply) => {
  reply.hijack();
  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  reply.raw.write(`event: hello\ndata: ${JSON.stringify({ ok: true, at: now() })}\n\n`);
  reply.raw.write(`event: tasks\ndata: ${JSON.stringify({ tasks: all('SELECT * FROM dm_tasks ORDER BY created_at DESC LIMIT 100') })}\n\n`);
  sseClients.add(reply.raw);
  const keep = setInterval(() => { try { reply.raw.write(': ping\n\n'); } catch {} }, 20000);
  reply.raw.on('close', () => { clearInterval(keep); sseClients.delete(reply.raw); });
});

// ---- Incremental, cancellable batch jobs (one result emitted per item) ----
app.post('/api/batches', async (req, reply) => {
  try { return reply.code(201).send(batchRunner.startBatch(req.body || {})); }
  catch (e) { return bad(reply, e.message); }
});
app.get('/api/batches', async () => batchRunner.listBatches());
app.get('/api/batches/:id', async (req, reply) => batchRunner.getBatch(req.params.id) || bad(reply, 'batch not found', 404));
app.post('/api/batches/:id/cancel', async (req, reply) => batchRunner.cancelBatch(req.params.id) || bad(reply, 'batch not found', 404));
app.get('/api/batches/:id/events', async (req, reply) => {
  const b = batchRunner.getBatch(req.params.id);
  if (!b) return bad(reply, 'batch not found', 404);
  reply.hijack();
  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const send = (type, data) => { try { reply.raw.write(`event: ${type}\ndata: ${data}\n\n`); } catch {} };
  send('snapshot', JSON.stringify(b));
  if (b.status === 'running') {
    const unsubscribe = batchRunner.subscribeBatch(b.id, send);
    const keep = setInterval(() => { try { reply.raw.write(': ping\n\n'); } catch {} }, 20000);
    reply.raw.on('close', () => { clearInterval(keep); unsubscribe(); });
  } else {
    reply.raw.end();
  }
});

// ---- Generic table read & legacy action bridge ----
app.get('/api/tables/:table', async (req, reply) => {
  const t = req.params.table;
  if (!TABLES.has(t)) return bad(reply, 'unknown table', 404);
  const limit = Math.min(Number(req.query.limit) || 100, 500);
  return all(`SELECT * FROM ${t} LIMIT ?`, [limit]);
});

app.post('/api/actions/:name', async (req, reply) => {
  const name = req.params.name;
  const b = req.body || {};
  if (name === 'listProjects') return act.listProjects();
  if (name === 'createProject') return reply.code(201).send(act.createProject(b));
  if (name === 'loadStudio') {
    const s = act.loadStudio(b.project_id || b.projectId);
    return s || bad(reply, 'project not found', 404);
  }
  if (name === 'updateProject') return updateRow('dm_projects', b.id || b.project_id, pickFields('dm_projects', b), { updated_at: now() });
  if (name === 'listAssets') return all('SELECT * FROM dm_assets WHERE project_id=?', [b.project_id || b.projectId]);
  if (name === 'upsertAsset') return act.upsertAsset(b);
  if (name === 'listShots') return all('SELECT * FROM dm_shots WHERE episode_id=?', [b.episode_id || b.episodeId]);
  if (name === 'upsertShots') return (b.shots || []).map(s => act.upsertShot(s));
  if (name === 'listTasks') return all('SELECT * FROM dm_tasks ORDER BY created_at DESC LIMIT 200');
  if (name === 'listAgentSessions') return all('SELECT * FROM dm_agent_sessions ORDER BY updated_at DESC');
  if (name === 'applyProposal') return act.applyProposal(b.id || b.proposal_id);
  if (name === 'chatAgent') return bad(reply, `chatAgent requires an existing sessionId; provider not configured`, 501);
  return bad(reply, `Action "${name}" not implemented in stage 1 (293 identifiers decoded, generation provider pending)`, 501);
});

// ---- Media upload & project cover ----
app.post('/api/scripts/upload', async (req, reply) => {
  const b = req.body || {};
  const raw = typeof b.dataBase64 === 'string' ? b.dataBase64.replace(/^data:.*?;base64,/, '') : '';
  if (!raw) return bad(reply, 'dataBase64 required');
  const filename = String(b.filename || '剧本.txt').replace(/[\\/]/g, '_');
  const ext = path.extname(filename).toLowerCase();
  if (!['.txt', '.md', '.markdown', '.docx', '.pdf', '.doc'].includes(ext)) {
    return bad(reply, '仅支持 txt、md、docx、doc、pdf 剧本文件');
  }
  const buf = Buffer.from(raw, 'base64');
  if (buf.length > 20 * 1024 * 1024) return bad(reply, '剧本文件不能超过 20MB');
  const dir = path.join(resolveMediaRoot(String(b.project_id || b.projectId || '')), 'media', 'scripts');
  fs.mkdirSync(dir, { recursive: true });
  const file = `${uid('scr')}${ext}`;
  fs.writeFileSync(path.join(dir, file), buf);
  const rel = `media/scripts/${file}`;
  const text = extractScriptText(buf, ext);
  const stats = scriptStats(text, filename);
  return reply.code(201).send({ path: rel, name: filename, size: buf.length, ...stats });
});

app.post('/api/media/upload', async (req, reply) => {
  const b = req.body || {};
  const raw = typeof b.dataBase64 === 'string' ? b.dataBase64.replace(/^data:.*?;base64,/, '') : '';
  if (!raw) return bad(reply, 'dataBase64 required');
  const ext = path.extname(String(b.filename || '')).toLowerCase();
  const folder = ['covers', 'assets', 'audio', 'video'].includes(b.folder) ? b.folder : 'covers';
  const allowed = folder === 'audio' ? ['.mp3', '.wav', '.flac', '.m4a', '.ogg']
    : folder === 'video' ? ['.mp4', '.mov', '.webm']
    : ['.png', '.jpg', '.jpeg', '.webp', '.gif'];
  if (!allowed.includes(ext)) return bad(reply, '不支持的文件格式: ' + ext);
  const dir = path.join(resolveMediaRoot(String(b.project_id || b.projectId || '')), 'media', folder);
  fs.mkdirSync(dir, { recursive: true });
  const file = `${uid('med')}${ext}`;
  const rel = `media/${folder}/${file}`;
  const buf = Buffer.from(raw, 'base64');
  if (buf.length > 20 * 1024 * 1024) return bad(reply, '图片不能超过 20MB');
  fs.writeFileSync(path.join(dir, file), buf);
  return reply.code(201).send({ path: rel, url: `/api/media/${rel.replace(/^media\//, '')}`, size: buf.length });
});

app.post('/api/projects/:id/cover/generate', async (req, reply) => {
  const p = get('SELECT * FROM dm_projects WHERE id=?', [req.params.id]);
  if (!p) return bad(reply, 'project not found', 404);
  const b = req.body || {};
  const prompt = String(b.prompt || `电影海报，片名《${p.name}》，${p.logline || ''}，无文字，无水印，无字幕，电影级光影`).trim();
  try {
    const res = await comfyGenerateImage(prompt, { projectId: p.id, size: 'portrait' });
    const rel = typeof res === 'string' ? res : (res?.path || res?.url || '');
    if (!rel) return bad(reply, '图片服务未返回文件路径', 502);
    const clean = String(rel).replace(/^\/?api\/media\//, '').replace(/^\/?media\//, '');
    const pathVal = `media/${clean}`;
    const updated = pm.updateProject(p.id, { cover: pathVal, coverProviderName: b.providerName || '', coverPrompt: prompt });
    return { project: updated, path: pathVal, url: `/api/media/${clean}` };
  } catch (e) { return bad(reply, e.message || '生成封面失败', 502); }
});

// ---- Media ----
function sendMediaFile(reply, target) {
  const ext = path.extname(target).toLowerCase();
  const size = fs.statSync(target).size;
  const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Accept-Ranges': 'bytes' };
  const range = reply.request.headers.range;
  if (range && /^bytes=\d*-\d*$/.test(range)) {
    const [s, e] = range.slice(6).split('-');
    const start = s ? parseInt(s, 10) : 0;
    const end = e ? Math.min(parseInt(e, 10), size - 1) : size - 1;
    if (start >= size || end < start) return reply.code(416).send({ error: 'range out of bounds' });
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    headers['Content-Length'] = end - start + 1;
    reply.code(206).headers(headers);
    return reply.send(fs.createReadStream(target, { start, end }));
  }
  headers['Content-Length'] = size;
  reply.headers(headers);
  return reply.send(fs.createReadStream(target));
}

// Absolute paths referenced by agent-generated shot setups (only inside registered media roots).
app.get('/api/media/file', async (req, reply) => {
  const raw = String(req.query?.path || '').replace(/\\/g, '/');
  if (!raw || !path.isAbsolute(raw)) return bad(reply, 'absolute path required', 400);
  const resolved = path.resolve(raw);
  const projectId = String(req.query?.project_id || '');
  const roots = (projectId ? [resolveMediaRoot(projectId)] : []).concat(mediaRoots()).map(r => path.resolve(r));
  if (!roots.some(r => resolved.startsWith(r + path.sep))) return bad(reply, 'path outside workspace', 403);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return bad(reply, 'media not found', 404);
  return sendMediaFile(reply, resolved);
});

app.get('/api/media/*', async (req, reply) => {
  const sub = decodeURIComponent((req.url || '').replace(/^\/api\/media\//, '').split('?')[0]);
  const rel = 'media/' + sub.replace(/^\/+/, '');
  const target = safeMediaPath(rel, String(req.query?.project_id || ''));
  if (!target || !fs.existsSync(target) || !fs.statSync(target).isFile()) return bad(reply, 'media not found', 404);
  return sendMediaFile(reply, target);
});

// ---- Static frontend ----
if (fs.existsSync(DIST)) {
  await app.register(fastifyStatic, { root: DIST, prefix: '/' });
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not found' });
    return reply.sendFile('index.html');
  });
} else {
  await app.register(fastifyStatic, { root: path.join(WEB_ROOT, 'prototype'), prefix: '/' });
  console.warn('[web] web/dist missing — serving phase-1 prototype from web-director/web/prototype');
}

try {
  const imported = ps.importVoiceCloneWorkflow();
  if (imported.imported) console.log('[audio] 已导入内置 Qwen3-TTS 音色克隆工作流');
} catch (err) {
  console.warn('[audio] 导入内置音色克隆工作流失败：', err.message);
}

queue.recoverTasks();

try {
  await app.listen({ port: PORT, host: HOST });
  console.log(`Director Web GUI → http://${HOST}:${PORT}`);
  console.log(`Workspace: ${WORKSPACE}`);
  console.log(`Database:  ${DB_PATH}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
