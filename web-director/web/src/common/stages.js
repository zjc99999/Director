/** Mirrors server/src/project-manager.js PIPELINE_STAGES (original Director 7-stage pipeline). */
export const PIPELINE_STAGES = [
  { key: 'topic', label: '选题', route: 'topic', skillKey: 'drama-topic', next: 'outline' },
  { key: 'outline', label: '大纲', route: 'outline', skillKey: 'drama-01-outline', next: 'script' },
  { key: 'script', label: '剧本', route: 'script', skillKey: 'drama-04-script', next: 'assets' },
  { key: 'assets', label: '资产', route: 'assets', skillKey: 'drama-02-character', next: 'board' },
  { key: 'board', label: '分镜', route: 'board', skillKey: 'drama-05-board', next: 'pack' },
  { key: 'pack', label: '导演包', route: 'pack', skillKey: 'drama-06-h3-prompt', next: 'cut' },
  { key: 'cut', label: '成片', route: 'cut', skillKey: '', next: '' },
];

export const STAGE_LABELS = Object.fromEntries(PIPELINE_STAGES.map(s => [s.key, s.label]));

export const STAGE_SKILL = Object.fromEntries(PIPELINE_STAGES.map(s => [s.key, s.skillKey]));

/** Mirrors original Director skillFunctionCatalog.json groups (task types). */
export const TASK_TYPES = [
  { value: 'topic', label: '选题立项', stage: 'topic' },
  { value: 'topic_from_script', label: '选题立项-从剧本', stage: 'topic' },
  { value: 'outline', label: '创作大纲', stage: 'outline' },
  { value: 'outline_check', label: '大纲检查-从剧本', stage: 'outline' },
  { value: 'script', label: '写剧本', stage: 'script' },
  { value: 'script_revise', label: '改剧本', stage: 'script' },
  { value: 'assets', label: '资产设定', stage: 'assets' },
  { value: 'board', label: '拆分镜', stage: 'board' },
  { value: 'board_add', label: '加分镜', stage: 'board' },
  { value: 'board_revise', label: '改分镜', stage: 'board' },
  { value: 'video', label: '导演包 / 视频提示词', stage: 'pack' },
  { value: 'cut', label: '成片', stage: 'cut' },
];

/**
 * Mirrors original Director quick phrases (me / he / shot in agent-88f42351.js).
 * Clicking a chip fills the composer and presets skill/webSearch — never calls the LLM directly.
 * `action:'lockAll'` is the one exception handled locally (no LLM call), matching applyCharacterLock.
 */
export const STAGE_QUICK_PROMPTS = {
  topic: [
    { id: 'topic-lock', label: '定一版选题', text: '根据选题页上已有的内容定一版完整选题。已经填过的不要改，空着的按最贴的选项补上。', skillKey: 'drama-topic', fromScriptSkill: 'drama-topic-from-script' },
    { id: 'topic-audience', label: '改受众', text: '受众不太对。按现在的片子给三个更贴的受众让我选，先不要改其他项。', skillKey: 'drama-topic', fromScriptSkill: 'drama-topic-from-script' },
    { id: 'topic-style', label: '换画风', text: '画风想换。给三个更贴的画风让我选，其他项先不动。', skillKey: 'drama-topic', fromScriptSkill: 'drama-topic-from-script' },
    { id: 'topic-extra', label: '补一条设定', text: '有一条必须记住的设定，帮我加进补充条目，其他项不要动。', skillKey: 'drama-topic', fromScriptSkill: 'drama-topic-from-script' },
  ],
  outline: [
    { id: 'outline-generate', label: '生成创作大纲', text: '生成创作大纲', skillKey: 'drama-01-outline', fromScriptSkill: 'drama-01-outline-from-script' },
    { id: 'outline-check', label: '检测创作大纲', text: '对照原文和选题，检测这份创作大纲有哪些问题。先不要修改。', skillKey: 'drama-01-outline-check-from-script', nodeAction: 'outline_check', when: 'scriptOrigin' },
    { id: 'outline-add-episode', label: '加一集', text: '在现有剧集后面加一集，写出标题、摘要和看点，不要改已有各集。带入选题，一起思考', skillKey: 'drama-01-outline-from-script', nodeAction: 'add_episodes' },
    { id: 'outline-fix', label: '自动修改', text: '对照原文和选题检测创作大纲，并把检测出的问题自动改好。', skillKey: 'drama-01-outline-check-from-script', nodeAction: 'outline_check', when: 'scriptOrigin' },
  ],
  script: [
    { id: 'script-generate', label: '生成剧本', text: '写本集剧本', fromScriptText: '写本集剧本，按照原剧本不能变动，不要偏离原剧本，', skillKey: 'drama-04-script', fromScriptSkill: 'drama-04-script-from-script' },
    { id: 'script-check', label: '检测剧本', text: '对照这一集的拆分原文，检测本集剧本有哪些问题。先不要修改。', skillKey: 'drama-04-script-check-from-script', nodeAction: 'script_check', when: 'scriptOrigin' },
    { id: 'script-fix', label: '自动修改', text: '自动修改这一集剧本：按检测卡片上已经列出的问题改好。不要重新检测成没有问题，不要只列出问题，不要让我选择。', skillKey: 'drama-04-script-check-from-script', nodeAction: 'script_check', when: 'scriptOrigin' },
  ],
  assets: [
    { id: 'char-create', label: '新建一个角色', text: '新建一个角色', op: 'create', assetKind: 'character', nodeAction: 'asset:character' },
    { id: 'char-info', label: '生成角色信息', text: '生成角色信息', op: 'profile', skillKey: 'drama-02-character', assetKind: 'character', nodeAction: 'asset:character' },
    { id: 'char-prompt', label: '生成角色提示词', text: '生成角色提示词', op: 'prompt', skillKey: 'image-character', assetKind: 'character', nodeAction: 'asset_prompt:character' },
    { id: 'char-image', label: '生成角色图片', text: '生成角色图片', op: 'image', skillKey: 'image-character', assetKind: 'character', nodeAction: 'asset_image' },
    { id: 'char-lock-all', label: '锁定所有角色', text: '锁定所有角色', action: 'lockAll', assetKind: 'character' },
    { id: 'char-gap', label: '分析缺失角色', text: '分析缺失角色，只补还没有的角色', assetKind: 'character', nodeAction: 'asset:character' },
  ],
  board: [
    { id: 'board-generate', label: '生成分镜', text: '拆分镜', skillKey: 'drama-05-board-h3' },
    { id: 'board-add-shot', label: '加一镜', text: '在现有分镜后面只加一镜，不要改已有镜头，也不要重写整集分镜。', skillKey: 'drama-05-add-shot', nodeAction: 'board_add' },
    { id: 'board-h3-generate-all', label: '生成所有分镜提示词', text: '根据每一镜自己的分镜设定和剧本，生成所有分镜的 H3 视频提示词。不要改分镜设定。', skillKey: 'drama-05-shot-h3', promptSkill: true, nodeAction: 'shot_h3' },
  ],
  shot: [
    { id: 'shot-setup-revise', label: '修改这一镜分镜', text: '按我下面的说明，修改当前这一镜的分镜设定（画面、时间轴、景别、运镜、对白、时长等）。没提到的保持原样，不要改视频提示词。', skillKey: 'drama-05-revise-shot', nodeAction: 'shot_setup' },
    { id: 'shot-h3-generate', label: '生成这一镜提示词', text: '根据当前这一镜的分镜设定和剧本，生成 H3 视频提示词。不要改分镜设定。', skillKey: 'drama-05-shot-h3', promptSkill: true, nodeAction: 'shot_h3' },
    { id: 'shot-h3-revise', label: '修改这一镜提示词', text: '按我下面的说明，修改当前这一镜的 H3 视频提示词。没提到的段落保持原样，不要改分镜设定。', skillKey: 'drama-05-shot-h3', promptSkill: true, nodeAction: 'shot_h3' },
    { id: 'shot-h3-generate-all', label: '生成所有分镜提示词', text: '根据每一镜自己的分镜设定和剧本，生成所有分镜的 H3 视频提示词。不要改分镜设定。', skillKey: 'drama-05-shot-h3', promptSkill: true, nodeAction: 'shot_h3' },
  ],
  pack: [
    { id: 'pack-h3-generate', label: '生成每镜视频提示词', text: '对照大纲、剧本和分镜，为每一镜生成 H3 单镜视频提示词，写入导演包。', skillKey: 'drama-06-h3-prompt', nodeAction: 'pack_h3' },
    { id: 'pack-frame-generate', label: '生成分镜图提示词', text: '对照大纲、剧本和分镜，为每一镜生成分镜图提示词。', skillKey: 'drama-06-frame-prompt', nodeAction: 'frame_prompt' },
  ],
  cut: [],
};

const ASSET_KIND_LABEL = { character: '角色', scene: '场景', prop: '道具', standing: '站位' };
const ASSET_KIND_SKILL = {
  character: { info: 'drama-02-character', prompt: 'image-character' },
  scene: { info: 'drama-03-scene', prompt: 'image-scene-master' },
  prop: { info: 'drama-03-prop', prompt: 'image-prop' },
  standing: { info: 'drama-03-standing', prompt: 'image-standing' },
};

