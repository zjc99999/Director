// Qwen3-TTS 音色克隆纯逻辑单测：临时工作区 + 桩 fetch，不访问 ComfyUI 或真实数据库。
import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'director-voice-clone-unit-'));
process.env.DIRECTOR_WORKSPACE = tmp;
process.env.DIRECTOR_CONFIG_PATH = path.join(tmp, 'config.json');
process.env.DIRECTOR_PLATFORM_SETTINGS_DB = path.join(tmp, 'platform.db');
process.env.DIRECTOR_AUDIO_WORKFLOWS_DIR = path.join(tmp, 'audio-workflows');
const refAbs = path.join(tmp, 'generated', 'ref.flac');
fs.mkdirSync(path.dirname(refAbs), { recursive: true });
fs.writeFileSync(refAbs, 'RIFFfake-flac-for-upload');

// 微型平台设置库，避免触碰真实 prompt_master.db
const platformDb = new DatabaseSync(process.env.DIRECTOR_PLATFORM_SETTINGS_DB);
platformDb.exec('CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY, key TEXT, value TEXT)');
const putSetting = (key, value) => platformDb.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(key, JSON.stringify(value));
putSetting('dm_audio_providers', [{ id: 'ap_test', name: 'ComfyUI', baseUrl: 'http://127.0.0.1:8189' }]);

const ps = await import('../src/platform-settings.js');
const media = await import('../src/media.js');
const { db } = await import('../src/db.js');
db.exec('CREATE TABLE IF NOT EXISTS dm_projects (id TEXT PRIMARY KEY, extra TEXT)');

const originalFetch = globalThis.fetch;
let calls = [];
function stubFetch(impl) {
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return impl(String(url), init); };
}

beforeEach(() => { calls = []; });
after(() => {
  globalThis.fetch = originalFetch;
  try { platformDb.close(); } catch {}
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
});

const cloneWorkflow = () => ({
  '41': { class_type: 'Qwen3TTSModelLoader', inputs: { repo_id: 'Qwen/Qwen3-TTS-12Hz-0.6B-Base', model: 'Qwen3-TTS-12Hz-0.6B-Base.safetensors' } },
  '42': { class_type: 'Qwen3VoiceClone', inputs: { text: '', ref_text: '', ref_audio: ['44', 0], model: ['41', 0] } },
  '44': { class_type: 'LoadAudio', inputs: { audio: 'example.flac' } },
  '45': { class_type: 'SaveAudio', inputs: { audio: ['42', 0] } },
});

test('内置音色克隆工作流解析：ref_text 暴露、LoadAudio.audio 不外露、模型为本地 0.6B Base', () => {
  const doc = ps.getBundledWorkflow('qwen3-tts-voice-clone.api.json');
  assert.ok(doc && typeof doc === 'object');
  assert.equal(doc['41']?.inputs?.repo_id, 'Qwen/Qwen3-TTS-12Hz-0.6B-Base');
  assert.equal(doc['41']?.inputs?.local_model_path, '');
  assert.equal(ps.isVoiceCloneAudio(doc), true);

  const params = ps.parseWorkflowApiJson(doc, 'audio');
  const refText = params.find(p => p.promptRole === 'ref_text');
  assert.ok(refText, '应识别 ref_text 为参考音频逐字稿');
  assert.equal(refText.exposed, true);
  assert.equal(refText.inputKey, 'ref_text');
  const loadAudio = params.find(p => p.valueRole === 'ref_audio_file');
  assert.ok(loadAudio, '应识别 LoadAudio.audio 为参考音频文件');
  assert.equal(loadAudio.exposed, false, 'LoadAudio.audio 不应作为可编辑文本参数暴露');
  assert.equal(ps.isVoiceCloneAudio(params), true);
  assert.equal(ps.isVoiceCloneAudio(Object.values(doc).slice(0, 1)), false);
  assert.equal(ps.isVoiceCloneAudio(null), false);
});

test('comfyGenerateAudio 音色克隆：上传参考音频并覆盖 LoadAudio.audio，ref_text 不被朗读文本覆盖', async () => {
  let promptBody = null;
  stubFetch((url, init) => {
    if (url.endsWith('/upload/image')) {
      const form = init.body;
      assert.equal(form.get('type'), 'input');
      return Promise.resolve({ ok: true, json: async () => ({ name: 'ref-uploaded.flac', subfolder: 'voices' }) });
    }
    if (url.endsWith('/prompt')) {
      promptBody = JSON.parse(init.body).prompt;
      return Promise.resolve({ ok: true, json: async () => ({ prompt_id: 'p_clone_1' }) });
    }
    if (url.includes('/history/')) {
      return Promise.resolve({ ok: true, json: async () => ({ p_clone_1: { outputs: { 99: { audio: [{ filename: 'out.flac' }] } } } }) });
    }
    if (url.includes('/view?')) {
      return Promise.resolve({ ok: true, arrayBuffer: async () => Buffer.from('audio-bytes').buffer });
    }
    throw new Error('unexpected fetch ' + url);
  });

  const res = await media.comfyGenerateAudio('雨停了，我们一起去屋檐下避避吧。', {
    workflow: cloneWorkflow(),
    refAudio: 'generated/ref.flac',
    refText: '交给我！我吹两下马上就干！',
    maxPoll: 1,
  });
  assert.ok(res?.path, '应返回生成的音频路径');
  assert.equal(promptBody['44'].inputs.audio, 'voices/ref-uploaded.flac');
  assert.equal(promptBody['42'].inputs.ref_text, '交给我！我吹两下马上就干！');
  assert.ok(calls.some(c => c.url.endsWith('/upload/image')), '参考音频应上传到 ComfyUI');
});

