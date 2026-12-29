import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { ZHIPU_FREE_MODELS } from '../../web/src/common/providerPresets.js';

/**
 * Direct bridge to the original Director desktop app's settings store:
 *   %APPDATA%/director_master/data/prompt_master.db :: settings(id, key, value)
 *   %APPDATA%/director_master/data/{comfy-workflows,audio-workflows,music-workflows,video-workflows}/*.json
 *
 * Key mapping (verified against the live installation):
 *   workspace_dir, pm_custom_llm_providers, dm_agent_default_provider
 *   dm_image_providers, dm_comfy_workflows, dm_image_default_id
 *   dm_audio_providers, dm_audio_workflows, dm_audio_default_id
 *   dm_video_providers, dm_video_workflows, dm_video_default_id
 *   (optional) dm_music_providers, dm_music_workflows, dm_music_default_id
 */
const DEFAULT_DB = path.join(os.homedir(), 'AppData', 'Roaming', 'director_master', 'data', 'prompt_master.db');
export const PLATFORM_DB = process.env.DIRECTOR_PLATFORM_SETTINGS_DB || DEFAULT_DB;
const DATA_DIR = path.dirname(PLATFORM_DB);
const IMAGE_WF_DIR = process.env.DIRECTOR_COMFY_WORKFLOWS_DIR || path.join(DATA_DIR, 'comfy-workflows');
const AUDIO_WF_DIR = process.env.DIRECTOR_AUDIO_WORKFLOWS_DIR || path.join(DATA_DIR, 'audio-workflows');
const MUSIC_WF_DIR = process.env.DIRECTOR_MUSIC_WORKFLOWS_DIR || path.join(DATA_DIR, 'music-workflows');
const VIDEO_WF_DIR = process.env.DIRECTOR_VIDEO_WORKFLOWS_DIR || path.join(DATA_DIR, 'video-workflows');

const WORKFLOW_DIRS = { image: IMAGE_WF_DIR, audio: AUDIO_WF_DIR, music: MUSIC_WF_DIR, video: VIDEO_WF_DIR };
const WORKFLOW_PREFIX = { image: 'cw', audio: 'aw', music: 'mw', video: 'vw' };

const AGENT_KEYS = [
  'dm_agent_history_window', 'dm_agent_recursion_limit', 'dm_agent_concurrency',
  'dm_agent_summary_memory', 'dm_agent_stage_cards', 'dm_agent_default_provider',
  'dm_llm_timeout_sec', 'dm_llm_max_tokens', 'pm_custom_llm_providers',
  'pm_zhipu_hidden', 'pm_ollama_hidden', 'pm_zhipu_enabled', 'pm_ollama_enabled',
  'pm_zhipu_base_url', 'pm_zhipu_api_key', 'pm_zhipu_expand_model', 'pm_zhipu_reverse_model', 'pm_zhipu_models',
  'pm_ollama_base_url', 'pm_ollama_api_key', 'pm_ollama_expand_model', 'pm_ollama_reverse_model', 'pm_ollama_models',
];
const GENERAL_KEYS = [
  'auto_launch', 'appearance', 'dm_swap_read_timeout_sec',
  'dm_comfy_url', 'dm_comfy_api_key', 'dm_idle_shutdown_min',
  'git_proxy_switch', 'git_proxy_url', 'proxy_url',
  'dm_xiangong_base_url', 'dm_xiangong_api_key',
  'pm_xflow_base_url', 'pm_xflow_model', 'xflow_app_key', 'xflow_hidden',
  'pm_baidu_app_id', 'pm_baidu_secret', 'baidu_hidden', 'baidu_enabled',
];
const WORKSPACE_KEYS = ['workspace_dir'];
const SECTION_KEYS = {
  general: GENERAL_KEYS,
  workspace: WORKSPACE_KEYS,
  agent: AGENT_KEYS,
  basic: ['workspace_dir', 'pm_custom_llm_providers', 'dm_agent_default_provider'],
  image: ['dm_image_providers', 'dm_comfy_workflows', 'dm_image_default_id'],
  audio: ['dm_audio_providers', 'dm_audio_workflows', 'dm_audio_default_id', 'dm_audio_voice_usage'],
  video: ['dm_video_providers', 'dm_video_workflows', 'dm_video_default_id'],
  music: ['dm_music_providers', 'dm_music_workflows', 'dm_music_default_id'],
};

const PROVIDER_KEYS = {
  llm: 'pm_custom_llm_providers',
  image: 'dm_image_providers',
  audio: 'dm_audio_providers',
  video: 'dm_video_providers',
  music: 'dm_music_providers',
};
const WORKFLOW_KEYS = {
  image: 'dm_comfy_workflows',
  audio: 'dm_audio_workflows',
  music: 'dm_music_workflows',
  video: 'dm_video_workflows',
};
const DEFAULT_KEYS = {
  llm: 'dm_agent_default_provider',
  image: 'dm_image_default_id',
  audio: 'dm_audio_default_id',
  video: 'dm_video_default_id',
  music: 'dm_music_default_id',
};

