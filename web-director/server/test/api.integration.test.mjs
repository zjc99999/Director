// 后端 API 集成测试：真实启动 Fastify 服务，使用临时工作区、临时 SQLite（schema fixture）与隔离配置文件。
// 不接触仓库 config.json、真实工作区或外部模型服务；视频合成与抽帧使用真实 ffmpeg（PATH 或 DIRECTOR_FFMPEG_BIN）。
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ROOT = path.resolve(__dirname, '..');
const SCHEMA = fs.readFileSync(path.join(__dirname, 'fixtures', 'schema.sql'), 'utf8');
const FFMPEG = process.env.DIRECTOR_FFMPEG_BIN || process.env.DIRECTOR_FFMPEG || 'ffmpeg';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'director-api-test-'));
const realConfigPath = path.resolve(SERVER_ROOT, '..', 'config.json');
const realConfigBefore = fs.existsSync(realConfigPath) ? fs.statSync(realConfigPath).mtimeMs : null;

const state = { server: null, base: '', projectId: '', episodeId: '', shot1: null, shot2: null, shot3: null };
let serverLog = '';
let serverExited = false;

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}
function runFfmpeg(args) {
  execFileSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', ...args], { stdio: 'pipe', timeout: 60000 });
}
function probeDuration(file) {
  let stderr = '';
  try { execFileSync(FFMPEG, ['-hide_banner', '-i', file], { stdio: 'pipe' }); } catch (e) { stderr = String(e.stderr || ''); }
  const m = stderr.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
  if (!m) throw new Error('ffmpeg 未输出 Duration: ' + stderr.slice(0, 300));
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}
function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

async function api(method, urlPath, body) {
  const init = { method, headers: {} };
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(state.base + urlPath, init);
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data, text, headers: res.headers };
}

async function waitTask(taskId, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await api('GET', `/api/tasks?project_id=${encodeURIComponent(state.projectId)}`);
    assert.equal(res.status, 200);
    const task = (Array.isArray(res.data) ? res.data : []).find(t => t.id === taskId);
    if (task && ['completed', 'failed', 'cancelled'].includes(task.status)) return task;
    await sleep(150);
  }
  throw new Error(`等待任务超时：${taskId}`);
}

function shotPayload({ number, visual, duration = 2, transition = '', setup, extra, episodeId = state.episodeId }) {
  return {
    episode_id: episodeId, number, duration_sec: duration, mode: 'r2v', visual, dialogue: '',
    transition, prompt: '', negative_prompt: '', prompt_status: 'empty', selected: 1,
    character_ids: [], prop_ids: [], start_image: '', end_image: '',
    ...(setup ? { setup } : {}), ...(extra ? { extra } : {}),
  };
}

async function enqueueExport(name, options) {
  const res = await api('POST', `/api/projects/${state.projectId}/cut/export`, {
    episode_id: state.episodeId,
    shot_ids: [state.shot2.id, state.shot1.id],
    name,
    ...options,
  });
  assert.equal(res.status, 201, res.text);
  assert.equal(res.data.kind, 'episode_export');
  return res.data;
}

async function exportAndCheck(name, options, expectedDuration) {
  const queued = await enqueueExport(name, options);
  const task = await waitTask(queued.id);
  assert.equal(task.status, 'completed', `导出失败：${task.error || task.detail}`);
  assert.match(String(task.detail || ''), /\.mp4/);

  const films = await api('GET', `/api/projects/${state.projectId}/films`);
  assert.equal(films.status, 200);
  const film = films.data.find(f => f.id === queued.id);
  assert.ok(film, '导出记录应出现在 films 接口');
  assert.equal(film.status, 'completed');
  assert.equal(film.file_exists, true);
  assert.ok(film.file_size > 1000, `导出文件过小：${film.file_size}`);
  assert.match(film.url, /^\/api\/media\/exports\/.+\.mp4$/);

  const localFile = path.join(tmp, 'media', film.url.replace(/^\/api\/media\//, ''));
  assert.ok(fs.existsSync(localFile), '导出文件应位于临时工作区 media/exports');
  const duration = probeDuration(localFile);
  assert.ok(Math.abs(duration - expectedDuration) < 0.3, `期望成片约 ${expectedDuration}s，实际 ${duration}s`);
  const download = await fetch(state.base + film.url);
  assert.equal(download.status, 200);
  assert.match(download.headers.get('content-type') || '', /video\/mp4/);
  return film;
}

before(async () => {
  // 1) 临时 SQLite 结构与两段测试素材（含音轨，供转场/音频交叉淡化使用）。
  const db = new DatabaseSync(path.join(tmp, 'studio.sqlite'));
  db.exec(SCHEMA);
  db.close();
  const clipDir = path.join(tmp, 'media', 'integration');
  fs.mkdirSync(clipDir, { recursive: true });
  fs.mkdirSync(path.join(tmp, 'workflows', 'video'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'workflows', 'image'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'workflows', 'audio'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'workflows', 'music'), { recursive: true });
  runFfmpeg([
    '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '64k', '-shortest', path.join(clipDir, 'clip-a.mp4'),
  ]);
  runFfmpeg([
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=1.2',
    '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000:duration=1.2',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '64k', '-shortest', path.join(clipDir, 'clip-b.mp4'),
  ]);

  // 2) 启动真实服务；所有 DIRECTOR_* 配置指向临时目录，确保隔离。
  const port = await freePort();
  const env = {
    ...process.env,
    DIRECTOR_WORKSPACE: tmp,
    DIRECTOR_WEB_PORT: String(port),
    DIRECTOR_BIND: '127.0.0.1',
    DIRECTOR_CONFIG_PATH: path.join(tmp, 'config.json'),
    DIRECTOR_PLATFORM_SETTINGS_DB: path.join(tmp, 'platform-settings.sqlite'),
    DIRECTOR_VIDEO_WORKFLOWS_DIR: path.join(tmp, 'workflows', 'video'),
    DIRECTOR_COMFY_WORKFLOWS_DIR: path.join(tmp, 'workflows', 'image'),
    DIRECTOR_AUDIO_WORKFLOWS_DIR: path.join(tmp, 'workflows', 'audio'),
    DIRECTOR_MUSIC_WORKFLOWS_DIR: path.join(tmp, 'workflows', 'music'),
    DIRECTOR_LLM_BASE_URL: '',
    DIRECTOR_LLM_API_KEY: '',
    DIRECTOR_COMFYUI_URL: '',
    DIRECTOR_H3_BASE_URL: '',
    DIRECTOR_H3_API_KEY: '',
    DIRECTOR_FFMPEG: FFMPEG,
    NODE_ENV: 'test',
  };
  state.base = `http://127.0.0.1:${port}`;
  state.server = spawn(process.execPath, ['src/index.js'], { cwd: SERVER_ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  state.server.stdout.on('data', chunk => { serverLog += chunk.toString(); });
  state.server.stderr.on('data', chunk => { serverLog += chunk.toString(); });
  state.server.once('exit', () => { serverExited = true; });
  try {
    await waitServerReady();
  } catch (e) {
    throw new Error(`${e.message}\n--- server log ---\n${serverLog.slice(-3000)}`);
  }
});

async function waitServerReady() {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (serverExited) throw new Error('服务进程提前退出');
    try {
      const res = await fetch(state.base + '/api/health');
      if (res.ok) return;
    } catch { /* 服务尚未监听，继续重试 */ }
    await sleep(150);
  }
  throw new Error('等待服务启动超时');
}

after(async () => {
  if (state.server && !serverExited) {
    const child = state.server;
    await new Promise(resolve => {
      const timer = setTimeout(resolve, 4000);
      timer.unref?.();
      child.once('exit', () => { clearTimeout(timer); resolve(); });
      try { child.kill(); } catch { resolve(); }
    });
  }
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 }); } catch {}
});

test('健康检查使用隔离工作区与 schema fixture', async () => {
  const res = await api('GET', '/api/health');
  assert.equal(res.status, 200, res.text);
  assert.equal(res.data.ok, true);
  assert.equal(res.data.app, 'Director Web GUI');
  assert.equal(path.resolve(res.data.workspace), path.resolve(tmp));
  assert.equal(path.resolve(res.data.db), path.resolve(tmp, 'studio.sqlite'));
  assert.equal(res.data.tables, 35);
  assert.equal(res.data.provider, 'local-template');
  assert.equal(res.data.stats.dm_projects, 0);
});

test('项目创建、列表、详情与参数校验', async () => {
  const created = await api('POST', '/api/projects', {
    name: '集成测试项目', aspect: '16:9', width: 320, height: 180, fps: 24, episode_count: 1, default_shot_mode: 'r2v',
  });
  assert.equal(created.status, 201, created.text);
  assert.match(created.data.id, /^prj_/);
  assert.equal(created.data.name, '集成测试项目');
  assert.equal(created.data.width, 320);
  assert.equal(created.data.height, 180);
  state.projectId = created.data.id;

  const list = await api('GET', '/api/projects');
  assert.equal(list.status, 200);
  assert.ok(list.data.some(p => p.id === state.projectId));

  const episodes = await api('GET', `/api/projects/${state.projectId}/episodes`);
  assert.equal(episodes.status, 200);
  assert.equal(episodes.data.length, 1);
  state.episodeId = episodes.data[0].id;

  const studio = await api('GET', `/api/projects/${state.projectId}`);
  assert.equal(studio.status, 200);
  assert.equal(studio.data.project.id, state.projectId);
  assert.equal(studio.data.episodes.length, 1);
  assert.ok(Array.isArray(studio.data.shots));

  const invalid = await api('POST', '/api/projects', {});
  assert.equal(invalid.status, 400);
  assert.match(invalid.data.error, /请填写项目名称/);
  const missing = await api('GET', '/api/projects/prj_does_not_exist');
  assert.equal(missing.status, 404);
});

