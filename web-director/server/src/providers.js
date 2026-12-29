import http from 'node:http';
import https from 'node:https';
import { getConfig } from './config.js';
import { all } from './db.js';
import { getAgentRuntimeSettings, getPlatformSettings } from './platform-settings.js';
import { findPreset, presetsForSection, ZHIPU_FREE_MODELS } from '../../web/src/common/providerPresets.js';
import { expandFlatOutline } from './project-manager.js';

/** Resolve the effective LLM provider.
 *  Original platform model: presets are templates only; configured Rows = builtin (zhipu/ollama)
 *  + custom providers (pm_custom_llm_providers), and dm_agent_default_provider points to their key
 *  (`zhipu` / `ollama` / `custom:<id>`). config.json is the WebGUI standalone fallback.
 *  `override` lets the Agent dock / settings test pick a provider/model for one call without mutating DB state. */
export function resolveLlmConfig(override = {}) {
  const cfg = getConfig().llm;
  const runtime = getAgentRuntimeSettings();
  const key = String(override.providerId || override.provider || runtime.defaultProvider || '').trim();
  const p = key && key !== 'config' ? resolveProviderById(key) : null;
  let baseUrl = cfg.baseUrl;
  let apiKey = cfg.apiKey;
  let model = cfg.model;
  let api = 'openai-completions';
  let label = 'config.json';
  let source = 'config';
  if (p) {
    baseUrl = p.baseUrl || baseUrl;
    apiKey = p.apiKey || '';
    model = p.model || p.expandModel || p.reverseModel || p.models?.[0] || model;
    api = p.api || api;
    label = p.name || p.id;
    source = p.source || 'custom';
  }
  if (override.baseUrl) { baseUrl = override.baseUrl; label = override.provider || label; }
  if (override.apiKey !== undefined) apiKey = override.apiKey;
  if (override.api) api = override.api;
  if (override.model) model = override.model;
  return {
    baseUrl, apiKey, model, api, label, source,
    providerId: p ? (source === 'custom' ? `custom:${p.id}` : source === 'builtin' ? `builtin:${p.id}` : `preset:${p.id}`) : 'config',
    timeoutMs: override.timeoutMs || runtime.timeoutSec * 1000 || cfg.timeoutMs,
    maxTokens: override.maxTokens || runtime.maxTokens,
  };
}

/** Resolve any provider key (custom:<id> / preset:<id> / builtin:<id> / <id> / config) to a concrete endpoint. */
export function resolveProviderById(providerId) {
  const id = String(providerId || '').trim();
  const settings = getPlatformSettings();
  const basic = settings?.sections?.basic || {};
  const agent = settings?.sections?.agent || {};
  const custom = basic.llmProviders || [];
  const rawId = id.replace(/^(custom|preset|builtin):/, '');
  if (id === 'config') {
    const c = getConfig().llm;
    return { id: 'config', name: 'config.json', baseUrl: c.baseUrl, apiKey: c.apiKey, model: c.model, api: 'openai-completions', source: 'config' };
  }
  const c = custom.find(p => String(p.id) === rawId);
  if (c) {
    const models = Array.isArray(c.models) ? c.models.map(m => typeof m === 'string' ? m : m.name).filter(Boolean) : [];
    return { id: c.id, name: c.name || c.id, baseUrl: c.baseUrl || '', apiKey: c.apiKey || '', model: c.model || c.expandModel || c.reverseModel || models[0] || '', expandModel: c.expandModel || '', reverseModel: c.reverseModel || '', api: c.api || 'openai-completions', kind: c.kind || '', models, source: 'custom' };
  }
  if (rawId === 'zhipu' || rawId === 'ollama') {
    const b = agent[rawId] || {};
    const saved = Array.isArray(b.models) ? b.models : [];
    const defaults = rawId === 'zhipu' ? [...ZHIPU_FREE_MODELS] : [];
    const models = [...new Set([...defaults, ...saved, b.expandModel, b.reverseModel].filter(Boolean))];
    return { id: rawId, name: rawId === 'zhipu' ? '内置 · 智谱 GLM' : '内置 · Ollama', baseUrl: b.baseUrl || '', apiKey: b.apiKey || '', model: b.expandModel || b.reverseModel || models[0] || '', expandModel: b.expandModel || '', reverseModel: b.reverseModel || '', api: 'openai-completions', kind: rawId, models, source: 'builtin' };
  }
  const preset = findPreset(rawId);
  if (preset) {
    return { id: preset.id, name: preset.name, baseUrl: preset.baseUrl, apiKey: '', model: preset.models?.[0] || '', api: preset.api || 'openai-completions', kind: preset.kind || '', models: preset.models || [], source: 'preset' };
  }
  return null;
}

export function listLlmProviderOptions() {
  const settings = getPlatformSettings();
  const basic = settings?.sections?.basic || {};
  const agent = settings?.sections?.agent || {};
  const providers = (basic.llmProviders || []).map(p => ({
    id: p.id,
    name: p.name || p.id,
    baseUrl: p.baseUrl || '',
    hasApiKey: Boolean(p.apiKey),
    api: p.api || 'openai-completions',
    models: Array.isArray(p.models) ? p.models.map(m => typeof m === 'string' ? m : m.name).filter(Boolean) : [],
    model: p.model || p.expandModel || p.reverseModel || '',
    expandModel: p.expandModel || '',
    reverseModel: p.reverseModel || '',
  }));
  const presets = presetsForSection('llm').map(p => ({
    id: p.id, name: p.name, baseUrl: p.baseUrl, api: p.api || 'openai-completions', kind: p.kind || '',
    hasApiKey: false, models: p.models || [], hint: p.hint || '', source: 'preset',
  }));
  const builtins = ['zhipu', 'ollama'].map(k => resolveProviderById(k)).filter(Boolean).map(p => ({
    id: p.id, name: p.name, baseUrl: p.baseUrl, api: p.api, kind: p.kind,
    hasApiKey: Boolean(p.apiKey), models: p.models, source: 'builtin',
  }));
  const active = resolveLlmConfig();
  return {
    defaultProvider: basic.agentDefaultProvider || '',
    runtime: getAgentRuntimeSettings(),
    agents: agent,
    providers,
    presets,
    builtins,
    configFallback: { id: 'config', name: 'config.json', baseUrl: getConfig().llm.baseUrl, model: getConfig().llm.model, hasApiKey: Boolean(getConfig().llm.apiKey), models: [] },
    active: { provider: active.label, baseUrl: active.baseUrl, model: active.model, hasApiKey: Boolean(active.apiKey) },
  };
}

/** POST JSON with an explicit total deadline.
 *  Node's built-in fetch (undici) hardcodes 300s headersTimeout/bodyTimeout, which silently
 *  overrides dm_llm_timeout_sec (default 1800s) and produces opaque "timeout" errors on long
 *  generations. node:http/https lets the configured Agent timeout be the single source of truth. */
function postJson(url, headers, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); }
    catch (e) { return reject(new Error(`无效的 LLM Base URL: ${url} (${e.message})`)); }
    const lib = u.protocol === 'https:' ? https : http;
    const payload = Buffer.from(body, 'utf8');
    const req = lib.request(u, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Accept-Encoding': 'identity',
        ...headers,
        'Content-Length': payload.length,
      },
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        clearTimeout(timer);
        resolve({ status: res.statusCode || 0, text: Buffer.concat(chunks).toString('utf8') });
      });
      res.on('error', e => { clearTimeout(timer); reject(e); });
    });
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      req.destroy(Object.assign(new Error(`LLM 请求超时（${Math.round(timeoutMs / 1000)} 秒）: ${url}`), { code: 'ETIMEDOUT' }));
    }, timeoutMs);
    req.on('error', e => { clearTimeout(timer); reject(e); });
    req.setTimeout(timeoutMs, () => {
      if (settled) return;
      settled = true;
      req.destroy(Object.assign(new Error(`LLM 请求超时（${Math.round(timeoutMs / 1000)} 秒）: ${url}`), { code: 'ETIMEDOUT' }));
    });
    req.end(payload);
  });
}

export async function llmChat(messages, opts = {}) {
  const cfg = resolveLlmConfig(opts);
  const { baseUrl, model, timeoutMs, maxTokens } = cfg;
  if (!baseUrl) throw new Error('LLM provider not configured (set baseUrl + apiKey in settings)');
  const url = baseUrl.replace(/\/+$/, '') + '/chat/completions';
  const deadline = opts.timeoutMs || timeoutMs || 60000;
  const body = JSON.stringify({
    model: opts.model || model,
    messages,
    temperature: opts.temperature ?? 0.7,
    max_tokens: opts.maxTokens || maxTokens,
    response_format: opts.json ? { type: 'json_object' } : undefined,
  });
  const started = Date.now();
  try {
    const res = await postJson(url, llmHeaders({ ...cfg, api: opts.api || cfg.api }), body, deadline);
    if (res.status < 200 || res.status >= 300) throw new Error(`LLM HTTP ${res.status}: ${res.text.slice(0, 400)}`);
    let data;
    try { data = JSON.parse(res.text); }
    catch (e) { throw new Error(`LLM 返回非 JSON（HTTP ${res.status}，${Date.now() - started}ms）：${res.text.slice(0, 300)}`); }
    const content = data.choices?.[0]?.message?.content ?? '';
    return { content, usage: data.usage || null, model: data.model || model };
  } catch (e) {
    if (e.code === 'ETIMEDOUT') throw new Error(`LLM 调用超时（模型 ${opts.model || model}，已等待 ${Math.round((Date.now() - started) / 1000)}s / 上限 ${Math.round(deadline / 1000)}s，${cfg.label} ${url}）；可在「系统设置 → Agent」调大「回复超时」`);
    throw e;
  }
}

function llmHeaders(cfg = {}) {
  const api = String(cfg.api || '').toLowerCase();
  if (api.includes('anthropic')) return {
    'x-api-key': cfg.apiKey || '',
    'anthropic-version': '2023-06-01',
    'Content-Type': 'application/json',
  };
  return cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {};
}