test('comfyGenerateAudio 缺少 ref_text 时拒绝提交，并给出明确提示', async () => {
  stubFetch((url) => url.endsWith('/upload/image')
    ? Promise.resolve({ ok: true, json: async () => ({ name: 'ref-uploaded.flac' }) })
    : Promise.resolve({ ok: true, json: async () => ({}) }));
  await assert.rejects(
    () => media.comfyGenerateAudio('朗读文本', { workflow: cloneWorkflow(), refAudio: 'generated/ref.flac', maxPoll: 1 }),
    /音色克隆节点 42 缺少参考音频逐字稿 ref_text/,
  );
  assert.equal(calls.filter(c => c.url.endsWith('/prompt')).length, 0, '不应提交缺少逐字稿的工作流');
});

test('comfyGenerateAudio 通过平台设置导入工作流时暴露参数绑定不混淆 text 与 ref_text', async () => {
  const imported = ps.importVoiceCloneWorkflow();
  assert.equal(imported.imported, true);
  const { choices } = ps.listAudioChoices();
  const choice = choices.find(c => c.isVoiceClone);
  assert.ok(choice, 'listAudioChoices 应标记音色克隆工作流');

  let promptBody = null;
  stubFetch((url, init) => {
    if (url.endsWith('/upload/image')) return Promise.resolve({ ok: true, json: async () => ({ name: 'ref-uploaded.flac' }) });
    if (url.endsWith('/prompt')) { promptBody = JSON.parse(init.body).prompt; return Promise.resolve({ ok: true, json: async () => ({ prompt_id: 'p_clone_2' }) }); }
    if (url.includes('/history/')) return Promise.resolve({ ok: true, json: async () => ({ p_clone_2: { outputs: { 99: { audio: [{ filename: 'out.flac' }] } } } }) });
    if (url.includes('/view?')) return Promise.resolve({ ok: true, arrayBuffer: async () => Buffer.from('audio-bytes').buffer });
    throw new Error('unexpected fetch ' + url);
  });
  await media.comfyGenerateAudio('这句是朗读', {
    choiceId: choice.id,
    refAudio: 'generated/ref.flac',
    refText: '参考逐字稿',
    maxPoll: 1,
  });
  const cloneNode = Object.values(promptBody).find(n => /Qwen3VoiceClone/i.test(String(n?.class_type || '')));
  assert.ok(cloneNode);
  assert.equal(cloneNode.inputs.ref_text, '参考逐字稿');
  assert.match(String(cloneNode.inputs.text || ''), /这句是朗读/);
  assert.equal(ps.importVoiceCloneWorkflow().imported, false, '重复导入应幂等');
});

test('pickAudioChoiceId：有参考音频+逐字稿自动用克隆，无参考素材回退音色设计，显式选择优先', () => {
  const choices = [
    { id: 'comfywf:design', name: 'Qwen3-TTS-API', isVoiceClone: false },
    { id: 'comfywf:clone', name: 'Qwen3-TTS 音色克隆', isVoiceClone: true },
  ];
  assert.equal(
    ps.pickAudioChoiceId(choices, { defaultId: 'comfywf:clone' }),
    'comfywf:design',
    '即使克隆是全局默认，无参考素材也应回退音色设计',
  );
  assert.equal(
    ps.pickAudioChoiceId(choices, { defaultId: 'comfywf:design', refAudio: 'generated/ref.flac', refText: '参考逐字稿' }),
    'comfywf:clone',
    '具备参考素材时自动选克隆',
  );
  assert.equal(
    ps.pickAudioChoiceId(choices, { refAudio: 'generated/ref.flac' }),
    'comfywf:design',
    '仅有音频没有逐字稿时不选克隆',
  );
  assert.equal(
    ps.pickAudioChoiceId(choices, { explicitChoiceId: 'comfywf:design', refAudio: 'generated/ref.flac', refText: '参考逐字稿' }),
    'comfywf:design',
    '弹窗显式选择的工作流优先',
  );
  assert.equal(ps.pickAudioChoiceId([], { defaultId: 'comfywf:clone' }), '');
  assert.equal(
    ps.pickAudioChoiceId([choices[1]], { defaultId: 'comfywf:clone' }),
    'comfywf:clone',
    '仅有克隆工作流时沿用默认',
  );
});
