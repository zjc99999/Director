// P2 边界关键帧纯逻辑单测：不启动服务、不访问数据库或外部模型服务。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 纯逻辑单测也使用临时工作区与占位文件，避免触及真实工作区数据。
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'director-keyframes-unit-'));
for (const rel of ['generated/keyframes/x.png', 'generated/frames/head.jpg', 'generated/frames/tail.jpg']) {
  const abs = path.join(tmp, 'media', rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, 'placeholder-for-path-resolution');
}
process.env.DIRECTOR_WORKSPACE = tmp;
process.env.DIRECTOR_CONFIG_PATH = path.join(tmp, 'config.json');
process.env.DIRECTOR_PLATFORM_SETTINGS_DB = path.join(tmp, 'no-platform.db');
const kf = await import('../src/keyframes.js');
const { db } = await import('../src/db.js');
db.exec('CREATE TABLE IF NOT EXISTS dm_projects (id TEXT PRIMARY KEY, extra TEXT)');

function makeStudio() {
  const asset = { id: 'as_hero', type: 'character', name: '林夏', extra: { identityLock: '黑色短发，左眉有疤，米色风衣' } };
  return {
    project: { id: 'prj_test', name: '边界测试', style_lock: '冷色电影写实风格' },
    assets: [asset],
    shots: [
      { id: 'a1', episode_id: 'ep1', number: 1, visual: '林夏推门进入雨夜街道', setup: { linkPrev: false } },
      { id: 'a2', episode_id: 'ep1', number: 2, visual: '林夏停在街角回头', setup: { linkPrev: true }, character_ids: ['as_hero'] },
      { id: 'b1', episode_id: 'ep2', number: 1, visual: '白天咖啡馆内，林夏坐下', setup: { linkPrev: false } },
      { id: 'b2', episode_id: 'ep2', number: 2, visual: '林夏望向窗外', setup: { linkPrev: true }, character_ids: ['as_hero'] },
      { id: 'a3', episode_id: 'ep1', number: 3, visual: '林夏拿出手机', setup: { linkPrev: false } },
    ],
  };
}

test('normalizeThreshold / normalizeRetries 边界与默认值', () => {
  assert.equal(kf.DEFAULT_CONSISTENCY_THRESHOLD, 0.72);
  assert.equal(kf.DEFAULT_CONSISTENCY_RETRIES, 2);
  assert.equal(kf.normalizeThreshold(undefined), 0.72);
  assert.equal(kf.normalizeThreshold(''), 0.72);
  assert.equal(kf.normalizeThreshold('abc'), 0.72);
  assert.equal(kf.normalizeThreshold(0.5), 0.5);
  assert.equal(kf.normalizeThreshold(-1), 0);
  assert.equal(kf.normalizeThreshold(2), 1);
  assert.equal(kf.normalizeThreshold('0.8'), 0.8);
  assert.equal(kf.normalizeRetries(undefined), 2);
  assert.equal(kf.normalizeRetries(0), 0);
  assert.equal(kf.normalizeRetries('1'), 1);
  assert.equal(kf.normalizeRetries(-3), 0);
  assert.equal(kf.normalizeRetries(99), kf.MAX_CONSISTENCY_ATTEMPTS - 1);
  assert.equal(kf.normalizeRetries('x'), 2);
});

test('listBoundaries 只连接同分集内按镜号相邻且开启接上一镜的镜头', () => {
  const all = kf.listBoundaries(makeStudio());
  assert.deepEqual(all.map(b => `${b.prev.id}->${b.next.id}`).sort(), ['a1->a2', 'b1->b2']);
  // a2→a3 虽然镜号相邻，但 a3 未开启「接上一镜」，不应建立边界。
  assert.ok(!all.some(b => b.next.id === 'a3'));
  // 不同分集的镜头不得跨集相连。
  assert.ok(!all.some(b => b.prev.episode_id !== b.next.episode_id));

  const ep1 = kf.listBoundaries(makeStudio(), 'ep1');
  assert.deepEqual(ep1.map(b => b.id), ['kb_a1__a2']);
  const ep2 = kf.listBoundaries(makeStudio(), 'ep2');
  assert.deepEqual(ep2.map(b => b.id), ['kb_b1__b2']);
  assert.equal(kf.listBoundaries(makeStudio(), 'ep_missing').length, 0);
});

