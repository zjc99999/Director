import test from 'node:test';
import assert from 'node:assert/strict';
import {
  h3Seconds, h3AlignmentLine, parseH3Prompt, composeH3Prompt,
  inferH3Mode, buildH3ShotContext, buildH3NodeRules, buildLocalH3ShotPrompt,
} from '../src/h3-prompt.js';

test('H3 首行对齐指令按模式与时长精确生成', () => {
  assert.equal(h3Seconds(7.291), '7.29');
  assert.equal(h3AlignmentLine({ mode: 't2va', durationSec: 8 }), '');
  assert.equal(
    h3AlignmentLine({ mode: 'fl2va', durationSec: 8 }),
    'How the reference pictures align with the target video — Picture 1 (from Shot 1) aligns with the 0.00-second mark of the target video; Picture 2 (from Shot 1) aligns with the 8.00-second mark of the target video.',
  );
  assert.equal(
    h3AlignmentLine({ mode: 'i2va', durationSec: 5 }),
    'For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.',
  );
  assert.match(h3AlignmentLine({ mode: 'l2va', durationSec: 5, lastShotNumber: 2 }), /<Picture 1> \(from \[Shot 2\]\) aligns with the 5\.00-second mark/);
});

test('composeH3Prompt 把旧式分镜提示词重组为 H3 规范并给出连续过渡路径', () => {
  const out = composeH3Prompt({
    basePrompt: '雨夜木屋，灰狼收起荷叶伞坐到橘猫身旁，室内油灯微亮。',
    mode: 'fl2va', durationSec: 8,
    prevBeat: '灰狼撑伞走向木屋', nextBeat: '灰狼取出手摇发条机',
    soundscape: '雨声、木檐滴水', dialogue: '别淋着了。',
  });
  const lines = out.split('\n');
  assert.match(lines[0], /^How the reference pictures align with the target video/);
  assert.match(lines[0], /8\.00-second mark/);
  assert.ok(out.includes('integrated_multimodal_description: [Shot 1]'));
  assert.ok(out.indexOf('integrated_multimodal_description:') < out.indexOf('overall_soundscape:'));
  assert.ok(out.indexOf('overall_soundscape:') < out.indexOf('non_diegetic_music:'));
  assert.match(out, /2\.00 seconds/);
  assert.match(out, /4\.00 seconds/);
  assert.match(out, /6\.00 seconds/);
  assert.match(out, /no hard cut, jump cut/);
  assert.match(out, /8\.00 seconds/);
  assert.ok(out.includes('<d>[Chinese] 别淋着了。</d>'));
  assert.ok(!out.includes('detailed_description:'));
  assert.ok(!out.includes('negative_prompt:'));
});

test('composeH3Prompt 重组已有 H3 文本时不重复首行对齐与字段', () => {
  const base = [
    'How the reference pictures align with the target video — Picture 1 (from Shot 1) aligns with the 0.00-second mark; Picture 2 (from Shot 1) aligns with the 5.00-second mark.',
    '',
    'integrated_multimodal_description: [Shot 1] Slow push-in toward the cabin.',
    'overall_soundscape: Rain on the roof.',
    'non_diegetic_music: Soft piano.',
  ].join('\n');
  const out = composeH3Prompt({ basePrompt: base, mode: 'fl2va', durationSec: 5 });
  assert.equal(out.split('How the reference pictures align').length - 1, 1);
  assert.equal(out.split('integrated_multimodal_description:').length - 1, 1);
  assert.equal(out.split('overall_soundscape:').length - 1, 1);
  assert.equal(out.split('non_diegetic_music:').length - 1, 1);
  const parsed = parseH3Prompt(out);
  assert.match(parsed.description, /Slow push-in toward the cabin/);
  assert.equal(parsed.soundscape, 'Rain on the roof.');
  assert.equal(parsed.music, 'Soft piano.');
});

test('镜头上下文包含时长、前后镜状态与锚帧模式，节点规则要求平滑过渡', () => {
  const studio = {
    project: { style_lock: '绘本暖色调' },
    shots: [
      { id: 's1', number: 1, episode_id: 'e1', duration_sec: 8, visual: '灰狼抵屋', setup: { hook: '撑伞停在檐下' }, extra: { keyframe_tail: { path: 'generated/boundary.png' } } },
      { id: 's2', number: 2, episode_id: 'e1', duration_sec: 6, visual: '递出信', setup: { linkPrev: true, continuity: '收伞落座' }, extra: { keyframe_head: { path: 'generated/boundary.png' } } },
    ],
  };
  const ctx = buildH3ShotContext(studio);
  assert.equal(ctx.length, 2);
  assert.equal(ctx[0].h3_mode, 'l2va');
  assert.equal(ctx[0].has_outgoing_boundary, true);
  assert.equal(ctx[0].next_number, 2);
  assert.match(ctx[0].alignment_line, /6\.00|8\.00/);
  assert.equal(ctx[1].h3_mode, 'i2va');
  assert.equal(ctx[1].linkPrev, true);
  assert.match(ctx[1].prev_last_beat, /撑伞停在檐下/);
  const rules = buildH3NodeRules(studio);
  assert.match(rules, /integrated_multimodal_description/);
  assert.match(rules, /禁止为凑尾帧插入硬切或突然跳变/);
  assert.match(rules, /8\.00-second mark/);
  assert.equal(inferH3Mode({ firstFrame: 'a.png', lastFrame: 'b.png' }), 'fl2va');
  assert.equal(inferH3Mode({ firstFrame: 'a.png' }), 'i2va');
  assert.equal(inferH3Mode({ lastFrame: 'b.png' }), 'l2va');
  assert.equal(inferH3Mode({}), 't2va');
});

test('本地模板回退也输出 H3 规范与时长过渡路径', () => {
  const out = buildLocalH3ShotPrompt({
    id: 's1', number: 1, duration_sec: 6,
    visual: '灰狼把发条机放在门槛上', dialogue: '这个给你。',
    soundscape: '雨声与发条轻响',
  });
  assert.match(out, /^For the target video, at 0\.00 seconds|^integrated_multimodal_description:/);
  assert.match(out, /integrated_multimodal_description: \[Shot 1\]/);
  assert.match(out, /through 1\.50, 3\.00 and 4\.50 seconds/);
  assert.match(out, /by 6\.00 seconds/);
  assert.match(out, /<d>\[Chinese\] 这个给你。<\/d>/);
});
