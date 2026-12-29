// 通用平滑过渡决策与诊断单测：node --test test/continuity.unit.test.mjs
// 纯逻辑，不依赖真实 ComfyUI / ffmpeg / 工作区数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const continuity = await import('../src/continuity.js');

test('预设与配置归一化：默认平滑优先，非法值回退且不静默放宽', () => {
  const base = continuity.normalizeContinuityConfig();
  assert.equal(base.preset, 'smooth');
  assert.equal(base.seamMode, 'auto');
  assert.equal(configure({ seamMode: 'strict', threshold: 0.88 }).seamMode, 'strict');
  const bad = continuity.normalizeContinuityConfig({ threshold: 9, retries: 99, strictCompatibility: -1, tailGuideFrames: 500 });
  assert.equal(bad.threshold, 0.99);
  assert.equal(bad.retries, 4);
  assert.equal(bad.strictCompatibility, 0.1);
  assert.equal(bad.tailGuideFrames, 39);
  assert.equal(continuity.normalizeContinuityConfig({ preset: 'unknown_preset' }).preset, 'custom');
});

function configure(raw) {
  return continuity.normalizeContinuityConfig(raw);
}

test('decideSeamMode：边界兼容时双端锚定，不兼容时自动降级单端链拍', () => {
  const cfg = configure();
  const good = continuity.decideSeamMode({
    config: cfg, hasIncomingBoundary: true, hasOutgoingBoundary: true,
    hasPrevVideo: true, compatibility: 0.91, durationSec: 8,
  });
  assert.equal(good.mode, 'strict');
  assert.equal(good.tailGuideFrames, 0);

  const bad = continuity.decideSeamMode({
    config: cfg, hasIncomingBoundary: true, hasOutgoingBoundary: true,
    hasPrevVideo: true, compatibility: 0.31, durationSec: 8,
  });
  assert.equal(bad.mode, 'chain');
  assert.equal(bad.tailGuideFrames, 0);

  const strict = continuity.decideSeamMode({
    config: configure({ preset: 'strict' }), hasIncomingBoundary: true, hasOutgoingBoundary: true,
    hasPrevVideo: true, compatibility: 0.91, durationSec: 8,
  });
  assert.equal(strict.mode, 'strict');
  assert.equal(strict.tailGuideFrames, 22);

  const free = continuity.decideSeamMode({
    config: configure({ seamMode: 'free' }), hasIncomingBoundary: true, hasOutgoingBoundary: true,
    hasPrevVideo: true, compatibility: 0.9, durationSec: 8,
  });
  assert.equal(free.mode, 'free');
});

test('decideSeamMode：首镜无入镜边界但有出镜边界时仍可双端锚定（锚尾帧）', () => {
  const firstShot = continuity.decideSeamMode({
    config: configure({ preset: 'strict' }), hasIncomingBoundary: false, hasOutgoingBoundary: true,
    hasPrevVideo: false, compatibility: 1, durationSec: 8,
  });
  assert.equal(firstShot.mode, 'strict');
  assert.equal(firstShot.tailGuideFrames, 22);
});

test('combineContinuityCheck：边界通过但中途跳变仍判 fail，降级模式只报平滑度', () => {
  const boundary = { status: 'pass', passed: true, score: 0.98, threshold: 0.72, targets: [], reason: '' };
  const badSmooth = { status: 'fail', passed: false, score: 0.41, threshold: 0.65, samples: 7, reason: 'mid_shot_jump' };
  const res = continuity.combineContinuityCheck({
    boundary, smoothness: badSmooth, seamMode: 'strict', threshold: 0.72,
  });
  assert.equal(res.status, 'fail');
  assert.equal(res.score, 0.98);
  assert.equal(res.smoothness_score, 0.41);

  const chain = continuity.combineContinuityCheck({
    boundary: { status: 'skipped', passed: true, score: null, threshold: 0.72, targets: [], reason: 'seam_mode_chain' },
    smoothness: { status: 'pass', passed: true, score: 0.92, threshold: 0.65, samples: 7, reason: '' },
    seamMode: 'chain', threshold: 0.72, downgraded: true,
  });
  assert.equal(chain.status, 'pass');
  assert.equal(chain.downgraded, true);
});

test('buildContinuityPrompt：通用过渡约束，仅引用镜头状态不写死项目内容', () => {
  const prev = { number: 1, setup: { timeline: [{ start: 6, end: 8, action: '蓝鸟抱信站在长椅上' }] } };
  const shot = { number: 2, setup: { timeline: [{ start: 0, end: 3, action: '狼走近屋檐' }], visual: '雨夜' } };
  const next = { number: 3, setup: { timeline: [{ start: 0, end: 2, action: '猫抬头' }] } };
  const text = continuity.buildContinuityPrompt({
    mode: 'strict', prevShot: prev, shot, nextShot: next, headSource: '入镜边界关键帧', tailSource: '出镜边界关键帧',
  });
  assert.match(text, /首帧固定/);
  assert.match(text, /尾帧收束/);
  assert.match(text, /平滑过渡/);
  assert.match(text, /蓝鸟抱信站在长椅上/);
  assert.match(text, /猫抬头/);
  assert.doesNotMatch(text, /陪它等雨停/);
  const chainText = continuity.buildContinuityPrompt({ mode: 'chain', prevShot: prev, shot, nextShot: next });
  assert.match(chainText, /上一镜成片最后一帧/);
  assert.doesNotMatch(chainText, /出镜边界关键帧/);
});

test('detectSplitFrame：四格拼图横切可识别，正常画面不误报', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'director-split-'));
  const ppm = (file, valueAt) => {
    const header = Buffer.from('P6\n64 36\n255\n');
    const pixels = Buffer.alloc(64 * 36 * 3);
    for (let y = 0; y < 36; y++) {
      const v = valueAt(y);
      for (let x = 0; x < 64; x++) {
        const i = (y * 64 + x) * 3;
        pixels[i] = pixels[i + 1] = pixels[i + 2] = v;
      }
    }
    fs.writeFileSync(file, Buffer.concat([header, pixels]));
    return file;
  };
  try {
    const split = ppm(path.join(tmp, 'split.ppm'), y => (y < 18 ? 30 : 220));
    const flat = ppm(path.join(tmp, 'flat.ppm'), () => 120);
    assert.equal(await continuity.detectSplitFrame(split), 'horizontal_split');
    assert.equal(await continuity.detectSplitFrame(flat), null);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