test('边界 ID 稳定，提示词包含两镜画面、风格与角色身份锁定', () => {
  const [a, b] = kf.listBoundaries(makeStudio(), 'ep1');
  assert.equal(a.id, 'kb_a1__a2');
  assert.equal(b, undefined);
  assert.match(a.prompt, /边界关键帧/);
  assert.match(a.prompt, /冷色电影写实风格/);
  assert.match(a.prompt, /林夏推门进入雨夜街道/);
  assert.match(a.prompt, /林夏停在街角回头/);
  assert.match(a.prompt, /角色「林夏」/);
  assert.match(a.prompt, /黑色短发，左眉有疤，米色风衣/);
  assert.match(a.prompt_hash, /^[0-9a-f]{12}$/);

  // 画面变化后提示词与哈希应变化（用于判断旧关键帧是否过期）。
  const changed = makeStudio();
  changed.shots[0].visual = '林夏冲出雨夜街道';
  const [a2] = kf.listBoundaries(changed, 'ep1');
  assert.notEqual(a2.prompt_hash, a.prompt_hash);
  assert.notEqual(a2.prompt, a.prompt);
});

test('evaluateShotContinuity：无目标跳过，达标通过，低分失败，比较异常为 error', async () => {
  const skipped = await kf.evaluateShotContinuity({ targets: [] });
  assert.equal(skipped.status, 'skipped');
  assert.equal(skipped.passed, true);
  assert.equal(skipped.score, null);
  assert.equal(skipped.reason, 'no_boundary_keyframe');

  const ok = await kf.evaluateShotContinuity({
    threshold: 0.8,
    headFrame: 'generated/frames/head.jpg',
    targets: [{ role: 'head', boundary_id: 'kb_x', keyframe: 'generated/keyframes/x.png' }],
    compare: async () => ({ similarity: 0.93 }),
  });
  assert.equal(ok.status, 'pass');
  assert.equal(ok.passed, true);
  assert.equal(ok.score, 0.93);
  assert.equal(ok.threshold, 0.8);
  assert.equal(ok.targets[0].passed, true);

  const bad = await kf.evaluateShotContinuity({
    threshold: 0.72,
    headFrame: 'generated/frames/head.jpg',
    targets: [{ role: 'head', boundary_id: 'kb_x', keyframe: 'generated/keyframes/x.png' }],
    compare: async () => ({ similarity: 0.41 }),
  });
  assert.equal(bad.status, 'fail');
  assert.equal(bad.passed, false);
  assert.equal(bad.score, 0.41);
  assert.equal(bad.reason, 'similarity_below_threshold');

  const errored = await kf.evaluateShotContinuity({
    headFrame: 'generated/frames/head.jpg',
    targets: [{ role: 'head', boundary_id: 'kb_x', keyframe: 'generated/keyframes/x.png' }],
    compare: async () => { throw new Error('ffmpeg ssim unavailable'); },
  });
  assert.equal(errored.status, 'error');
  assert.equal(errored.passed, false);
  assert.equal(errored.score, null);
  assert.match(errored.reason, /ffmpeg ssim unavailable/);

  const missingFrame = await kf.evaluateShotContinuity({
    targets: [{ role: 'head', boundary_id: 'kb_x', keyframe: 'generated/keyframes/x.png' }],
    compare: async () => ({ similarity: 1 }),
  });
  assert.equal(missingFrame.status, 'fail');
  assert.equal(missingFrame.targets[0].error, 'frame_extract_failed');
});

after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });
