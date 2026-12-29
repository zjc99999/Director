// P2 端到端集成测试：真实启动 Fastify 服务 + 本地 mock ComfyUI 图片服务 + 本地 mock H3 视频服务。
// 使用临时工作区、临时 SQLite、真实 ffmpeg；不访问仓库 config.json、真实工作区或外部模型服务。
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ROOT = path.resolve(__dirname, '..');
const SCHEMA = fs.readFileSync(path.join(__dirname, 'fixtures', 'schema.sql'), 'utf8');
const FFMPEG = process.env.DIRECTOR_FFMPEG_BIN || process.env.DIRECTOR_FFMPEG || 'ffmpeg';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'director-p2-test-'));
const mockMediaDir = path.join(tmp, 'mock-media');
const realConfigPath = path.resolve(SERVER_ROOT, '..', 'config.json');
const realConfigBefore = fs.existsSync(realConfigPath) ? fs.statSync(realConfigPath).mtimeMs : null;

const state = {
  server: null, base: '', mock: null, mockBase: '', projectId: '', episodeId: '', shots: {},
  keyframePng: null, tasks: new Map(), videoRequests: [],
  counters: { image: 0, video: 0, normalVideo: 0 },
};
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
function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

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

async function shotPayload({ number, visual, setup = {} }) {
  const res = await api('POST', '/api/shots', {
    episode_id: state.episodeId, number, duration_sec: 2, mode: 'r2v', visual, dialogue: '',
    transition: setup.transition || '', prompt: '', negative_prompt: '', prompt_status: 'empty', selected: 1,
    character_ids: [], prop_ids: [], start_image: '', end_image: '', setup,
  });
  assert.equal(res.status, 201, res.text);
  return res.data;
}

/** Start a mock H3/ComfyUI server. Prompts containing QA_FAIL always render a mismatching (red) clip. */
function startMock() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer(async (req, res) => {
      const sendJson = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
      try {
        const url = new URL(req.url, 'http://127.0.0.1');
        if (req.method === 'POST' && url.pathname === '/prompt') {
          await readBody(req);
          return sendJson(200, { prompt_id: `img_mock_${++state.counters.image}` });
        }
        if (req.method === 'GET' && url.pathname.startsWith('/history/')) {
          const id = decodeURIComponent(url.pathname.slice('/history/'.length));
          return sendJson(200, { [id]: { outputs: { '9': { images: [{ filename: 'keyframe.png', subfolder: '', type: 'output' }] } } } });
        }
        if (req.method === 'GET' && url.pathname === '/view') {
          res.writeHead(200, { 'content-type': 'image/png', 'content-length': state.keyframePng.length });
          return res.end(state.keyframePng);
        }
        if (req.method === 'POST' && url.pathname === '/video_generation') {
          const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
          state.videoRequests.push({ body, auth: req.headers.authorization || '' });
          const id = `h3mock_${++state.counters.video}`;
          let file;
          if (String(body.prompt || '').includes('QA_FAIL')) file = 'p2-red.mp4';
          else file = (++state.counters.normalVideo === 1) ? 'p2-red.mp4' : 'p2-blue.mp4';
          state.tasks.set(id, file);
          return sendJson(200, { task_id: id });
        }
        if (req.method === 'GET' && url.pathname.startsWith('/video_generation/')) {
          const id = decodeURIComponent(url.pathname.slice('/video_generation/'.length));
          const file = state.tasks.get(id);
          if (!file) return sendJson(404, { error: 'unknown task' });
          return sendJson(200, { status: 'Success', file: { video_url: `${state.mockBase}/files/${file}` } });
        }
        if (req.method === 'GET' && url.pathname.startsWith('/files/')) {
          const name = url.pathname.slice('/files/'.length);
          if (!['p2-blue.mp4', 'p2-red.mp4'].includes(name)) return sendJson(404, { error: 'not found' });
          const buf = fs.readFileSync(path.join(mockMediaDir, name));
          res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': buf.length });
          return res.end(buf);
        }
        sendJson(404, { error: 'not found' });
      } catch (e) {
        sendJson(500, { error: String(e?.message || e) });
      }
    });
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { state.mock = srv; state.mockBase = `http://127.0.0.1:${srv.address().port}`; resolve(srv); });
  });
}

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

