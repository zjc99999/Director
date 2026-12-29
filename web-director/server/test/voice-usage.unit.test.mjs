// 资产设计音色与视频对白克隆的可视化配置、路径解析和台词清洗单测（隔离临时目录）。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'director-voice-usage-'));
process.env.DIRECTOR_WORKSPACE = tmp;
process.env.DIRECTOR_CONFIG_PATH = path.join(tmp, 'config.json');
process.env.DIRECTOR_PLATFORM_SETTINGS_DB = path.join(tmp, 'platform.db');
const platformDb = new DatabaseSync(process.env.DIRECTOR_PLATFORM_SETTINGS_DB);
platformDb.exec('CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY, key TEXT, value TEXT)');

const ps = await import('../src/platform-settings.js');
const queue = await import('../src/queue.js');
const { db, insertRow } = await import('../src/db.js');
db.exec('CREATE TABLE IF NOT EXISTS dm_projects (id TEXT PRIMARY KEY, extra TEXT)');
const extWorkspace = path.join(tmp, 'external-workspace');
insertRow('dm_projects', { id: 'prj_voice_test', extra: JSON.stringify({ workspace_dir: extWorkspace }) });
const audioAbs = path.join(extWorkspace, 'media', 'generated', 'clone_123.flac');
fs.mkdirSync(path.dirname(audioAbs), { recursive: true });
fs.writeFileSync(audioAbs, 'RIFFfake');

after(() => {
  try { platformDb.close(); } catch {}
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
});

const choices = [
  { id: 'comfywf:design', name: 'Qwen3-TTS-API', isVoiceClone: false },
  { id: 'comfywf:clone', name: 'Qwen3-TTS 音色克隆', isVoiceClone: true },
];

test('extractSpokenText 去掉说话人/引号/舞台提示，并不把无对白与字幕送 TTS', () => {
  assert.equal(queue.extractSpokenText({ dialogue: '阿风（元气满满）：「交给我！我吹两下马上就干！」' }, ''), '交给我！我吹两下马上就干！');
  assert.equal(queue.extractSpokenText({ dialogue: '小蓝雀（小声嘀咕）：「好暖和……谢谢你。」' }, ''), '好暖和……谢谢你。');
  assert.equal(queue.extractSpokenText({ dialogue: '阿风（挠头委屈）：「咦……怎么越吹，它抖得越厉害呀？」...' }, ''), '咦……怎么越吹，它抖得越厉害呀？');
  assert.equal(queue.extractSpokenText({ dialogue: '（无对白）轻微打喷嚏声：「阿嚏——」' }, ''), '');
  assert.equal(queue.extractSpokenText({ dialogue: '字幕（屏幕中央缓缓浮现）：「真正的温暖，从不是强迫你变好。」' }, ''), '');
  assert.equal(queue.extractSpokenText({ dialogue: '' }, '【整体声景】\n对白：小阳：「阿风……风太急，它会害怕的。」【音色】软糯'), '阿风……风太急，它会害怕的。');
});

test('resolveMediaFilePath 解析 ComfyUI 返回的 media 相对路径（含外部工作区）', () => {
  assert.equal(queue.resolveMediaFilePath('generated/clone_123.flac', 'prj_voice_test'), audioAbs);
  assert.equal(queue.resolveMediaFilePath('media/generated/clone_123.flac', 'prj_voice_test'), audioAbs);
  assert.equal(queue.resolveMediaFilePath('generated/missing.flac', 'prj_voice_test'), '');
});

test('pickDialogueChoiceId 按可视化配置选择设计或克隆工作流', () => {
  const refs = { refAudio: 'generated/v.flac', refText: '好暖和……谢谢你。' };
  assert.equal(queue.pickDialogueChoiceId({ ...refs, voiceUsage: { dialogueMode: 'clone' }, choices }), 'comfywf:clone');
  assert.equal(queue.pickDialogueChoiceId({ ...refs, voiceUsage: { dialogueMode: 'design' }, choices }), 'comfywf:design');
  assert.equal(queue.pickDialogueChoiceId({ ...refs, voiceUsage: { dialogueMode: 'off' }, choices }), '');
  assert.equal(queue.pickDialogueChoiceId({ ...refs, voiceUsage: { dialogueMode: 'clone', designChoiceId: 'comfywf:design' }, choices }), 'comfywf:clone');
  assert.equal(queue.pickDialogueChoiceId({ ...refs, voiceUsage: { dialogueMode: 'clone', cloneChoiceId: 'comfywf:design' }, choices }), 'comfywf:design');
});

test('voiceUsage 可视化配置持久化与归一化默认', () => {
  assert.deepEqual(ps.getVoiceUsage(), ps.DEFAULT_VOICE_USAGE);
  const saved = ps.setVoiceUsage({ designChoiceId: 'comfywf:design', cloneChoiceId: 'comfywf:clone', h3AudioRef: false, bgMixMode: 'mix', voiceVolume: 9 });
  assert.equal(saved.designChoiceId, 'comfywf:design');
  assert.equal(saved.cloneChoiceId, 'comfywf:clone');
  assert.equal(saved.h3AudioRef, false);
  assert.equal(saved.bgMixMode, 'mix');
  assert.equal(saved.voiceVolume, ps.DEFAULT_VOICE_USAGE.voiceVolume);
  assert.deepEqual(ps.getPlatformSettings().sections.audio.voiceUsage, saved);
});
