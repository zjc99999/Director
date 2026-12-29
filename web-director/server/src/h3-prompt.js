/**
 * MiniMax H3 分镜提示词规范与平滑过渡编排（纯逻辑，便于单元测试）。
 *
 * 依据 H3 官方 T2VA / I2VA / FL2VA / L2VA 规范：
 * 1) 第一行是首尾帧对齐指令（T2VA 无此行），空一行后依次是
 *    integrated_multimodal_description / overall_soundscape / non_diegetic_music；
 * 2) FL2VA 用单一连续镜头描述「首帧状态 → 可观察的中间变化 → 差异逐步收敛 → 尾帧状态」，
 *    禁止为了对齐尾帧在结尾硬切/突然跳变，也不把首尾帧描述成静态图或分格拼图；
 * 3) 时间线与 durationSec 严格一致，精确到两位小数。
 */

const H3_FIELDS = ['integrated_multimodal_description', 'overall_soundscape', 'non_diegetic_music'];
const FIELD_RE = /^\s*(integrated_multimodal_description|detailed_description|overall_soundscape|non_diegetic_music)\s*:\s*/i;

const clean = (s, max = 400) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);
const clampDuration = (sec) => {
  const n = Number(sec);
  return Number.isFinite(n) && n > 0 ? Math.min(15, Math.max(1, n)) : 5;
};

export function h3Seconds(durationSec) {
  return clampDuration(durationSec).toFixed(2);
}

/** 按 H3 规范生成首行对齐指令；t2va 返回空字符串。 */
export function h3AlignmentLine({ mode = 't2va', durationSec = 5, lastShotNumber = 1 } = {}) {
  const s = h3Seconds(durationSec);
  const n = Math.max(1, Number(lastShotNumber) || 1);
  if (mode === 'fl2va') {
    return `How the reference pictures align with the target video — Picture 1 (from Shot 1) aligns with the 0.00-second mark of the target video; Picture 2 (from Shot ${n}) aligns with the ${s}-second mark of the target video.`;
  }
  if (mode === 'i2va') {
    return 'For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.';
  }
  if (mode === 'l2va') {
    return `How the reference pictures align with the target video — <Picture 1> (from [Shot ${n}]) aligns with the ${s}-second mark of the target video.`;
  }
  return '';
}

/** 从已有提示词中解析 H3 三个核心字段与首行对齐指令（兼容旧 detailed_description）。 */
export function parseH3Prompt(text) {
  const raw = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!raw) return { alignment: '', description: '', soundscape: '', music: '', extra: '', legacy: false };
  const lines = raw.split('\n');
  const fields = { description: '', soundscape: '', music: '' };
  let current = '';
  const extra = [];
  const alignment = [];
  for (const line of lines) {
    const m = line.match(FIELD_RE);
    if (m) {
      const key = /soundscape/i.test(m[1]) ? 'soundscape'
        : /music/i.test(m[1]) ? 'music' : 'description';
      current = key;
      fields[key] = line.slice(m[0].length).trim();
      continue;
    }
    if (current) fields[current] = [fields[current], line.trim()].filter(Boolean).join('\n');
    else if (line.trim()) {
      // 首行对齐指令必须位于正文之前；正文之前若出现其他元信息（如参考图清单），保留但不提前占首行。
      if (!fields.description && /^(how the reference pictures align|for the target video, at 0\.00)/i.test(line.trim())) alignment.push(line.trim());
      else extra.push(line.trim());
    }
  }
  return {
    alignment: alignment.join('\n'),
    description: fields.description,
    soundscape: fields.soundscape,
    music: fields.music,
    extra: extra.join('\n'),
    legacy: !fields.description && !fields.soundscape && !fields.music,
  };
}

/** 根据锚帧模式与时长生成 H3 平滑过渡路径约束（英文，直接可用于 integrated_multimodal_description）。 */
export function buildH3TransitionGuidance({
  mode = 't2va', durationSec = 5, prevBeat = '', nextBeat = '', firstAnchored = false, lastAnchored = false,
} = {}) {
  const d = clampDuration(durationSec);
  const s = h3Seconds(d);
  const q1 = h3Seconds(d * 0.25);
  const q2 = h3Seconds(d * 0.5);
  const q3 = h3Seconds(d * 0.75);
  const parts = [];
  const guard = 'Keep a single continuous shot with stable camera, framing, lighting, character identity and spatial layout; no hard cut, jump cut, sudden reframe, split screen, multi-panel storyboard, collage, freeze-frame or abrupt snap at the end.';
  if (mode === 'fl2va') {
    parts.push(`Continuous interpolation across the full ${s} seconds: begin in the exact pose, composition and lighting of Picture 1 (@first) at 0.00 seconds`);
    if (prevBeat) parts.push(`carrying over the previous beat (${clean(prevBeat, 120)}) without repeating actions already completed`);
    parts.push(`, show the observable intermediate change by ${q1} seconds and the main movement by ${q2} seconds, then progressively narrow the remaining pose, spacing and lighting differences through ${q3} seconds, and settle naturally into the exact pose, spacing and composition of Picture 2 (@last) at the ${s}-second mark.`);
    if (nextBeat) parts.push(`The final state prepares the next beat (${clean(nextBeat, 120)}) with motion still decelerating into it.`);
    parts.push('Do not insert an extra cut or hold until the last instant to reach Picture 2; the closing frame must be the natural endpoint of the same continuous action, not a sudden switch.');
  } else if (mode === 'i2va') {
    parts.push(`Start from the exact pose, composition and lighting of <Picture 1> (@first) at 0.00 seconds`);
    if (prevBeat) parts.push(`continuing directly from (${clean(prevBeat, 120)}) without replaying completed action`);
    parts.push(`, develop the action continuously through ${q1}, ${q2} and ${q3} seconds with consistent identity and camera motion, and let the shot finish on a natural follow-through state by ${s} seconds`);
    if (nextBeat) parts.push(`that leads smoothly toward the next beat (${clean(nextBeat, 120)}) without freezing or cutting abruptly.`);
    else parts.push('without freezing or cutting abruptly.');
  } else if (mode === 'l2va') {
    parts.push(`Establish a plausible earlier state compatible with <Picture 1> (@last) at 0.00 seconds, then move through visible intermediate changes by ${q1} and ${q2} seconds, gradually converging in camera angle, lighting, pose and composition through ${q3} seconds so the action lands naturally on <Picture 1> at the ${s}-second mark.`);
    parts.push(`Do not jump or cut to the final image at the end; the final frame must be reached by continuous motion across the whole ${s} seconds.`);
  } else if (firstAnchored || lastAnchored) {
    parts.push(`Describe one continuous ${s}-second shot whose action, camera and lighting develop smoothly from start to finish, with observable intermediate changes at ${q1}, ${q2} and ${q3} seconds and no abrupt jump to any anchored frame.`);
  } else {
    parts.push(`Describe one continuous ${s}-second shot with gradual, observable progression through ${q1}, ${q2} and ${q3} seconds, resolving into a natural closing beat by ${s} seconds without rushing or freezing at the end.`);
  }
  parts.push(guard);
  return parts.filter(Boolean).join(' ');
}

/**
 * 组装送进 H3 的最终提示词：把分镜原始提示词与平滑过渡约束按 H3 规范合成为单一结构。
 * 已含 H3 字段的提示词会被重组（去掉重复/错位的首行约束），旧式纯文本提示词会被包进 H3 结构。
 */
export function composeH3Prompt({
  basePrompt = '', mode = 't2va', durationSec = 5, lastShotNumber = 1,
  prevBeat = '', nextBeat = '', soundscape = '', dialogue = '',
  firstAnchored = false, lastAnchored = false,
} = {}) {
  const parsed = parseH3Prompt(basePrompt);
  const alignment = h3AlignmentLine({ mode, durationSec, lastShotNumber });
  const guidance = buildH3TransitionGuidance({ mode, durationSec, prevBeat, nextBeat, firstAnchored, lastAnchored });
  const descParts = [parsed.description, guidance].filter(Boolean);
  if (parsed.extra) descParts.unshift(parsed.extra);
  const bodyText = descParts.join(' ').trim() || 'A continuous, naturally paced scene consistent with the project style and plot.';
  const dialogueTag = clean(dialogue, 400) ? `<d>[Chinese] ${clean(dialogue, 400)}</d>` : '';
  const description = `[Shot 1] ${bodyText}${dialogueTag && !bodyText.includes(dialogueTag) ? ' ' + dialogueTag : ''}`;
  const sound = clean(parsed.soundscape || soundscape, 600) || 'N/A';
  const music = clean(parsed.music, 600) || 'N/A';
  const body = [
    `integrated_multimodal_description: ${description}`,
    `overall_soundscape: ${sound}`,
    `non_diegetic_music: ${music}`,
  ].join('\n\n');
  return alignment ? `${alignment}\n\n${body}` : body;
}

/** 由镜头上下文推断 H3 输入模式（与实际注入的首尾帧一致）。 */
export function inferH3Mode({ mode = 'free', firstFrame = '', lastFrame = '' } = {}) {
  if (firstFrame && lastFrame) return 'fl2va';
  if (firstFrame) return 'i2va';
  if (lastFrame) return 'l2va';
  return 't2va';
}

const beatText = (v) => {
  if (Array.isArray(v) && v.length) {
    const first = v[0];
    return clean(typeof first === 'string' ? first : (first?.visual || first?.description || first?.action || ''));
  }
  return clean(v, 140);
};

/** 为「生成分镜提示词」节点构造逐镜 H3 上下文（剧情、时长、前后镜衔接、锚帧状态）。 */
export function buildH3ShotContext(studio = {}) {
  const shots = (studio.shots || []).slice().sort((a, b) => Number(a.number) - Number(b.number));
  const project = studio.project || {};
  const seamMode = project?.extra?.continuity_config?.seamMode || project?.extra?.continuity_config?.seam_mode || 'auto';
  return shots.map((s, i) => {
    const prev = i > 0 && shots[i - 1].episode_id === s.episode_id ? shots[i - 1] : null;
    const next = i + 1 < shots.length && shots[i + 1].episode_id === s.episode_id ? shots[i + 1] : null;
    const extra = s.extra && typeof s.extra === 'object' ? s.extra : {};
    const setup = s.setup && typeof s.setup === 'object' ? s.setup : {};
    const hasIncoming = Boolean(extra.keyframe_head?.path || setup.head_frame);
    const hasOutgoing = Boolean(extra.keyframe_tail?.path || setup.tail_frame);
    const linkPrev = Boolean(setup.linkPrev ?? extra.linkPrev);
    // 提示词生成阶段按「可能双端锚定」给 FL2VA 结构；运行时按实际锚帧降级为 I2VA/L2VA/T2VA。
    const h3Mode = hasIncoming && hasOutgoing ? 'fl2va'
      : hasIncoming || (linkPrev && prev) ? 'i2va'
        : hasOutgoing ? 'l2va' : 't2va';
    const durationSec = Number(s.duration_sec) || 5;
    return {
      id: s.id, number: s.number, duration_sec: durationSec,
      h3_mode: h3Mode, alignment_line: h3AlignmentLine({ mode: h3Mode, durationSec, lastShotNumber: s.number || 1 }),
      linkPrev, seam_mode: seamMode,
      has_incoming_boundary: hasIncoming, has_outgoing_boundary: hasOutgoing,
      prev_number: prev?.number || null,
      prev_last_beat: prev ? beatText(prev.setup?.hook || prev.setup?.continuity) || clean(prev.visual, 120) : '',
      next_number: next?.number || null,
      next_first_beat: next ? beatText(next.setup?.continuity) || clean(next.visual, 120) : '',
      plot: clean(s.visual, 400), dialogue: clean(s.dialogue, 300),
      soundscape: clean(setup.soundscape || s.soundscape, 200),
      beats: Array.isArray(setup.beats) ? setup.beats.slice(0, 6) : [],
      transition_guard: buildH3TransitionGuidance({
        mode: h3Mode, durationSec, firstAnchored: hasIncoming, lastAnchored: hasOutgoing,
      }),
    };
  });
}

