// 镜头衔接 / 转场 / 导出核心逻辑测试：node --test test/media.test.mjs
// 不依赖 ComfyUI/H3 真实服务：用本地 mock HTTP 服务验证请求负载与落盘；转场与抽帧使用真实 ffmpeg（PATH 或 DIRECTOR_FFMPEG_BIN）。
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';

const FFMPEG = process.env.DIRECTOR_FFMPEG_BIN || 'ffmpeg';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'director-media-test-'));
const wfDir = path.join(tmp, 'workflows');
fs.mkdirSync(wfDir, { recursive: true });
// 所有模块级环境必须在动态 import 之前设置，避免碰到真实工作区与平台配置库。
process.env.DIRECTOR_WORKSPACE = tmp;
process.env.DIRECTOR_CONFIG_PATH = path.join(tmp, 'config.json');
process.env.DIRECTOR_VIDEO_WORKFLOWS_DIR = wfDir;
process.env.DIRECTOR_PLATFORM_SETTINGS_DB = path.join(tmp, 'no-platform.db');

const media = await import('../src/media.js');
const { loadConfig } = await import('../src/config.js');
const { db } = await import('../src/db.js');
db.exec('CREATE TABLE IF NOT EXISTS dm_projects (id TEXT PRIMARY KEY, extra TEXT)');
const cfg = loadConfig();
cfg.ffmpeg = { path: FFMPEG };
cfg.comfyui = { baseUrl: 'http://127.0.0.1:1' };

const clipDir = path.join(tmp, 'media', 'generated');
fs.mkdirSync(clipDir, { recursive: true });
const clips = [];
let firstJpg = '';
let lastJpg = '';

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

async function startComfyVideoMock({ tailGuide = false } = {}) {
  const state = { uploads: 0, captured: null };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://127.0.0.1');
      const body = Buffer.concat(chunks);
      if (req.method === 'POST' && url.pathname === '/upload/image') {
        state.uploads++;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ name: `uploaded-${state.uploads}.jpg` }));
      } else if (req.method === 'POST' && url.pathname === '/prompt') {
        state.captured = JSON.parse(body.toString('utf8'));
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ prompt_id: 'p1' }));
      } else if (req.method === 'GET' && url.pathname === '/history/p1') {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ p1: { outputs: { '9': { gifs: [{ filename: 'result.mp4', subfolder: '', type: 'output' }] } }, status: { completed: true, status_str: 'success' } } }));
      } else if (req.method === 'GET' && url.pathname === '/view') {
        res.end(Buffer.from('mock-comfy-video-bytes'));
      } else if (tailGuide && req.method === 'GET' && url.pathname === '/object_info/MiniMaxH3AddGuide') {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ MiniMaxH3AddGuide: { input: { required: {} } } }));
      } else { res.statusCode = 404; res.end('not found'); }
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    state,
    close: () => new Promise(r => server.close(r)),
  };
}

before(async () => {
  for (let i = 0; i < 3; i++) {
    const file = path.join(clipDir, `clip-${i}.mp4`);
    runFfmpeg([
      '-f', 'lavfi', '-i', `testsrc=size=160x90:rate=24:duration=1.2`,
      '-f', 'lavfi', '-i', `sine=frequency=${440 + i * 110}:sample_rate=48000:duration=1.2`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '64k', '-shortest', '-movflags', '+faststart', file,
    ]);
    clips.push(file);
  }
  const first = await media.extractVideoFrame(clips[0], { which: 'first', projectId: '', shotId: 's1' });
  const last = await media.extractVideoFrame(clips[0], { which: 'last', projectId: '', shotId: 's1' });
  assert.ok(first && first.endsWith('head-s1.jpg'), '首帧应抽到 generated/frames/head-s1.jpg，实际：' + first);
  assert.ok(last && last.endsWith('tail-s1.jpg'), '尾帧应抽到 generated/frames/tail-s1.jpg，实际：' + last);
  firstJpg = path.join(tmp, 'media', first);
  lastJpg = path.join(tmp, 'media', last);
  assert.ok(fs.statSync(firstJpg).size > 500, '首帧应是非空图片');
  assert.ok(fs.statSync(lastJpg).size > 500, '尾帧应是非空图片');
  assert.match(media.frameAsDataUrl(firstJpg), /^data:image\/jpeg;base64,/);
  assert.equal(await media.extractVideoFrame(path.join(tmp, 'missing.mp4'), { which: 'first' }), '');
});

after(() => {
  try { db.close(); } catch {}
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
});

test('transitionPlan：别名解析、未知回退、时长限制与关闭转场', () => {
  assert.equal(media.parseTransition('硬切').kind, 'cut');
  assert.equal(media.parseTransition('淡化').kind, 'fade');
  assert.equal(media.parseTransition('fadeblack').kind, 'fadeblack');
  assert.equal(media.parseTransition('向左擦除').kind, 'wipeleft');
  assert.equal(media.parseTransition('向右滑动').kind, 'slideright');
  assert.equal(media.parseTransition('circleopen').kind, 'circleopen');
  const fb = media.parseTransition('推近');
  assert.equal(fb.kind, 'fade');
  assert.equal(fb.fallback, true);

  const shots = [
    { duration_sec: 2, transition: 'fade' }, // 第一镜永远是硬切
    { duration_sec: 2, transition: 'fade', setup: { transitionSec: 3 } },
    { duration_sec: 0.8, transition: '向左擦除' },
  ];
  const plan = media.transitionPlan(shots, { transitionDuration: 0.4 });
  assert.deepEqual(plan.map(p => p.kind), ['cut', 'fade', 'wipeleft']);
  assert.deepEqual(plan.map(p => p.duration), [0, 1, 0.4]); // custom 3s 受前镜 2s/2 限制为 1s；第三镜 0.8s/2 = 0.4s
  const off = media.transitionPlan(shots, { transitionDuration: 0.4, useTransitions: false });
  assert.deepEqual(off.map(p => p.kind), ['cut', 'cut', 'cut']);
  assert.deepEqual(off.map(p => p.duration), [0, 0, 0]);
  const tiny = media.transitionPlan([{ duration_sec: 0.5 }, { duration_sec: 0.5, transition: 'fade' }], { transitionDuration: 0.4 });
  assert.equal(tiny[1].duration, 0.25);
});

test('ffmpegAssemble：硬切 + 淡化混合合成，输出时长与转场列表正确', async () => {
  const shots = clips.map((file, i) => ({
    id: `s${i + 1}`, number: i + 1, duration_sec: 1.2,
    transition: i === 1 ? 'fade' : '',
    extra: { video_path: `generated/clip-${i}.mp4`, videoGen: { slotPaths: { video: [file] } } },
  }));
  const out = await media.ffmpegAssemble({ project: { id: '' }, shots }, {
    shots, projectId: '', name: 'test-mixed', width: 160, height: 90,
    useTransitions: true, transitionDuration: 0.2,
  });
  assert.equal(out.shots, 3);
  assert.deepEqual(out.transitions, [{ kind: 'fade', duration: 0.2 }]);
  assert.equal(out.duration_sec, 3.4);
  const abs = path.join(tmp, 'media', out.path);
  assert.ok(fs.existsSync(abs) && fs.statSync(abs).size > 1000, '合成产物应存在且非空');
  const real = probeDuration(abs);
  assert.ok(Math.abs(real - 3.4) < 0.35, `成片时长应约 3.4s，实际 ${real}s`);

  const outNo = await media.ffmpegAssemble({ project: { id: '' }, shots }, {
    shots, projectId: '', name: 'test-hardcuts', width: 160, height: 90, useTransitions: false,
  });
  assert.deepEqual(outNo.transitions, []);
  assert.equal(outNo.duration_sec, 3.6);
  const realNo = probeDuration(path.join(tmp, 'media', outNo.path));
  assert.ok(Math.abs(realNo - 3.6) < 0.35, `关闭转场时长应约 3.6s，实际 ${realNo}s`);
});

test('ComfyUI 视频：首/尾帧上传并按已暴露参数注入，不覆盖人工参数', async () => {
  let uploads = 0;
  let captured = null;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://127.0.0.1');
      const body = Buffer.concat(chunks);
      if (req.method === 'POST' && url.pathname === '/upload/image') {
        uploads++;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ name: `uploaded-${uploads}.jpg` }));
      } else if (req.method === 'POST' && url.pathname === '/prompt') {
        captured = JSON.parse(body.toString('utf8'));
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ prompt_id: 'p1' }));
      } else if (req.method === 'GET' && url.pathname === '/history/p1') {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ p1: { outputs: { '9': { gifs: [{ filename: 'result.mp4', subfolder: '', type: 'output' }] } }, status: { completed: true, status_str: 'success' } } }));
      } else if (req.method === 'GET' && url.pathname === '/view') {
        res.end(Buffer.from('mock-comfy-video-bytes'));
      } else { res.statusCode = 404; res.end('not found'); }
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    fs.writeFileSync(path.join(wfDir, 'mock-video.json'), JSON.stringify({
      '1': { class_type: 'Text', inputs: { text: '' } },
      '2': { class_type: 'LoadImage', inputs: { image: 'default.png' } },
      '3': { class_type: 'LoadImage', inputs: { image: 'default.png' } },
      '4': { class_type: 'SaveVideo', inputs: {} },
    }));
    const active = {
      provider: { id: 'mock', name: 'Mock', baseUrl: base },
      workflow: {
        id: 'wf1', name: 'mock video', file: 'mock-video.json', candidates: [],
        parameters: [
          { id: 'p_text', name: 'prompt', label: 'prompt', nodeId: '1', inputKey: 'text', auto: true },
          { id: 'p_first', name: 'first_frame', label: '首帧', nodeId: '2', inputKey: 'image' },
          { id: 'p_last', name: 'last_frame', label: '尾帧', nodeId: '3', inputKey: 'image' },
        ],
      },
    };
    const out = await media.comfyGenerateVideo('测试提示词', {
      active, projectId: '', firstFrame: firstJpg, lastFrame: lastJpg, shotId: 's1', maxPoll: 2,
    });
    assert.equal(uploads, 2, '首帧与尾帧应各上传一次');
    assert.equal(out.frameInput.firstApplied, true);
    assert.equal(out.frameInput.lastApplied, true);
    const prompt = captured.prompt;
    assert.equal(prompt['1'].inputs.text, '测试提示词');
    assert.equal(prompt['2'].inputs.image, 'uploaded-1.jpg');
    assert.equal(prompt['3'].inputs.image, 'uploaded-2.jpg');
    assert.equal(out.path, 'generated/p1.mp4');
    assert.ok(fs.existsSync(path.join(tmp, 'media', out.path)));
  } finally {
    await new Promise(r => server.close(r));
  }
});

test('ComfyUI H3（1224 三采工作流）：首/尾帧自动切 fl2va 并写入 h3_data.slots', async () => {
  const mock = await startComfyVideoMock();
  try {
    const realWorkflow = JSON.parse(fs.readFileSync(new URL('../../workflows/minimax-h3-trisample-1224.api.json', import.meta.url), 'utf8'));
    fs.writeFileSync(path.join(wfDir, 'h3-1224.json'), JSON.stringify(realWorkflow));
    const active = {
      provider: { id: 'comfy-local', name: 'ComfyUI 本机', kind: 'comfyui', baseUrl: mock.base },
      workflow: {
        id: 'h3-1224', name: 'minimax h3-三采-1224', file: 'h3-1224.json', candidates: [],
        parameters: [
          { id: '277:seed:seed_seed', name: 'KSampler_seed', label: 'seed', nodeId: '277', inputKey: 'seed', auto: true, random: true },
          { id: '277:steps:steps_steps', name: 'KSampler_steps', label: 'steps', nodeId: '277', inputKey: 'steps' },
          { id: '277:cfg:cfg_cfg', name: 'KSampler_cfg', label: 'cfg', nodeId: '277', inputKey: 'cfg' },
        ],
      },
    };
    const out = await media.comfyGenerateVideo('分镜测试提示词', {
      active, projectId: 'prj_test', firstFrame: firstJpg, lastFrame: lastJpg,
      duration: 2, seed: 1234, shotId: 'shot-42', maxPoll: 2,
    });
    assert.equal(mock.state.uploads, 2, '1224 工作流首帧与尾帧应各上传一次');
    const prompt = mock.state.captured.prompt;
    const desk = JSON.parse(prompt['507'].inputs.desk_data);
    assert.equal(desk.segs.clip_0001, '分镜测试提示词');
    assert.equal(desk.chain.name, 'Director-prj_test', 'desk_data 与 h3_data 的工程名必须一致且非空');
    assert.equal(desk.chain.clip, 'clip_0001');
    assert.equal(desk.chain.shot, 'shot-42');
    const h3 = JSON.parse(prompt['592'].inputs.h3_data);
    assert.equal(h3.mode, 'fl2va');
    assert.equal(h3.length, 48, '2 秒 × 24fps = 48 帧');
    assert.equal(h3.chain.name, 'Director-prj_test');
    assert.equal(h3.chain.clip, '', '提交时必须清空旧 clip，由 ComfyUI 按工程名 + shot 自登记');
    assert.equal(h3.chain.shot, 'shot-42');
    assert.equal(h3.slots.first.file, 'uploaded-1.jpg');
    assert.equal(h3.slots.last.file, 'uploaded-2.jpg');
    assert.equal(prompt['277'].inputs.seed, 1234);
    assert.equal(prompt['277'].inputs.steps, 20);
    assert.deepEqual(prompt['277'].inputs.sigmas, ['1001', 0]);
    assert.equal(prompt['1001'].inputs.sigmas, '1, 0.75, 0.5, 0.25, 0');
    assert.match(prompt['970'].inputs.slots_config, /hybrid_fl2va_ref2va/);
    assert.equal(out.frameInput.firstApplied, true);
    assert.equal(out.frameInput.lastApplied, true);
    assert.deepEqual(out.frameInput.skipped, []);
    assert.deepEqual(out.frameInput.h3, { mode: 'fl2va', nodes: 1 });

    // 只有首帧时：尾帧槽位必须清空，避免继承模板或上一次的静态尾帧。
    const onlyFirst = await media.comfyGenerateVideo('只给首帧', {
      active, projectId: '', firstFrame: firstJpg, duration: 2, seed: 2, shotId: 'shot-43', maxPoll: 2,
    });
    assert.equal(mock.state.uploads, 3);
    const h3OnlyFirst = JSON.parse(mock.state.captured.prompt['592'].inputs.h3_data);
    assert.equal(h3OnlyFirst.mode, 'fl2va');
    assert.equal(h3OnlyFirst.slots.first.file, 'uploaded-3.jpg');
    assert.deepEqual(h3OnlyFirst.slots.last, {});
    assert.equal(onlyFirst.frameInput.firstApplied, true);
    assert.equal(onlyFirst.frameInput.lastApplied, false);
  } finally {
    await mock.close();
  }
});

test('ComfyUI H3 fl2va：把尾帧重复成 22 帧 guide clip 锚在片尾，避免最后几帧突跳', async () => {
  const mock = await startComfyVideoMock({ tailGuide: true });
  try {
    const realWorkflow = JSON.parse(fs.readFileSync(new URL('../../workflows/minimax-h3-trisample-1224.api.json', import.meta.url), 'utf8'));
    fs.writeFileSync(path.join(wfDir, 'h3-1224-guide.json'), JSON.stringify(realWorkflow));
    const active = {
      provider: { id: 'comfy-local', name: 'ComfyUI 本机', kind: 'comfyui', baseUrl: mock.base },
      workflow: {
        id: 'h3-1224-guide', name: 'minimax h3-三采-1224', file: 'h3-1224-guide.json', candidates: [],
        parameters: [
          { id: '277:seed:seed_seed', name: 'KSampler_seed', label: 'seed', nodeId: '277', inputKey: 'seed', auto: true, random: true },
        ],
      },
    };
    const out = await media.comfyGenerateVideo('边界衔接测试', {
      active, projectId: 'prj_guide', firstFrame: firstJpg, lastFrame: lastJpg,
      duration: 2, seed: 7, shotId: 'shot-guide', maxPoll: 2,
    });
    const prompt = mock.state.captured.prompt;
    const h3 = JSON.parse(prompt['592'].inputs.h3_data);
    assert.equal(h3.mode, 'fl2va');
    assert.equal(h3.slots.first.file, 'uploaded-1.jpg');
    assert.deepEqual(h3.slots.last, {}, 'guide clip 已接管尾帧，单帧槽位必须留空避免重复锚定');
    const guideEntry = Object.entries(prompt).find(([, node]) => node.class_type === 'MiniMaxH3AddGuide');
    assert.ok(guideEntry, '应注入官方 MiniMaxH3AddGuide 节点');
    const [guideId, guide] = guideEntry;
    assert.deepEqual(guide.inputs.positive, ['592', 1]);
    assert.deepEqual(guide.inputs.latent, ['592', 3]);
    assert.deepEqual(guide.inputs.vae, ['970', 2]);
    assert.equal(guide.inputs.frame_idx, -22, '负索引 22 表示覆盖片尾 22 帧');
    const repeat = prompt[guide.inputs.image[0]];
    assert.equal(repeat.class_type, 'RepeatImageBatch');
    assert.equal(repeat.inputs.amount, 22);
    const load = prompt[repeat.inputs.image[0]];
    assert.equal(load.class_type, 'LoadImage');
    assert.equal(load.inputs.image, 'uploaded-2.jpg');
    assert.deepEqual(prompt['277'].inputs.positive, [guideId, 0], '采样器正面条件应改接 guide 输出');
    assert.deepEqual(out.frameInput.tailGuide, { applied: true, frames: 22, node: guideId });
  } finally {
    await mock.close();
  }
});

test('ComfyUI H3：h3TailGuideFrames 可缩短或关闭尾帧 guide，避免降级模式仍硬钉尾帧', async () => {
  const mock = await startComfyVideoMock({ tailGuide: true });
  try {
    const realWorkflow = JSON.parse(fs.readFileSync(new URL('../../workflows/minimax-h3-trisample-1224.api.json', import.meta.url), 'utf8'));
    fs.writeFileSync(path.join(wfDir, 'h3-1224-guide2.json'), JSON.stringify(realWorkflow));
    const active = {
      provider: { id: 'comfy-local', name: 'ComfyUI 本机', kind: 'comfyui', baseUrl: mock.base },
      workflow: {
        id: 'h3-1224-guide2', name: 'minimax h3-三采-1224', file: 'h3-1224-guide2.json', candidates: [],
        parameters: [
          { id: '277:seed:seed_seed', name: 'KSampler_seed', label: 'seed', nodeId: '277', inputKey: 'seed', auto: true, random: true },
        ],
      },
    };
    const out = await media.comfyGenerateVideo('降级测试', {
      active, projectId: 'prj_guide2', firstFrame: firstJpg, lastFrame: lastJpg,
      duration: 2, seed: 7, shotId: 'shot-guide2', maxPoll: 2, h3TailGuideFrames: 0,
    });
    const prompt = mock.state.captured.prompt;
    const h3 = JSON.parse(prompt['592'].inputs.h3_data);
    assert.equal(h3.mode, 'fl2va');
    assert.deepEqual(h3.slots.last, { file: 'uploaded-2.jpg' }, '关闭 guide 时应使用单帧尾槽位');
    assert.equal(Object.values(prompt).some(n => n.class_type === 'MiniMaxH3AddGuide'), false, '关闭 guide 后不应注入 guide 节点');
    assert.equal(out.frameInput.tailGuide, undefined);

    await media.comfyGenerateVideo('短 guide 测试', {
      active, projectId: 'prj_guide2', firstFrame: firstJpg, lastFrame: lastJpg,
      duration: 2, seed: 8, shotId: 'shot-guide2', maxPoll: 2, h3TailGuideFrames: 5,
    });
    const prompt2 = mock.state.captured.prompt;
    const [guideId, guide] = Object.entries(prompt2).find(([, node]) => node.class_type === 'MiniMaxH3AddGuide');
    assert.equal(guide.inputs.frame_idx, -5);
    assert.equal(prompt2[guide.inputs.image[0]].inputs.amount, 5);
    assert.deepEqual(prompt2['277'].inputs.positive, [guideId, 0]);
  } finally {
    await mock.close();
  }
});

test('ComfyUI H3：模型无 fl2va 权重时明确跳过首尾帧，不假装已注入', async () => {
  const mock = await startComfyVideoMock();
  try {
    fs.writeFileSync(path.join(wfDir, 'h3-ref2va-only.json'), JSON.stringify({
      '1': { class_type: 'CSGlideDeskCS', inputs: { desk_data: JSON.stringify({ chain: { clip: 'clip_0001', shot: '' }, segs: {} }) } },
      '2': { class_type: 'LoadImage', inputs: { image: 'default.png' } },
      '3': { class_type: 'CSGlideCastCS', inputs: { h3_data: JSON.stringify({ mode: 'ref2va', length: 124, slots: { first: {}, last: {}, images: [{}, {}] }, chain: { shot: '' } }) } },
      '4': { class_type: 'BanzhangOmniModelLoader', inputs: { slots_config: '[{"kind":"unet","file":"MiniMax-H3\\\\only_ref2va_pruned_int8.safetensors"}]' } },
      '9': { class_type: 'SaveVideo', inputs: {} },
    }));
    const active = {
      provider: { id: 'comfy-local', name: 'ComfyUI 本机', kind: 'comfyui', baseUrl: mock.base },
      workflow: {
        id: 'h3-ref2va', name: 'ref2va-only', file: 'h3-ref2va-only.json', candidates: [],
        parameters: [{ id: 'p_first', name: 'first_frame', label: '首帧', nodeId: '2', inputKey: 'image' }],
      },
    };
    const out = await media.comfyGenerateVideo('测试', {
      active, projectId: '', firstFrame: firstJpg, duration: 2, maxPoll: 2,
    });
    assert.equal(mock.state.uploads, 0, 'ref2va-only 工作流不应上传首尾帧');
    const h3 = JSON.parse(mock.state.captured.prompt['3'].inputs.h3_data);
    assert.equal(h3.mode, 'ref2va');
    assert.deepEqual(h3.slots.first, {});
    assert.equal(mock.state.captured.prompt['2'].inputs.image, 'default.png');
    assert.equal(out.frameInput.firstApplied, false);
    assert.deepEqual(out.frameInput.skipped, ['first:h3_ref2va_only']);
    assert.deepEqual(out.frameInput.h3, { mode: 'unsupported', nodes: 1 });
  } finally {
    await mock.close();
  }
});

test('H3 视频：首/尾帧转 data URL 写入 first_frame_image / last_frame_image 并下载成片', async () => {
  let captured = null;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (req.method === 'POST' && url.pathname === '/video_generation') {
        captured = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ task_id: 'h3task' }));
      } else if (req.method === 'GET' && url.pathname === '/video_generation/h3task') {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ status: 'Success', file: { video_url: `http://127.0.0.1:${server.address().port}/h3.mp4` } }));
      } else if (req.method === 'GET' && url.pathname === '/h3.mp4') {
        res.end(Buffer.from('mock-h3-video-bytes'));
      } else { res.statusCode = 404; res.end('not found'); }
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    cfg.h3 = { baseUrl: base, apiKey: 'test-key', model: 'test-model' };
    const out = await media.h3GenerateVideo('测试 H3 提示词', {
      projectId: '', duration: 2, maxPoll: 2,
      // 与 queue.js 一致：远程 H3 不接受本地绝对路径，由调用方先转 data URL
      firstFrame: media.frameAsDataUrl(firstJpg), lastFrame: media.frameAsDataUrl(lastJpg),
    });
    assert.equal(captured.model, 'test-model');
    assert.equal(captured.prompt, '测试 H3 提示词');
    assert.equal(captured.duration, 2);
    assert.match(captured.first_frame_image, /^data:image\/jpeg;base64,/);
    assert.match(captured.last_frame_image, /^data:image\/jpeg;base64,/);
    assert.equal(captured.last_frame_image, media.frameAsDataUrl(lastJpg));
    assert.equal(out.path, 'generated/h3task.mp4');
    assert.ok(fs.existsSync(path.join(tmp, 'media', out.path)));
  } finally {
    await new Promise(r => server.close(r));
  }
});