export async function listLlmModels(opts = {}) {
  const byId = opts.providerId ? resolveProviderById(opts.providerId) : null;
  if (byId) {
    opts = { ...opts, baseUrl: opts.baseUrl || byId.baseUrl, apiKey: opts.apiKey ?? byId.apiKey, api: opts.api || byId.api, model: opts.model || byId.model };
  }
  const cfg = resolveLlmConfig(opts);
  if (!cfg.baseUrl) return { ok: false, error: '请先填写 Base URL', models: [] };
  const base = cfg.baseUrl.replace(/\/+$/, '');
  const candidates = [/\/v\d+$/i.test(base) ? `${base}/models` : `${base}/v1/models`, `${base}/models`];
  for (const url of candidates) {
    try {
      const res = await fetch(url, {
        headers: llmHeaders({ ...cfg, api: opts.api || byId?.api }),
        signal: AbortSignal.timeout(10000),
      });
      if (res.status === 401 || res.status === 403) return { ok: false, error: `GET ${url} HTTP ${res.status}：认证失败，请检查 API Key`, models: [], url };
      if (!res.ok) continue;
      const data = await res.json();
      const raw = Array.isArray(data) ? data : (data.data || data.models || []);
      const models = raw.map(m => typeof m === 'string' ? m : (m?.id || m?.name)).filter(Boolean);
      return { ok: true, models, url, status: res.status };
    } catch (e) {
      if (url === candidates[candidates.length - 1]) return { ok: false, error: e.message, models: [], url };
    }
  }
  return { ok: false, error: `无法从 ${base} 获取模型列表（未返回 200）`, models: [] };
}

export async function testLlmConnection(opts = {}) {
  const byId = opts.providerId ? resolveProviderById(opts.providerId) : null;
  if (byId) opts = { ...opts, baseUrl: opts.baseUrl || byId.baseUrl, apiKey: opts.apiKey ?? byId.apiKey, api: opts.api || byId.api, model: opts.model || byId.model };
  const cfg = resolveLlmConfig(opts);
  if (!cfg.baseUrl) return { ok: false, error: '请先填写 Base URL' };
  try {
    const r = await llmChat([{ role: 'user', content: '回复 OK 两个字母即可。' }], { ...opts, temperature: 0, timeoutMs: 15000 });
    return { ok: true, model: r.model, preview: r.content.slice(0, 60), usage: r.usage, baseUrl: cfg.baseUrl };
  } catch (e) {
    const out = { ok: false, error: e.message, baseUrl: cfg.baseUrl };
    if (/model|404|400|401|403/i.test(e.message)) {
      const listed = await listLlmModels(opts);
      if (listed.models.length) out.models = listed.models.slice(0, 50);
      if (!listed.ok && /认证失败/.test(listed.error)) out.error = listed.error;
    }
    return out;
  }
}

export function extractJson(text) {
  if (!text) return null;
  const trimmed = String(text).trim();
  const candidates = [];
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) candidates.push(fence[1]);
  candidates.push(trimmed);
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first >= 0 && last > first) candidates.push(trimmed.slice(first, last + 1));
  for (const c of candidates) {
    try { return JSON.parse(c); } catch {}
  }
  return null;
}

/** Build a compact context snapshot for prompts. */
export function contextSummary(studio) {
  if (!studio) return {};
  const p = studio.project || {};
  const topic = studio.project?.extra?.topic || studio.topic?.data || null;
  const outline = studio.outline?.data || null;
  return {
    project: { name: p.name, logline: p.logline, aspect: p.aspect, style_lock: p.style_lock, kind: p.kind, episode_duration_sec: p.episode_duration_sec },
    topic,
    outline,
    episodes: (studio.episodes || []).map(e => ({ id: e.id, number: e.number, title: e.title, synopsis: e.synopsis })),
    scenes: (studio.scenes || []).map(s => ({ id: s.id, number: s.number, heading: s.heading,
      action: typeof s.action === 'string' ? s.action.slice(0, 4000) : s.action,
      dialogue: typeof s.dialogue === 'string' ? s.dialogue.slice(0, 4000) : s.dialogue,
      emotion: s.emotion || '', duration_sec: s.duration_sec || '' })),
    assets: (studio.assets || []).map(a => ({
      id: a.id, type: a.type, name: a.name, description: a.description?.slice(0, 120),
      image_prompt: a.image_prompt?.slice(0, 160),
      image_path: a.image_path || '',
      identity_lock: a.identity_lock || a.extra?.identityLock || a.attrs?.identityLock || '',
      voicePath: a.extra?.voicePath || a.voice_url || a.attrs?.voicePath || '',
      voice_id: a.type === 'audio' ? a.id : '',
      voiceNotes: a.extra?.voiceNotes || a.attrs?.voiceNotes || '',
      styleNotes: a.extra?.styleNotes || a.attrs?.styleNotes || '',
      negativePrompt: a.extra?.negativePrompt || a.attrs?.negativePrompt || '',
    })),
    shots: (studio.shots || []).map(s => ({
      id: s.id, episode: studio.episodes?.find(e => e.id === s.episode_id)?.number || 1,
      number: s.number, scene_id: s.scene_id || '', scene_number: s.setup?.sceneNumber || s.scene_number || 1,
      duration_sec: s.duration_sec, mode: s.mode || 'r2v', title: s.setup?.title || s.title || '',
      visual: typeof s.visual === 'string' ? s.visual.slice(0, 2000) : s.visual,
      dialogue: typeof s.dialogue === 'string' ? s.dialogue.slice(0, 1000) : s.dialogue,
      transition: s.transition || '',
      size: s.setup?.size || '', camera: s.setup?.camera || '', linkPrev: Boolean(s.setup?.linkPrev),
      continuity: s.setup?.continuity || '', hook: s.setup?.hook || '',
      soundscape: s.setup?.soundscape || '', framePrompt: s.setup?.framePrompt || s.prompt?.frame_prompt || '',
      beats: s.setup?.beats || [],
      characterIds: s.character_ids || [], sceneAssetId: s.scene_asset_id || '',
      propIds: s.prop_ids || [], voiceNames: s.setup?.voiceNames || s.voiceNames || [],
      voiceIds: s.extra?.audio_ids || s.voice_ids || [],
      prompt: typeof s.prompt === 'string' ? s.prompt.slice(0, 160) : (s.prompt?.prompt || '').slice(0, 160),
      promptStatus: s.prompt_status || 'empty',
    })),
    // 原版 includeTopic/includeOutline/includeScript/includeBoard 上下文开关：有内容即注入
    include: {
      topic: Boolean(topic && Object.keys(topic).length),
      outline: Boolean(outline && Object.keys(outline).length),
      script: (studio.scenes || []).length > 0,
      board: (studio.shots || []).length > 0,
    },
  };
}

const SYSTEM_PROMPT = `你是「导演大师」的短剧/动画短片创作 Agent，严格按用户要求的 JSON 结构输出，不输出解释文字。
保持角色、场景、道具与风格锁定的一致性；对白简洁、有冲突与钩子；分镜按秒级节拍拆分。
输出必须是合法 JSON 对象，使用中文内容；【铁律】只输出「期望 JSON 顶层键」中列出的键，禁止输出 topic / outline / scenes / shots / assets 等未被要求的顶层键，禁止输出整套项目数据。
updates 数组元素字段：{ "id": "当前镜头ID", "prompt": "视频生成提示词（含 detailed_description 与 negative_prompt）", "frame_prompt": "分镜图提示词" }；id 必须取自「当前项目上下文」中已有镜头的 id，不得编造。
shot_updates 数组元素字段：{ "id": "当前镜头ID", "visual": "画面描述", "dialogue": "对白", "duration_sec": 3 }；id 必须取自已有镜头 id。
asset_updates 数组元素字段：{ "id": "当前资产ID", "description": "设定描述", "identity_lock": "身份锁定要点", "negativePrompt": "负面提示词", "styleNotes": "画风说明", "voiceNotes": "音色说明", "voicePrompt": "音频/TTS 生成提示词", "image_prompt": "参考图提示词" }；id 必须取自已有资产 id。资产画像/补全技能只写设定与身份锁，不改写已有 image_prompt；只有图片提示词技能才写 image_prompt，音频提示词技能才写 voiceNotes（音色设计说明/instruct）与 voicePrompt（不超过120字的朗读文本）。
scenes 数组元素字段：{ "episode": 1, "number": 1, "heading": "场次标题", "action": "动作", "dialogue": "对白", "emotion": "情绪", "duration_sec": 8, "visual": "画面描述" }；episode 为从 1 开始的集号，number 为从 1 开始的场次序号。
shots 数组元素字段（与原版分镜表对齐，必须绑定上下文中的资产 ID，禁止编造 ID）：{ "number": 1, "sceneId": "当前场次ID", "sceneNumber": 1, "durationSec": 3, "mode": "r2v", "title": "镜头标题", "visual": "秒级画面描述", "dialogue": "对白/旁白", "transition": "切", "size": "wide|medium|close|closeup|detail", "camera": "Static Shot|Pan|Tracking|...", "linkPrev": true, "continuity": "与前镜衔接", "hook": "钩子", "framePrompt": "中文分镜图提示词", "soundscape": "声景/环境音", "characterIds": ["本镜出现的角色资产ID"], "sceneAssetId": "本镜场景资产ID（复用同一地点同一张图）", "propIds": ["本镜出现的道具资产ID"], "voiceNames": ["本镜说话角色名，须有对应音色"], "prompt": "H3 六段式视频提示词（subject_definitions/summary/retention_analysis/detailed_description/overall_soundscape/non_diegetic_music，用 <Subject N> 对应 <Picture N> 锁定参考图）" }；每个分集至少 3 个镜头，number 为从 1 开始的连续序号；所有 characterIds/sceneAssetId/propIds 必须取自「当前项目上下文」assets 的真实 ID，同一地点/角色/道具必须复用同一 ID 保证成片一致。连续镜头的平滑约束：同一集第 2 镜起 linkPrev 设为 true、transition 默认「切」（导出时自动补 0.4 秒短淡化）；visual 与 continuity 写清本镜首态→尾态的动作/光影过渡，保持机位、景别、人物站位与光线稳定，禁止跳切、分屏、拼图或多格画面；首尾帧锚定与降级由项目「平滑过渡」配置自动决定，不要在镜头 JSON 中指定首尾帧图片或锚定强度。
assets 数组元素字段：{ "type": "character|scene|prop|standing|audio|video|reference", "name": "名称", "description": "外观与设定描述", "identity_lock": "身份锁定要点", "negativePrompt": "负面提示词", "styleNotes": "画风说明", "voiceNotes": "音色说明", "voicePrompt": "音频生成提示词", "image_prompt": "参考图提示词" }。
outline 对象字段（对齐原版首轮扁平大纲骨架，后续由服务确定性展开为十章，不要一次性输出嵌套十章 JSON）：{ "logline":"一句话故事", "coreConflict":"核心冲突", "synopsis":"故事梗概", "want":"Want外在目标", "need":"Need内在需求", "flaw":"性格缺陷", "setting":"时代与主要活动场所概述", "location":"主要活动场所", "rules":"世界硬规则", "characters":[{"name":"角色名，含出场主要角色","desc":"一句话定位/外貌/功能"}], "episodeCount": 集数, "episodeSample":[{"number":1,"title":"集名","logline":"本集一句话卖点","synopsis":"本集要发生什么"}], "paywallCount": 付费卡点数量, "satisfaction":"爽点矩阵", "act1":{"events":"第一幕事件","relations":"关系建立"}, "act2":{"events":"第二幕对抗升级","turning":"认知翻转"}, "act3":{"events":"第三幕决战真相","ending":"主线收束"} }；所有字段必须填写具体内容，禁止留空或占位符，characters 必须列全主要与对话角色。`;