test('分镜保存：setup 合并、历史版本与 extra 增量合并', async () => {
  const first = await api('POST', '/api/shots', shotPayload({
    number: 1, visual: '镜头一：开场', duration: 2, transition: 'fade',
    setup: { linkPrev: false, transition: 'fade', transitionSec: 0.3 },
    extra: { video_path: 'media/integration/clip-a.mp4' },
  }));
  assert.equal(first.status, 201, first.text);
  assert.equal(first.data.number, 1);
  assert.equal(first.data.setup.transition, 'fade');
  assert.equal(first.data.setup.transitionSec, 0.3);
  assert.equal(first.data.extra.video_path, 'media/integration/clip-a.mp4');
  assert.equal(first.data.video_url, '/api/media/integration/clip-a.mp4');

  const second = await api('POST', '/api/shots', shotPayload({
    number: 2, visual: '镜头二：转场承接', duration: 1.2, transition: 'wipeleft',
    setup: { linkPrev: true, transition: 'wipeleft', transitionSec: 0.4 },
    extra: { video_path: 'media/integration/clip-b.mp4' },
  }));
  assert.equal(second.status, 201, second.text);
  assert.equal(second.data.setup.linkPrev, true);
  assert.equal(second.data.setup.transitionSec, 0.4);

  const third = await api('POST', '/api/shots', shotPayload({ number: 3, visual: '镜头三：尚未生成视频', duration: 1 }));
  assert.equal(third.status, 201, third.text);
  state.shot1 = first.data;
  state.shot2 = second.data;
  state.shot3 = third.data;

  // 完整对象 PUT（与前端 Board 保存请求一致）；只传需要修改的 setup/extra，验证与旧值合并。
  const updated = await api('PUT', `/api/shots/${state.shot1.id}`, shotPayload({
    number: 1, visual: '镜头一：开场', duration: 2, transition: 'fade',
    setup: { ...state.shot1.setup, linkPrev: false, note: 'updated-by-integration-test' },
    extra: { continuity: { enabled: false, status: 'off' }, marker: 'keep-me' },
  }));
  assert.equal(updated.status, 200, updated.text);
  assert.equal(updated.data.setup.note, 'updated-by-integration-test');
  assert.equal(updated.data.setup.transitionSec, 0.3);
  assert.equal(updated.data.extra.video_path, 'media/integration/clip-a.mp4');
  assert.equal(updated.data.extra.marker, 'keep-me');
  assert.equal(updated.data.extra.continuity.status, 'off');
  assert.equal(updated.data.setup_history.length, 1);
  assert.equal(updated.data.setup_history[0].payload.transitionSec, 0.3);
  assert.equal(updated.data.setup_history[0].payload.note, undefined);
  state.shot1 = updated.data;

  const rawSetup = await api('GET', `/api/shots/${state.shot1.id}/setup`);
  assert.equal(rawSetup.status, 200);
  const persisted = JSON.parse(rawSetup.data.data);
  assert.equal(persisted.linkPrev, false);
  assert.equal(persisted.transitionSec, 0.3);
  assert.equal(persisted.note, 'updated-by-integration-test');

  const shots = await api('GET', `/api/projects/${state.projectId}/shots?episode_id=${encodeURIComponent(state.episodeId)}`);
  assert.equal(shots.status, 200);
  assert.deepEqual(shots.data.map(s => s.number), [1, 2, 3]);
  assert.equal(shots.data.find(s => s.id === state.shot1.id).setup.linkPrev, false);
  assert.equal(shots.data.find(s => s.id === state.shot2.id).setup.linkPrev, true);
});

