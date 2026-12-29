import { all, get, now, uid, parseJson } from './db.js';
import { applyAssetUpdate, loadStudio, writeShotPrompt } from './actions.js';
import { appendMessage, turnMeta, getSkill } from './agent.js';
import { llmGenerate, localGenerate, resolveLlmConfig } from './providers.js';
import { enqueueTask, cancelTask } from './queue.js';

const batches = new Map();
const listeners = new Map();
const ASSET_NOUN = { character: '角色', scene: '场景', prop: '道具', standing: '站位', audio: '音频', video: '视频', reference: '参考图' };
const PROMPT_SKILL = {
  character: 'image-character-details-zh', scene: 'image-scene-master', prop: 'image-prop',
  standing: 'image-standing', audio: 'audio-voice-design', video: 'drama-05-shot-h3', reference: 'image-scene',
};

function snapshot(b) {
  if (!b) return null;
  return {
    id: b.id, kind: b.kind, title: b.title, status: b.status,
    total: b.items.length, done: b.done, failed: b.failed, cancelled: b.cancelled,
    startedAt: b.startedAt, finishedAt: b.finishedAt, items: b.items.map(x => ({ ...x })),
  };
}
export function getBatch(id) { return snapshot(batches.get(id)); }
export function listBatches() { return [...batches.values()].map(snapshot); }

function emit(b, type, payload) {
  const data = JSON.stringify(payload);
  for (const fn of (listeners.get(b.id) || [])) {
    try { fn(type, data); } catch {}
  }
}
export function subscribeBatch(id, fn) {
  if (!listeners.has(id)) listeners.set(id, new Set());
  listeners.get(id).add(fn);
  return () => {
    const set = listeners.get(id);
    if (!set) return;
    set.delete(fn);
    if (!set.size) listeners.delete(id);
  };
}

function updateItem(b, index, patch) {
  const item = b.items[index];
  if (!item) return;
  Object.assign(item, patch);
  b.done = b.items.filter(x => ['completed', 'failed', 'cancelled'].includes(x.status)).length;
  b.failed = b.items.filter(x => x.status === 'failed').length;
  emit(b, 'item', { index, total: b.items.length, done: b.done, failed: b.failed, item: { ...item } });
}

function finish(b, status) {
  if (b.status !== 'running') return;
  b.status = status;
  b.finishedAt = Date.now();
  emit(b, 'done', snapshot(b));
  setTimeout(() => { if (b.status !== 'running') batches.delete(b.id); }, 5 * 60 * 1000);
}

export function cancelBatch(id) {
  const b = batches.get(id);
  if (!b) return null;
  if (b.status !== 'running') return snapshot(b);
  b.cancelled = true;
  for (let i = 0; i < b.items.length; i++) {
    const it = b.items[i];
    if (!['completed', 'failed', 'cancelled'].includes(it.status)) {
      updateItem(b, i, { status: 'cancelled', summary: '已取消' });
      if (it.taskId) cancelTask(it.taskId);
    }
  }
  emit(b, 'cancel', snapshot(b));
  finish(b, 'cancelled');
  return snapshot(b);
}