before(async () => {
  // 1) 临时数据库与素材：蓝/红两段纯色视频（首尾帧一致），蓝色视频抽一帧作为 mock 关键帧。
  const db = new DatabaseSync(path.join(tmp, 'studio.sqlite'));
  db.exec(SCHEMA);
  db.close();
  fs.mkdirSync(mockMediaDir, { recursive: true });
  fs.mkdirSync(path.join(tmp, 'workflows', 'video'), { recursive: true });
  for (const dir of ['image', 'audio', 'music']) fs.mkdirSync(path.join(tmp, 'workflows', dir), { recursive: true });
  runFfmpeg([
    '-f', 'lavfi', '-i', 'color=c=0x3366cc:size=320x180:rate=24:duration=2',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(mockMediaDir, 'p2-blue.mp4'),
  ]);
  runFfmpeg([
    '-f', 'lavfi', '-i', 'color=c=0xcc3333:size=320x180:rate=24:duration=2',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(mockMediaDir, 'p2-red.mp4'),
  ]);
  const keyframePng = path.join(mockMediaDir, 'keyframe.png');
  runFfmpeg(['-i', path.join(mockMediaDir, 'p2-blue.mp4'), '-frames:v', '1', '-update', '1', keyframePng]);
  state.keyframePng = fs.readFileSync(keyframePng);

  // 2) 本地 mock 服务与真实 Fastify 服务（所有配置指向临时目录）。
  await startMock();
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

  const cfg = await api('PUT', '/api/config', {
    comfyui: { baseUrl: state.mockBase },
    h3: { baseUrl: state.mockBase, apiKey: 'p2-test-key', model: 'mock-h3' },
    video: { provider: 'h3' },
    ffmpeg: { path: FFMPEG },
  });
  assert.equal(cfg.status, 200, cfg.text);
  assert.equal(cfg.data.h3.hasApiKey, true);

  const created = await api('POST', '/api/projects', {
    name: 'P2 集成测试项目', aspect: '16:9', width: 320, height: 180, fps: 24, episode_count: 1, default_shot_mode: 'r2v',
  });
  assert.equal(created.status, 201, created.text);
  state.projectId = created.data.id;
  const episodes = await api('GET', `/api/projects/${state.projectId}/episodes`);
  assert.equal(episodes.status, 200);
  state.episodeId = episodes.data[0].id;
  state.shots.A = await shotPayload({ number: 1, visual: 'P2 镜头一：蓝色开场', setup: { linkPrev: false, transition: 'fade' } });
  state.shots.B = await shotPayload({ number: 2, visual: 'P2 镜头二：蓝色延续', setup: { linkPrev: true, transition: 'fade', transitionSec: 0.3 } });
  state.shots.C = await shotPayload({ number: 3, visual: 'P2 镜头三：人工确认 QA_FAIL', setup: { linkPrev: true, transition: 'fade', transitionSec: 0.2 } });
});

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
  if (state.mock) await new Promise(resolve => { try { state.mock.close(() => resolve()); } catch { resolve(); } });
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 }); } catch {}
});