test('抽取成片首帧/尾帧接口：写回 extra 并返回可访问的媒体文件', async () => {
  const head = await api('POST', `/api/shots/${state.shot1.id}/extract-frame`, { which: 'first' });
  assert.equal(head.status, 200, head.text);
  assert.equal(head.data.ok, true);
  assert.equal(head.data.which, 'first');
  assert.match(head.data.path, /^generated\/frames\/head-.+\.jpg$/);
  assert.equal(head.data.extra.head_frame, head.data.path);
  assert.equal(head.data.extra.video_path, 'media/integration/clip-a.mp4');
  assert.equal(head.data.extra.marker, 'keep-me');
  assert.equal(head.data.url, `/api/media/${head.data.path}`);

  const headDownload = await fetch(state.base + head.data.url);
  assert.equal(headDownload.status, 200);
  assert.match(headDownload.headers.get('content-type') || '', /image\/jpeg/);
  const headBytes = Buffer.from(await headDownload.arrayBuffer());
  assert.ok(headBytes.length > 500, '首帧图片应非空');
  assert.equal(headBytes[0], 0xff);
  assert.equal(headBytes[1], 0xd8);

  const tail = await api('POST', `/api/shots/${state.shot1.id}/extract-frame`, { which: 'last' });
  assert.equal(tail.status, 200, tail.text);
  assert.equal(tail.data.ok, true);
  assert.equal(tail.data.which, 'last');
  assert.match(tail.data.path, /^generated\/frames\/tail-.+\.jpg$/);
  assert.notEqual(tail.data.path, head.data.path);
  assert.equal(tail.data.extra.tail_frame, tail.data.path);
  assert.equal(tail.data.extra.tail_frame_video, 'media/integration/clip-a.mp4');
  assert.equal(tail.data.extra.head_frame, head.data.path, '抽尾帧应保留已有首帧记录');

  const shots = await api('GET', `/api/projects/${state.projectId}/shots?episode_id=${encodeURIComponent(state.episodeId)}`);
  const saved = shots.data.find(s => s.id === state.shot1.id);
  assert.equal(saved.extra.head_frame, head.data.path);
  assert.equal(saved.extra.tail_frame, tail.data.path);

  const noVideo = await api('POST', `/api/shots/${state.shot3.id}/extract-frame`, { which: 'first' });
  assert.equal(noVideo.status, 400);
  assert.match(noVideo.data.error, /还没有成片视频/);
  const missing = await api('POST', '/api/shots/sh_does_not_exist/extract-frame', { which: 'last' });
  assert.equal(missing.status, 404);
});

test('成片导出接口：转场开启与硬切两条路径真实合成 MP4', { timeout: 150000 }, async () => {
  // shot1=2s(fade 转入本镜不生效)，shot2=1.2s(wipeleft，setup.transitionSec=0.4) → 2 + 1.2 - 0.4 = 2.8s
  const transitionFilm = await exportAndCheck('integration-transition', { use_transitions: true, transition_duration: 0.6 }, 2.8);
  assert.equal(transitionFilm.params.use_transitions, true);
  assert.equal(transitionFilm.params.transition_duration, 0.6);
  assert.deepEqual(transitionFilm.params.shot_ids, [state.shot2.id, state.shot1.id]);

  // 关闭转场：硬切 2 + 1.2 = 3.2s
  const hardcutFilm = await exportAndCheck('integration-hardcut', { use_transitions: false }, 3.2);
  assert.equal(hardcutFilm.params.use_transitions, false);
  assert.notEqual(hardcutFilm.url, transitionFilm.url);
});

test('配置读写使用 DIRECTOR_CONFIG_PATH 隔离文件，不改动仓库真实配置', async () => {
  const beforeCfg = await api('GET', '/api/config');
  assert.equal(beforeCfg.status, 200);
  assert.equal(beforeCfg.data.engine, 'local-template');
  const isolatedPath = path.join(tmp, 'config.json');
  assert.equal(fs.existsSync(isolatedPath), false);

  const saved = await api('PUT', '/api/config', {
    comfyui: { baseUrl: 'http://127.0.0.1:1' },
    h3: { baseUrl: '', model: 'integration-model' },
    video: { provider: 'comfyui' },
    ffmpeg: { path: FFMPEG },
  });
  assert.equal(saved.status, 200, saved.text);
  assert.equal(saved.data.comfyui.baseUrl, 'http://127.0.0.1:1');
  assert.equal(saved.data.h3.model, 'integration-model');
  assert.equal(saved.data.h3.hasApiKey, false);
  assert.equal(saved.data.ffmpeg.path, FFMPEG);
  assert.ok(fs.existsSync(isolatedPath), '配置应写入 DIRECTOR_CONFIG_PATH 指定文件');
  const disk = JSON.parse(fs.readFileSync(isolatedPath, 'utf8'));
  assert.equal(disk.h3.model, 'integration-model');
  assert.equal(disk.comfyui.baseUrl, 'http://127.0.0.1:1');
  assert.equal(disk.ffmpeg.path, FFMPEG);

  const realConfigAfter = fs.existsSync(realConfigPath) ? fs.statSync(realConfigPath).mtimeMs : null;
  assert.equal(realConfigAfter, realConfigBefore, '仓库真实 web-director/config.json 不应被测试修改');
});