/** Start an incremental batch: results are emitted one item at a time, cancellable at any point. */
export function startBatch(input = {}) {
  const kind = String(input.kind || '');
  if (!['asset_prompt', 'shot_prompt', 'asset_image', 'asset_audio', 'shot_video'].includes(kind)) {
    throw new Error('不支持的批量任务类型');
  }
  const projectId = String(input.project_id || '');
  if (!projectId) throw new Error('project_id required');
  // Idempotent guard: only reattach when the exact same target set is already running.
  // A different shot/episode must start its own batch (it will queue behind the current render),
  // otherwise clicking another shot's "生成视频" silently attaches to the previous shot's batch.
  const wantIds = (kind === 'shot_video' || kind === 'shot_prompt')
    ? (Array.isArray(input.shot_ids) ? input.shot_ids.map(String).sort().join(',') : '')
    : (Array.isArray(input.assetIds) ? input.assetIds.map(String).sort().join(',') : '');
  const active = [...batches.values()].find(x => x.status === 'running' && x.projectId === projectId && x.kind === kind
    && (x.episodeId || '') === (input.episode_id || '')
    && ((kind === 'shot_video' || kind === 'shot_prompt') ? (x.shotIds || '') === wantIds : (x.assetIds || '') === wantIds));
  if (active && !input.allowConcurrent) return snapshot(active);
  const id = uid('bat');

  let b;
  if (kind === 'asset_prompt') {
    const kindKey = ASSET_NOUN[input.assetKind] ? input.assetKind : 'character';
    const noun = ASSET_NOUN[kindKey];
    const wanted = Array.isArray(input.assetIds) ? input.assetIds.map(String) : null;
    const studio = loadStudio(projectId);
    const targets = (studio?.assets || []).filter(a => a.type === kindKey
      && (!wanted || wanted.includes(String(a.id))) && !a.locked);
    if (!targets.length) throw new Error(`没有可生成提示词的${noun}`);
    b = {
      id, kind, projectId, title: `批量生成${noun}提示词`, status: 'running', cancelled: false,
      done: 0, failed: 0, startedAt: Date.now(), finishedAt: 0, emit, updateItem, finish,
      noun, kindKey,
      skillKey: input.skill_key || PROMPT_SKILL[kindKey] || 'image-character-details-zh',
      instruction: String(input.instruction || ''),
      sessionId: input.sessionId || '',
      llmOverride: input.llmOverride || {},
      local: input.local === true,
      targets,
      assetIds: wantIds,
      items: targets.map(a => ({ id: a.id, name: a.name || '未命名', status: 'queued', summary: '' })),
    };
  } else if (kind === 'shot_prompt') {
    const shots = all('SELECT s.id, s.number, s.visual, s.prompt, s.episode_id FROM dm_shots s JOIN dm_episodes e ON e.id=s.episode_id'
      + ' WHERE e.project_id=? AND (?=\'\' OR s.episode_id=?) ORDER BY s.number',
      [projectId, input.episode_id || '', input.episode_id || '']);
    const wanted = Array.isArray(input.shot_ids) ? input.shot_ids.map(String) : null;
    const targets = shots.filter(s => !wanted || wanted.includes(String(s.id)));
    if (!targets.length) throw new Error('没有可生成提示词的分镜');
    const shotNames = targets.map(s => `第 ${s.number || '?'} 镜`).join('、');
    b = {
      id, kind, projectId, status: 'running', cancelled: false,
      done: 0, failed: 0, startedAt: Date.now(), finishedAt: 0, targets,
      skillKey: input.skill_key || 'drama-05-shot-h3',
      title: targets.length === 1 ? `生成${shotNames}提示词` : `批量生成分镜提示词（${targets.length} 镜）`,
      instruction: String(input.instruction || `根据${shotNames}各自的分镜设定、绑定资产与剧本，生成这 ${targets.length} 个镜头的 H3 视频生成提示词；只返回这些镜头的 updates，不要修改分镜设定。`),
      sessionId: input.sessionId || '',
      llmOverride: input.llmOverride || {},
      local: input.local === true,
      episodeId: input.episode_id || '',
      shotIds: wantIds,
      items: targets.map(s => ({ id: s.id, name: `第 ${s.number || '?'} 镜`, status: 'queued', summary: '准备逐镜写入提示词…' })),
    };
  } else if (kind === 'asset_image') {
    const assets = all('SELECT id, name, image_prompt FROM dm_assets WHERE project_id=? AND type=? ORDER BY slot, name',
      [projectId, input.type || 'character']);
    const wanted = Array.isArray(input.assetIds) ? input.assetIds.map(String) : null;
    const targets = assets.filter(a => (!wanted || wanted.includes(String(a.id))) && (a.image_prompt || a.description || a.name));
    if (!targets.length) throw new Error('没有可出图（未锁定）的资产');
    b = {
      id, kind, projectId, title: `批量生成${ASSET_NOUN[input.type || 'character'] || '资产'}参考图`, status: 'running', cancelled: false,
      done: 0, failed: 0, startedAt: Date.now(), finishedAt: 0,
      items: targets.map(a => ({ id: a.id, name: a.name || '未命名', status: 'queued', summary: '排队中' })),
      size: input.size || '',
      assetIds: wantIds,
    };
  } else if (kind === 'asset_audio') {
    const kindKey = input.type || 'audio';
    const noun = ASSET_NOUN[kindKey] || '音频';
    const studio = loadStudio(projectId);
    const wanted = Array.isArray(input.assetIds) ? input.assetIds.map(String) : null;
    const targets = (studio?.assets || []).filter(a => a.type === kindKey
      && (!wanted || wanted.includes(String(a.id))) && !a.locked);
    if (!targets.length) throw new Error(`没有可生成${noun}的资产`);
    b = {
      id, kind, projectId, title: `批量生成${noun}`, status: 'running', cancelled: false,
      done: 0, failed: 0, startedAt: Date.now(), finishedAt: 0, targets,
      items: targets.map(a => ({ id: a.id, name: a.name || '未命名', status: 'queued', summary: '排队中' })),
      audioProviderId: String(input.audioProviderId || ''),
      instruct: String(input.instruct || ''),
      workflowValues: input.workflowValues && typeof input.workflowValues === 'object' ? input.workflowValues : {},
      assetIds: wantIds,
    };
  } else {
    const shots = all('SELECT s.id, s.number, s.visual, s.episode_id FROM dm_shots s JOIN dm_episodes e ON e.id=s.episode_id'
      + ' WHERE e.project_id=? AND (?=\'\' OR s.episode_id=?) ORDER BY s.number',
      [projectId, input.episode_id || '', input.episode_id || '']);
    const wanted = Array.isArray(input.shot_ids) ? input.shot_ids.map(String) : null;
    const targets = shots.filter(s => !wanted || wanted.includes(String(s.id)));
    if (!targets.length) throw new Error('没有可生成的分镜');
    b = {
      id, kind, projectId, title: '批量生成镜头视频', status: 'running', cancelled: false,
      done: 0, failed: 0, startedAt: Date.now(), finishedAt: 0,
      items: targets.map(s => ({ id: s.id, name: `第 ${s.number || '?'} 镜`, status: 'queued', summary: '排队中' })),
      engine: input.engine || '',
      episodeId: input.episode_id || '',
      shotIds: wantIds,
      consistencyThreshold: input.consistency_threshold ?? input.consistencyThreshold ?? '',
      maxRetries: input.max_retries ?? input.maxRetries ?? '',
      seamMode: input.seam_mode ?? input.seamMode ?? '',
    };
  }
  batches.set(id, b);
  emit(b, 'snapshot', snapshot(b));
  if (kind === 'asset_prompt') void runPromptBatch(b);
  else if (kind === 'shot_prompt') void runShotPromptBatch(b);
  else void runTaskBatch(b);
  return snapshot(b);
}