/** 「生成分镜提示词」节点的 H3 规范输出约束（注入 LLM user prompt）。 */
export function buildH3NodeRules(studio = {}) {
  const ctx = buildH3ShotContext(studio);
  if (!ctx.length) return '';
  const style = clean(studio.project?.style_lock, 200);
  const lines = [
    '【MiniMax H3 分镜提示词规范，必须执行】每条 updates[].prompt 输出英文电影/动画分镜提示词（对白与画面文字保留原文语种），严格按以下顺序与字段名：',
    '1) 首行对齐指令（按本镜 h3_mode 原样抄写 alignment_line，与 duration_sec 精确一致；t2va 省略此行），随后空一行；',
    '2) integrated_multimodal_description: 以 [Shot 1] 开头，结合剧情、style_lock、beats、对白与前后镜首/尾态，按本镜 duration_sec 给出连续的时间线动作（约 1/4、1/2、3/4 处可观察的中间变化，末段差异逐步收敛），运镜写明类型/幅度/速度；FL2VA 只写一个连续镜头，禁止为凑尾帧插入硬切或突然跳变，尾帧必须由最后一段动作自然到达；',
    '3) overall_soundscape: 1–4 句英文，汇总环境声、动作声与非语言人声，不重复对白；',
    '4) non_diegetic_music: 1–3 句英文，写配器/速度/动态，无配乐写 N/A。',
    '【平滑过渡铁律】首帧承接上一镜结尾且不重演已完成动作；若有出镜边界，把尾帧作为连续运动的自然终点而非最后一瞬间切换；禁止跳切、分屏、多格拼图、画面突然定格、无理由换景或首尾帧静态复述；所有时间点必须落在 0.00–S.SS 秒内。',
    '【对白规范】说话人用稳定编号 (S1)/(S2)，台词逐字保留在 <d>[Chinese] 原文</d> 内；旁白用 says in an off-screen voiceover 并注明嘴唇不动。',
    '【逐镜剧情/时长/锚帧上下文（JSON）】' + JSON.stringify({ style_lock: style, shots: ctx.map(({ id, number, duration_sec, h3_mode, alignment_line, linkPrev, prev_number, prev_last_beat, next_number, next_first_beat, dialogue, soundscape, beats }) => ({ id, number, duration_sec, h3_mode, alignment_line, linkPrev, prev_number, prev_last_beat, next_number, next_first_beat, dialogue, soundscape, beats })) }),
  ];
  return lines.join('\n');
}

/** 本地模板回退：生成符合 H3 规范、带时长与平滑过渡路径的分镜提示词。 */
export function buildLocalH3ShotPrompt(shot = {}, ctx = null) {
  const item = ctx || buildH3ShotContext({ shots: [shot] })[0] || {};
  const durationSec = Number(shot.duration_sec) || item.duration_sec || 5;
  const mode = item.h3_mode || inferH3Mode({ firstFrame: item.has_incoming_boundary ? '1' : '', lastFrame: item.has_outgoing_boundary ? '1' : '' });
  const plot = clean(shot.visual || item.plot || 'The scene unfolds with consistent character identity and lighting.', 600);
  const sound = clean(shot.setup?.soundscape || shot.soundscape || item.soundscape || 'Soft ambient environmental sound.', 400);
  const dialogue = clean(shot.dialogue || item.dialogue, 300);
  const desc = [plot, dialogue ? `A character says: <d>[Chinese] ${dialogue}</d>.` : ''].filter(Boolean).join(' ');
  return composeH3Prompt({
    basePrompt: desc, mode, durationSec, lastShotNumber: shot.number || 1, soundscape: sound,
    prevBeat: item.prev_last_beat, nextBeat: item.next_first_beat,
    firstAnchored: item.has_incoming_boundary, lastAnchored: item.has_outgoing_boundary,
  });
}

export { H3_FIELDS };
