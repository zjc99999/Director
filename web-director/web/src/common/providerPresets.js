// 常见第三方 API 服务商目录（单一维护源，前后端共用）。
// 前 27 项来自原版 SettingsIndex (AppSider-7b3c4821.pretty.js:3484-3563)，
// 其余为国内常用大模型/聚合网关与本地推理服务。
// 选中预设时直接把 baseUrl / api / kind / 默认模型映射到服务商表单。

// 智谱官方免费模型（不在 /models 列表中，需手动加入模型列表；glm-4-flash-250414 的 max_tokens 上限 16384）
export const ZHIPU_FREE_MODELS = ['glm-4.7-flash', 'glm-4-flash-250414', 'glm-z1-flash', 'glm-4v-flash'];

export const LLM_PRESETS = [
  // ---- 原版内置 27 项 ----
  { id: 'aipopo', name: 'AI泡泡', baseUrl: 'https://direct-api.aipopo.top/v1', api: 'openai-completions', hint: 'AI泡泡网关，兼容 OpenAI 接口' },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', api: 'openai-completions', hint: '官方 OpenAI', models: ['gpt-4o', 'gpt-4.1', 'gpt-4.1-mini'] },
  { id: 'anthropic', name: 'Anthropic', baseUrl: 'https://api.anthropic.com', api: 'anthropic-messages', hint: 'Claude，Anthropic Messages', models: ['claude-sonnet-4-5', 'claude-opus-4-5'] },
  { id: 'google', name: 'Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', api: 'openai-completions', hint: 'Google Gemini，OpenAI 兼容', models: ['gemini-2.5-pro', 'gemini-2.5-flash'] },
  { id: 'xai', name: 'xAI', baseUrl: 'https://api.x.ai/v1', api: 'openai-completions', hint: 'Grok', models: ['grok-3', 'grok-3-mini'] },
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', api: 'openai-completions', hint: '深度求索', models: ['deepseek-chat', 'deepseek-reasoner'] },
  { id: 'siliconflow', name: '硅基流动', baseUrl: 'https://api.siliconflow.cn/v1', api: 'openai-completions', hint: 'SiliconFlow，兼容 OpenAI 接口', models: ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen3-235B-A22B'] },
  { id: 'dashscope', name: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', api: 'openai-completions', hint: '阿里云百炼 DashScope', models: ['qwen-plus', 'qwen-max', 'qwen3-coder-plus'] },
  { id: 'moonshotai-cn', name: 'Kimi', baseUrl: 'https://api.moonshot.cn/v1', api: 'openai-completions', hint: '月之暗面国内', models: ['moonshot-v1-128k', 'kimi-k2-0905-preview'] },
  { id: 'moonshotai', name: 'Moonshot', baseUrl: 'https://api.moonshot.ai/v1', api: 'openai-completions', hint: '月之暗面国际' },
  { id: 'zai', name: '智谱 Z.ai', baseUrl: 'https://api.z.ai/api/paas/v4', api: 'openai-completions', hint: '智谱国际站', models: ['glm-4.6', 'glm-4.5-air'] },
  { id: 'minimax-cn', name: 'MiniMax 国内', baseUrl: 'https://api.minimaxi.com/v1', api: 'openai-completions', hint: 'MiniMax 国内', models: ['MiniMax-M2'] },
  { id: 'minimax', name: 'MiniMax', baseUrl: 'https://api.minimax.io/v1', api: 'openai-completions', hint: 'MiniMax 国际' },
  { id: 'volcengine', name: '火山方舟', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', api: 'openai-completions', hint: '字节豆包，模型 ID 用方舟接入点' },
  { id: 'stepfun', name: '阶跃星辰', baseUrl: 'https://api.stepfun.com/v1', api: 'openai-completions', hint: '阶跃星辰 Step' },
  { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', api: 'openai-completions', hint: '聚合多家模型' },
  { id: 'groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', api: 'openai-completions', hint: 'Groq OpenAI 兼容' },
  { id: 'mistral', name: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', api: 'openai-completions', hint: 'Mistral' },
  { id: 'cerebras', name: 'Cerebras', baseUrl: 'https://api.cerebras.ai/v1', api: 'openai-completions', hint: 'Cerebras' },
  { id: 'together', name: 'Together', baseUrl: 'https://api.together.xyz/v1', api: 'openai-completions', hint: 'Together AI' },
  { id: 'fireworks', name: 'Fireworks', baseUrl: 'https://api.fireworks.ai/inference/v1', api: 'openai-completions', hint: 'Fireworks AI' },
  { id: 'nvidia', name: 'NVIDIA', baseUrl: 'https://integrate.api.nvidia.com/v1', api: 'openai-completions', hint: 'NVIDIA NIM' },
  { id: 'huggingface', name: 'Hugging Face', baseUrl: 'https://router.huggingface.co/v1', api: 'openai-completions', hint: 'Hugging Face Inference Router' },
  { id: 'zhipu', name: '智谱 GLM（含免费模型）', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', api: 'openai-completions', kind: 'zhipu', hint: '智谱 GLM 官方 API；免费模型不在 /models 列表中需手动添加', models: [...ZHIPU_FREE_MODELS, 'glm-4.6'] },
  { id: 'ollama', name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', api: 'openai-completions', kind: 'ollama', hint: '本地 Ollama，兼容 OpenAI 接口' },
  { id: 'strata', name: 'Strata', baseUrl: 'http://127.0.0.1:8080/v1', api: 'openai-completions', hint: '本地 Strata。先启动服务，密钥可留空' },
  { id: 'lmstudio', name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1', api: 'openai-completions', hint: '本地 LM Studio。先在 Developer 里启动服务，密钥可留空' },

  // ---- 常用补充：国内官方 / 聚合网关 ----
  { id: 'hunyuan', name: '腾讯混元', baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1', api: 'openai-completions', hint: '腾讯云混元大模型 OpenAI 兼容接口', models: ['hunyuan-turbo', 'hunyuan-pro'] },
  { id: 'qianfan', name: '百度千帆', baseUrl: 'https://qianfan.baidubce.com/v2', api: 'openai-completions', hint: '百度智能云千帆 OpenAI 兼容接口', models: ['ernie-4.5-turbo-128k', 'deepseek-v3'] },
  { id: 'spark', name: '讯飞星火', baseUrl: 'https://spark-api-open.xf-yun.com/v1', api: 'openai-completions', hint: '科大讯飞星火 OpenAI 兼容接口', models: ['generalv3.5', '4.0Ultra'] },
  { id: 'lingyiwanwu', name: '零一万物 Yi', baseUrl: 'https://api.lingyiwanwu.com/v1', api: 'openai-completions', hint: '零一万物 Yi 官方 API' },
  { id: 'modelscope', name: '魔搭 ModelScope', baseUrl: 'https://api-inference.modelscope.cn/v1', api: 'openai-completions', hint: '阿里魔搭社区模型推理 API' },
  { id: 'baidu-qianfan-cpp', name: '千帆（旧版兼容）', baseUrl: 'https://aip.baidubce.com/rpc/2.0/ai_custom/v1', api: 'openai-completions', hint: '旧版千帆自定义模型接入点' },
  { id: 'apiyi', name: 'API易', baseUrl: 'https://api.apiyi.com/v1', api: 'openai-completions', hint: '国内常用模型聚合中转' },
  { id: 'packyapi', name: 'PackyAPI', baseUrl: 'https://api.packyapi.com/v1', api: 'openai-completions', hint: '模型聚合中转站' },
  { id: 'uniapi', name: 'UniAPI', baseUrl: 'https://api.uniapi.io/v1', api: 'openai-completions', hint: '多模型统一接口' },
  { id: 'cohere', name: 'Cohere', baseUrl: 'https://api.cohere.com/compatibility/v1', api: 'openai-completions', hint: 'Cohere OpenAI 兼容端点' },
  { id: 'perplexity', name: 'Perplexity', baseUrl: 'https://api.perplexity.ai', api: 'openai-completions', hint: 'Perplexity Sonar 系列' },
  { id: 'sambanova', name: 'SambaNova', baseUrl: 'https://api.sambanova.ai/v1', api: 'openai-completions', hint: 'SambaNova 推理云' },
  { id: 'novita', name: 'NovitaAI', baseUrl: 'https://api.novita.ai/v3/openai', api: 'openai-completions', hint: 'Novita AI 推理平台' },

  // ---- 本地推理服务（本机已配置 / 常见默认端口） ----
  { id: 'localstrata', name: 'localStrata（原版默认）', baseUrl: 'http://127.0.0.1:8095/v1', api: 'openai-completions', hint: '原版 dm_agent_default_provider 指向本机 8095' },
  { id: 'llamacpp', name: 'llama.cpp / vLLM', baseUrl: 'http://127.0.0.1:8080/v1', api: 'openai-completions', hint: '本机 llama.cpp server 或 vLLM OpenAI 兼容服务，密钥留空' },
  { id: 'vllm', name: 'vLLM', baseUrl: 'http://127.0.0.1:8000/v1', api: 'openai-completions', hint: '本机 vLLM OpenAI 兼容服务，密钥留空' },
  { id: 'localai', name: 'LocalAI', baseUrl: 'http://127.0.0.1:8080/v1', api: 'openai-completions', hint: 'LocalAI 本地服务' },

  // ---- 非 LLM 常用第三方（图片 / 视频 / 音频） ----
  { id: 'comfyui-local', name: '本机 ComfyUI', baseUrl: 'http://127.0.0.1:8188', api: 'images', kind: 'comfyui', sections: ['image', 'audio'], hint: '本机 ComfyUI，导入 API Format 工作流后使用' },
  { id: 'comfyui-8189', name: '本机 ComfyUI (8189)', baseUrl: 'http://127.0.0.1:8189', api: 'images', kind: 'comfyui', sections: ['image', 'audio'], hint: '本机 8189 端口的 ComfyUI 服务' },
  { id: 'minimax-video', name: 'MiniMax 官方视频', baseUrl: 'https://api.minimax.cn', api: 'videos', kind: 'minimax', sections: ['video'], hint: 'MiniMax H3 / 视频生成官方接口' },
  { id: 'aipopo-video', name: 'AI泡泡 (Muse/H3)', baseUrl: 'https://direct-api.aipopo.top/v1', api: 'videos', kind: 'aipopo', sections: ['video'], hint: 'AI泡泡 Muse / H3 创作分组' },
  { id: 'tela-local', name: '本机 Tela', baseUrl: 'http://127.0.0.1:8765', api: 'videos', kind: 'tela', sections: ['video'], hint: '本机 Tela 引擎，无需导入 ComfyUI 工作流' },
];

/** 按服务区筛选预设：llm 区包含全部 OpenAI/Anthropic 类，其他区按 sections 或 kind 匹配。 */
export function presetsForSection(section) {
  if (section === 'llm') {
    return LLM_PRESETS.filter(p => !p.sections || p.sections.includes('llm') || p.api === 'openai-completions' || p.api === 'anthropic-messages' || p.kind === 'zhipu' || p.kind === 'ollama');
  }
  return LLM_PRESETS.filter(p => Array.isArray(p.sections) && p.sections.includes(section));
}

export function findPreset(id) {
  return LLM_PRESETS.find(p => p.id === id) || null;
}

/** 把预设字段映射到服务商表单（baseUrl / api / kind / 可选默认模型）。 */
export function applyPresetToForm(form, preset) {
  if (!form || !preset) return form;
  form.name = preset.name;
  form.baseUrl = preset.baseUrl;
  if (preset.api) form.api = preset.api;
  if (preset.kind) form.kind = preset.kind;
  else if (form.kind === 'zhipu' || form.kind === 'ollama' || form.kind === 'tela' || form.kind === 'comfyui' || form.kind === 'minimax' || form.kind === 'aipopo') form.kind = preset.api === 'anthropic-messages' ? 'custom' : 'openai-completions';
  if (Array.isArray(preset.models) && preset.models.length) form.models = [...preset.models];
  return form;
}
