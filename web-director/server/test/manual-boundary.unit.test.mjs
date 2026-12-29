// 人工从成片抽帧设置入镜/出镜边界关键帧：纯逻辑单测（临时工作区 + 注入抽帧/尺寸探测）。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'director-manual-boundary-'));
const media = path.join(tmp, 'media');
for (const rel of ['generated/video-a.mp4', 'generated/video-b.mp4', 'generated/frames/extracted.jpg']) {
  const abs = path.join(media, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, 'placeholder');
}
process.env.DIRECTOR_WORKSPACE = tmp;
process.env.DIRECTOR_CONFIG_PATH = path.join(tmp, 'config.json');
process.env.DIRECTOR_PLATFORM_SETTINGS_DB = path.join(tmp, 'no-platform.db');

const kf = await import('../src/keyframes.js');
const { db } = await import('../src/db.js');
db.exec(`
  CREATE TABLE IF NOT EXISTS dm_projects (id TEXT PRIMARY KEY, extra TEXT);
  CREATE TABLE IF NOT EXISTS dm_episodes (id TEXT PRIMARY KEY, project_id TEXT);
  CREATE TABLE IF NOT EXISTS dm_shots (id TEXT PRIMARY KEY, episode_id TEXT, number INTEGER, extra TEXT);
`);
db.exec("INSERT OR REPLACE INTO dm_projects (id, extra) VALUES ('prj_t', '{}')");
db.exec("INSERT OR REPLACE INTO dm_episodes (id, project_id) VALUES ('ep1', 'prj_t')");
db.prepare("INSERT OR REPLACE INTO dm_shots (id, episode_id, number, extra) VALUES ('s1', 'ep1', 1, ?)")
  .run(JSON.stringify({ video_path: 'generated/video-a.mp4', continuity_check: { status: 'fail' } }));
db.prepare("INSERT OR REPLACE INTO dm_shots (id, episode_id, number, extra) VALUES ('s2', 'ep1', 2, ?)")
  .run(JSON.stringify({ video_path: 'generated/video-b.mp4', continuity_check: { status: 'fail' } }));

function makeStudio() {
  return {
    project: { id: 'prj_t', name: '手工衔接测试', style_lock: '冷色电影写实' },
    assets: [],
    shots: [
      { id: 's1', episode_id: 'ep1', number: 1, visual: '雨夜街道空镜', setup: { linkPrev: false } },
      { id: 's2', episode_id: 'ep1', number: 2, visual: '人物撑伞走入', setup: { linkPrev: true } },
    ],
  };
}

const extractCalls = [];
function fakeExtract(videoAbs, opts) {
  extractCalls.push({ videoAbs, opts });
  return 'generated/frames/extracted.jpg';
}
const inspectCalls = [];
function fakeInspect(abs) {
  inspectCalls.push(abs);
  return { width: 576, height: 320 };
}
const badInspect = async () => ({ width: 768, height: 1376 });

function dbExtra(id) {
  return JSON.parse(db.prepare('SELECT extra FROM dm_shots WHERE id=?').get(id).extra);
}

function studioFromDb() {
  const studio = makeStudio();
  studio.shots = studio.shots.map(s => ({ ...s, extra: dbExtra(s.id) }));
  return studio;
}

test('默认从上一镜成片抽尾帧，同时写入出镜与入镜边界并清掉旧校验', async () => {
  const studio = makeStudio();
  const boundary = kf.listBoundaries(studio)[0];
  const res = await kf.setManualBoundaryKeyframe(studio, 's1', 's2', {
    extractFrame: fakeExtract, inspectImage: fakeInspect,
  });
  assert.equal(res.ok, true);
  assert.equal(res.boundary_id, boundary.id);
  assert.equal(res.width, 576);
  assert.equal(res.height, 320);
  assert.equal(res.source.backend, 'manual');
  assert.equal(res.source.source_which, 'last');
  assert.equal(res.source.source_shot_id, 's1');
  assert.match(res.path, /^generated\/keyframes\/boundary-s1-s2-manual-\d+\.jpg$/);
  assert.ok(fs.existsSync(path.join(media, res.path)));
  assert.equal(extractCalls.at(-1).opts.which, 'last');
  assert.equal(extractCalls.at(-1).opts.unique, true);
  assert.equal(extractCalls.at(-1).opts.shotId, 's1');
  assert.ok(inspectCalls.at(-1).endsWith('extracted.jpg'));

  const tail = dbExtra('s1').keyframe_tail;
  const head = dbExtra('s2').keyframe_head;
  assert.equal(tail.path, res.path);
  assert.equal(head.path, res.path);
  assert.equal(tail.boundary_id, boundary.id);
  assert.equal(head.boundary_id, boundary.id);
  assert.equal(tail.status, 'ready');
  assert.equal(head.status, 'ready');
  assert.equal(tail.source, 'manual_video_frame');
  assert.equal(tail.backend, 'manual');
  assert.equal(tail.prompt_hash, boundary.prompt_hash);
  assert.equal(dbExtra('s1').continuity_check, undefined);
  assert.equal(dbExtra('s2').continuity_check, undefined);
  assert.equal(kf.boundaryStatus(kf.listBoundaries(studioFromDb())[0], 'prj_t').ready, true);
  assert.equal(kf.resolveShotKeyframeTargets(studioFromDb(), 's1', 'prj_t').tail.keyframe, res.path);
  assert.equal(kf.resolveShotKeyframeTargets(studioFromDb(), 's2', 'prj_t').head.keyframe, res.path);
});

test('可指定从下一镜成片首帧或任意时间点抽帧设为共享边界', async () => {
  const studio = makeStudio();
  const res1 = await kf.setManualBoundaryKeyframe(studio, 's1', 's2', {
    source_shot_id: 's2', which: 'first', extractFrame: fakeExtract, inspectImage: fakeInspect,
  });
  assert.equal(res1.source.source_shot_id, 's2');
  assert.equal(res1.source.source_which, 'first');
  assert.equal(extractCalls.at(-1).opts.which, 'first');
  assert.equal(extractCalls.at(-1).opts.shotId, 's2');

  const res2 = await kf.setManualBoundaryKeyframe(studio, 's1', 's2', {
    which: 'at', at_seconds: 3.25, extractFrame: fakeExtract, inspectImage: fakeInspect,
  });
  assert.equal(res2.source.source_which, 'at');
  assert.equal(res2.source.source_at_seconds, 3.25);
  assert.equal(extractCalls.at(-1).opts.atSeconds, 3.25);
  assert.equal(dbExtra('s1').keyframe_tail.path, res2.path);
  assert.equal(dbExtra('s2').keyframe_head.path, res2.path);
});

test('失败时不破坏已有就绪边界：非法边界、缺视频、非 16:9、非法时间点', async () => {
  const studio = makeStudio();
  const before = dbExtra('s1').keyframe_tail.path;
  await assert.rejects(
    () => kf.setManualBoundaryKeyframe(studio, 's2', 's1', { extractFrame: fakeExtract, inspectImage: fakeInspect }),
    /找不到对应的连续镜头边界/,
  );
  await assert.rejects(
    () => kf.setManualBoundaryKeyframe(studio, 's1', 's2', { source_shot_id: 's_missing', extractFrame: fakeExtract, inspectImage: fakeInspect }),
    /找不到抽帧来源镜头/,
  );
  await assert.rejects(
    () => kf.setManualBoundaryKeyframe(studio, 's1', 's2', { which: 'at', at_seconds: -1, extractFrame: fakeExtract, inspectImage: fakeInspect }),
    /非负秒数/,
  );
  await assert.rejects(
    () => kf.setManualBoundaryKeyframe(studio, 's1', 's2', { extractFrame: fakeExtract, inspectImage: badInspect }),
    /不是横向 16:9/,
  );
  await assert.rejects(
    () => kf.setManualBoundaryKeyframe(studio, 's1', 's2', { extractFrame: async () => '', inspectImage: fakeInspect }),
    /从成片抽帧失败/,
  );
  assert.equal(dbExtra('s1').keyframe_tail.path, before);
  assert.equal(dbExtra('s2').keyframe_head.path, before);
  assert.equal(kf.boundaryStatus(kf.listBoundaries(studioFromDb())[0], 'prj_t').ready, true);
});

test('来源镜头没有成片视频时明确拒绝', async () => {
  db.prepare("UPDATE dm_shots SET extra=? WHERE id='s1'").run(JSON.stringify({ continuity_check: { status: 'fail' } }));
  try {
    await assert.rejects(
      () => kf.setManualBoundaryKeyframe(makeStudio(), 's1', 's2', { extractFrame: fakeExtract, inspectImage: fakeInspect }),
      /还没有可用的成片视频/,
    );
  } finally {
    db.prepare("UPDATE dm_shots SET extra=? WHERE id='s1'").run(JSON.stringify({ video_path: 'generated/video-a.mp4' }));
  }
});

after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });
