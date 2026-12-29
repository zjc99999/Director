import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 默认读写仓库内 web-director/config.json；测试或自定义部署可用 DIRECTOR_CONFIG_PATH 指向独立文件。
const CONFIG_PATH = path.resolve(process.env.DIRECTOR_CONFIG_PATH || path.join(__dirname, '../../config.json'));

const DEFAULTS = {
  llm: {
    enabled: false,
    baseUrl: process.env.DIRECTOR_LLM_BASE_URL || '',
    apiKey: process.env.DIRECTOR_LLM_API_KEY || '',
    model: process.env.DIRECTOR_LLM_MODEL || 'gpt-4o-mini',
    timeoutMs: 60000,
  },
  comfyui: {
    baseUrl: process.env.DIRECTOR_COMFYUI_URL || 'http://127.0.0.1:8189',
  },
  video: {
    provider: 'comfyui',
  },
  h3: {
    baseUrl: process.env.DIRECTOR_H3_BASE_URL || '',
    apiKey: process.env.DIRECTOR_H3_API_KEY || '',
    model: process.env.DIRECTOR_H3_MODEL || 'MiniMax-Hailuo-02',
  },
  ffmpeg: {
    path: process.env.DIRECTOR_FFMPEG || 'ffmpeg',
  },
  engine: 'local-template', // 'local-template' | 'openai-compatible'
};

let cache = null;

export function loadConfig() {
  if (cache) return cache;
  let disk = {};
  if (fs.existsSync(CONFIG_PATH)) {
    try { disk = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')); } catch (e) {
      console.warn('[config] invalid config.json, using defaults:', e.message);
    }
  }
  cache = {
    ...DEFAULTS,
    ...disk,
    llm: { ...DEFAULTS.llm, ...(disk.llm || {}) },
    comfyui: { ...DEFAULTS.comfyui, ...(disk.comfyui || {}) },
    video: { ...DEFAULTS.video, ...(disk.video || {}) },
    h3: { ...DEFAULTS.h3, ...(disk.h3 || {}) },
    ffmpeg: { ...DEFAULTS.ffmpeg, ...(disk.ffmpeg || {}) },
  };
  if (cache.llm.baseUrl && cache.llm.apiKey) cache.engine = 'openai-compatible';
  return cache;
}

export function saveConfig(patch) {
  const cfg = loadConfig();
  const next = {
    ...cfg,
    ...patch,
    llm: { ...cfg.llm, ...(patch.llm || {}) },
    comfyui: { ...cfg.comfyui, ...(patch.comfyui || {}) },
    video: { ...cfg.video, ...(patch.video || {}) },
    h3: { ...cfg.h3, ...(patch.h3 || {}) },
    ffmpeg: { ...cfg.ffmpeg, ...(patch.ffmpeg || {}) },
  };
  if (next.h3.apiKey === '••••••' || next.h3.apiKey === undefined) next.h3.apiKey = cfg.h3.apiKey;
  next.llm.enabled = Boolean(next.llm.baseUrl && next.llm.apiKey);
  next.engine = next.llm.enabled ? 'openai-compatible' : 'local-template';
  cache = next;
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2), 'utf8');
  return publicConfig();
}

export function publicConfig() {
  const c = loadConfig();
  return {
    engine: c.engine,
    llm: {
      enabled: c.llm.enabled,
      baseUrl: c.llm.baseUrl,
      model: c.llm.model,
      hasApiKey: Boolean(c.llm.apiKey),
      apiKeyHint: c.llm.apiKey ? c.llm.apiKey.slice(0, 4) + '***' : '',
    },
    comfyui: { baseUrl: c.comfyui.baseUrl },
    video: { provider: c.video.provider },
    h3: { baseUrl: c.h3.baseUrl, model: c.h3.model, hasApiKey: Boolean(c.h3.apiKey) },
    ffmpeg: { path: c.ffmpeg.path },
  };
}

export function getConfig() { return loadConfig(); }