/** Original StageAgentPanel shot_h3_batch: generate all shot prompts, then write them one by one with live progress. */
async function runShotPromptBatch(b) {
  const skill = getSkill(b.skillKey) || { key: b.skillKey, name: '单镜 H3 视频提示词', kind: 'video_prompt', stage: 'board', expectedKeys: ['updates'] };
  const llmCfg = resolveLlmConfig(b.llmOverride);
  const engine = (llmCfg.baseUrl && !b.local) ? 'openai-compatible' : 'local-template';
  const meta = (action, status, extra = {}) => turnMeta({
    engine, skill_key: skill.key, skill_name: '分镜提示词', stage: 'board',
    action, status, nodeAction: 'shot_h3', ...extra,
  });
  if (b.sessionId) appendMessage(b.sessionId, 'assistant', '准备逐镜写入提示词…',
    meta('shot_h3_batch', 'running', { batch: { total: b.items.length, done: 0 } }), skill.key);
  let updates = [];
  let warn = '';
  try {
    const studio = loadStudio(b.projectId);
    const targetIds = b.targets.map(s => String(s.id));
    const opts = { ...b.llmOverride, sessionId: '', nodeAction: 'shot_h3',
      opScope: targetIds.length === 1 ? 'single' : 'batch',
      shotId: targetIds.length === 1 ? targetIds[0] : undefined, shotIds: targetIds,
      episode_id: b.episodeId, episodeId: b.episodeId, local: b.local };
    const r = engine === 'openai-compatible'
      ? await llmGenerate(skill, studio, b.instruction, ['updates'], opts)
      : localGenerate(skill.key, studio, b.instruction, { stage: 'board', ...opts });
    updates = Array.isArray(r?.payload?.updates) ? r.payload.updates : [];
  } catch (e) {
    warn = `模型生成失败，已回退本地模板：${String(e.message || e).slice(0, 160)}`;
    try {
      const studio = loadStudio(b.projectId);
      const r = localGenerate(skill.key, studio, b.instruction, {
        stage: 'board', episode_id: b.episodeId, shotIds: b.targets.map(s => String(s.id)),
      });
      updates = Array.isArray(r?.payload?.updates) ? r.payload.updates : [];
    } catch (e2) { warn += `；本地回退也失败：${String(e2.message || e2).slice(0, 120)}`; }
  }
  const byId = new Map(updates.filter(u => u && u.id).map(u => [String(u.id), u]));
  const byNo = new Map(updates.filter(u => u && u.number).map(u => [Number(u.number), u]));
  try {
    for (let i = 0; i < b.targets.length; i++) {
      if (b.cancelled) {
        for (let j = i; j < b.items.length; j++) {
          if (!['completed', 'failed', 'cancelled'].includes(b.items[j].status)) updateItem(b, j, { status: 'cancelled', summary: '已取消' });
        }
        break;
      }
      const shot = b.targets[i];
      updateItem(b, i, { status: 'running', summary: `正在写入第 ${i + 1}/${b.items.length} 镜提示词…` });
      if (b.sessionId) appendMessage(b.sessionId, 'assistant',
        `正在写入第 ${i + 1}/${b.items.length} 镜（${b.items[i].name}）H3 视频提示词…`,
        meta('shot_h3_batch_step', 'running', { shot_id: shot.id, batch: { total: b.items.length, done: i } }), skill.key);
      const u = byId.get(String(shot.id)) || byNo.get(Number(shot.number)) || {};
      const prompt = String(u.prompt || '').trim();
      if (!prompt) {
        updateItem(b, i, { status: 'failed', summary: '未生成有效提示词' });
        if (b.sessionId) appendMessage(b.sessionId, 'assistant', `第 ${i + 1} 镜提示词生成失败：未生成有效提示词`,
          meta('shot_h3_batch_item', 'failed', { shot_id: shot.id, error: '未生成有效提示词' }), skill.key);
        continue;
      }
      writeShotPrompt(shot.id, { prompt, frame_prompt: u.frame_prompt || '', h3: u });
      updateItem(b, i, { status: 'completed', summary: prompt.slice(0, 140), prompt });
      if (b.sessionId) appendMessage(b.sessionId, 'assistant', `第 ${i + 1}/${b.items.length} 镜（${b.items[i].name}）提示词已写入`,
        meta('shot_h3_batch_item', 'completed', { shot_id: shot.id, batch: { total: b.items.length, done: b.done } }), skill.key);
      await new Promise(r => setTimeout(r, 40));
    }
    const ok = b.items.filter(x => x.status === 'completed').length;
    if (b.sessionId) appendMessage(b.sessionId, 'assistant',
      `批量提示词已写入：${ok}/${b.items.length} 镜${warn ? `（${warn}）` : ''}${b.cancelled ? '（已取消剩余项）' : ''}`,
      meta('shot_h3_batch', b.cancelled ? 'cancelled' : b.failed ? 'partial' : 'completed',
        { batch: { total: b.items.length, done: ok, failed: b.failed }, warning: warn }), skill.key);
  } finally {
    finish(b, b.cancelled ? 'cancelled' : b.failed ? 'partial' : 'completed');
  }
}