function collectStageConventions(studio, stage) {
  const projectId = studio?.project?.id;
  if (!projectId) return '';
  const parts = [];
  try {
    const sessions = all('SELECT meta FROM dm_agent_sessions WHERE project_id=?', [projectId]);
    for (const s of sessions) {
      let meta = s.meta;
      try { meta = JSON.parse(s.meta || '{}'); } catch { meta = {}; }
      const cards = meta?.stageCards?.[stage] || meta?.stage_cards?.[stage];
      if (typeof cards === 'string' && cards.trim()) parts.push(cards.trim());
      else if (cards && typeof cards === 'object' && cards.text) parts.push(String(cards.text).trim());
    }
  } catch {}
  const topicNotes = studio?.project?.extra?.topic?.notes;
  if (stage === 'topic' && topicNotes) parts.push(String(topicNotes).trim());
  return [...new Set(parts.filter(Boolean))].slice(0, 6).join('\n');
}

/** Node-level payload contract shared by LLM prompting and payload normalization.
 *  Mirrors the original Director StageAgentPanel → nodeAction → proposal payload mapping. */
function nodeContract(skill, opts = {}) {
  const node = String(opts.nodeAction || opts.local || skill?.local || '').trim();
  const stage = String(opts.stage || opts.stageKey || '').trim();
  const kind = stage === 'cut' || node === 'cut' ? 'cut'
    : stage === 'pack' || node === 'pack_h3' ? 'video_prompt'
    : skill?.kind || 'topic';
  const scope = opts.opScope || 'all';
  const assetKind = opts.assetKind || '';
  const keyOf = {
    topic: ['topic'], outline: ['outline'], outline_check: ['issues', 'outline'], add_episodes: ['episodes', 'startNumber'],
    script: ['scenes'], script_check: ['issues', 'scenes'],
    board: ['shots', 'mode', 'startNumber', 'places', 'props', 'tips', 'boardRun'],
    board_add: ['shots', 'mode', 'places', 'props', 'tips'],
    shot_setup: ['shot_updates'],
    shot_h3: ['updates'], pack_h3: ['updates'], frame_prompt: ['updates'],
    asset_image: ['asset_updates'], asset_prompt: ['asset_updates'],
  };
  let keys = keyOf[node];
  if (!keys) {
    if (kind === 'asset' || kind === 'asset_prompt' || kind === 'asset_image') keys = ['assets', 'asset_updates'];
    else if (kind === 'video_prompt') keys = ['updates'];
    else if (kind === 'board') keys = ['shots'];
    else if (kind === 'script' || kind === 'script_check') keys = ['scenes', 'issues'];
    else if (kind === 'outline' || kind === 'outline_check') keys = ['outline', 'issues'];
    else if (kind === 'pack') keys = ['updates', 'shot_updates'];
    else if (kind === 'cut') keys = ['data', 'issues'];
    else keys = ['topic'];
  }
  if (node.startsWith('asset:')) keys = ['assets', 'asset_updates'];
  if (node.startsWith('asset_prompt:')) keys = ['asset_updates'];
  if (scope === 'single' && node.startsWith('asset_prompt:')) keys = ['asset_updates'];
  return { node, kind, scope, assetKind, shotId: opts.shotId || opts.selected_shot_id || '', episodeNumber: Number(opts.episodeNumber) || 0, keys };
}

function nodePromptRules(contract, studio, opts) {
  const { node, keys, assetKind, scope } = contract;
  const lines = [`【节点级输出约束】本节点 (${node || contract.kind}) 只允许顶层键：${keys.join(', ')}；其余键一律不要输出。`,
    '【元信息隔离】提示中的「【当前节点上下文】」「【本阶段创作约定，必须优先遵守】」是系统注入的元信息，不是创作内容；禁止把这类标题或 ID 当作资产名称、简介或提示词输出。'];
  if (node.startsWith('asset:') || node.startsWith('asset_prompt:') || node === 'asset_image') {
    const type = assetKind || node.split(':')[1] || 'character';
    const label = { character: '角色', scene: '场景', prop: '道具', standing: '站位', audio: '音频', video: '参考视频', reference: '参考图' }[type] || type;
    const existing = (studio?.assets || []).filter(a => a.type === type);
    const isPromptNode = node.startsWith('asset_prompt:') || node === 'asset_image';
    const isAudio = type === 'audio';
    if (isPromptNode) {
      const variant = String(opts.skillKey || '');
      const layout = /details-text/.test(variant) ? '文字版人物设定表（含外貌/服装/配色/身份锁与负面词）'
        : /details/.test(variant) ? '定妆·人设卡：正面全身 + 面部特写 + 三视图/多角度四格，身份锁一致'
        : /scene-plan/.test(variant) ? '平面图反推：去顶俯视的平面布局图，标注机位与动线'
        : /scene-master|scene/.test(type === 'scene' ? variant : '') ? '空景·地标：整张只有一张主图、不分格、无人物'
        : /standing/.test(type) ? '人物站位·调度图：整张一张机位，写明场次与分镜、人物相对位置'
        : /prop/.test(type) ? '主视图、多角度四格、结构拆解、材质与尺寸说明'
        : '定妆·人设卡：正面全身、面部特写、身份锁一致';
      const targetField = isAudio ? 'voiceNotes' : 'image_prompt';
      lines.push(`【${label}${isAudio ? '音色' : '图片'}提示词】结合项目选题《${studio?.project?.name || ''}》、风格锁「${studio?.project?.style_lock || ''}」与大纲设定，按「${layout}」生成${isAudio ? '音色设计说明 voiceNotes（instruct：年龄、性别、语速、音高、情绪与咬字）以及简短朗读文本 voicePrompt（不超过120字，用于 TTS 的 text 输入）' : '图片生成提示词（含主体、构图、光影、材质、风格与负面词）'}。只输出 {"asset_updates":[{"id":"${opts.assetId || opts.scopeId || existing[0]?.id || ''}","${targetField}":...${isAudio ? ',"voicePrompt":...' : ''}}]}，不要新建资产，不要改写 description/设定。`);
    } else if (scope === 'single' && (opts.assetId || opts.scopeId)) {
      const cur = existing.find(a => a.id === (opts.assetId || opts.scopeId));
      lines.push(`本次只修订当前选中的${label}「${cur?.name || ''}」(id=${opts.assetId || opts.scopeId})，输出 {"asset_updates":[{"id":"${opts.assetId || opts.scopeId}","description":...,"identity_lock":...,"styleNotes":...,"voiceNotes":...}]}，不要新建其他资产，不要改写已有 image_prompt。`);
    } else {
      lines.push(`只生成${label}资产（type 固定为 "${type}"），不要输出其他类型资产，也不要输出 topic/outline/scenes/shots。已有${label}：${existing.map(a => a.name).join('、') || '无'}。`);
      lines.push('画像/补全技能只输出身份锁、外观设定与风格说明，不填写或覆盖 image_prompt（提示词由专门的 image-* 技能生成）。');
      if (/gap|补齐|缺失/.test(String(opts.instruction || ''))) lines.push('只补大纲/剧本中尚未存在的缺失项；若已齐全，输出 {"assets":[]}。');
    }
  }
  if (keys.includes('updates')) {
    const shots = studio?.shots || [];
    const target = shots.find(s => s.id === (opts.shotId || opts.selected_shot_id));
    lines.push(`当前镜头共 ${shots.length} 个：${shots.map(s => `${s.number}:${s.id}`).join('、')}。`);
    if (scope === 'single' && target) lines.push(`本次只修改第 ${target.number} 镜 (id=${target.id})，updates 数组只放这一个 id。`);
    else lines.push(`为全部 ${shots.length} 个镜头各生成一条 updates（id 逐一对应），不要省略也不要编造 id。`);
    if (node === 'frame_prompt') lines.push('每条 updates 只填 frame_prompt（分镜图提示词），不要填 prompt。');
    else lines.push('【声音与对白/旁白，必须执行】逐镜读取上下文中的 dialogue（对白/旁白原文）、soundscape、voiceNames 及音频资产的 voiceNotes：凡 dialogue 非空，必须在 prompt 的声音/对白段落逐字保留该台词（含说话人与「旁白」标注、语气），并写明对应音色与声场；禁止只写环境音、氛围声而漏掉台词，禁止改写、删减或虚构台词；dialogue 为空时只写 soundscape/环境音，不虚构对白。');
  }
  if (keys.includes('shot_updates') && !keys.includes('updates')) {
    const shots = studio?.shots || [];
    const target = shots.find(s => s.id === (opts.shotId || opts.selected_shot_id));
    lines.push(`shot_updates 的 id 必须取自已有镜头：${shots.map(s => `${s.number}:${s.id}`).join('、')}；本次仅修改 ${target ? `第 ${target.number} 镜 (id=${target.id})` : '指定镜头'}。`);
  }
  if (node === 'add_episodes') {
    const max = [...(studio?.outline?.data?.episodes || []), ...(studio?.episodes || [])]
      .reduce((m, e) => Math.max(m, Number(e.number) || 0), 0);
    lines.push(`只在现有剧集后追加新集：输出 {"episodes":[{"number":${max + 1},"title":"...","synopsis":"...","logline":"..."}],"startNumber":${max + 1}}；不要重述或修改已有各集，不要输出 outline/topic/scenes。`);
  }
  if (node === 'board_add') {
    const max = (studio?.shots || []).reduce((m, s) => Math.max(m, Number(s.number) || 0), 0);
    lines.push(`只在末尾追加新镜头，number 从 ${max + 1} 开始，不要重述已有镜头。`);
  }
  if (node === 'board' || node === 'board_add') {
    const assets = studio?.assets || [];
    const cats = (t) => assets.filter(a => a.type === t).map(a => `${a.name}(id=${a.id}${a.extra?.voicePath || a.image_path ? ',有参考' : ',无图'})`).join('、') || '无';
    lines.push(`【分镜资产绑定，必须执行】角色：${cats('character')}；场景：${cats('scene')}；道具：${cats('prop')}；音色：${cats('audio')}。`);
    lines.push('每个 shot 必须填 characterIds/sceneAssetId/propIds（只填上面真实 id，同地点复用同一 sceneAssetId，同角色复用同一 characterIds），填 soundscape/framePrompt/beats/title/camera/size/voiceNames；有对白时 voiceNames 只写已有音色的角色名，无音色不要写。可选输出 places/props/tips 提示新增共享场景与道具。');
  }
  if (node === 'board' && (studio?.shots || []).length) {
    const max = (studio.shots || []).reduce((m, s) => Math.max(m, Number(s.number) || 0), 0);
    lines.push(`本集已有 ${studio.shots.length} 个镜头（末镜编号 ${max}）。保留已有镜头，不得重述或覆盖；只输出新增镜头，number 从 ${max + 1} 开始连续编号，并在顶层输出 "mode": "append" 与 "startNumber": ${max + 1}。`);
  }
  if (node === 'script' || node === 'script_check') {
    const scenes = studio?.scenes || [];
    lines.push(`当前已有 ${scenes.length} 个场次；如为局部修订，只输出需要修改的场次，保留其余场次不变，不要改动集数。`);
  }
  if (keys.includes('outline') && node !== 'outline_check') {
    const topic = studio?.project?.extra?.topic || studio?.topic?.data || {};
    lines.push(`【大纲对齐原版】按「扁平骨架」一次性填满 16 个字段：logline, coreConflict, synopsis, want, need, flaw, setting, location, rules, characters, episodeCount, episodeSample, paywallCount, satisfaction, act1, act2, act3；任何字段不得为空字符串或占位语（如「前段如何抓人」）。episodeCount 取选题集数 ${Number(topic.episodeCount || topic.totalEpisodes) || 4} 集；characters 必须列全所有有台词的角色（含老年/青年/配角），不得只写 1–2 人。服务会把该骨架展开为十章大纲（时空背景/三幕/节奏/爽点/结局/付费卡点/分集），因此不要输出嵌套十章结构。`);
  }
  if (contract.episodeNumber) {
    lines.push(`【本集范围】当前创作第 ${contract.episodeNumber} 集，只写/改这一集；scenes/shots 中的 episode 必须固定为 ${contract.episodeNumber}，禁止照抄或覆盖其他集的场次与镜头，必须紧扣本集梗概与大纲。`);
  }
  return lines.join('\n');
}