function openDb() {
  if (!fs.existsSync(PLATFORM_DB)) return null;
  const db = new DatabaseSync(PLATFORM_DB);
  try {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA busy_timeout = 5000;');
  } catch {}
  return db;
}

function readRaw(db, key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key=?').get(key);
  if (!row || row.value === null || row.value === undefined) return fallback;
  try { return JSON.parse(row.value); } catch { return row.value; }
}

function writeRaw(db, key, value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  const row = db.prepare('SELECT id FROM settings WHERE key=?').get(key);
  if (row) db.prepare('UPDATE settings SET value=? WHERE id=?').run(text, row.id);
  else db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(key, text);
}

/**
 * Parse a ComfyUI API-format workflow JSON and extract exposed/candidate parameters.
 * For music workflows, align with the original Director's musicRoleOf()/assignMusicFields():
 * auto-mark `风格` (style), `歌词` (lyrics) and `时长` (duration).
 */
export function parseWorkflowApiJson(raw, section = 'image') {
  const doc = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const nodes = doc && typeof doc === 'object' ? doc : {};
  const out = [];
  for (const [nodeId, node] of Object.entries(nodes)) {
    if (!node || typeof node !== 'object' || !node.inputs) continue;
    const nodeTitle = node._meta?.title || node.class_type || '';
    for (const [inputKey, val] of Object.entries(node.inputs)) {
      if (Array.isArray(val)) continue; // upstream node link, not a fillable parameter
      const name = `${String(node.class_type || 'Node').replace(/[^a-zA-Z0-9_]/g, '_')}_${inputKey}`;
      const type = typeof val === 'number' ? 'number' : typeof val === 'boolean' ? 'boolean' : 'string';
      let label = inputKey;
      let promptRole = '';
      let valueRole = '';
      let exposed = /^(prompt|text|positive|negative|seed|cfg|steps)$/i.test(inputKey);
      if (section === 'music') {
        const hay = `${inputKey} ${nodeTitle}`;
        if (/(lyrics?|歌词)/i.test(hay) && type === 'string') {
          label = '歌词'; promptRole = 'lyrics'; exposed = true;
        } else if (/(style|风格|tags)/i.test(hay) && type === 'string') {
          label = '风格'; promptRole = 'style'; exposed = true;
        } else if (/(duration|时长|seconds|max_len)/i.test(hay) && type === 'number') {
          label = '时长'; valueRole = 'duration'; exposed = true;
        } else if (/^(prompt|text|seed|cfg|steps)$/i.test(inputKey)) exposed = true;
      } else if (section === 'video' && /^(prompt|text|duration|negative|seed|cfg|steps)$/i.test(inputKey)) {
        exposed = true;
      } else if (section === 'audio') {
        // Qwen3-TTS Voice Clone 需要 ref_text（参考音频逐字稿）与参考音频文件；
        // ref_audio 是上游 AUDIO 连线，真正可填的是 LoadAudio.audio 文件名。
        if (inputKey === 'ref_text') { label = 'ref_text'; promptRole = 'ref_text'; exposed = true; }
        else if (inputKey === 'audio' && /LoadAudio/i.test(String(node.class_type || ''))) { valueRole = 'ref_audio_file'; exposed = false; }
        else if (/^(ref_text|text|seed|instruct|language|speaker|repo_id|source|precision|attention|local_model_path|max_new_tokens|ref_audio_max_seconds)$/i.test(inputKey)) {
          exposed = /^(text|seed|instruct)$/i.test(inputKey);
        }
      }
      out.push({
        id: `${nodeId}:${inputKey}:${name}`,
        name, label, type, nodeId: String(nodeId), inputKey,
        default: val, exposed,
        auto: /(prompt|text|positive)/i.test(inputKey), random: /seed/i.test(inputKey),
        nodeTitle, classType: node.class_type || '',
        promptRole, valueRole,
      });
    }
  }
  return out;
}

/** Whether an audio workflow graph or parameter list targets Qwen3-TTS Voice Clone. */
export function isVoiceCloneAudio(workflowOrParams) {
  if (!workflowOrParams) return false;
  if (Array.isArray(workflowOrParams)) {
    return workflowOrParams.some(p => /Qwen3VoiceClone/i.test(String(p?.classType || '')) || p?.promptRole === 'ref_text');
  }
  return Object.values(workflowOrParams).some(n => /Qwen3VoiceClone/i.test(String(n?.class_type || '')));
}

/** Visual configuration for asset voice design and video dialogue cloning. */
export const VOICE_USAGE_KEY = 'dm_audio_voice_usage';
export const DEFAULT_VOICE_USAGE = {
  designChoiceId: '',     // explicit workflow for asset voice design; '' = audio default / first design workflow
  cloneChoiceId: '',      // explicit workflow for shot dialogue cloning; '' = auto pick voice-clone workflow
  dialogueMode: 'clone',  // clone | design | off
  h3AudioRef: true,       // inject synthesized dialogue as H3 @音频1 reference
  bgMixMode: 'replace',   // replace | mix | off  (how H3 original audio is handled when dialogue exists)
  voiceVolume: 1.25,
};

export function normalizeVoiceUsage(raw = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const mode = ['clone', 'design', 'off'].includes(r.dialogueMode) ? r.dialogueMode : DEFAULT_VOICE_USAGE.dialogueMode;
  const bg = ['replace', 'mix', 'off'].includes(r.bgMixMode) ? r.bgMixMode : DEFAULT_VOICE_USAGE.bgMixMode;
  const vol = Number(r.voiceVolume);
  return {
    designChoiceId: String(r.designChoiceId || ''),
    cloneChoiceId: String(r.cloneChoiceId || ''),
    dialogueMode: mode,
    h3AudioRef: r.h3AudioRef !== false,
    bgMixMode: bg,
    voiceVolume: Number.isFinite(vol) && vol >= 0.2 && vol <= 3 ? vol : DEFAULT_VOICE_USAGE.voiceVolume,
  };
}

export function getVoiceUsage() {
  const db = openDb();
  if (!db) return { ...DEFAULT_VOICE_USAGE };
  try { return normalizeVoiceUsage(readRaw(db, VOICE_USAGE_KEY, {})); }
  finally { db.close(); }
}

export function setVoiceUsage(patch = {}) {
  const next = normalizeVoiceUsage({ ...getVoiceUsage(), ...(patch || {}) });
  updatePlatformSettings({ [VOICE_USAGE_KEY]: next });
  return next;
}

/** Read a bundled API-format workflow template from web-director/workflows/. */
export function getBundledWorkflow(filename) {
  const safe = path.basename(String(filename || ''));
  const abs = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../workflows', safe);
  if (!fs.existsSync(abs)) return null;
  return JSON.parse(fs.readFileSync(abs, 'utf8'));
}

/** Import the bundled Qwen3-TTS Voice Clone workflow into the audio service choices. */
export function importVoiceCloneWorkflow() {
  const doc = getBundledWorkflow('qwen3-tts-voice-clone.api.json');
  if (!doc) throw new Error('内置音色克隆工作流模板缺失');
  const s = getPlatformSettings();
  const existing = (s.sections?.audio?.workflows || []).find(w => isVoiceCloneAudio(w.parameters || w.candidates || []));
  if (existing) return { workflow: existing, imported: false };
  const provider = (s.sections?.audio?.providers || [])[0];
  if (!provider) throw new Error('音频服务未配置 ComfyUI 服务商');
  const res = importWorkflow('audio', {
    name: 'Qwen3-TTS 音色克隆',
    providerId: provider.id,
    workflow: doc,
  });
  return { workflow: res.workflow, imported: true, defaultId: res.defaultId };
}

function withWorkflowFiles(list, dir) {
  return (list || []).map(w => {
    const file = path.join(dir, w.file || '');
    let nodeCount = null;
    try { if (w.file && fs.existsSync(file)) nodeCount = Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))).length; } catch {}
    return { ...w, fileExists: Boolean(w.file && fs.existsSync(file)), nodeCount, fileUrl: w.file ? `/api/platform/workflows/${encodeURIComponent(w.file)}?dir=${path.basename(dir)}` : '' };
  });
}

/** Normalize `models` in custom LLM providers (original DB sometimes stores a whitespace string). */
function normalizeLlmProviders(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map(p => {
    let models = p?.models;
    if (typeof models === 'string') {
      const s = models.trim();
      try { models = JSON.parse(s); } catch { models = s ? s.split(/[\s,]+/).filter(Boolean) : []; }
    }
    if (!Array.isArray(models)) models = [];
    return { ...p, models };
  });
}

function clampNum(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function defaultAgentRuntime() {
  return normalizeAgentRuntime({});
}

export function normalizeAgentRuntime(raw = {}) {
  return {
    historyWindow: clampNum(raw.dm_agent_history_window, 8, 200, 40),
    recursionLimit: clampNum(raw.dm_agent_recursion_limit, 4, 100, 16),
    concurrency: clampNum(raw.dm_agent_concurrency, 1, 20, 1),
    summaryMemory: String(raw.dm_agent_summary_memory ?? '0') === '1',
    stageCards: String(raw.dm_agent_stage_cards ?? '0') === '1',
    timeoutSec: clampNum(raw.dm_llm_timeout_sec, 60, 6000000, 1800),
    maxTokens: clampNum(raw.dm_llm_max_tokens, 1, 1000000, 32768),
    defaultProvider: raw.dm_agent_default_provider || '',
  };
}

/** Read effective Agent settings from prompt_master.db (original desktop source of truth). */
export function getAgentRuntimeSettings() {
  const db = openDb();
  if (!db) return defaultAgentRuntime();
  try {
    const raw = {};
    for (const k of AGENT_KEYS) raw[k] = readRaw(db, k);
    return normalizeAgentRuntime(raw);
  } finally { db.close(); }
}

export function getPlatformSettings() {
  const db = openDb();
  if (!db) {
    return {
      available: false, dbPath: PLATFORM_DB,
      error: '未找到原平台配置库 prompt_master.db（可通过 DIRECTOR_PLATFORM_SETTINGS_DB 指定）',
      sections: Object.fromEntries(Object.keys(SECTION_KEYS).map(k => [k, {}])),
      agentRuntime: defaultAgentRuntime(),
    };
  }
  try {
    const raw = {};
    for (const keys of Object.values(SECTION_KEYS)) for (const k of keys) raw[k] = readRaw(db, k);
    return {
      available: true,
      dbPath: PLATFORM_DB,
      dataDir: DATA_DIR,
      imageWorkflowDir: IMAGE_WF_DIR,
      audioWorkflowDir: AUDIO_WF_DIR,
      musicWorkflowDir: MUSIC_WF_DIR,
      videoWorkflowDir: VIDEO_WF_DIR,
      agentRuntime: normalizeAgentRuntime(raw),
      sections: {
        general: Object.fromEntries(GENERAL_KEYS.map(k => [k, raw[k]])),
        workspace: { workspace_dir: raw.workspace_dir },
        agent: {
          historyWindow: clampNum(raw.dm_agent_history_window, 8, 200, 40),
          recursionLimit: clampNum(raw.dm_agent_recursion_limit, 4, 100, 16),
          concurrency: clampNum(raw.dm_agent_concurrency, 1, 20, 1),
          summaryMemory: String(raw.dm_agent_summary_memory ?? '0') === '1',
          stageCards: String(raw.dm_agent_stage_cards ?? '0') === '1',
          timeoutSec: clampNum(raw.dm_llm_timeout_sec, 60, 6000000, 1800),
          maxTokens: clampNum(raw.dm_llm_max_tokens, 1, 1000000, 32768),
          defaultProvider: raw.dm_agent_default_provider || '',
          llmProviders: normalizeLlmProviders(raw.pm_custom_llm_providers),
          zhipu: {
            enabled: String(raw.pm_zhipu_enabled ?? '1') !== '0',
            hidden: String(raw.pm_zhipu_hidden ?? '1') === '1',
            baseUrl: raw.pm_zhipu_base_url || 'https://open.bigmodel.cn/api/paas/v4',
            apiKey: raw.pm_zhipu_api_key || '',
            expandModel: raw.pm_zhipu_expand_model || 'glm-4.7-flash',
            reverseModel: raw.pm_zhipu_reverse_model || 'glm-4v-flash',
            models: Array.isArray(raw.pm_zhipu_models) && raw.pm_zhipu_models.length ? raw.pm_zhipu_models : [...ZHIPU_FREE_MODELS],
          },
          ollama: {
            enabled: String(raw.pm_ollama_enabled ?? '1') !== '0',
            hidden: String(raw.pm_ollama_hidden ?? '0') === '1',
            baseUrl: raw.pm_ollama_base_url || 'http://127.0.0.1:11434/v1',
            apiKey: raw.pm_ollama_api_key || '',
            expandModel: raw.pm_ollama_expand_model || 'qwen3.5',
            reverseModel: raw.pm_ollama_reverse_model || 'qwen3.5',
            models: raw.pm_ollama_models || [],
          },
          raw: Object.fromEntries(AGENT_KEYS.map(k => [k, raw[k]])),
        },
        basic: {
          workspace_dir: raw.workspace_dir,
          llmProviders: normalizeLlmProviders(raw.pm_custom_llm_providers),
          agentDefaultProvider: raw.dm_agent_default_provider || '',
        },
        image: {
          providers: raw.dm_image_providers || [],
          defaultId: raw.dm_image_default_id || '',
          workflows: withWorkflowFiles(raw.dm_comfy_workflows, IMAGE_WF_DIR),
        },
        audio: {
          providers: raw.dm_audio_providers || [],
          defaultId: raw.dm_audio_default_id || '',
          workflows: withWorkflowFiles(raw.dm_audio_workflows, AUDIO_WF_DIR),
          voiceUsage: normalizeVoiceUsage(raw.dm_audio_voice_usage),
          workflowTypes: {
            design: (raw.dm_audio_workflows || []).find(w => !isVoiceCloneAudio([...(w.parameters || []), ...(w.candidates || [])]))?.id || '',
            clone: (raw.dm_audio_workflows || []).find(w => isVoiceCloneAudio([...(w.parameters || []), ...(w.candidates || [])]))?.id || '',
          },
        },
        video: {
          providers: raw.dm_video_providers || [],
          defaultId: raw.dm_video_default_id || '',
          workflows: withWorkflowFiles(raw.dm_video_workflows || [], VIDEO_WF_DIR),
        },
        music: {
          providers: raw.dm_music_providers || [],
          defaultId: raw.dm_music_default_id || '',
          workflows: withWorkflowFiles(raw.dm_music_workflows || [], MUSIC_WF_DIR),
        },
      },
      rawKeys: db.prepare('SELECT id, key FROM settings ORDER BY id').all(),
    };
  } finally { db.close(); }
}

/** Backup the settings DB once before any modification, then apply a whitelisted key patch. */
export function updatePlatformSettings(patch) {
  const db = openDb();
  if (!db) throw new Error('原平台配置库不可用');
  try {
    const allowed = new Set(Object.values(SECTION_KEYS).flat());
    const entries = Object.entries(patch || {}).filter(([k]) => allowed.has(k));
    if (!entries.length) throw new Error('没有可更新的配置项');
    const backup = `${PLATFORM_DB}.bak-web-${Date.now()}`;
    fs.copyFileSync(PLATFORM_DB, backup);
    db.exec('BEGIN');
    try {
      for (const [k, v] of entries) writeRaw(db, k, v);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return { updated: entries.map(([k]) => k), backup };
  } finally { db.close(); }
}

export function upsertProvider(section, provider) {
  const key = PROVIDER_KEYS[section];
  if (!key) throw new Error(`未知服务商类别: ${section}`);
  const db = openDb();
  if (!db) throw new Error('原平台配置库不可用');
  try {
    const list = readRaw(db, key, []) || [];
    const p = { ...provider };
    if (!p.id) p.id = `${section === 'llm' ? 'custom' : 'img'}_web${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    if (!p.name) p.name = p.kind || '未命名服务';
    const idx = list.findIndex(x => x.id === p.id);
    if (idx >= 0) list[idx] = { ...list[idx], ...p };
    else list.push(p);
    updatePlatformSettings({ [key]: list });
    return { provider: p, list };
  } finally { db.close(); }
}

export function deleteProvider(section, id) {
  const key = PROVIDER_KEYS[section];
  if (!key) throw new Error(`未知服务商类别: ${section}`);
  const db = openDb();
  if (!db) throw new Error('原平台配置库不可用');
  try {
    const list = (readRaw(db, key, []) || []).filter(x => x.id !== id);
    updatePlatformSettings({ [key]: list });
    const defKey = DEFAULT_KEYS[section];
    if (defKey && readRaw(db, defKey) === id) updatePlatformSettings({ [defKey]: '' });
    return { deleted: id, list };
  } finally { db.close(); }
}

export function setDefault(section, value) {
  const key = DEFAULT_KEYS[section];
  if (!key) throw new Error(`未知默认配置类别: ${section}`);
  updatePlatformSettings({ [key]: value });
  return { key, value };
}

export function importWorkflow(section, { name, providerId, workflow, fileContent }) {
  const key = WORKFLOW_KEYS[section];
  if (!key) throw new Error(`未知工作流类别: ${section}`);
  const dir = WORKFLOW_DIRS[section];
  fs.mkdirSync(dir, { recursive: true });
  const rawDoc = fileContent ?? workflow;
  const doc = typeof rawDoc === 'string' ? JSON.parse(rawDoc) : rawDoc;
  if (!doc || typeof doc !== 'object') throw new Error('工作流 JSON 内容为空');
  const params = parseWorkflowApiJson(doc, section);
  const prefix = WORKFLOW_PREFIX[section];
  const id = `${prefix}_web${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const file = `${id}.json`;
  fs.writeFileSync(path.join(dir, file), JSON.stringify(doc, null, 2), 'utf8');
  const db = openDb();
  if (!db) throw new Error('原平台配置库不可用');
  try {
    const list = readRaw(db, key, []) || [];
    const entry = {
      id, providerId: providerId || '', name: name || `导入工作流 ${id.slice(-6)}`,
      file, parameters: params.filter(p => p.exposed), candidates: params.filter(p => !p.exposed),
      createdAt: Date.now(),
    };
    list.push(entry);
    updatePlatformSettings({ [key]: list });
    const defaultId = `comfywf:${id}`;
    if (!String(readRaw(db, DEFAULT_KEYS[section]) || '')) updatePlatformSettings({ [DEFAULT_KEYS[section]]: defaultId });
    return { workflow: entry, params: params.length, defaultId };
  } finally { db.close(); }
}

export function deleteWorkflow(section, id) {
  const key = WORKFLOW_KEYS[section];
  if (!key) throw new Error(`未知工作流类别: ${section}`);
  const dir = WORKFLOW_DIRS[section];
  const db = openDb();
  if (!db) throw new Error('原平台配置库不可用');
  try {
    const list = readRaw(db, key, []) || [];
    const target = list.find(w => w.id === id);
    if (target?.file) {
      const f = path.join(dir, target.file);
      if (fs.existsSync(f) && path.dirname(path.resolve(f)) === path.resolve(dir)) fs.unlinkSync(f);
    }
    const next = list.filter(w => w.id !== id);
    updatePlatformSettings({ [key]: next });
    const defKey = DEFAULT_KEYS[section];
    if (defKey && String(readRaw(db, defKey) || '') === `comfywf:${id}`) updatePlatformSettings({ [defKey]: '' });
    return { deleted: id, list: next };
  } finally { db.close(); }
}

/** Update a registered workflow's metadata / parameter exposure (does not rewrite the .json graph). */
export function updateWorkflow(section, id, patch) {
  const key = WORKFLOW_KEYS[section];
  if (!key) throw new Error(`未知工作流类别: ${section}`);
  const db = openDb();
  if (!db) throw new Error('原平台配置库不可用');
  try {
    const list = readRaw(db, key, []) || [];
    const idx = list.findIndex(w => w.id === id);
    if (idx < 0) throw new Error(`未找到工作流 ${id}`);
    const allowed = ['name', 'providerId', 'parameters', 'candidates', 'file'];
    const next = { ...list[idx] };
    for (const k of allowed) if (k in (patch || {})) next[k] = patch[k];
    const out = [...list];
    out[idx] = next;
    updatePlatformSettings({ [key]: out });
    return { workflow: next };
  } finally { db.close(); }
}

/** Replace the underlying ComfyUI API-format graph JSON of a registered workflow. */
export function saveWorkflowGraph(section, id, content, syncParams = false) {
  const key = WORKFLOW_KEYS[section];
  if (!key) throw new Error(`未知工作流类别: ${section}`);
  const dir = WORKFLOW_DIRS[section];
  const doc = typeof content === 'string' ? JSON.parse(content) : content;
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !Object.keys(doc).length) {
    throw new Error('工作流 JSON 须为 API Format 节点映射：{"nodeId":{"class_type":"...","inputs":{...}}}');
  }
  if (!Object.values(doc).some(n => n && typeof n === 'object' && n.inputs && n.class_type)) {
    throw new Error('未检测到 class_type / inputs 节点，请导出 ComfyUI「Save (API Format)」JSON');
  }
  const db = openDb();
  if (!db) throw new Error('原平台配置库不可用');
  try {
    const list = readRaw(db, key, []) || [];
    const idx = list.findIndex(w => w.id === id);
    if (idx < 0) throw new Error(`未找到工作流 ${id}`);
    const file = path.basename(String(list[idx].file || ''));
    if (!file) throw new Error('该工作流没有关联 JSON 文件');
    const abs = path.resolve(dir, file);
    if (path.dirname(abs) !== path.resolve(dir)) throw new Error('非法工作流文件路径');
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(abs) && !fs.existsSync(abs + '.bak')) fs.copyFileSync(abs, abs + '.bak');
    fs.writeFileSync(abs, JSON.stringify(doc, null, 2), 'utf8');
    let workflow = list[idx];
    if (syncParams) {
      const all = parseWorkflowApiJson(doc, section);
      const exposedIds = new Set((list[idx].parameters || []).map(p => p.id));
      workflow = {
        ...list[idx],
        parameters: all.filter(p => p.exposed || exposedIds.has(p.id)).map(p => ({ ...p, exposed: true })),
        candidates: all.filter(p => !(p.exposed || exposedIds.has(p.id))).map(p => ({ ...p, exposed: false })),
      };
      const out = [...list];
      out[idx] = workflow;
      updatePlatformSettings({ [key]: out });
    }
    return { saved: file, nodeCount: Object.keys(doc).length, workflow };
  } finally { db.close(); }
}

export function getWorkflowFile(section, filename) {
  const dir = WORKFLOW_DIRS[section];
  if (!dir) return null;
  const safe = path.basename(String(filename || ''));
  const abs = path.resolve(dir, safe);
  if (path.dirname(abs) !== path.resolve(dir) || !fs.existsSync(abs)) return null;
  return JSON.parse(fs.readFileSync(abs, 'utf8'));
}

/** Original AudioGenDialog listAudioChoices(): one selectable choice per audio workflow. */
export function listAudioChoices() {
  const s = getPlatformSettings();
  const sec = s.sections?.audio || {};
  const providers = sec.providers || [];
  const workflows = sec.workflows || [];
  const choices = workflows.map(w => {
    const provider = providers.find(p => p.id === w.providerId) || providers[0] || null;
    return {
      id: `comfywf:${w.id}`,
      name: w.name || provider?.name || '音频工作流',
      kind: 'comfyui',
      providerId: provider?.id || '',
      providerName: provider?.name || '',
      baseUrl: provider?.baseUrl || '',
      workflowId: w.id,
      file: w.file || '',
      parameters: w.parameters || [],
      candidates: w.candidates || [],
      fileUrl: w.file ? `/api/platform/workflows/${encodeURIComponent(w.file)}?dir=audio-workflows` : '',
      nodeCount: w.nodeCount || 0,
      isVoiceClone: isVoiceCloneAudio([...(w.parameters || []), ...(w.candidates || [])]),
    };
  });
  return { choices, defaultId: sec.defaultId || choices[0]?.id || '', providers, workflows };
}

/**
 * Pure audio-choice selection: clone workflow when a reference audio + verbatim
 * transcript are available, otherwise the voice-design workflow. An explicit
 * choice (from the generation dialog) always wins. Never pick a clone workflow
 * without reference material just because it happens to be the global default.
 */
export function pickAudioChoiceId(choices = [], opts = {}) {
  if (!choices.length) return '';
  const explicit = String(opts.explicitChoiceId || '').trim();
  if (explicit && choices.some(c => c.id === explicit)) return explicit;
  const cloneReady = Boolean(String(opts.refAudio || '').trim() && String(opts.refText || '').trim());
  const clone = choices.find(c => c.isVoiceClone);
  const design = choices.find(c => !c.isVoiceClone);
  if (cloneReady && clone) return clone.id;
  if (!cloneReady && design) return design.id;
  return String(opts.defaultId || '').trim() || choices[0].id || '';
}

export function resolveAudioChoiceId(opts = {}) {
  const { choices, defaultId } = listAudioChoices();
  return pickAudioChoiceId(choices, { ...opts, defaultId });
}

export function syncComfyWorkflowChoice(id, section = 'audio') {
  if (!String(id || '').startsWith('comfywf:')) throw new Error('仅支持 ComfyUI 工作流选择');
  return setDefault(section, id);
}

/** Resolve the active default provider/workflow in the original platform's format. */
export function resolveActive(section) {
  const s = getPlatformSettings();
  if (!s.available) return null;
  const sec = s.sections[section] || {};
  const def = sec.defaultId || '';
  let provider = null, workflow = null;
  if (def.startsWith('comfywf:')) {
    workflow = (sec.workflows || []).find(w => w.id === def.slice(8)) || null;
    provider = (sec.providers || []).find(p => p.id === workflow?.providerId) || (sec.providers || [])[0] || null;
  } else {
    provider = (sec.providers || []).find(p => p.id === def) || (sec.providers || [])[0] || null;
    // 原版也允许把默认视频/音频服务直接设成 ComfyUI provider id；此时自动关联其第一个工作流
    if (provider && String(provider.kind).toLowerCase() === 'comfyui' && !workflow) {
      workflow = (sec.workflows || []).find(w => w.providerId === provider.id) || (sec.workflows || [])[0] || null;
    }
  }
  return { provider, workflow, defaultId: def };
}

// Tela serves on demand; the original desktop app spawns `tela serve` itself
// (spawnedByUs / portCache in service__tela_engine) instead of requiring a manual launch.
const telaChildren = new Map();
process.on('exit', () => {
  for (const child of telaChildren.values()) {
    try { child.kill('SIGKILL'); } catch {}
  }
});

function providerHeaders(provider = {}) {
  const api = String(provider.api || provider.apiMode || '').toLowerCase();
  if (api.includes('anthropic')) return {
    'x-api-key': provider.apiKey || '',
    'anthropic-version': '2023-06-01',
  };
  return provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {};
}

async function probeUrl(url, headers = {}) {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(4000) });
    let detail = '';
    try { detail = (await res.text()).slice(0, 2000); } catch {}
    if (res.status === 401 || res.status === 403) {
      return { ok: false, url, status: res.status, error: `HTTP ${res.status}：认证失败，请检查 API Key`, detail };
    }
    if (res.ok) return { ok: true, url, status: res.status, detail };
    return { ok: false, url, status: res.status, error: `HTTP ${res.status}`, detail };
  } catch (e) {
    return { ok: false, url, error: e.message };
  }
}