async function runPromptBatch(b) {
  const skill = getSkill(b.skillKey) || { key: b.skillKey, name: `${b.noun}提示词`, kind: 'asset_prompt', stage: 'assets', expectedKeys: ['asset_updates'] };
  const llmCfg = resolveLlmConfig(b.llmOverride);
  const engine = (llmCfg.baseUrl && !b.local) ? 'openai-compatible' : 'local-template';
  const results = [];
  try {
    for (let i = 0; i < b.targets.length; i++) {
      if (b.cancelled) {
        for (let j = i; j < b.targets.length; j++) {
          if (!['completed', 'failed', 'cancelled'].includes(b.items[j].status)) updateItem(b, j, { status: 'cancelled', summary: '已取消' });
        }
        break;
      }
      const asset = b.targets[i];
      updateItem(b, i, { status: 'running', summary: engine === 'openai-compatible' ? '正在调用模型…' : '正在本地生成…' });
      const opts = { ...b.llmOverride, sessionId: '', nodeAction: `asset_prompt:${b.kindKey}`, opScope: 'single',
        assetId: asset.id, assetKind: b.kindKey, skillKey: skill.key, local: b.local };
      const instruction = `为${b.noun}「${asset.name || '未命名'}」(id=${asset.id})生成与项目设定一致${b.kindKey === 'audio' ? '音色/TTS' : '图片'}提示词；`
        + `${b.instruction.replace(/^【当前节点上下文】[\s\S]*$/, '').trim() || '按现有设定与风格锁撰写'}。`;
      try {
        const studio = loadStudio(b.projectId);
        const r = engine === 'openai-compatible'
          ? await llmGenerate(skill, studio, instruction, skill.expectedKeys, opts)
          : localGenerate(skill.key, studio, instruction, { stage: 'assets', ...opts });
        if (b.cancelled) { updateItem(b, i, { status: 'cancelled', summary: '已取消' }); break; }
        const u = (r?.payload?.asset_updates || []).find(x => String(x?.id) === String(asset.id))
          || (r?.payload?.asset_updates || [])[0];
        if (!u || !u.id) throw new Error('未生成有效提示词');
        applyAssetUpdate({ ...u, id: asset.id }, { lockedSkip: true });
        const prompt = String(u.image_prompt || r?.payload?.asset_updates?.[0]?.image_prompt || '');
        results.push({ id: asset.id, name: asset.name, prompt });
        updateItem(b, i, { status: 'completed', summary: prompt.slice(0, 120) || '提示词已写入', prompt });
        if (b.sessionId) appendMessage(b.sessionId, 'assistant',
          `「${asset.name || '未命名'}」${b.noun}提示词已生成并写入`,
          turnMeta({ engine, skill_key: skill.key, skill_name: skill.name, stage: 'assets',
            action: 'asset_prompt_item', status: 'completed', batch: { total: b.items.length, done: b.done, noun: b.noun } }), skill.key);
      } catch (e) {
        updateItem(b, i, { status: 'failed', summary: String(e.message || e).slice(0, 160) });
        if (b.sessionId) appendMessage(b.sessionId, 'assistant',
          `「${asset.name || '未命名'}」生成失败：${e.message || e}`,
          turnMeta({ engine, skill_key: skill.key, skill_name: skill.name, stage: 'assets',
            action: 'asset_prompt_item', status: 'failed', error: String(e.message || e) }), skill.key);
      }
      // Yield between items so SSE subscribers receive each result immediately and the UI can update.
      await new Promise(r => setTimeout(r, 30));
    }
    if (b.sessionId) appendMessage(b.sessionId, 'assistant',
      `批量生成结束：成功 ${b.items.filter(x => x.status === 'completed').length}/${b.items.length} 项${b.cancelled ? '（已取消剩余项）' : ''}`,
      turnMeta({ engine, skill_key: skill.key, skill_name: skill.name, stage: 'assets',
        action: 'asset_prompt_batch', status: b.cancelled ? 'cancelled' : 'completed',
        batch: { total: b.items.length, done: b.done, failed: b.failed, noun: b.noun } }), skill.key);
  } finally {
    finish(b, b.cancelled ? 'cancelled' : b.failed ? 'partial' : 'completed');
  }
}