/** Keep only sections allowed by the node contract, and normalize ids/types. */
function normalizeLlmPayload(obj, contract, studio, opts = {}) {
  if (!obj || typeof obj !== 'object') return null;
  const out = {};
  for (const k of contract.keys) if (obj[k] !== undefined) out[k] = obj[k];
  if (contract.node.startsWith('asset:')) {
    const type = contract.assetKind || contract.node.split(':')[1] || 'character';
    // 原版画像/补全技能不改写现有 image_prompt，避免覆盖已定妆的提示词
    if (Array.isArray(out.assets)) out.assets = out.assets.filter(a => a && typeof a === 'object'
      && !META_NAME_RE.test(String(a.name || '')) && !META_NAME_RE.test(String(a.description || '')))
      .map(a => {
        const { image_prompt, ...rest } = a;
        return { ...rest, type };
      });
    if (contract.scope === 'single' && (opts.assetId || opts.scopeId)) {
      const assetId = opts.assetId || opts.scopeId;
      const first = Array.isArray(out.asset_updates) ? out.asset_updates[0] : out.assets?.[0];
      if (first) { const { image_prompt, ...rest } = first; out.asset_updates = [{ ...rest, id: assetId }]; }
      else out.asset_updates = [];
      delete out.assets;
    } else if (Array.isArray(out.asset_updates)) {
      out.asset_updates = out.asset_updates.map(u => { const { image_prompt, ...rest } = u || {}; return rest; });
    }
  }
  if (Array.isArray(out.updates)) {
    const shots = studio?.shots || [];
    const byId = new Map(shots.map(s => [String(s.id), s]));
    const byNo = new Map(shots.map(s => [Number(s.number), s]));
    out.updates = out.updates.map(u => {
      const s = byId.get(String(u?.id)) || byNo.get(Number(u?.number));
      return s ? { ...u, id: s.id, number: s.number } : u;
    }).filter(u => byId.has(String(u?.id)));
    if (contract.scope === 'single' && (contract.shotId || undefined)) {
      const target = String(contract.shotId);
      out.updates = out.updates.filter(u => String(u.id) === target);
    }
  }
  if (Array.isArray(out.shot_updates)) {
    const ids = new Set((studio?.shots || []).map(s => String(s.id)));
    out.shot_updates = out.shot_updates.filter(u => ids.has(String(u?.id)));
  }
  if (contract.node.startsWith('asset_prompt:') && Array.isArray(out.assets) && !out.asset_updates?.length) {
    const targetId = opts.assetId || opts.scopeId || (contract.assetKind
      ? (studio?.assets || []).find(a => a.type === contract.assetKind)?.id : '');
    if (targetId) out.asset_updates = [{ id: targetId, ...(out.assets[0] || {}) }];
    delete out.assets;
  }
  if (Array.isArray(out.asset_updates)) {
    const ids = new Set((studio?.assets || []).map(a => String(a.id)));
    out.asset_updates = contract.scope === 'single' && (opts.assetId || opts.scopeId)
      ? out.asset_updates.filter(u => String(u?.id) === String(opts.assetId || opts.scopeId))
      : out.asset_updates.filter(u => ids.has(String(u?.id)));
    if (contract.node.startsWith('asset_prompt:') || contract.node === 'asset_image') {
      const isAudio = (contract.assetKind || contract.node.split(':')[1]) === 'audio';
      const field = isAudio ? 'voiceNotes' : 'image_prompt';
      out.asset_updates = out.asset_updates.map(u => ({
        id: u.id,
        [field]: u[field] || (isAudio ? (u.voicePrompt || u.image_prompt || '') : (u.image_prompt || u.voiceNotes || '')),
        ...(isAudio ? { voicePrompt: String(u.voicePrompt || '').slice(0, 120) } : {}),
        negativePrompt: u.negativePrompt,
        ...(contract.node === 'asset_image' ? { image_request: true } : {}),
      }));
      if (contract.node === 'asset_image') out.asset_updates = out.asset_updates.filter(u => u.image_prompt);
      else out.asset_updates = out.asset_updates.filter(u => u[field]);
    }
  }
  // 场次/镜头必须归属当前集，禁止跨集覆盖（原版「写本集剧本」只写当前选中集）。
  const epNum = Number(opts.episodeNumber) || 0;
  if (epNum && Array.isArray(out.scenes)) {
    out.scenes = out.scenes.map(s => ({ ...s, episode: epNum }));
  }
  if (epNum && Array.isArray(out.shots)) {
    out.shots = out.shots.map(s => ({ ...s, episode: epNum }));
  }
  // Outline: expand the flat first-pass LLM skeleton into the full 10-chapter document
  // (mirrors original generateOutlineSpine → generateOutlineEpisodes / deterministic derive).
  if (out.outline && typeof out.outline === 'object' && !Array.isArray(out.outline)) {
    const existing = studio?.outline?.data || {};
    const mergedFlat = { ...existing, ...out.outline };
    delete mergedFlat.generatedBy;
    delete mergedFlat.generatedAt;
    const expanded = contract.node === 'outline_check'
      ? expandFlatOutline(mergedFlat, studio, existing, 'openai-compatible')
      : expandFlatOutline(mergedFlat, studio, {}, 'openai-compatible');
    out.outline = { ...expanded, generatedAt: new Date().toLocaleString('zh-CN') };
  }
  const hasContent = contract.keys.some(k => {
    const v = out[k];
    return Array.isArray(v) ? v.length > 0 : Boolean(v && typeof v === 'object' && Object.keys(v).length);
  });
  return hasContent ? out : null;
}

/** Call configured LLM (JSON mode) with a skill-specific prompt.
 *  Honors original Agent settings: history window, summary memory, stage cards, timeout, max tokens, recursion steps. */