test('P2 接口：边界关键帧预生成、幂等复用与媒体访问', async () => {
  const before = await api('GET', `/api/projects/${state.projectId}/keyframes?episode_id=${encodeURIComponent(state.episodeId)}`);
  assert.equal(before.status, 200, before.text);
  assert.equal(before.data.count, 2);
  assert.equal(before.data.ready, 0);
  assert.equal(before.data.defaults.threshold, 0.72);
  assert.equal(before.data.defaults.retries, 2);
  assert.deepEqual(before.data.boundaries.map(b => b.next_number).sort(), [2, 3]);
  assert.ok(before.data.boundaries.every(b => b.ready === false && b.reason === 'missing'));

  const gen = await api('POST', `/api/projects/${state.projectId}/keyframes/generate`, { episode_id: state.episodeId });
  assert.equal(gen.status, 201, gen.text);
  assert.equal(gen.data.queued, 2);
  assert.equal(gen.data.skipped, 0);
  for (const id of gen.data.task_ids) {
    const task = await waitTask(id);
    assert.equal(task.status, 'completed', `关键帧任务失败：${task.error || task.detail}`);
    assert.match(task.detail, /边界关键帧/);
  }
  assert.equal(state.counters.image, 2, '两个边界应各调用一次图片服务');

  const afterGen = await api('GET', `/api/projects/${state.projectId}/keyframes?episode_id=${encodeURIComponent(state.episodeId)}`);
  assert.equal(afterGen.data.count, 2);
  assert.equal(afterGen.data.ready, 2);
  for (const b of afterGen.data.boundaries) {
    assert.equal(b.ready, true);
    assert.equal(b.reason, 'ready');
    assert.match(b.path, /^generated\/keyframes\/boundary-.+\.png$/);
    const img = await fetch(`${state.base}/api/media/${b.path}`);
    assert.equal(img.status, 200);
    assert.match(img.headers.get('content-type') || '', /image\/png/);
    const bytes = Buffer.from(await img.arrayBuffer());
    assert.ok(bytes.length > 500, '关键帧图片应非空');
    assert.equal(bytes[0], 0x89);
  }
  // 已就绪的边界再次请求生成应全部跳过，不重复调用图片服务。
  const again = await api('POST', `/api/projects/${state.projectId}/keyframes/generate`, { episode_id: state.episodeId });
  assert.equal(again.status, 201, again.text);
  assert.equal(again.data.queued, 0);
  assert.equal(again.data.skipped, 2);
  assert.equal(state.counters.image, 2);

  // 无连续边界的项目请求返回 400。
  const empty = await api('POST', '/api/projects/prj_missing/keyframes/generate', {});
  assert.equal(empty.status, 404);
});

test('P2 闭环：首次一致性未达标自动重试，保留最佳候选并写回通过报告', { timeout: 120000 }, async () => {
  const queued = await api('POST', '/api/batches', {
    kind: 'shot_video', project_id: state.projectId, episode_id: state.episodeId,
    shot_ids: [state.shots.B.id], consistency_threshold: 0.72, max_retries: 1, seam_mode: 'strict',
  });
  assert.equal(queued.status, 201, queued.text);
  assert.equal(queued.data.kind, 'shot_video');
  const deadline = Date.now() + 5000;
  let batch = queued.data;
  while (!batch.items?.[0]?.taskId && Date.now() < deadline) {
    await sleep(100);
    const r = await api('GET', `/api/batches/${queued.data.id}`);
    batch = r.data;
  }
  assert.ok(batch.items[0].taskId, '批量任务应生成镜头任务');
  const task = await waitTask(batch.items[0].taskId, 90000);
  assert.equal(task.status, 'completed', `镜头视频任务失败：${task.error || task.detail}`);
  assert.match(task.detail, /边界一致|校验/);

  // mock H3：第一次返回红色不匹配视频，第二次返回蓝色匹配视频。
  assert.equal(state.videoRequests.length, 2, '应调用两次视频服务');
  for (const req of state.videoRequests) {
    assert.equal(req.auth, 'Bearer p2-test-key');
    assert.match(String(req.body.first_frame_image || ''), /^data:image\/(png|jpeg);base64,/);
    assert.match(String(req.body.last_frame_image || ''), /^data:image\/(png|jpeg);base64,/);
    assert.match(String(req.body.prompt || ''), /边界关键帧/);
  }

  const studio = await api('GET', `/api/projects/${state.projectId}`);
  assert.equal(studio.status, 200);
  const shotB = studio.data.shots.find(s => s.id === state.shots.B.id);
  assert.ok(shotB);
  const check = shotB.extra.continuity_check;
  assert.ok(check, '应写回 continuity_check');
  assert.equal(check.status, 'pass');
  assert.equal(check.passed, true);
  assert.equal(check.attempts, 2);
  assert.equal(check.max_attempts, 2);
  assert.equal(check.auto_retried, true);
  assert.equal(check.attempt_log.length, 2);
  assert.equal(check.attempt_log[0].status, 'fail');
  assert.equal(check.attempt_log[1].status, 'pass');
  assert.ok(check.score >= 0.72, `最终相似度应达标，实际 ${check.score}`);
  assert.equal(check.targets.length, 3, '入镜 + 出镜最后一帧 + 出镜前抽帧');
  assert.deepEqual(check.targets.map(t => t.role).sort(), ['head', 'tail', 'tail_pre']);
  const preTail = check.targets.find(t => t.role === 'tail_pre');
  assert.equal(preTail.passed, true);
  assert.ok(preTail.similarity >= 0.72);
  assert.ok(shotB.extra.pre_tail_frame, '应写回出镜前抽帧，便于人工复查');
  assert.equal(shotB.extra.continuity.source, 'boundary_keyframe');
  assert.equal(shotB.extra.continuity.status, 'linked');
  assert.equal(shotB.extra.continuity.boundary_check.status, 'pass');
  assert.equal(shotB.extra.continuity.boundary_check.attempts, 2);
  assert.match(shotB.extra.video_path, /^generated\/.+\.mp4$/);
  const videoFile = path.join(tmp, 'media', shotB.extra.video_path);
  assert.ok(fs.existsSync(videoFile), '最终成片文件应存在');
  assert.ok(fs.statSync(videoFile).size > 1000);
  assert.equal(shotB.extra.keyframe_head.status, 'ready');
  assert.equal(shotB.extra.keyframe_tail.status, 'ready');
  // 成片首尾帧已更新为最终候选（蓝色）的抽帧，且运行令牌隔离了失败尝试的临时帧。
  assert.match(shotB.extra.head_frame, new RegExp(`head-${state.shots.B.id}__`));
  assert.match(shotB.extra.tail_frame, new RegExp(`tail-${state.shots.B.id}__`));
});

test('P2 闭环：重试仍不达标保留成片，人工确认后可持久化接受', { timeout: 120000 }, async () => {
  const queued = await api('POST', '/api/batches', {
    kind: 'shot_video', project_id: state.projectId, episode_id: state.episodeId,
    shot_ids: [state.shots.C.id], consistency_threshold: 0.72, max_retries: 0, seam_mode: 'strict',
  });
  assert.equal(queued.status, 201, queued.text);
  let batch = queued.data;
  const deadline = Date.now() + 5000;
  while (!batch.items?.[0]?.taskId && Date.now() < deadline) {
    await sleep(100);
    batch = (await api('GET', `/api/batches/${queued.data.id}`)).data;
  }
  assert.ok(batch.items[0].taskId);
  const task = await waitTask(batch.items[0].taskId, 90000);
  assert.equal(task.status, 'completed', `镜头视频任务失败：${task.error || task.detail}`);
  assert.match(task.detail, /未达标|待人工处理/);

  let studio = await api('GET', `/api/projects/${state.projectId}`);
  let shotC = studio.data.shots.find(s => s.id === state.shots.C.id);
  assert.ok(shotC);
  assert.equal(shotC.extra.continuity_check.status, 'fail');
  assert.equal(shotC.extra.continuity_check.passed, false);
  assert.equal(shotC.extra.continuity_check.attempts, 1);
  assert.equal(shotC.extra.continuity_check.auto_retried, false);
  assert.ok(shotC.extra.continuity_check.score < 0.72, `红色候选相似度应偏低，实际 ${shotC.extra.continuity_check.score}`);
  assert.match(shotC.extra.video_path, /^generated\/.+\.mp4$/);
  const keptVideo = shotC.extra.video_path;
  assert.ok(fs.existsSync(path.join(tmp, 'media', keptVideo)), '未达标时也应保留最佳候选成片');

  const accepted = await api('POST', `/api/shots/${state.shots.C.id}/continuity/accept`, {});
  assert.equal(accepted.status, 200, accepted.text);
  assert.equal(accepted.data.ok, true);
  assert.equal(accepted.data.continuity_check.status, 'accepted');
  assert.equal(accepted.data.continuity_check.passed, false);
  assert.equal(accepted.data.continuity_check.manual_decision, 'accepted');
  assert.ok(accepted.data.continuity_check.accepted_at > 0);

  studio = await api('GET', `/api/projects/${state.projectId}`);
  shotC = studio.data.shots.find(s => s.id === state.shots.C.id);
  assert.equal(shotC.extra.continuity_check.status, 'accepted');
  assert.equal(shotC.extra.continuity_check.manual_decision, 'accepted');
  assert.equal(shotC.extra.video_path, keptVideo, '人工确认不应改动成片');

  // 没有成片/校验记录的镜头调用人工确认应返回 400；不存在的镜头返回 404。
  const invalid = await api('POST', `/api/shots/${state.shots.A.id}/continuity/accept`, {});
  assert.equal(invalid.status, 400);
  const missing = await api('POST', '/api/shots/sh_missing/continuity/accept', {});
  assert.equal(missing.status, 404);
});