/** Mirrors original he(kind) — scene / prop / standing quick phrases. */
export function assetQuickPrompts(kind) {
  const noun = ASSET_KIND_LABEL[kind];
  if (!noun) return STAGE_QUICK_PROMPTS.assets;
  if (kind === 'audio') return [
    { id: 'audio-create', label: '新建音频资产', text: '新建音频资产', op: 'create', assetKind: 'audio', nodeAction: 'asset:audio' },
    { id: 'audio-prompt', label: '生成音色/TTS 提示词', text: '生成音色/TTS 提示词', op: 'prompt', skillKey: 'audio-voice-design', assetKind: 'audio', nodeAction: 'asset_prompt:audio' },
    { id: 'audio-generate', label: '生成音频', text: '生成音频', op: 'audio', skillKey: 'audio-generate', assetKind: 'audio', nodeAction: 'asset_prompt:audio' },
    { id: 'audio-lock', label: '锁定所有音频', text: '锁定所有音频', action: 'lockAll', assetKind: 'audio' },
  ];
  if (kind === 'video' || kind === 'reference') return [
    { id: `${kind}-create`, label: `新建${noun}`, text: `新建${noun}`, op: 'create', assetKind: kind, nodeAction: `asset:${kind}` },
    { id: `${kind}-prompt`, label: `生成${noun}提示词`, text: `生成${noun}提示词`, op: 'prompt', skillKey: kind === 'video' ? 'drama-05-shot-h3' : 'image-scene', assetKind: kind, nodeAction: kind === 'video' ? 'shot_h3' : `asset_prompt:${kind}` },
    { id: `${kind}-lock`, label: `锁定所有${noun}`, text: `锁定所有${noun}`, action: 'lockAll', assetKind: kind },
  ];
  const sk = ASSET_KIND_SKILL[kind];
  const infoLabel = kind === 'prop' || kind === 'standing' ? `补全${noun}信息` : `生成${noun}信息`;
  return [
    { id: `${kind}-create`, label: `新建一个${noun}`, text: `新建一个${noun}`, op: 'create', assetKind: kind, nodeAction: `asset:${kind}` },
    { id: `${kind}-info`, label: infoLabel, text: infoLabel, op: 'profile', skillKey: sk.info, assetKind: kind, nodeAction: `asset:${kind}` },
    { id: `${kind}-prompt`, label: `生成${noun}提示词`, text: `生成${noun}提示词`, op: 'prompt', skillKey: sk.prompt, assetKind: kind, nodeAction: `asset_prompt:${kind}` },
    { id: `${kind}-image`, label: `生成${noun}图片`, text: `生成${noun}图片`, op: 'image', skillKey: sk.prompt, assetKind: kind, nodeAction: 'asset_image' },
    { id: `${kind}-lock`, label: `锁定所有${noun}`, text: `锁定所有${noun}`, action: 'lockAll', assetKind: kind },
    { id: `${kind}-gap`, label: `分析缺失${noun}`, text: `分析缺失${noun}，只补还没有的${noun}`, assetKind: kind, nodeAction: `asset:${kind}` },
  ];
}

/** Mirrors original Ke hints in StageAgentPanel-c8b9f0fe.js. */
export const STAGE_AGENT_HINTS = {
  topic: '说说给谁看、什么味道，或点下面的常用句。确认卡片后写入选题页；只改一项时，其他选项会保留。',
  outline: '可说「生成创作大纲」「加强 Want」「改三幕」。付费卡点建议分集定好后再说。确认后写入创作大纲页。',
  script: '说「写本集剧本」或「改第 2 场对白」。确认后写入场次表。',
  assets: '先点选一张资产卡，或说「生成角色/场景」。确认后写入资产；已有卡可改身份锁与提示词。',
  board: '说「拆分镜」或点「生成分镜」会重拆整集。点「加一镜」只在末尾追加一镜。点「生成所有分镜提示词」会按每一镜写视频提示词。',
  pack: '说「写每镜提示词」或「生成分镜图提示词」。确认后写入导演包。',
  cut: '成片阶段：检查镜头成片与导出设置，确认后完成项目。',
};

/** Resolve the phrase set exactly as original StageAgentEntry + StageAgentPanel do. */
export function resolveQuickPrompts({ stageKey, phraseSet, assetKind, selectedShotId, scriptOrigin }) {
  const set = phraseSet || (stageKey === 'assets'
    ? (ASSET_KIND_LABEL[assetKind] ? assetKind : 'character')
    : stageKey);
  let list = [];
  if (set === 'shot' || (selectedShotId && !phraseSet)) list = STAGE_QUICK_PROMPTS.shot;
  else if (['character', 'scene', 'prop', 'standing', 'audio', 'video', 'reference'].includes(set)) list = assetQuickPrompts(set);
  else list = STAGE_QUICK_PROMPTS[set] || STAGE_QUICK_PROMPTS[stageKey] || [];
  if (set === 'board' && selectedShotId) list = [...list, ...STAGE_QUICK_PROMPTS.shot];
  if (!scriptOrigin || !['outline', 'script'].includes(stageKey)) list = list.filter(q => !q.when);
  if (scriptOrigin) list = list.map(q => ({
    ...q,
    ...(q.fromScriptSkill ? { skillKey: q.fromScriptSkill } : {}),
    ...(q.fromScriptText ? { text: q.fromScriptText } : {}),
  }));
  return list;
}

export function stageList() {
  return PIPELINE_STAGES.map(s => ({ ...s }));
}

export function stageIndex(stages, key) {
  return (stages || []).findIndex(s => s.key === key || s.route === key);
}

export function nextStage(stages, key) {
  const list = stages || [];
  const i = stageIndex(list, key);
  return i >= 0 && i < list.length - 1 ? list[i + 1] : null;
}