export async function llmGenerate(skill, studio, instruction, expectedKeys, opts = {}) {
  const runtime = getAgentRuntimeSettings();
  // 原版「写本集剧本 / 拆分镜」按当前选中集隔离上下文，避免把第 1 集场次/镜头带进第 2 集。
  const episodeId = opts.episode_id || opts.episodeId || '';
  const currentEp = episodeId ? (studio?.episodes || []).find(e => String(e.id) === String(episodeId)) : null;
  const scopedStudio = currentEp ? {
    ...studio,
    episodes: [currentEp],
    scenes: (studio?.scenes || []).filter(s => String(s.episode_id) === String(episodeId)),
    shots: (studio?.shots || []).filter(s => String(s.episode_id) === String(episodeId)),
  } : studio;
  const optsForNode = currentEp ? { ...opts, episodeNumber: Number(currentEp.number) || 0 } : opts;
  const ctx = contextSummary(scopedStudio);
  if (currentEp) {
    const outlineEp = (studio?.outline?.data?.episodes || []).find(e => Number(e.number) === Number(currentEp.number));
    ctx.currentEpisode = {
      id: currentEp.id, number: currentEp.number, title: currentEp.title,
      synopsis: currentEp.synopsis || outlineEp?.synopsis || '',
      logline: outlineEp?.logline || '',
    };
  }
  const contract = nodeContract(skill, optsForNode);
  // Trim context blocks irrelevant to this node: the full 23-shot + 28-asset snapshot
  // inflates script/outline prompts to ~21K tokens and pushes local-model generation past 30s.
  const node = String(opts.nodeAction || opts.local || skill?.local || '');
  const needsShots = ['board', 'board_add', 'shot_setup', 'shot_h3', 'pack_h3', 'frame_prompt'];
  if (node && !needsShots.includes(node)) delete ctx.shots;
  if (['topic', 'outline', 'outline_check', 'add_episodes'].includes(node)) delete ctx.scenes;
  const conventions = runtime.stageCards ? collectStageConventions(studio, skill.stage) : '';
  const system = SYSTEM_PROMPT
    + (conventions ? `\n\n本阶段创作约定（优先遵守）:\n${conventions}` : '')
    + `\n\n本轮执行步数上限 ${runtime.recursionLimit}，请一次性输出完整合法 JSON，不要要求多轮确认。`;
  const messages = [{ role: 'system', content: system }];

  if (runtime.summaryMemory && opts.sessionId) {
    try {
      const history = all('SELECT role, text, summary FROM dm_agent_messages WHERE session_id=? ORDER BY created_at', [opts.sessionId]);
      if (history.length) {
        while (history.length && String(history[history.length - 1].text || '').trim() === String(instruction || '').trim()) history.pop();
        const recent = history.slice(-runtime.historyWindow);
        const older = history.slice(0, Math.max(0, history.length - runtime.historyWindow));
        if (older.length) {
          messages.push({ role: 'system', content: `更早对话摘要（${older.length} 条）：\n` + older.map(m => `${m.role}: ${m.summary || String(m.text || '').slice(0, 120)}`).join('\n') });
        }
        for (const m of recent) messages.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.text || '').slice(0, 4000) });
      }
    } catch {}
  }

  messages.push({
    role: 'user',
    content: `技能: ${skill.key} (${skill.name})\n任务要求: ${skill.description}\n用户补充指令: ${instruction || '无'}\n期望 JSON 顶层键: ${contract.keys.join(', ')}\n${nodePromptRules(contract, scopedStudio, { ...optsForNode, skillKey: skill?.key })}\n\n当前项目上下文:\n${JSON.stringify(ctx)}\n\n请直接输出 JSON 对象。`,
  });
  const r = await llmChat(messages, { ...opts, json: true });
  const obj = extractJson(r.content);
  if (!obj) throw new Error('LLM 未返回合法 JSON，已回退到本地模板引擎');
  const normalized = normalizeLlmPayload(obj, contract, scopedStudio, optsForNode);
  if (!normalized) throw new Error('LLM 返回与本节点不匹配的结构，已回退到本地模板引擎');
  if (node === 'board' && (scopedStudio.shots || []).length) {
    const max = scopedStudio.shots.reduce((m, s) => Math.max(m, Number(s.number) || 0), 0);
    normalized.mode = 'append';
    normalized.startNumber = max + 1;
    if (Array.isArray(normalized.shots)) {
      normalized.shots = normalized.shots.map((s, i) => ({ ...s, number: max + 1 + i }));
    }
  }
  return { payload: normalized, model: r.model, usage: r.usage, engine: 'openai-compatible', runtime };
}

/* ---------------- Deterministic local template engine (no external API needed) ---------------- */

function clean(s) { return String(s || '').trim(); }

/** 选取用于音色试听的短台词：优先引号内对白，剔除（无对白…）等舞台说明。 */
function sampleVoiceLine(studio, asset) {
  const shots = studio?.shots || [];
  const p = studio?.project || {};
  const bare = String(asset?.name || '').replace(/的?(音色|声音|配音)$/, '');
  const lines = [];
  for (const s of shots) {
    const raw = String(s?.dialogue || '');
    for (const seg of raw.split(/[\n；;]+/)) {
      const quoted = seg.match(/[「“"']([^」”"']{2,80})[」”"']/g) || [];
      for (const q of quoted) lines.push(q.replace(/^[「“"']|[」”"']$/g, ''));
      const plain = seg.replace(/[（(][^）)]*[）)]/g, '').replace(/[「“"']/g, '').trim();
      if (plain && !/^(无对白|只有|环境|音效|静音|沉默)/.test(plain)) lines.push(plain);
    }
  }
  const candidates = [...new Set(lines)].filter(l => l.length >= 2 && l.length <= 120);
  const hit = bare && candidates.find(l => l.includes(bare));
  const chosen = hit || candidates[0];
  return chosen ? chosen.slice(0, 120) : `${bare || asset?.name || '角色'}：${clean(p.logline || '这段台词用于试听角色音色。')}`.slice(0, 120);
}
const META_BLOCK_RE = /【当前节点上下文】[\s\S]*?(?=\n\n|$)|【本阶段创作约定，必须优先遵守】[\s\S]*?(?=\n\n|$)/g;
const META_NAME_RE = /【当前节点上下文】|【本阶段创作约定/;
function stripMetaBlocks(s) { return clean(s).replace(META_BLOCK_RE, '').trim(); }
function pickTitle(studio, instruction) {
  const t = clean(instruction).split(/[，,。\n]/)[0];
  return t && t.length <= 24 ? t : (studio?.project?.name || '未命名项目');
}

export function localGenerate(skillKey, studio, instruction = '', agentContext = {}) {
  const ac = agentContext || {};
  const p = studio?.project || {};
  const episodeId = ac.episode_id || ac.episodeId || '';
  const currentEp = episodeId ? (studio?.episodes || []).find(e => String(e.id) === String(episodeId)) : null;
  const scopedStudio = currentEp ? {
    ...studio,
    scenes: (studio?.scenes || []).filter(s => String(s.episode_id) === String(episodeId)),
    shots: (studio?.shots || []).filter(s => String(s.episode_id) === String(episodeId)),
  } : studio;
  const ctx = contextSummary(scopedStudio);
  const topic = ctx.topic || {};
  const outline = ctx.outline || {};
  const scenes = ctx.scenes || [];
  const shots = ctx.shots || [];
  const assets = ctx.assets || [];
  const ins = stripMetaBlocks(instruction);
  const stamp = new Date().toLocaleString('zh-CN');
  const engine = 'local-template';
  const kindLabel = { character: '角色', scene: '场景', prop: '道具', standing: '站位', audio: '音频', video: '参考视频', reference: '参考图' };
  let loc = String(ac.nodeAction || ac.taskType || ac.task_type || (typeof ac.local === 'string' ? ac.local : '') || '');
  // Map bare stage task types to node actions so free-text prompts get the same incremental behavior as quick phrases.
  if (!loc.includes(':') && !['outline_check', 'script_check', 'board_add', 'shot_setup', 'shot_h3', 'pack_h3', 'frame_prompt', 'asset_image'].includes(loc)) {
    const mapped = {
      outline: 'outline', script: 'script', assets: `asset:${kindLabel[ac.assetKind] ? ac.assetKind : 'character'}`,
      board: 'board', board_revise: 'shot_setup', script_revise: 'script_check',
      video: ['drama-06-frame-prompt'].includes(skillKey) ? 'frame_prompt' : 'pack_h3',
      topic_from_script: 'topic',
    };
    if (mapped[loc]) loc = mapped[loc];
  }
  const assetKind = kindLabel[ac.assetKind] ? ac.assetKind : (loc.startsWith('asset:') ? loc.split(':')[1] : '') || 'character';
  const noun = kindLabel[assetKind] || '资产';
  const targetAsset = ac.assetId ? assets.find(a => a.id === ac.assetId) : null;
  const targetShot = ac.shotId ? shots.find(s => s.id === ac.shotId) : null;
  const isSingleAsset = ac.opScope === 'single' && Boolean(targetAsset || ac.assetId);
  const pickAsset = isSingleAsset ? (targetAsset || { id: ac.assetId }) : (assets.find(a => a.type === assetKind) || null);

  // ── Node/context-aware branches mirroring original Director StageAgentPanel skill actions ──
  // 对齐原版 skillFunctionCatalog.json 的提示词版式：结合选题/大纲/身份锁/风格锁生成图片或音频提示词。
  const buildPrompt = (label, name, extra = '', opts = {}) => {
    const asset = opts.asset || targetAsset || null;
    const rawStyle = p.style_lock;
    const style = typeof rawStyle === 'string' ? (rawStyle.trim() || '暖色绘本感、柔和光影')
      : (rawStyle && typeof rawStyle === 'object' && (rawStyle.value || rawStyle.text || rawStyle.name)) || '暖色绘本感、柔和光影';
    const toText = v => typeof v === 'string' ? v.trim()
      : (v && typeof v === 'object' ? Object.values(v).filter(x => typeof x === 'string' && x.trim()).join('，') : '');
    let world = [...new Set([toText(topic?.title || (topic?.genre && `${topic.genre}题材`)), toText(outline?.setting), toText(outline?.logline), toText(p.logline)]
      .filter(Boolean))].join('；').slice(0, 180);
    const cut = world.lastIndexOf('。');
    if (cut > 60) world = world.slice(0, cut + 1);
    const identity = asset?.identity_lock || asset?.extra?.identityLock || asset?.attrs?.identityLock || '';
    const voiceNotes = asset?.extra?.voiceNotes || asset?.attrs?.voiceNotes || '';
    const neg = asset?.extra?.negativePrompt || asset?.attrs?.negativePrompt || 'text watermark, deformed hands, inconsistent face, flicker, extra limbs, lowres';
    const variant = String(opts.skillKey || skillKey || '');
    const kind = opts.type || asset?.type || assetKind || 'character';
    const isAudio = kind === 'audio';
    const core = [world && `作品背景：${world}`, `风格锁：${style}`, identity && `身份锁：${identity}`, voiceNotes && `音色设定：${voiceNotes}`].filter(Boolean).join('；');
    if (isAudio) {
      // 原版 Qwen3-TTS 工作流：instruct 是音色设计说明，text 才是朗读文本
      return `音色设计说明（instruct）｜${name}：${core}；${extra || '声线自然、台词清晰、情绪贴合角色；含年龄、性别、语速、音高、情绪与咬字'}`;
    }
    let layout = `${label}概念设计，${name}`;
    if (kind === 'character') {
      layout = /details-text/.test(variant) ? `定妆·人设文字设定表：${name}（外貌/服装/配色/道具/身份锁分项列出）`
        : /details/.test(variant) ? `定妆·人设卡：${name}，正面全身 + 面部特写 + 三视图/多角度四格，身份与服装逐项一致`
        : `定妆·人设卡：${name}，正面全身，面部清晰`;
    } else if (kind === 'scene') {
      layout = /scene-plan/.test(variant) ? `平面图反推：${name}，去顶俯视的平面布局与机位动线`
        : `空景·地标：${name}，整张只有一张主图，不分格，无人物`;
    } else if (kind === 'prop') {
      layout = `关键道具：${name}，主视图、多角度四格、结构拆解、材质与尺寸说明`;
    } else if (kind === 'standing') {
      layout = `人物站位·调度图：${name}，整张一张机位，写明场次与分镜、人物相对位置与朝向`;
    } else if (kind === 'reference') {
      layout = `参考图：${name}，构图与光线可供分镜沿用`;
    }
    return [layout, extra || '细节清晰', core, `负面词：${neg}`, '无文字水印'].filter(Boolean).join('，');
  };

  if (loc === 'outline_check') {
    const checking = /检查|检测|问题|不要修改|先不要改/.test(ins) && !/修订|修改大纲|按检查/.test(ins);
    const issues = [
      { section: '三幕结构', severity: 'P1', text: '核对第一幕钩子、第二幕对抗升级与第三幕收束是否闭合，避免中段动力不足。' },
      { section: '爽点与付费卡点', severity: 'P2', text: '核对每集爽点分布与付费卡点是否落在集尾悬念处，避免提前泄底。' },
      { section: '分集梗概', severity: 'P2', text: '核对分集标题、摘要、看点与人物弧光是否与选题方向一致。' },
    ];
    if (checking) {
      return { engine, summary: `大纲检查：发现 ${issues.length} 项待核对`, payload: { issues, generatedBy: engine } };
    }
    const prev = outline || {};
    return {
      engine,
      summary: '按检查意见修订创作大纲（未提及部分保持原样）',
      payload: { outline: { ...expandFlatOutline({ ...prev, logline: ins || prev.logline }, scopedStudio, prev, engine), generatedBy: engine, generatedAt: stamp } },
    };
  }

  if (loc === 'script_check') {
    const checking = /检查|检测|问题|不要修改|先不要改/.test(ins) && !/修订|修改剧本|按检查/.test(ins);
    const issues = [
      { section: '场次对白', severity: 'P1', text: '核对本集场次与拆分原文是否一致，对白不得偏离原剧本。' },
      { section: '时长与节奏', severity: 'P2', text: '核对单场时长与镜头节拍是否支撑分镜拆分。' },
      { section: '人物一致性', severity: 'P2', text: '核对出镜角色身份锁与台词口吻是否前后统一。' },
    ];
    if (checking) {
      return { engine, summary: `剧本检查：发现 ${issues.length} 项待核对`, payload: { issues, generatedBy: engine } };
    }
    const base = scenes.length ? scenes.map((s, i) => ({ ...s, number: s.number || i + 1 })) : [];
    if (base.length && /对白/.test(ins)) base[0].dialogue = ins.replace(/^.*?对白/, '').trim() || base[0].dialogue;
    return { engine, summary: `修订剧本：${base.length} 个场次`, payload: { scenes: base, generatedBy: engine } };
  }

  if (loc.startsWith('asset:')) {
    const existing = assets.filter(a => a.type === assetKind);
    if (ac.op === 'create') {
      return {
        engine,
        summary: `新建${noun}资产提案`,
        payload: { assets: [{ type: assetKind, name: `新${noun}`, description: '', image_prompt: '' }], generatedBy: engine },
      };
    }
    if (isSingleAsset) {
      const name = targetAsset?.name || `新${noun}`;
      const desc = ins || `${name}，${p.name || '本项目'}中的${noun}设定，风格与项目风格锁定一致。`;
      // 画像补全不改写已定妆的 image_prompt，只写设定/身份锁/风格说明（对齐原版 enrich* 行为）
      const update = { id: ac.assetId, description: desc, identity_lock: targetAsset?.identity_lock || `${name}：${desc.slice(0, 60)}`, styleNotes: p.style_lock || '' };
      if (!targetAsset?.image_prompt) update.image_prompt = buildPrompt(noun, name, ins, { asset: targetAsset, type: assetKind });
      return {
        engine,
        summary: `按指令修订${name}的${noun}设定`,
        payload: { asset_updates: [update], generatedBy: engine },
      };
    }
    const isGap = skillKey.endsWith('-gap') || /只补还没有|缺失/.test(ins);
    const known = new Set(existing.map(a => String(a.name || '').trim()));
    const candidates = assetKind === 'character'
      ? (outline?.characters || []).map(c => c.name || c).filter(Boolean)
      : [];
    const missing = isGap ? candidates.filter(n => !known.has(String(n).trim())) : [];
    if (isGap && !missing.length) {
      return { engine, summary: `没有缺失的${noun}，${existing.length} 项已全部存在`, reply: `已对照剧本与大纲检查：当前 ${existing.length} 项${noun}均已有设定，无需补建。`, payload: null };
    }
    const names = missing.length ? missing : [ins ? ins.split(/[，,。\n]/)[0].slice(0, 20) : `新${noun}`];
    const sampleLine = sampleVoiceLine(studio, null);
    const list = names.map(name => ({
      type: assetKind, name,
      description: ins || `${p.name} 中的${noun}，风格与项目风格锁定一致`,
      identity_lock: `${name}：${(ins || `${p.name}中的${noun}`).slice(0, 60)}`,
      ...(assetKind === 'audio'
        ? { voiceNotes: buildPrompt(noun, name, ins, { type: 'audio' }), voicePrompt: sampleLine || `${name}：${clean(p.logline || '这段台词用于试听角色音色。')}`.slice(0, 120) }
        : { image_prompt: buildPrompt(noun, name, ins, { type: assetKind }) }),
    }));
    return {
      engine,
      summary: `${isGap ? '补齐缺失' : '生成'}${noun}提案：${list.length} 项`,
      payload: { assets: list, mode: 'append', generatedBy: engine },
    };
  }

  if (loc.startsWith('asset_prompt:') || loc === 'asset_image') {
    const batchIds = Array.isArray(ac.assetIds) ? ac.assetIds.map(String) : [];
    if (loc.startsWith('asset_prompt:') && batchIds.length > 1) {
      const isAudio = assetKind === 'audio';
      const updates = assets.filter(a => batchIds.includes(String(a.id))).map(a => {
        const ttsText = sampleVoiceLine(studio, a);
        const prompt = buildPrompt(noun, a.name, ins, { asset: a, type: assetKind, skillKey });
        return { id: a.id, ...(isAudio ? { voiceNotes: prompt, voicePrompt: ttsText } : { image_prompt: prompt }) };
      });
      if (updates.length) return {
        engine,
        summary: `批量生成 ${updates.length} 个${noun}提示词`,
        payload: { asset_updates: updates, generatedBy: engine },
      };
    }
    const target = pickAsset;
    const isAudio = assetKind === 'audio';
    const promptOpts = { asset: target, type: assetKind, skillKey };
    const ttsText = sampleVoiceLine(studio, target);
    if (!target || !target.id) {
      const prompt = buildPrompt(noun, `新${noun}`, ins, promptOpts);
      return {
        engine,
        summary: `当前还没有${noun}资产，先新建一项`,
        payload: { assets: [{ type: assetKind, name: `新${noun}`, ...(isAudio ? { voiceNotes: prompt, voicePrompt: ttsText } : { image_prompt: prompt }) }], mode: 'append', generatedBy: engine },
      };
    }
    const name = target.name || `新${noun}`;
    const prompt = buildPrompt(noun, name, ins || (loc === 'asset_image' ? '定妆正面全身，柔和侧光' : ''), promptOpts);
    return {
      engine,
      summary: `${loc === 'asset_image' ? '生成' : '生成'}${name}的${noun}${isAudio ? '音色提示词' : loc === 'asset_image' ? '图片' : '提示词'}`,
      payload: {
        asset_updates: [{ id: target.id, ...(isAudio ? { voiceNotes: prompt, voicePrompt: ttsText } : { image_prompt: prompt }), ...(loc === 'asset_image' ? { image_request: true } : {}) }],
        generatedBy: engine,
      },
    };
  }

  if (loc === 'board_add') {
    const nextNo = shots.length + 1;
    return {
      engine,
      summary: '在现有分镜末尾追加一镜',
      payload: {
        mode: 'append',
        shots: [{
          number: nextNo,
          durationSec: 8,
          mode: 'r2v',
          title: `追加镜头 ${nextNo}`,
          visual: ins || '沿用上一镜光影与构图，主体缓慢推进。',
          dialogue: '',
          transition: '切',
          framePrompt: `绘本暖色调，${p.name || '旧邮局'}，柔和侧光，主体清晰`,
          prompt: '',
          promptStatus: 'empty',
          sceneId: scenes[0]?.id || '',
        }],
        generatedBy: engine,
      },
    };
  }

  if (loc === 'shot_setup') {
    const target = targetShot || shots[0] || null;
    if (!target) {
      return { engine, summary: '还没有分镜，请先拆分镜', reply: '当前项目还没有分镜，请先使用「拆分镜」生成镜头表。', payload: null };
    }
    const patch = {};
    if (/景别|特写|近景|中景|全景|远景/.test(ins)) patch.size = (ins.match(/特写|近景|中景|全景|远景/) || [])[0];
    if (/运镜|推|拉|摇|移|跟/.test(ins)) patch.camera = ins.slice(0, 24);
    if (/时长|秒/.test(ins)) patch.duration_sec = Number((ins.match(/(\d+)\s*秒/) || [])[1]) || target.duration_sec || 8;
    return {
      engine,
      summary: `修改第 ${target.number} 镜分镜设定（未提及保持原样）`,
      payload: {
        shot_updates: [{
          id: target.id,
          ...(patch.size || patch.camera ? { setup: { ...(target.setup || {}), ...patch } } : {}),
          ...(patch.duration_sec ? { duration_sec: patch.duration_sec } : {}),
          visual: /画面|节奏|0–4秒|0-4秒/.test(ins) ? ins : undefined,
          dialogue: /对白|台词/.test(ins) ? ins : undefined,
        }],
        generatedBy: engine,
      },
    };
  }

  if (['shot_h3', 'pack_h3', 'frame_prompt'].includes(loc)) {
    const wantedIds = Array.isArray(ac.shotIds) ? ac.shotIds.map(String) : null;
    const allShots = /所有分镜|每一镜|全部|整集|全部镜头/.test(ins) || loc === 'pack_h3' || (loc === 'frame_prompt' && !targetShot);
    const targets = wantedIds
      ? shots.filter(s => wantedIds.includes(String(s.id)))
      : (allShots ? shots : [targetShot || shots[0] || null].filter(Boolean));
    const subjectDefs = assets.filter(a => ['character', 'scene', 'prop'].includes(a.type))
      .slice(0, 6).map((a, i) => `<Subject ${i + 1}> is the ${a.type} ${a.name}.`).join('\n');
    const makePrompt = (s, i) => {
      const body = s?.visual || p.logline || 'Warm picture-book style, soft lantern light, gentle camera push-in, consistent identity.';
      if (loc === 'frame_prompt') return `分镜图提示词：${body}，绘本暖色调，柔和侧光，主体清晰，无文字水印`;
      const dialogue = String(s?.dialogue || '').trim();
      const soundscape = String(s?.soundscape || '').trim();
      const voiceNames = s?.voiceNames || [];
      const voiceNotes = assets.find(a => a.type === 'audio' && voiceNames.some(n => a.name.includes(String(n))))?.voiceNotes || '';
      const soundParts = [
        dialogue ? `对白/旁白（逐字保留，勿改写）：${dialogue}` : '',
        soundscape ? `环境声/声景：${soundscape}` : '',
        voiceNames.length ? `说话人/音色：${voiceNames.join('、')}` : '',
        voiceNotes ? `音色设定：${voiceNotes.slice(0, 180)}` : '',
      ].filter(Boolean);
      return [
        subjectDefs ? `subject_definitions:\n${subjectDefs}\n` : '',
        'summary:\n[reference generation] preserve locked character appearance, scene lighting and prop details.\n',
        `detailed_description:\n${body}`,
        soundParts.length ? `\noverall_soundscape:\n${soundParts.join('\n')}\n` : '',
        '\nnegative_prompt:\ntext watermark, deformed hands, inconsistent face, flicker, extra limbs',
      ].filter(Boolean).join('\n');
    };
    if (!targets.length) {
      return {
        engine,
        summary: '还没有分镜，请先拆分镜',
        reply: '当前项目还没有分镜，无法生成单镜提示词。请先使用「拆分镜」。',
        payload: null,
      };
    }
    return {
      engine,
      summary: loc === 'frame_prompt'
        ? `生成 ${targets.length} 个镜头的分镜图提示词`
        : `生成 ${targets.length} 个镜头的 H3 视频提示词`,
      payload: {
        mode: 'r2v',
        viewingShot: targets[0],
        updates: targets.map((s, i) => ({
          id: s.id || '',
          number: s.number || i + 1,
          ...(loc === 'frame_prompt' ? { frame_prompt: makePrompt(s, i) } : { prompt: makePrompt(s, i) }),
        })),
        generatedBy: engine,
      },
    };
  }

  if (skillKey === 'drama-topic' || skillKey === 'drama-01-topic' || skillKey === 'drama-topic-from-script') {
    return {
      engine,
      summary: ins ? `依据指令「${ins.slice(0, 40)}」生成选题提案草稿` : '基于当前项目生成选题提案草稿',
      payload: {
        topic: {
          title: pickTitle(studio, ins) || topic.title || p.name,
          direction: ins || topic.direction || p.logline || '一段话说明这部片子要做成什么样',
          genre: topic.genre || '剧情 / 奇幻',
          genres: topic.genres || ['剧情', '奇幻'],
          audience: topic.audience || '年轻女性 / 全年龄',
          audienceGender: topic.audienceGender || '',
          audienceAge: topic.audienceAge || '',
          style: topic.style || p.style_lock || '暖色绘本感、柔和光影',
          tone: topic.tone || '温暖治愈中带悬念',
          ending: topic.ending || 'HE',
          episodeCount: Number(topic.episodeCount || topic.totalEpisodes) || 10,
          durationMinutes: topic.durationMinutes ?? 0,
          language: topic.language || 'zh-CN',
          notes: ins || p.logline || topic.notes || '基于项目现有设定延续创作；接入 LLM 后可按原始剧本深度改写。',
          supplements: Array.isArray(topic.supplements) ? topic.supplements : [],
          clearEpisodeDuration: true,
          generatedBy: engine,
          generatedAt: stamp,
        },
      },
    };
  }

  if (skillKey === 'drama-01-outline' || skillKey === 'drama-01-outline-from-script') {
    const prev = outline || {};
    const prevEps = Array.isArray(prev.episodes) ? prev.episodes : [];
    if (/加一集|新增一集|加集/.test(ins) || ac.nodeAction === 'add_episodes') {
      const nextNo = [...prevEps, ...(studio?.episodes || [])]
        .reduce((m, e) => Math.max(m, Number(e.number) || 0), 0) + 1;
      const topic = ctx.topic || {};
      const direction = String(topic.direction || topic.ending || '').trim();
      const title = ins.replace(/^.*?(加一集|新增一集|加集)/, '').replace(/[，,。\s].*$/, '').trim() || `第${nextNo}集新进展`;
      const episode = {
        number: nextNo,
        title,
        synopsis: direction ? `承接前情，${direction}；本集让关系与冲突推进一层，并在结尾留下新的悬念。` : `承接上一集，围绕「${topic.title || '主线'}」推进新的冲突与情感变化，结尾留出下一集钩子。`,
        logline: `第 ${nextNo} 集：${title}，看点在于选择带来的代价与关系转折。`,
      };
      return {
        engine,
        summary: `新加的第 ${nextNo} 集草稿如下，已有各集不动（确认加集后写入分集目录）`,
        payload: { episodes: [episode], startNumber: nextNo },
      };
    }
    if (prevEps.length && !/重新生成|全部重写|从头生成/.test(ins)) {
      return {
        engine,
        summary: '按指令修订创作大纲（未提及部分保持原样）',
        payload: { outline: { ...expandFlatOutline({ ...prev, ...(ins ? { logline: ins } : {}) }, scopedStudio, prev, engine), generatedBy: engine, generatedAt: stamp } },
      };
    }
    const epCount = Number(topic.episodeCount || topic.totalEpisodes) || 4;
    const epTitles = ['第一封信', '回信', '失约', '寄给自己的信'];
    const episodes = Array.from({ length: epCount }, (_, i) => ({
      number: i + 1,
      title: epTitles[i] || `第${i + 1}集`,
      logline: i === 0 ? '一封没有收件人的信出现在柜台，夜班邮差被迫接手。' : `第${i + 1}集的悬念推进与钩子。`,
      synopsis: i === 0 ? '建立规则、人物与第一个钩子。' : '冲突升级，线索收束，留下下一集悬念。',
    }));
    return {
      engine,
      summary: '生成十章创作大纲提案（角色设计/时空背景/故事线/三幕/节奏/爽点/结局/分集/付费卡点/自定义模块）',
      payload: {
        outline: {
          setting: { era: '现代', location: p.name || '旧街角的午夜邮局', society: '普通城市，隐藏一条夜间投递规则', classRelation: '两名主角因信件形成不对等的依赖', worldRules: '只有在午夜零点至凌晨三点投递的信件才会抵达真正的收件人；信纸上的字会随情绪显隐。' },
          characters: [
            { name: '林爷爷', desc: '独居老人，每天给已故老伴寄去无法投递的信；守护秘密而隐瞒真相。' },
            { name: '黑猫', desc: '流浪黑猫，把信件悄悄投进巷口旧邮筒；串联两个世界的观察者。' },
          ],
          logline: p.logline || ins || '一封无法寄出的信，把两个世界的孤独者连接到一起。',
          coreConflict: '主角必须在守护秘密与坦白真相之间做出抉择，而每一次投递都会改变对方的命运。',
          synopsis: '以「信件」为线索，从夜间的旧邮局出发，逐步揭开三十年前未寄出的约定；每集推进一个悬念，并在结尾留下新的投递任务。',
          want: '把未说出口的话送抵收信人',
          need: '学会面对失去并重新建立信任',
          flaw: '习惯用沉默代替表达，把保护误认为隐瞒',
          acts: {
            act1: { range: `1–${Math.max(1, Math.floor(epCount * 0.15))} 集`, events: '开场钩子、人物亮相、冲突埋设', relations: '主要关系如何建立' },
            act2: { range: `${Math.max(2, Math.floor(epCount * 0.15) + 1)}–${Math.max(2, Math.floor(epCount * 0.8))} 集`, events: '升级对抗、爽点铺排、关系纠葛', turning: '局势/认知如何翻转' },
            act3: { range: `${Math.max(3, Math.floor(epCount * 0.8) + 1)}–${epCount} 集`, events: '决战、真相、高潮戏', ending: '主线如何收束' },
          },
          rhythm: { rising: '前段如何抓人', climbing: '中段如何加压', storm: '高潮前的最大危机', finale: '收尾节奏与余韵', waveform: '整体起伏 / 卡点密度 / 情绪波形描述' },
          satisfaction: '打脸 / 逆袭 / 甜宠 / 虐心 / 悬疑 / 燃 / 搞笑 / 感动 —— 列出本剧主打爽点与分布',
          endingDesign: { type: 'HE / 开放式 / 反转', main: '主角目标与核心冲突如何落定', romance: '感情线如何收束（可空）', payoffs: '结局需回收的情绪承诺与伏笔' },
          emotionAnchor: '结局需回收的情绪承诺与伏笔',
          paywalls: [],
          extras: [],
          episodes,
          generatedBy: engine,
          generatedAt: stamp,
        },
      },
    };
  }

  if (skillKey === 'drama-04-script' || skillKey === 'drama-04-script-from-script' || skillKey === 'drama-04-script-revise') {
    if (scenes.length && !/重新生成|从头写|全部重写/.test(ins)) {
      const kept = scenes.map((s, i) => ({ ...s, number: s.number || i + 1 }));
      if (ins && /对白|台词/.test(ins)) kept[0].dialogue = ins.replace(/^.*?(对白|台词)/, '').trim() || kept[0].dialogue;
      return {
        engine,
        summary: `按指令修订剧本：${kept.length} 个场次（未提及部分保持原样）`,
        payload: { action: 'revise_script', scenes: kept, generatedBy: engine },
      };
    }
    const scriptScenes = scenes.length ? scenes.map((s, i) => ({
      number: s.number || i + 1,
      heading: s.heading || `场景 ${i + 1}`,
      action: s.action || '',
      dialogue: s.dialogue || '',
      emotion: s.emotion || '',
      durationSec: s.duration_sec || 10,
      lines: [
        { type: 'action', speaker: '', text: s.action || '', emotion: '', characterId: '' },
        ...(s.dialogue ? [{ type: 'voiceover', speaker: '', text: s.dialogue, emotion: s.emotion || '', characterId: '' }] : []),
      ],
    })) : [
      { number: 1, heading: '内景 · 旧邮局 · 夜', action: '暖黄灯光下，邮差在柜台前整理一封没有收件人的信。', dialogue: '「这封信……是写给谁的？」', emotion: '疑惑', durationSec: 12, lines: [
        { type: 'action', speaker: '', text: '暖黄灯光下，邮差在柜台前整理一封没有收件人的信。', emotion: '', characterId: '' },
        { type: 'voiceover', speaker: '', text: '「这封信……是写给谁的？」', emotion: '疑惑', characterId: '' },
      ] },
      { number: 2, heading: '外景 · 旧街角 · 深夜', action: '信封在风里自行翻面，显现出一行褪色的字。', dialogue: '', emotion: '悬念', durationSec: 8, lines: [
        { type: 'action', speaker: '', text: '信封在风里自行翻面，显现出一行褪色的字。', emotion: '悬念', characterId: '' },
      ] },
    ];
    return {
      engine,
      summary: `生成剧本提案：${scriptScenes.length} 个场次`,
      payload: {
        action: 'generate_script',
        scenes: scriptScenes,
        targetEpisode: currentEp || studio?.episodes?.[0] || null,
        sourceText: ins || p.logline || '',
        generatedBy: engine,
      },
    };
  }

  if (skillKey === 'drama-05-board' || skillKey === 'drama-05-board-h3' || skillKey === 'drama-05-add-shot') {
    const hasExisting = shots.length > 0;
    const maxNo = shots.reduce((m, s) => Math.max(m, Number(s.number) || 0), 0);
    const charAssets = assets.filter(a => a.type === 'character');
    const sceneAssets = assets.filter(a => a.type === 'scene');
    const propAssets = assets.filter(a => a.type === 'prop');
    const audioAssets = assets.filter(a => a.type === 'audio');
    // 按场次标题/动作匹配已有场景资产，按台词/动作提及匹配角色与音色，保证模板回退也带上下文
    const epScenes = scenes.slice(0, hasExisting ? 3 : 12);
    const bindFor = (s) => {
      const text = `${s.heading || s.title || ''} ${s.action || s.visual || ''} ${s.dialogue || ''}`;
      const hitChar = charAssets.filter(a => text.includes(String(a.name).replace(/的?(音色|声音|配音)$/, '')));
      const usedChars = (hitChar.length ? hitChar : charAssets.slice(0, 2)).map(a => a.id);
      const hitScene = sceneAssets.find(a => text.includes(a.name)) || sceneAssets.find(a => String(s.heading || s.title || '').includes(a.name))
        || sceneAssets[(Number(s.number) || 1) % Math.max(1, sceneAssets.length)] || null;
      const hitProps = propAssets.filter(a => text.includes(a.name)).map(a => a.id);
      const voiceNames = [...new Set(hitChar.map(a => a.name.replace(/的?(音色|声音|配音)$/, '')))];
      const audioIds = audioAssets.filter(a => voiceNames.some(n => a.name.includes(n))).map(a => a.id);
      return {
        sceneAssetId: hitScene?.id || '',
        characterIds: usedChars,
        propIds: hitProps,
        setup: {
          ...(s.emotion ? { emotion: s.emotion } : {}),
          soundscape: `${s.heading || ''}的环境声与角色动作声`,
          voiceNames,
        },
        extra: { generatedBy: engine, ...(audioIds.length ? { audio_ids: audioIds } : {}) },
      };
    };
    const baseShots = hasExisting
      ? epScenes.map((s, i) => ({
          number: maxNo + 1 + i, durationSec: 8, mode: 'r2v', title: s.heading || `镜头 ${maxNo + 1 + i}`,
          visual: s.action || '', dialogue: s.dialogue || '', sceneId: s.id,
        }))
      : epScenes.map((s, i) => ({
          number: i + 1, durationSec: 8, mode: 'r2v', title: s.heading || `镜头 ${i + 1}`,
          visual: s.action || '', dialogue: s.dialogue || '', sceneId: s.id,
        }));
    const boardShots = baseShots.map((s, i) => ({
      number: s.number ?? (i + 1),
      durationSec: Number(s.duration_sec ?? s.durationSec) || 8,
      mode: s.mode || 'r2v',
      title: s.title || `镜头 ${i + 1}`,
      visual: s.visual || '沿用上一镜光影与构图，主体缓慢推进。',
      dialogue: s.dialogue || '',
      transition: '切',
      linkPrev: i > 0,
      continuity: i > 0 ? '承接上一镜结尾状态，保持机位、站位与光线一致，平稳过渡到本镜结尾。' : '',
      framePrompt: `绘本暖色调，${s.visual || '旧邮局柜台'}，柔和侧光，主体清晰，背景虚化`,
      prompt: s.prompt || '',
      promptStatus: s.prompt ? 'ready' : 'empty',
      sceneId: s.sceneId || s.scene_id || scenes[0]?.id || '',
      ...bindFor(s),
    }));
    return {
      engine,
      summary: hasExisting ? `追加分镜提案：${boardShots.length} 个新镜头（第 ${maxNo + 1} 镜起）` : `生成分镜提案：${boardShots.length} 个镜头`,
      payload: {
        ...(hasExisting ? { mode: 'append', startNumber: maxNo + 1 } : {}),
        shots: boardShots,
        tips: ['保持角色参考图锁定', '对白镜头优先用近景，环境建立用全景'],
        generatedBy: engine,
      },
    };
  }

  if (skillKey === 'drama-05-shot-h3' || skillKey === 'drama-05-shot-h3-zh' || skillKey === 'drama-06-h3-prompt' || skillKey === 'drama-06-frame-prompt') {
    const allShots = /所有|每一镜|全部|整集/.test(ins) || skillKey.startsWith('drama-06') || !targetShot;
    const targets = allShots ? shots : [targetShot || shots[0] || null].filter(Boolean);
    const isFrame = skillKey === 'drama-06-frame-prompt';
    if (!targets.length) return { engine, summary: '还没有分镜，请先拆分镜', payload: null };
    return {
      engine,
      summary: isFrame ? `生成 ${targets.length} 个镜头的分镜图提示词` : `生成 ${targets.length} 个镜头的 H3 视频提示词`,
      payload: {
        mode: 'r2v',
        viewingShot: targets[0],
        updates: targets.map((s, i) => {
          const body = s?.visual || p.logline || 'Warm picture-book style, soft lantern light, gentle camera push-in, consistent identity.';
          return {
            id: s.id || '', number: s.number || i + 1,
            ...(isFrame ? { frame_prompt: `分镜图提示词：${body}，绘本暖色调，柔和侧光，主体清晰，无文字水印` } : {
              prompt: `detailed_description:\n${body}\nnegative_prompt:\ntext watermark, deformed hands, inconsistent face, flicker, extra limbs`,
            }),
          };
        }),
        generatedBy: engine,
      },
    };
  }
  if (skillKey.startsWith('drama-02-') || skillKey.startsWith('drama-03-')) {
    const type = skillKey.includes('standing') ? 'standing'
      : skillKey.includes('character') ? 'character'
      : skillKey.includes('scene') ? 'scene' : 'prop';
    const label = kindLabel[type] || '资产';
    if (ac.opScope === 'single' && (targetAsset || ac.assetId)) {
      const name = targetAsset?.name || `新${label}`;
      const update = {
        id: ac.assetId,
        description: ins || targetAsset?.description || `${p.name} 中的${label}，风格与项目风格锁定一致`,
        identity_lock: targetAsset?.identity_lock || `${name}：${(ins || targetAsset?.description || '').slice(0, 60)}`,
      };
      if (!targetAsset?.image_prompt) update.image_prompt = buildPrompt(label, name, ins, { asset: targetAsset, type });
      return {
        engine,
        summary: `更新${name}的${label}设定`,
        payload: { asset_updates: [update], generatedBy: engine },
      };
    }
    const isGap = skillKey.includes('-gap') || /只补还没有|缺失/.test(ins);
    const existing = assets.filter(a => a.type === type);
    const known = new Set(existing.map(a => String(a.name || '').trim()));
    const candidates = type === 'character' ? (outline?.characters || []).map(c => c.name || c).filter(Boolean) : [];
    const missing = isGap ? candidates.filter(n => !known.has(String(n).trim())) : [];
    if (isGap && !missing.length) {
      return { engine, summary: `没有缺失的${label}，${existing.length} 项已全部存在`, reply: `已对照大纲检查：当前 ${existing.length} 项${label}均已有设定，无需补建。`, payload: null };
    }
    const names = missing.length ? missing : [ins ? ins.split(/[，,。\n]/)[0].slice(0, 20) : `新${label}`];
    return {
      engine,
      summary: `${isGap ? '补齐缺失' : '生成'}${label}资产提案：${names.length} 项`,
      payload: {
        assets: names.map(name => ({
          type, name,
          description: ins || `${p.name} 中的${label}，风格与项目风格锁定一致`,
          identity_lock: `${name}：${(ins || `${p.name}中的${label}`).slice(0, 60)}`,
          image_prompt: buildPrompt(label, name, ins, { type }),
        })),
        mode: 'append',
        generatedBy: engine,
      },
    };
  }

  // Generic chat response
  return {
    engine,
    summary: '通用对话回复',
    reply: `已收到：「${ins || '（空）'}」。\n当前项目「${p.name}」包含 ${scenes.length} 场、${assets.length} 项资产、${shots.length} 个镜头。\n可使用右侧「一键生成」按阶段产出选题 / 大纲 / 剧本 / 分镜 / H3 提示词提案，经审批后落库。配置 LLM 后本对话将切换为真实模型生成。`,
    payload: null,
  };
}