test('人工从已有成片抽首/尾帧设为入镜/出镜边界关键帧', async () => {
  const before = await api('GET', `/api/projects/${state.projectId}/keyframes?episode_id=${encodeURIComponent(state.episodeId)}`);
  assert.equal(before.status, 200);
  const abBefore = before.data.boundaries.find(b => b.prev_shot_id === state.shots.A.id && b.next_shot_id === state.shots.B.id);
  assert.equal(abBefore.ready, true);

  // 默认来源（上一镜成片）不存在时应返回 400，且保留原边界。
  const noVideo = await api('POST', `/api/projects/${state.projectId}/keyframes/manual`, {
    prev_shot_id: state.shots.A.id, next_shot_id: state.shots.B.id, which: 'last',
  });
  assert.equal(noVideo.status, 400);
  assert.match(noVideo.data.error, /还没有可用的成片视频/);
  let studio = await api('GET', `/api/projects/${state.projectId}`);
  assert.equal(studio.data.shots.find(s => s.id === state.shots.A.id).extra.keyframe_tail.path, abBefore.path);

  // 从下一镜（镜 2）成片抽首帧设为 A→B 的共享边界。
  const manual = await api('POST', `/api/projects/${state.projectId}/keyframes/manual`, {
    prev_shot_id: state.shots.A.id, next_shot_id: state.shots.B.id,
    source_shot_id: state.shots.B.id, which: 'first',
  });
  assert.equal(manual.status, 200, manual.text);
  assert.equal(manual.data.ok, true);
  assert.equal(manual.data.source.backend, 'manual');
  assert.equal(manual.data.source.source_shot_id, state.shots.B.id);
  assert.equal(manual.data.source.source_which, 'first');
  assert.match(manual.data.path, /^generated\/keyframes\/boundary-.+-manual-\d+\.jpg$/);
  assert.notEqual(manual.data.path, abBefore.path);
  assert.equal(manual.data.width, 320);
  assert.equal(manual.data.height, 180);

  const media = await fetch(`${state.base}/api/media/${manual.data.path}`);
  assert.equal(media.status, 200);
  assert.ok((await media.arrayBuffer()).byteLength > 500);

  studio = await api('GET', `/api/projects/${state.projectId}`);
  const shotA = studio.data.shots.find(s => s.id === state.shots.A.id);
  const shotB = studio.data.shots.find(s => s.id === state.shots.B.id);
  assert.equal(shotA.extra.keyframe_tail.path, manual.data.path);
  assert.equal(shotB.extra.keyframe_head.path, manual.data.path);
  assert.equal(shotA.extra.keyframe_tail.source, 'manual_video_frame');
  assert.equal(shotB.extra.keyframe_head.status, 'ready');
  assert.equal(shotA.extra.keyframe_tail.prompt_hash, shotB.extra.keyframe_head.prompt_hash);
  assert.equal(shotB.extra.continuity_check, undefined, '替换边界后应清掉旧的一致性校验');

  const after = await api('GET', `/api/projects/${state.projectId}/keyframes?episode_id=${encodeURIComponent(state.episodeId)}`);
  assert.equal(after.data.ready, 2);
  const abAfter = after.data.boundaries.find(b => b.prev_shot_id === state.shots.A.id && b.next_shot_id === state.shots.B.id);
  const bcAfter = after.data.boundaries.find(b => b.prev_shot_id === state.shots.B.id && b.next_shot_id === state.shots.C.id);
  assert.equal(abAfter.ready, true);
  assert.equal(abAfter.path, manual.data.path);
  assert.equal(bcAfter.path, before.data.boundaries.find(b => b.prev_shot_id === state.shots.B.id).path, '其他边界不受影响');
});