async function runTaskBatch(b) {
  const assetPaths = new Map(all('SELECT id, image_path FROM dm_assets WHERE project_id=?', [b.projectId]).map(a => [a.id, a.image_path || '']));
  const audioTargets = b.kind === 'asset_audio' ? new Map((b.targets || []).map(a => [String(a.id), a])) : new Map();
  const shotRows = b.kind === 'shot_video'
    ? new Map(all('SELECT s.id, s.prompt, s.visual, s.start_image, s.end_image, s.extra, s.scene_asset_id, s.episode_id FROM dm_shots s JOIN dm_episodes e ON e.id=s.episode_id WHERE e.project_id=?', [b.projectId]).map(s => [s.id, s]))
    : new Map();
  const shotPrompts = b.kind === 'shot_video'
    ? new Map(all('SELECT shot_id, prompt FROM dm_shot_prompt').map(p => [p.shot_id, p.prompt || '']))
    : new Map();
  const shotH3Prompts = b.kind === 'shot_video'
    ? new Map(all('SELECT shot_id, h3 FROM dm_shot_prompt').map(p => {
        try { const d = JSON.parse(p.h3 || '{}'); return [p.shot_id, String(d.prompt || '')]; } catch { return [p.shot_id, '']; }
      }))
    : new Map();
  const shotSetups = b.kind === 'shot_video'
    ? new Map(all('SELECT shot_id, data FROM dm_shot_setup').map(r => {
        try { return [r.shot_id, JSON.parse(r.data || '{}')]; } catch { return [r.shot_id, {}]; }
      }))
    : new Map();
  const toFrame = (v) => {
    if (!v) return undefined;
    const key = String(v).replace(/^\/?(api\/media\/|media\/)/, '');
    return assetPaths.get(v) || assetPaths.get(key) || (/^(https?:|data:)/i.test(String(v))
      ? String(v) : `/api/media/${key}`);
  };
  try {
    for (let i = 0; i < b.items.length; i++) {
      if (b.cancelled) break;
      const it = b.items[i];
      let params;
      let input;
      if (b.kind === 'asset_image') {
        params = { ...(b.size ? { size: b.size } : {}), batch_id: b.id, batch_item_index: i };
        input = { kind: 'asset_image', project_id: b.projectId, asset_id: it.id, params };
      } else if (b.kind === 'asset_audio') {
        const a = audioTargets.get(String(it.id)) || {};
        const attrs = { ...(a.extra || {}), ...(a.attrs || {}) };
        const text = String(attrs.voicePrompt || a.image_prompt || a.description || a.name || '').trim();
        if (!text) { updateItem(b, i, { status: 'failed', summary: '缺少朗读文本 / 正向提示词' }); continue; }
        params = {
          text, voicePrompt: text,
          instruct: String(b.instruct || attrs.voiceNotes || ''),
          workflowValues: b.workflowValues || {},
          audioProviderId: b.audioProviderId || '',
          name: a.name || '',
          batch_id: b.id, batch_item_index: i,
        };
        input = { kind: 'asset_audio', project_id: b.projectId, asset_id: it.id, params };
      } else {
        const s = shotRows.get(it.id) || {};
        const extra = parseJson(s.extra, {});
        const vg = shotSetups.get(it.id)?.videoGen || {};
        params = {
          ...(b.engine ? { engine: b.engine } : {}),
          prompt: shotH3Prompts.get(it.id) || shotPrompts.get(it.id) || s.prompt || s.visual || '',
          choiceId: vg.choiceId || undefined,
          workflowValues: vg.workflowValues || undefined,
          seconds: vg.seconds || undefined,
          seed: vg.seed || undefined,
          firstFrame: toFrame(s.start_image || extra.start_image || s.scene_asset_id || ''),
          endFrame: toFrame(s.end_image || extra.end_image || ''),
          ...(b.consistencyThreshold !== '' && b.consistencyThreshold !== undefined ? { consistency_threshold: b.consistencyThreshold } : {}),
          ...(b.maxRetries !== '' && b.maxRetries !== undefined ? { max_retries: b.maxRetries } : {}),
          ...(b.seamMode !== '' && b.seamMode !== undefined ? { seam_mode: b.seamMode } : {}),
          batch_id: b.id, batch_item_index: i,
        };
        input = { kind: 'shot_video', project_id: b.projectId, episode_id: s.episode_id || '', shot_id: it.id, params };
      }
      const task = enqueueTask(input);
      it.taskId = task.id;
      if (task.detail) it.summary = task.detail;
      emit(b, 'item', { index: i, total: b.items.length, done: b.done, failed: b.failed, item: { ...it } });
    }
    await new Promise(resolve => {
      const timer = setInterval(() => {
        let allDone = true;
        for (let i = 0; i < b.items.length; i++) {
          const it = b.items[i];
          if (!it.taskId || ['completed', 'failed', 'cancelled'].includes(it.status)) continue;
          const row = get('SELECT status, detail, error FROM dm_tasks WHERE id=?', [it.taskId]);
          if (!row) continue;
          if (row.status === 'running') {
            const summary = String(row.detail || '执行中…');
            if (it.status !== 'running' || it.summary !== summary) updateItem(b, i, { status: 'running', summary });
          }
          else if (['completed', 'failed', 'cancelled'].includes(row.status)) {
            const imagePath = b.kind === 'asset_image' && row.status === 'completed' ? assetPaths.get(it.id) || '' : '';
            let audioPath = '';
            if (b.kind === 'asset_audio' && row.status === 'completed') {
              const a = get('SELECT image_path FROM dm_assets WHERE id=?', [it.id]);
              audioPath = a?.image_path || '';
            }
            updateItem(b, i, {
              status: row.status,
              summary: row.status === 'failed' ? (row.error || row.detail || '失败') : (row.detail || '完成'),
              ...(imagePath ? { image_path: imagePath } : {}),
              ...(audioPath ? { audio_path: audioPath } : {}),
            });
          } else allDone = false;
        }
        if (b.cancelled || b.items.every(x => ['completed', 'failed', 'cancelled'].includes(x.status))) {
          clearInterval(timer);
          resolve();
        }
      }, 350);
    });
  } finally {
    finish(b, b.cancelled ? 'cancelled' : b.failed ? 'partial' : 'completed');
  }
}