function parseModelList(data, limit = 200) {
  const raw = Array.isArray(data) ? data : (data?.data || data?.models || []);
  const list = raw.map(m => typeof m === 'string' ? m : (m?.id || m?.name)).filter(Boolean).map(String);
  return limit && list.length > limit ? list.slice(0, limit) : list;
}

/** Full-body JSON fetch: probeUrl truncates detail to 2000 chars for health checks,
 *  which breaks large /models responses such as OpenRouter (~900 KB). */
async function fetchJson(url, headers = {}) {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, url, status: res.status, error: `HTTP ${res.status}：认证失败，请检查 API Key` };
    }
    if (!res.ok) return { ok: false, url, status: res.status, error: `HTTP ${res.status}` };
    const text = await res.text();
    try {
      return { ok: true, url, status: res.status, data: JSON.parse(text), totalBytes: text.length };
    } catch {
      return { ok: false, url, status: res.status, error: `${url} 返回的不是合法 JSON（前 120 字符：${text.slice(0, 120)}）` };
    }
  } catch (e) {
    return { ok: false, url, error: e.message };
  }
}

export async function ensureTelaRunning(provider) {
  const port = Number(provider?.port) || 8765;
  const base = `http://127.0.0.1:${port}`;
  const alive = await probeUrl(base + '/health');
  if (alive?.ok) return { ...alive, started: false };
  if (telaChildren.has(port) && !telaChildren.get(port).killed) {
    return { ok: false, error: 'Tela 正在启动中，请稍后重试' };
  }
  const binPath = String(provider?.binPath || '').trim();
  if (!binPath || !fs.existsSync(binPath)) {
    return { ok: false, error: `未找到 tela.exe：${binPath || '（未填写 binPath）'}` };
  }
  const modelDir = String(provider?.modelDir || '').trim();
  const comfyModels = String(provider?.comfyModels || '').trim();
  const cp = String(provider?.models?.checkpoint || provider?.checkpoint || '').trim();
  const args = ['serve', '--port', String(port)];
  if (modelDir) args.push('--models', modelDir);
  // Resolve the configured checkpoint explicitly: Tela's default preset points to a
  // different Minimax-H3 filename that may not exist in this installation.
  if (cp) {
    const cpPath = path.isAbsolute(cp) ? cp : (modelDir ? path.join(modelDir, 'diffusion_models', cp) : cp);
    if (fs.existsSync(cpPath)) args.push('--checkpoint', cpPath);
  }
  // --start-free defers weight loading to the first request, avoiding the VRAM
  // preflight failure when ComfyUI / the desktop app already hold most of the GPU.
  args.push('--start-free');

  const env = { ...process.env };
  if (modelDir) env.TELA_MODELS = modelDir;
  if (comfyModels) env.COMFYUI_MODELS = comfyModels;
  let stderr = '';
  const child = spawn(binPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  telaChildren.set(port, child);
  child.stdout?.on('data', () => {});
  child.stderr?.on('data', d => { stderr = (stderr + d.toString()).slice(-1500); });
  child.on('exit', () => { if (telaChildren.get(port) === child) telaChildren.delete(port); });
  child.unref();

  for (let i = 0; i < 24; i++) {
    if (child.exitCode !== null) {
      return { ok: false, error: `Tela 启动失败（退出码 ${child.exitCode}）：${stderr.trim().slice(-500) || '无错误输出'}` };
    }
    await new Promise(r => setTimeout(r, 500));
    const hit = await probeUrl(base + '/health');
    if (hit?.ok) return { ...hit, started: true };
  }
  try { child.kill('SIGKILL'); } catch {}
  return { ok: false, error: `Tela 启动超时（等待 /health 12 秒）：${stderr.trim().slice(-500) || '无错误输出'}` };
}

export async function testProvider(provider) {
  const kind = String(provider?.kind || '').toLowerCase();
  const base = String(provider?.baseUrl || '').replace(/\/+$/, '');
  const headers = providerHeaders(provider);
  if (kind === 'tela') {
    const r = await ensureTelaRunning(provider);
    if (!r.ok) return r;
    const models = await fetchProviderModels(provider);
    const checkpoint = String(provider?.models?.checkpoint || provider?.checkpoint || '').trim();
    return {
      ok: true, url: r.url, status: r.status,
      models: models.ok ? models.models : (checkpoint ? [checkpoint] : []),
      detail: (r.started ? '已自动启动 Tela 服务；' : 'Tela 服务已运行；')
        + (models.ok ? `获取到 ${models.models.length} 个模型` : '连接正常（Tela 不使用 /v1/models，模型在首次生成时加载）'),
    };
  }
  if (!base) return { ok: false, error: '未填写 API 地址' };
  const paths = kind === 'comfyui' ? ['/system_stats', '/queue']
    : (/\/v\d+$/i.test(base) ? ['/models', ''] : ['/v1/models', '/models', '']);
  let lastError = '';
  for (const p of paths) {
    if (kind !== 'comfyui' && p !== '') {
      const hit = await fetchJson(base + p, headers);
      if (hit.ok) return { ok: true, url: hit.url, status: hit.status, detail: `${hit.totalBytes} 字节`, models: parseModelList(hit.data) };
      if (hit.status === 401 || hit.status === 403) return hit;
      lastError = hit.error || '';
      continue;
    }
    const hit = await probeUrl(base + p, headers);
    if (hit.ok) {
      return { ok: true, url: hit.url, status: hit.status, detail: hit.detail?.slice(0, 200), models: [] };
    }
    if (hit.status === 401 || hit.status === 403) return hit;
    lastError = hit.error || '';
  }
  return { ok: false, error: `无法连接 ${base}（已尝试 ${paths.join(', ')}）${lastError ? '：' + lastError : ''}` };
}

/** Fetch the model list exposed by a provider (OpenAI-compatible / Anthropic / ComfyUI / Tela). */
export async function fetchProviderModels(provider) {
  const kind = String(provider?.kind || '').toLowerCase();
  const base = String(provider?.baseUrl || '').replace(/\/+$/, '');
  const headers = providerHeaders(provider);
  if (!base) return { ok: false, error: '未填写 API 地址', models: [] };
  if (kind === 'tela') {
    const r = await ensureTelaRunning(provider);
    if (!r.ok) return { ...r, models: [] };
  }
  let urls;
  if (kind === 'comfyui') urls = [base + '/object_info/CheckpointLoaderSimple'];
  else if (/\/v\d+$/i.test(base)) urls = [base + '/models', base];
  else urls = [base + '/v1/models', base + '/models'];
  let lastError = '';
  for (const url of urls) {
    const hit = await fetchJson(url, headers);
    if (hit.ok) {
      const data = hit.data;
      if (kind === 'comfyui') {
        const ckpts = data?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0] || [];
        return { ok: true, models: Array.isArray(ckpts) ? ckpts : [], url, status: hit.status };
      }
      const models = parseModelList(data);
      return { ok: true, models, url, status: hit.status, totalBytes: hit.totalBytes };
    }
    if (hit.status === 401 || hit.status === 403) return { ...hit, models: [] };
    lastError = hit.error || '';
  }
  return { ok: false, error: `无法从 ${base} 获取模型列表${lastError ? '：' + lastError : ''}`, models: [] };
}
