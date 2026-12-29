// P2 边界关键帧纯逻辑单测：不启动服务、不访问数据库或外部模型服务。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 纯逻辑单测也使用临时工作区与占位文件，避免触及真实工作区数据。
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'director-keyframes-unit-'));
for (const rel of ['generated/keyframes/x.png', 'generated/frames/head.jpg', 'generated/frames/tail.jpg', 'generated/frames/pretail.jpg']) {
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
      { id: 'a1', episode_id: 'ep1', number: 1, visual: '0–3s：林夏推门进入雨夜街道。3–6s：林夏停住脚步。6–8s：林夏在街角回头。', setup: { linkPrev: false }, character_ids: ['as_hero'] },
      { id: 'a2', episode_id: 'ep1', number: 2, visual: '林夏撑开黑伞继续前行', setup: { linkPrev: true }, character_ids: ['as_hero'] },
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

test('边界 ID 稳定，提示词只锁定上一镜结束瞬间，不提前泄露下一镜的画面与角色', () => {
  const [a, b] = kf.listBoundaries(makeStudio(), 'ep1');
  assert.equal(a.id, 'kb_a1__a2');
  assert.equal(b, undefined);
  assert.match(a.prompt, /边界关键帧/);
  assert.match(a.prompt, /冷色电影写实风格/);
  assert.match(a.prompt, /开场已确立.*林夏推门进入雨夜街道/, '开场描述只作为场景/构图锚点');
  assert.match(a.prompt, /只画最后一个瞬间的最终状态：林夏在街角回头/, '只保留最后一拍的收尾结果');
  assert.doesNotMatch(a.prompt, /林夏停住脚步/, '中间动作过程不得混入收尾帧');
  assert.doesNotMatch(a.prompt, /0[–-]3s：/, '时间轴写法不应直接进入边界图提示词，避免模型按分镜多格绘制');
  assert.doesNotMatch(a.prompt, /林夏撑开黑伞继续前行/, '下一镜的后续动作不得提前写进上一镜的尾帧');
  assert.match(a.prompt, /角色「林夏」/);
  assert.match(a.prompt, /黑色短发，左眉有疤，米色风衣/);
  assert.match(a.prompt, /下一镜才登场的角色、物件、后续动作和尚未发生的剧情不得提前出现/);
  assert.match(a.prompt, /同一角色在画面中只出现一次/);
  assert.match(a.prompt_hash, /^[0-9a-f]{12}$/);
  assert.doesNotMatch(a.prompt, /电影分镜剧照/);
  assert.match(a.prompt, /不是分镜表/);
  assert.match(a.prompt, /禁止四格\/多格拼图/);
  assert.match(a.prompt, /横向 16:9/);

  // 画面变化后提示词与哈希应变化（用于判断旧关键帧是否过期）。
  const changed = makeStudio();
  changed.shots[0].visual = '林夏冲出雨夜街道';
  const [a2] = kf.listBoundaries(changed, 'ep1');
  assert.notEqual(a2.prompt_hash, a.prompt_hash);
  assert.notEqual(a2.prompt, a.prompt);
});

test('首态/中段/尾态写法只取尾态收尾结果，不把入场与过程动作写进单幅边界帧', () => {
  const studio = makeStudio();
  studio.shots[0].visual = '首态：林夏自左侧走入雨夜街道。中段：林夏停在街角抬头看灯。尾态：林夏背对镜头站在街角，右手扶着伞柄。冷青灰不变，暖光尚未出现。';
  const [a] = kf.listBoundaries(studio, 'ep1');
  assert.match(a.prompt, /林夏背对镜头站在街角，右手扶着伞柄/);
  assert.doesNotMatch(a.prompt, /自左侧走入雨夜街道/);
  assert.doesNotMatch(a.prompt, /停在街角抬头看灯/);
  assert.doesNotMatch(a.prompt, /禁止把同一角色重复画成两个或更多/);
  assert.match(a.prompt, /同一角色在画面中只出现一次/);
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

test('validateBoundaryFrameSize 拒绝竖版/四格长图，接受横向 16:9', () => {
  assert.equal(kf.validateBoundaryFrameSize({ width: 1376, height: 768 }).ok, true);
  assert.equal(kf.validateBoundaryFrameSize({ width: 1280, height: 720 }).ok, true);
  assert.equal(kf.validateBoundaryFrameSize({ width: 1600, height: 900 }).ok, true);
  const portrait = kf.validateBoundaryFrameSize({ width: 768, height: 1376 });
  assert.equal(portrait.ok, false);
  assert.match(portrait.error, /不是横向 16:9/);
  assert.equal(kf.validateBoundaryFrameSize({ width: 1024, height: 1024 }).ok, false);
  assert.equal(kf.validateBoundaryFrameSize({ width: 0, height: 0 }).ok, false);
});

test('evaluateShotContinuity 出镜增加“出镜前”抽帧校验，拦截最后一帧突然跳变', async () => {
  const targets = [{ role: 'tail', boundary_id: 'kb_x', keyframe: 'generated/keyframes/x.png' }];
  const abrupt = await kf.evaluateShotContinuity({
    threshold: 0.72,
    tailFrame: 'generated/frames/tail.jpg',
    preTailFrame: 'generated/frames/pretail.jpg',
    targets,
    compare: async (file) => ({ similarity: path.basename(file) === 'tail.jpg' ? 0.96 : 0.43 }),
  });
  assert.equal(abrupt.status, 'fail');
  assert.equal(abrupt.targets.length, 2);
  assert.deepEqual(abrupt.targets.map(t => t.role), ['tail', 'tail_pre']);
  assert.equal(abrupt.targets[1].similarity, 0.43);
  assert.equal(abrupt.score, 0.43);

  const smooth = await kf.evaluateShotContinuity({
    threshold: 0.72,
    tailFrame: 'generated/frames/tail.jpg',
    preTailFrame: 'generated/frames/pretail.jpg',
    targets,
    compare: async () => ({ similarity: 0.88 }),
  });
  assert.equal(smooth.status, 'pass');
  assert.equal(smooth.targets.length, 2);
  assert.equal(smooth.score, 0.88);

  const missingPre = await kf.evaluateShotContinuity({
    threshold: 0.72,
    tailFrame: 'generated/frames/tail.jpg',
    preTailFrame: '',
    targets,
    compare: async () => ({ similarity: 0.9 }),
  });
  assert.equal(missingPre.status, 'fail');
  assert.equal(missingPre.targets[1].error, 'pre_tail_frame_extract_failed');
});

after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });
