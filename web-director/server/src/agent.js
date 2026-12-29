import fs from 'node:fs';
import path from 'node:path';
import { all, get, run, now, uid, parseJson, pickFields, insertRow, safeMediaPath } from './db.js';
import { loadStudio, getProposalPayload, setProposalPayload, createTask } from './actions.js';
import { setLock } from './asset-manager.js';
import { getConfig } from './config.js';
import { localGenerate, llmGenerate, testLlmConnection, listLlmModels, resolveLlmConfig, listLlmProviderOptions } from './providers.js';
import { getAgentRuntimeSettings } from './platform-settings.js';
import { extractScriptText } from './script-text.js';

/** In-process concurrency gate driven by dm_agent_concurrency (original Agent setting). */
const gate = { active: 0, queue: [] };
function acquireSlot(limit) {
  return new Promise(resolve => {
    const grant = () => { gate.active++; resolve(releaseSlot); };
    if (gate.active < limit) grant();
    else gate.queue.push(grant);
  });
}
function releaseSlot() {
  gate.active = Math.max(0, gate.active - 1);
  const next = gate.queue.shift();
  if (next) next();
}

/**
 * Full built-in skill catalog aligned with the original Director
 * skillFunctionCatalog.json + agent-88f42351.js. `local` maps a skill to its
 * local-template generator family; `stage` groups it in the skill dropdown.
 */
const S = (key, name, stage, kind, local, description, expectedKeys) =>
  ({ key, name, stage, kind, local, description, expectedKeys: expectedKeys || [] });

export const SKILLS = [
  // 选题立项
  S('drama-topic', '选题策划', 'topic', 'topic', 'topic', '从灵感生成完整选题 JSON：title/direction/genre/audience/style/tone/ending/episodeCount/durationMinutes/language/supplements', ['topic']),
  S('drama-topic-from-script', '选题立项-从剧本', 'topic', 'topic', 'topic', '从剧本反推选题设定', ['topic']),
  // 创作大纲
  S('drama-01-outline', '创作大纲', 'outline', 'outline', 'outline', '生成十章创作大纲：世界观/人物/三幕/爽点/节奏/分集/付费卡点', ['outline']),
  S('drama-01-outline-from-script', '大纲-从剧本', 'outline', 'outline', 'outline', '按拆分原文生成创作大纲', ['outline']),
  S('drama-01-outline-check-from-script', '大纲检查与修订', 'outline', 'outline_check', 'outline_check', '对照原文检查大纲问题或修订', ['issues', 'outline']),
  // 资产：角色 / 场景 / 道具 / 站位
  S('drama-02-character', '人物画像', 'assets', 'asset', 'asset:character', '生成角色设定与身份锁', ['assets']),
  S('drama-02-character-gap', '补齐缺失角色', 'assets', 'asset', 'asset:character', '分析剧本并只补还没有的角色', ['assets']),
  S('drama-03-scene', '场景信息', 'assets', 'asset', 'asset:scene', '生成场景设定与空景提示词', ['assets']),
  S('drama-03-scene-gap', '补齐缺失场景', 'assets', 'asset', 'asset:scene', '分析剧本并只补还没有的场景', ['assets']),
  S('drama-03-prop', '道具信息', 'assets', 'asset', 'asset:prop', '生成关键道具设定', ['assets']),
  S('drama-03-prop-gap', '补齐缺失道具', 'assets', 'asset', 'asset:prop', '分析剧本并只补还没有的道具', ['assets']),
  S('drama-03-standing', '站位信息', 'assets', 'asset', 'asset:standing', '生成人物站位与调度卡', ['assets']),
  S('drama-03-standing-gap', '补齐缺失站位', 'assets', 'asset', 'asset:standing', '对照剧本只补还没有的站位卡', ['assets']),
  // 资产提示词与出图
  S('image-character', '角色图片提示词', 'assets', 'asset_prompt', 'asset_prompt:character', '生成角色参考图提示词', ['asset_updates']),
  S('image-character-zh', '角色图片提示词·中文', 'assets', 'asset_prompt', 'asset_prompt:character', '中文角色参考图提示词', ['asset_updates']),
  S('image-character-details', '角色特写·英文', 'assets', 'asset_prompt', 'asset_prompt:character', '角色特写+三视图英文提示词', ['asset_updates']),
  S('image-character-details-zh', '角色特写·中文', 'assets', 'asset_prompt', 'asset_prompt:character', '角色特写+三视图中文提示词', ['asset_updates']),
  S('image-character-details-text', '角色细节含文字·英文', 'assets', 'asset_prompt', 'asset_prompt:character', '角色局部细节英文提示词', ['asset_updates']),
  S('image-character-details-text-zh', '角色细节含文字·中文', 'assets', 'asset_prompt', 'asset_prompt:character', '角色局部细节中文提示词', ['asset_updates']),
  S('image-scene-master', '场景图片提示词', 'assets', 'asset_prompt', 'asset_prompt:scene', '生成场景空景主图提示词', ['asset_updates']),
  S('image-scene', '场景图片提示词·简版', 'assets', 'asset_prompt', 'asset_prompt:scene', '生成场景参考图提示词', ['asset_updates']),
  S('image-prop', '道具图片提示词', 'assets', 'asset_prompt', 'asset_prompt:prop', '生成道具参考图提示词', ['asset_updates']),
  S('image-standing', '站位图片提示词', 'assets', 'asset_prompt', 'asset_prompt:standing', '生成站位图提示词', ['asset_updates']),
  S('image-scene-plan', '场景平面图反推', 'assets', 'asset_prompt', 'asset_prompt:scene', '平面图反推去顶俯视提示词', ['asset_updates']),
  S('audio-voice-design', '音色提示词设计', 'assets', 'asset_prompt', 'asset_prompt:audio', '生成角色音色/TTS 提示词与 instruct', ['asset_updates']),
  S('audio-generate', '生成音频/音色', 'assets', 'asset_prompt', 'asset_prompt:audio', '调用音频服务生成音频或角色音色', ['asset_updates']),
  S('gpt-image-2', '资产出图', 'assets', 'asset_image', 'asset_image', '按资产提示词生成参考图', ['asset_updates']),
  S('scene-angle-polish', '多角度场景润色', 'assets', 'asset_prompt', 'asset_prompt:scene', '润色场景多角度提示词', ['asset_updates']),
  S('ref-layout-polish', '角色占位润色', 'assets', 'asset_prompt', 'asset_prompt:character', '润色角色占位参考提示词', ['asset_updates']),
  // 剧本
  S('drama-04-script', '写剧本', 'script', 'script', 'script', '按场次写出动作、对白、情绪与时长', ['scenes']),
  S('drama-04-script-from-script', '剧本-从原剧本', 'script', 'script', 'script', '按拆分原文写本集剧本', ['scenes']),
  S('drama-04-script-revise', '改剧本', 'script', 'script_check', 'script_check', '对照原文检测问题或修订本集剧本', ['issues', 'scenes']),
  S('drama-04-script-check-from-script', '剧本检查-从剧本', 'script', 'script_check', 'script_check', '对照拆分原文检查本集剧本问题或自动修改', ['issues', 'scenes']),
  // 分镜
  S('drama-05-board', '拆分镜', 'board', 'board', 'board', '把剧本拆成秒级镜头，含节拍、构图、转场与画面提示', ['shots']),
  S('drama-05-board-h3', '拆分镜·H3', 'board', 'board', 'board', '拆镜并附 H3 分镜图提示词', ['shots']),
  S('drama-05-add-shot', '加分镜', 'board', 'board', 'board_add', '只在末尾追加一镜，不动已有镜头', ['shots']),
  S('drama-05-revise-shot', '改这一镜分镜', 'board', 'board', 'shot_setup', '按说明修改当前镜头的分镜设定', ['shot_updates']),
  S('drama-05-shot-h3', '单镜 H3 视频提示词', 'board', 'video_prompt', 'shot_h3', '生成/修改当前镜头的 H3 视频提示词', ['updates']),
  S('drama-05-shot-h3-zh', '单镜 H3 提示词·中文', 'board', 'video_prompt', 'shot_h3', '中文单镜 H3 提示词', ['updates']),
  S('drama-05-shot-muse', '单镜 Muse 提示词', 'board', 'video_prompt', 'shot_h3', '生成单镜 Muse 视频提示词', ['updates']),
  S('drama-05-shot-muse-zh', '单镜 Muse 提示词·中文', 'board', 'video_prompt', 'shot_h3', '中文单镜 Muse 视频提示词', ['updates']),
  // 导演包
  S('drama-06-h3-prompt', '整集 H3 视频提示词', 'pack', 'video_prompt', 'pack_h3', '对照大纲、剧本与分镜，为全部镜头生成 H3 提示词', ['updates']),
  S('drama-06-muse-prompt', '整集 Muse 视频提示词', 'pack', 'video_prompt', 'pack_h3', '为全部镜头生成 Muse 视频提示词', ['updates']),
  S('h3-shot-prompt', '分镜画面提示词', 'pack', 'video_prompt', 'shot_h3', '单镜 H3 提示词 + 分镜图提示词', ['updates']),
  S('h3-prompt', '视频提示词·六段式', 'pack', 'video_prompt', 'pack_h3', '六段式视频提示词', ['updates']),
  S('drama-06-frame-prompt', '分镜图提示词', 'pack', 'video_prompt', 'frame_prompt', '为镜头生成首帧/分镜图提示词', ['updates']),
];

export function listSkills(stage) {
  return stage ? SKILLS.filter(s => s.stage === stage) : SKILLS;
}

export function getSkill(key) {
  return SKILLS.find(s => s.key === key) || null;
}

function inferSkillFromInstruction(text) {
  const t = String(text || '');
  if (/选题|题材|剧名|灵感/.test(t)) return 'drama-topic';
  if (/大纲|梗概|logline|分集/.test(t)) return 'drama-01-outline';
  if (/站位/.test(t)) return 'drama-03-standing';
  if (/场景/.test(t)) return 'drama-03-scene';
  if (/道具/.test(t)) return 'drama-03-prop';
  if (/角色|人物设定|锁定所有角色/.test(t)) return 'drama-02-character';
  if (/剧本|对白|台词|场次/.test(t)) return 'drama-04-script';
  if (/分镜|镜头表|分镜表/.test(t)) return 'drama-05-board';
  if (/提示词|prompt|H3/i.test(t)) return 'drama-06-h3-prompt';
  return 'drama-topic';
}

export function createSession(input = {}) {
  const t = now();
  // Cut stage is a local export conversation: no creative skill tag (mirrors original StageAgentPanel cut entry).
  const isCut = input.task_type === 'cut' || input.stage === 'cut' || input.stageKey === 'cut';
  const skill = isCut ? null : (getSkill(input.skill_key) || getSkill(inferSkillFromInstruction(input.title)));
  const row = {
    id: uid('sess'),
    task_type: input.task_type || skill?.stage || 'chat',
    title: input.title || skill?.name || '新对话',
    project_id: input.project_id || '',
    episode_id: input.episode_id || '',
    skill_key: isCut ? '' : (input.skill_key || skill?.key || 'drama-topic'),
    model: resolveLlmConfig(input).baseUrl ? (input.model || resolveLlmConfig(input).model) : 'local-template',
    meta: JSON.stringify(input.meta || {}),
    created_at: t, updated_at: t,
  };
  return insertRow('dm_agent_sessions', row);
}

export function appendMessage(sessionId, role, text, meta = {}, skill = '') {
  const t = now();
  const row = {
    id: uid('msg'), session_id: sessionId, role, skill,
    text: String(text || ''), meta: JSON.stringify(meta), created_at: t,
    summary: String(text || '').slice(0, 120),
  };
  return insertRow('dm_agent_messages', row);
}

/** Turn metadata recorded on each message (mirrors original StageAgentPanel / dsh-turns status line). */
export function turnMeta(fields = {}) {
  const out = {};
  for (const k of ['skill_key', 'skill_name', 'engine', 'model', 'provider', 'stage', 'action',
    'nodeAction', 'opScope', 'status', 'duration_ms', 'warning', 'batch', 'error',
    'source', 'task_id', 'proposal_id', 'started_at', 'finished_at',
    'asset_id', 'asset_name', 'asset_kind', 'shot_id', 'episode_id', 'episode_label', 'quick_label']) {
    if (fields[k] !== undefined && fields[k] !== null && fields[k] !== '') out[k] = fields[k];
  }
  return out;
}

function episodeLabelOf(studio, episodeId) {
  if (!episodeId) return '';
  const ep = (studio?.episodes || []).find(e => String(e.id) === String(episodeId));
  return ep ? `第 ${ep.number} 集${ep.title ? ' · ' + ep.title : ''}` : '';
}

/** Persisted generation records (yellow quick-tag / chat turns) for later review. */
export function listAgentRecords(projectId, stage = '') {
  const epMap = new Map(all('SELECT id, number, title FROM dm_episodes')
    .map(e => [String(e.id), `第 ${e.number} 集${e.title ? ' · ' + e.title : ''}`]));
  const rows = projectId
    ? all(`SELECT m.*, s.title AS session_title, s.task_type AS session_task_type
           FROM dm_agent_messages m JOIN dm_agent_sessions s ON m.session_id=s.id
           WHERE s.project_id=? AND m.role='user' ORDER BY m.created_at DESC LIMIT 400`, [projectId])
    : all(`SELECT m.*, s.title AS session_title, s.task_type AS session_task_type
           FROM dm_agent_messages m JOIN dm_agent_sessions s ON m.session_id=s.id
           WHERE m.role='user' ORDER BY m.created_at DESC LIMIT 400`);
  return rows.map(r => {
    let meta = {};
    try { meta = JSON.parse(r.meta || '{}') || {}; } catch { meta = {}; }
    return {
      id: r.id, session_id: r.session_id, session_title: r.session_title || '',
      text: r.text, created_at: r.created_at,
      quick_label: meta.quick_label || '',
      episode_label: meta.episode_label || epMap.get(String(meta.episode_id || '')) || '',
      episode_id: meta.episode_id || '', skill_name: meta.skill_name || '',
      stage: meta.stage || r.session_task_type || '',
    };
  }).filter(r => !stage || r.stage === stage);
}

function llmTag(input) {
  const cfg = resolveLlmConfig(input);
  return { model: cfg.model || '', provider: cfg.label || cfg.provider || '' };
}

function proposalTitle(skill, instruction) {
  const base = skill?.name || '生成提案';
  const hint = String(instruction || '').trim().split(/[，,。\n]/)[0].slice(0, 24);
  return hint ? `${base} · ${hint}` : `${base}提案`;
}

function makeProposal({ projectId, episodeId, sessionId, skill, payload, summary, engine, kindOverride, titleOverride }) {
  const t = now();
  const id = uid('prop');
  const row = {
    id, session_id: sessionId, project_id: projectId, episode_id: episodeId || '',
    kind: kindOverride || skill?.kind || 'topic', status: 'pending',
    title: titleOverride || proposalTitle(skill, summary), summary: String(summary || '').slice(0, 400),
    skill_key: skill?.key || '', payload: '{}', created_at: t, updated_at: t,
  };
  insertRow('dm_agent_proposals', row);
  setProposalPayload(id, payload);
  return { ...row, payload, detached_payload: payload };
}

const ASSET_KIND_LABEL = { character: '角色', scene: '场景', prop: '道具', standing: '站位', audio: '音频', video: '视频', reference: '参考图' };
const PROMPT_SKILL_BY_KIND = {
  character: 'image-character-details-zh', scene: 'image-scene-master', prop: 'image-prop',
  standing: 'image-standing', audio: 'audio-voice-design', video: 'drama-05-shot-h3', reference: 'image-scene',
};

/** Batch prompt generation for every (or selected) asset of one type, mirroring the
 *  original StageAgentPanel batch flow (checkboxes 补全信息 / 生成提示词 → 批量提示词已写入).
 *  Generates one tailored prompt per asset and returns a single approvable proposal. */
async function runAssetPromptBatch(input, session, studio, context, effectiveInstruction) {
  const kind = ASSET_KIND_LABEL[context.assetKind] ? context.assetKind : 'character';
  const noun = ASSET_KIND_LABEL[kind];
  const skillKey = input.skill_key || input.skillKey || PROMPT_SKILL_BY_KIND[kind] || 'image-character-details-zh';
  const skill = getSkill(skillKey) || { key: skillKey, name: `${noun}图片提示词`, kind: 'asset_prompt', stage: 'assets', expectedKeys: ['asset_updates'] };
  const ids = Array.isArray(input.assetIds) ? input.assetIds.map(String) : null;
  const targets = (studio?.assets || []).filter(a => a.type === kind
    && (!ids || ids.includes(String(a.id)))
    && (!a.locked || input.includeLocked === true));
  const llmCfg = resolveLlmConfig(input);
  const runtime = getAgentRuntimeSettings();
  const engine = (llmCfg.baseUrl && input.local !== true) ? 'openai-compatible' : 'local-template';
  const updates = [];
  const errors = [];
  for (const asset of targets) {
    const opts = { ...input, sessionId: '', nodeAction: `asset_prompt:${kind}`, opScope: 'single',
      assetId: asset.id, assetKind: kind, skillKey: skill.key, local: input.local };
    const perAssetInstruction = `为${noun}「${asset.name || '未命名'}」(id=${asset.id})生成与项目设定一致${kind === 'audio' ? '音色/TTS' : '图片'}提示词；${String(input.instruction || '').replace(/^【当前节点上下文】[\s\S]*$/, '').trim() || '按现有设定与风格锁撰写'}。`;
    try {
      const r = engine === 'openai-compatible'
        ? await llmGenerate(skill, studio, perAssetInstruction, skill.expectedKeys, opts)
        : localGenerate(skill.key, studio, perAssetInstruction, { ...context, ...opts });
      const u = (r?.payload?.asset_updates || []).find(x => String(x?.id) === String(asset.id))
        || (r?.payload?.asset_updates || [])[0];
      if (u && u.id) updates.push({ ...u, id: asset.id });
    } catch (e) { errors.push(`${asset.name || asset.id}: ${e.message}`); }
  }
  const summary = `批量生成 ${updates.length}/${targets.length} 个${noun}提示词${errors.length ? `（${errors.length} 项失败）` : ''}${engine === 'openai-compatible' ? '' : '（本地模板）'}`;
  const reply = `【${engine === 'openai-compatible' ? '模型生成' : '本地模板生成'}】${summary}\n已生成待审批提案，确认采用后写入本阶段草稿。`;
  const batchInfo = { total: targets.length, done: updates.length, noun, failed: errors.length };
  const tag = llmTag(input);
  appendMessage(session.id, 'user', input.instruction || `批量生成${noun}提示词`,
    turnMeta({ skill_key: skill.key, skill_name: skill.name, stage: 'assets', action: 'asset_prompt_batch', batch: batchInfo, ...tag }), skill.key);
  const taskRef = createTask({
    project_id: input.project_id || session.project_id, kind: 'agent', action: 'agent_run',
    action_name: `${skill.name} · 批量提示词`,
    status: errors.length ? 'failed' : 'completed',
    detail: errors.length ? errors.join('；') : summary,
    params: { session_id: session.id, skill_key: skill.key, proposal_id: '', engine },
  });
  if (!errors.length) run('UPDATE dm_tasks SET finished_at=? WHERE id=?', [now(), taskRef.id]);
  appendMessage(session.id, 'assistant', reply,
    turnMeta({ engine, skill_key: skill.key, skill_name: skill.name, stage: 'assets', action: 'asset_prompt_batch',
      status: errors.length ? 'failed' : 'completed', batch: batchInfo, warning: errors.length ? errors.join('；') : '',
      task_id: taskRef.id, ...tag }), skill.key);
  run('UPDATE dm_agent_sessions SET updated_at=? WHERE id=?', [now(), session.id]);
  const proposal = updates.length ? makeProposal({
    projectId: input.project_id || session.project_id,
    episodeId: input.episode_id || input.episodeId || session.episode_id,
    sessionId: session.id, skill, payload: { asset_updates: updates, generatedBy: engine },
    summary, engine, titleOverride: `批量${noun}提示词（${updates.length} 项）`,
  }) : null;
  if (proposal) run('UPDATE dm_agent_messages SET meta=? WHERE id=(SELECT id FROM dm_agent_messages WHERE session_id=? AND role=\'assistant\' ORDER BY created_at DESC LIMIT 1)',
    [JSON.stringify(turnMeta({ engine, skill_key: skill.key, skill_name: skill.name, stage: 'assets', action: 'asset_prompt_batch',
      status: errors.length ? 'failed' : 'completed', batch: batchInfo, warning: errors.length ? errors.join('；') : '',
      proposal_id: proposal.id, task_id: taskRef.id, ...tag })), session.id]);
  return {
    session: get('SELECT * FROM dm_agent_sessions WHERE id=?', [session.id]),
    messages: all('SELECT * FROM dm_agent_messages WHERE session_id=? ORDER BY created_at', [session.id]),
    proposal, task: taskRef, engine, warning: errors.length ? errors.join('；') : null, direct: false, message: reply,
  };
}


/** Direct local action `lockAll` — mirrors original applyCharacterLock (no LLM call). */
function applyDirectLock(input, session) {
  const { projectId = '' } = input;
  const kind = ASSET_KIND_LABEL[input.assetKind] ? input.assetKind : 'character';
  const noun = ASSET_KIND_LABEL[kind];
  const scopeId = input.opScope === 'single' ? String(input.assetId || input.scopeId || '') : '';
  const assets = projectId
    ? all('SELECT id FROM dm_assets WHERE project_id=? AND type=?', [projectId, kind])
    : [];
  const ids = scopeId ? assets.filter(a => a.id === scopeId).map(a => a.id) : assets.map(a => a.id);
  if (projectId && ids.length) setLock(projectId, { ids, locked: true });
  const label = `${scopeId ? '' : '所有'}${noun}`;
  appendMessage(session.id, 'user', `锁定${label}`, { skill_key: session.skill_key, action: 'lockAll' }, session.skill_key);
  const reply = ids.length ? `已锁定${label}（共 ${ids.length} 项），锁定后视为定稿，批量出图会跳过。` : `当前没有可锁定的${noun}。`;
  appendMessage(session.id, 'assistant', reply, { engine: 'local-action', skill_key: session.skill_key, action: 'lockAll' }, session.skill_key);
  run('UPDATE dm_agent_sessions SET updated_at=? WHERE id=?', [now(), session.id]);
  return { session: get('SELECT * FROM dm_agent_sessions WHERE id=?', [session.id]), messages: all('SELECT * FROM dm_agent_messages WHERE session_id=? ORDER BY created_at', [session.id]), proposal: null, task: null, engine: 'local-action', warning: null, direct: true, message: reply };
}

/** Execute one agent turn: persist user message, run provider, create proposal + task. */
export async function runAgent(input = {}) {
  const { projectId = '', instruction = '' } = input;
  let session = input.sessionId ? get('SELECT * FROM dm_agent_sessions WHERE id=?', [input.sessionId]) : null;
  if (!session) session = createSession({ project_id: projectId, ...input });
  const nodeStage = input.stage || input.stageKey || '';
  const skillKey = input.skill_key || session.skill_key
    || (nodeStage === 'cut' || session.task_type === 'cut' ? '' : inferSkillFromInstruction(instruction));
  const skill = getSkill(skillKey) || {
    key: skillKey, name: skillKey || '成片',
    kind: nodeStage === 'cut' ? 'cut' : (nodeStage === 'pack' ? 'video_prompt' : 'topic'),
    stage: nodeStage || 'topic', local: nodeStage === 'cut' ? 'cut' : '',
    expectedKeys: nodeStage === 'cut' ? ['data'] : ['topic'],
  };
  if (session.skill_key !== skill.key) {
    run('UPDATE dm_agent_sessions SET skill_key=?, updated_at=? WHERE id=?', [skill.key, now(), session.id]);
    session.skill_key = skill.key;
  }

  // Mirrors original applyCharacterLock / he(kind).lockAll: direct write, no LLM.
  if (input.action === 'lockAll') return applyDirectLock(input, session);

  const startedAt = Date.now();
  const tag = llmTag(input);

  const studio = projectId ? loadStudio(projectId) : null;
  const projectExtra = studio?.project?.extra || {};
  const contracts = projectExtra.stage_contracts || {};
  const contract = String(contracts[skill.stage] || '').trim();
  // Context passthrough mirrors original StageAgentEntry props: opScope / assetKind / assetId / shotId / etc.
  const context = {
    op: input.op || '',
    action: input.action || '',
    opScope: input.opScope || 'all',
    assetKind: ASSET_KIND_LABEL[input.assetKind] ? input.assetKind : (input.hostAssetKind || input.assetKind || ''),
    assetId: input.assetId || input.scopeId || '',
    assetIds: Array.isArray(input.assetIds) ? input.assetIds.map(String) : [],
    shotId: input.shotId || input.selected_shot_id || '',
    episodeId: input.episode_id || input.episodeId || '',
    phraseSet: input.phraseSet || '',
    scriptOrigin: input.scriptOrigin === true ? 'script' : (input.scriptOrigin || (projectExtra.mode === 'script' ? 'script' : (projectExtra.scriptOrigin || ''))),
    nodeAction: input.nodeAction || input.taskType || input.task_type || '',
    taskType: input.taskType || input.task_type || '',
    stage: input.stage || input.stageKey || '',
    stageKey: input.stageKey || input.stage || '',
    webSearch: Boolean(input.web_search),
    skillKey: skill.key,
    local: input.local || skill.local,
  };
  const contextAsset = (studio?.assets || []).find(a => String(a.id) === String(context.assetId));
  const assetLabel = {
    asset_id: contextAsset?.id || context.assetId || '',
    asset_name: input.asset_name || contextAsset?.name || '',
    asset_kind: context.assetKind || contextAsset?.type || '',
    shot_id: context.shotId || '',
    episode_id: context.episodeId || '',
    episode_label: input.episode_label || episodeLabelOf(studio, context.episodeId),
    quick_label: input.quick_label || '',
  };
  appendMessage(session.id, 'user', instruction, turnMeta({
    skill_key: skill.key, skill_name: skill.name, stage: context.stage || skill.stage,
    action: context.action, nodeAction: context.nodeAction, opScope: context.opScope,
    source: input.source || '', ...assetLabel,
  }), skill.key);
  const contextLines = [
    context.op && `操作类型：${context.op}`,
    context.assetKind && `资产类别：${ASSET_KIND_LABEL[context.assetKind] || context.assetKind}（${context.assetKind}）`,
    context.assetId && `当前资产 ID：${context.assetId}`,
    context.opScope === 'single' && `作用范围：仅当前选中项`,
    context.shotId && `当前镜头 ID：${context.shotId}`,
    context.scriptOrigin && `剧本来源：${context.scriptOrigin}`,
  ].filter(Boolean);
  let effectiveInstruction = [
    instruction,
    contextLines.length ? `【当前节点上下文】\n${contextLines.join('\n')}` : '',
    contract ? `【本阶段创作约定，必须优先遵守】\n${contract}` : '',
  ].filter(Boolean).join('\n\n');
  // 从剧本开始：把已上传原文按阶段注入，确保真实模型基于原作分析而非只收到一句指令。
  const novelPath = String(projectExtra.novel_file_path || projectExtra.novelFilePath || '');
  if (novelPath && (context.scriptOrigin === 'script' || skill.stage === 'topic' || skill.stage === 'outline' || skill.stage === 'script')) {
    try {
      const abs = safeMediaPath(novelPath, projectId);
      if (abs && fs.existsSync(abs)) {
        const scriptText = extractScriptText(fs.readFileSync(abs), path.extname(abs));
        if (scriptText) {
          const maxChars = skill.stage === 'topic' ? 24000 : 36000;
          effectiveInstruction += `\n\n【已上传剧本原文（${scriptText.length} 字）】\n${scriptText.slice(0, maxChars)}${scriptText.length > maxChars ? '\n…（原文截断，请以已给出部分为准）' : ''}`;
        }
      }
    } catch { /* 原文读取失败不阻断 Agent 流程 */ }
  }
  if (input.nodeAction === 'asset_prompt_batch' || input.batchPrompts === true) {
    return runAssetPromptBatch(input, session, studio, context, effectiveInstruction);
  }
  // 成片节点不调用创作 LLM：导出流程由页面时间轴与合成任务执行，Agent 只给操作答复。
  if (skill.kind === 'cut' || context.stage === 'cut' || context.stageKey === 'cut') {
    const shotCount = studio?.shots?.length || 0;
    const reply = `成片节点当前有 ${shotCount} 个镜头。请在「成片」页确认镜头顺序与配音/BGM 后执行合成导出；Agent 不在该节点生成文本提案。`;
    appendMessage(session.id, 'assistant', reply, turnMeta({ engine: 'local-action', skill_key: skill.key,
      skill_name: skill.name, stage: 'cut', status: 'completed', duration_ms: Date.now() - startedAt, ...assetLabel }), skill.key);
    run('UPDATE dm_agent_sessions SET updated_at=? WHERE id=?', [now(), session.id]);
    return { session: get('SELECT * FROM dm_agent_sessions WHERE id=?', [session.id]),
      messages: all('SELECT * FROM dm_agent_messages WHERE session_id=? ORDER BY created_at', [session.id]),
      proposal: null, task: null, engine: 'local-action', warning: null, direct: true, message: reply };
  }

  const llmCfg = resolveLlmConfig(input);
  const runtime = getAgentRuntimeSettings();
  let result, warning = null, engine = 'local-template';
  if (llmCfg.baseUrl && input.local !== true) {
    const release = await acquireSlot(runtime.concurrency);
    try {
      result = await llmGenerate(skill, studio, effectiveInstruction, skill.expectedKeys, { ...input, sessionId: session.id });
      engine = result.engine;
      result.payload = result.payload || null;
    } catch (e) {
      warning = `LLM 调用失败（${llmCfg.label} / ${llmCfg.model}：${e.message}），已回退本地模板引擎`;
      result = localGenerate(skill.key, studio, effectiveInstruction, context);
    } finally { release(); }
  } else {
    result = localGenerate(skill.key, studio, effectiveInstruction, context);
  }

  const reply = result.reply || (result.payload
    ? `【${engine === 'openai-compatible' ? '模型生成' : '本地模板生成'}】${result.summary || '已生成结构化提案'}\n已生成待审批提案，确认采用后写入本阶段草稿，再点击「确认完成」进入下一阶段。`
    : result.summary || '已完成');
  let proposal = null;
  if (result.payload && typeof result.payload === 'object') {
    proposal = makeProposal({
      projectId: projectId || session.project_id,
      episodeId: input.episode_id || input.episodeId || session.episode_id,
      sessionId: session.id, skill, payload: result.payload,
      summary: result.summary, engine,
      kindOverride: context.nodeAction === 'add_episodes' ? 'add_episodes' : '',
      titleOverride: context.nodeAction === 'add_episodes' ? '加一集草稿' : '',
    });
  }

  const task = createTask({
    project_id: projectId || session.project_id,
    kind: 'agent',
    action: 'agent_run',
    action_name: `${skill.name} · ${engine === 'openai-compatible' ? 'LLM 生成' : '本地模板生成'}`,
    status: warning ? 'failed' : 'completed',
    detail: warning || result.summary || reply,
    params: { session_id: session.id, skill_key: skill.key, proposal_id: proposal?.id || '', engine },
  });
  if (!warning) run('UPDATE dm_tasks SET finished_at=? WHERE id=?', [now(), task.id]);

  appendMessage(session.id, 'assistant', warning ? `${warning}\n\n${reply}` : reply, turnMeta({
    engine, skill_key: skill.key, skill_name: skill.name, stage: context.stage || skill.stage,
    action: context.action, nodeAction: context.nodeAction, status: warning ? 'failed' : 'completed',
    duration_ms: Date.now() - startedAt, warning: warning || '', proposal_id: proposal?.id || '', task_id: task.id,
    ...assetLabel,
    ...(engine === 'openai-compatible' ? tag : {}),
  }), skill.key);
  run('UPDATE dm_agent_sessions SET updated_at=? WHERE id=?', [now(), session.id]);
  return {
    session: get('SELECT * FROM dm_agent_sessions WHERE id=?', [session.id]),
    messages: all('SELECT * FROM dm_agent_messages WHERE session_id=? ORDER BY created_at', [session.id]),
    proposal, task, engine, warning,
  };
}

export function listProposals(projectId) {
  const rows = projectId
    ? all('SELECT * FROM dm_agent_proposals WHERE project_id=? ORDER BY created_at DESC', [projectId])
    : all('SELECT * FROM dm_agent_proposals ORDER BY created_at DESC LIMIT 100');
  return rows.map(p => ({ ...p, payload: getProposalPayload(p.id) || parseJson(p.payload) }));
}

export { testLlmConnection, listLlmModels, resolveLlmConfig, listLlmProviderOptions };