test('图片工作流按 size/aspectRatio 写入 ResolutionSelector.aspect_ratio', () => {
  const makeActive = () => ({
    workflow: {
      candidates: [{ id: 'ResolutionSelector_aspect_ratio', nodeId: '18', inputKey: 'aspect_ratio', classType: 'ResolutionSelector', label: '画幅比例' }],
    },
  });
  const landscapeWf = { '18': { class_type: 'ResolutionSelector', inputs: { aspect_ratio: '9:16 (Portrait Widescreen)' } } };
  const r1 = media.applyImageAspectRatio(landscapeWf, makeActive(), { size: 'landscape' });
  assert.equal(r1.applied, true);
  assert.equal(r1.value, '16:9 (Widescreen)');
  assert.equal(landscapeWf['18'].inputs.aspect_ratio, '16:9 (Widescreen)');
  const r2 = media.applyImageAspectRatio(landscapeWf, makeActive(), { aspectRatio: '16:9' });
  assert.equal(r2.applied, true);
  const portraitWf = { '18': { class_type: 'ResolutionSelector', inputs: { aspect_ratio: '16:9 (Widescreen)' } } };
  assert.equal(media.applyImageAspectRatio(portraitWf, makeActive(), { size: 'portrait' }).applied, true);
  assert.equal(portraitWf['18'].inputs.aspect_ratio, '9:16 (Portrait Widescreen)');
  const fallbackWf = { '18': { class_type: 'ResolutionSelector', inputs: { aspect_ratio: '1:1 (Square)' } } };
  assert.equal(media.applyImageAspectRatio(fallbackWf, { workflow: {} }, { aspectRatio: '16:9' }).applied, true);
  assert.equal(fallbackWf['18'].inputs.aspect_ratio, '16:9 (Widescreen)');
  assert.equal(media.applyImageAspectRatio(fallbackWf, { workflow: {} }, {}).applied, false);
});

test('相似度：竖版四格被裁成上下两半时不再因 32×18 缩放而误判高相似', async () => {
  const sq = path.join(tmp, 'square.jpg');
  const portrait = path.join(tmp, 'portrait.jpg');
  const wide = path.join(tmp, 'wide.jpg');
  runFfmpeg(['-f', 'lavfi', '-i', 'color=c=red:s=300x300', '-frames:v', '1', '-q:v', '2', sq]);
  runFfmpeg(['-f', 'lavfi', '-i', 'color=c=red:s=320x568', '-frames:v', '1', '-q:v', '2', portrait]);
  runFfmpeg(['-f', 'lavfi', '-i', 'color=c=red:s=568x320', '-frames:v', '1', '-q:v', '2', wide]);
  assert.deepEqual(await media.probeImageDimensions(sq), { width: 300, height: 300 });
  const sameShape = await media.compareImageSimilarity(sq, sq);
  assert.equal(sameShape.similarity, 1);
  const shaped = await media.compareImageSimilarity(sq, portrait);
  assert.ok(shaped.pixelSimilarity > 0.98, '颜色相同，裁剪后像素相似度应仍高');
  assert.ok(shaped.aspectPenalty < 0.35, '长宽比差异应产生明显惩罚');
  assert.ok(shaped.similarity < 0.5, `不应误判通过：${shaped.similarity}`);
  const swapped = await media.compareImageSimilarity(portrait, wide);
  assert.ok(swapped.similarity < 0.4);
});
