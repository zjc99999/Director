<template>
  <div class="dm-stage">
    <div class="dm-stage__head">
      <div>
        <h2>分镜</h2>
        <p class="dm-muted">逐镜编辑画面、声音与生成提示词，勾选可合并或批量出视频；完成后确认进入导演包</p>
      </div>
      <div class="dm-stage__actions">
        <StageCompleteMark v-if="currentStage" :status="currentStage.status" :done="currentStage.done"
          next-label="导演包" @confirm="confirmStage" @unconfirm="unconfirmStage" />
        <el-button size="small" class="dm-agent-entry" @click="openAgent()">💡 智能 Agent</el-button>
        <el-button size="small" type="warning" plain :loading="genBusy" :disabled="genBusy" @click="batchGenerate">批量生成视频</el-button>
        <el-button size="small" @click="exportPack">导出导演包</el-button>
      </div>
    </div>

    <EpisodeNav :episodes="episodes" :active="episodeId" @change="episodeId = $event" />

    <div class="dm-board-bar">
      <el-checkbox v-model="allSelected" @change="toggleAll">全选</el-checkbox>
      <el-button size="small" type="primary" plain @click="addShot">+ 加一镜</el-button>
      <el-button size="small" type="primary" plain :disabled="!checked.length || promptBatchBusy"
        :loading="promptBatchBusy" @click="batchGeneratePrompts">批量生成分镜提示词</el-button>
      <el-button size="small" :disabled="checked.length < 2" @click="mergeChecked">合并勾选的 {{ checked.length }} 个分镜</el-button>
      <el-button size="small" type="danger" plain :disabled="!checked.length" @click="deleteChecked">删除勾选的 {{ checked.length }} 个分镜</el-button>
      <el-button size="small" type="danger" text :disabled="!shots.length" @click="clearEpisode">删除该集所有分镜</el-button>
      <div style="flex:1"></div>
      <span class="dm-muted">共 {{ shots.length }} 镜 · 已选 {{ checked.length }}</span>
    </div>
    <div class="dm-board-tip dm-muted">
      连续镜头：开启「接上一镜」后，请按镜号顺序生成。生成时会优先自动抽取上一镜成片的最后一帧作为本镜首帧；
      上一镜未生成或抽帧失败时回退到本镜手动首帧 / 场景参考图，并在镜头卡片中标注原因。
    </div>

    <div v-if="!episodeId" class="dm-empty">请先在大纲阶段建立分集</div>
    <template v-else>
      <div v-for="(s, i) in shots" :key="s.id" class="dm-shot" :class="{ 'is-checked': checked.includes(s.id) }">
        <div class="dm-shot__head">
          <el-checkbox :model-value="checked.includes(s.id)" @change="v => toggleCheck(s.id, v)" />
          <span class="dm-shot__num">镜 {{ s.number }}</span>
          <el-input v-model="s.setup.title" size="small" placeholder="镜头名称" style="width:170px" @blur="save(s)" />
          <el-select v-model="s.mode" size="small" style="width:120px" @change="save(s)">
            <el-option v-for="m in modes" :key="m.key" :label="m.label" :value="m.key" />
          </el-select>
          <span class="dm-muted">时长</span>
          <el-input-number v-model="s.duration_sec" :min="1" :max="60" :step="1" size="small" controls-position="right" @change="save(s)" />
          <span class="dm-muted">秒</span>
          <div style="flex:1"></div>
          <el-button size="small" link @click="openShotAgent(s)">智能 Agent</el-button>
          <el-button size="small" link :disabled="promptBatchBusy" @click="generateShotPrompt(s)">生成分镜提示词</el-button>
          <el-button size="small" link :disabled="genBusy" @click="generateOne(s)">生成视频</el-button>
          <el-button size="small" link type="danger" @click="removeShot(s)">删除</el-button>
        </div>

        <div class="dm-shot__grid">
          <div class="dm-shot__col">
            <div class="dm-label">画面设定 / 节奏节拍</div>
            <el-input v-model="s.visual" type="textarea" :rows="4" placeholder="0–4秒：…" @blur="save(s)" />
            <div class="dm-shot__meta">
              <span class="dm-muted">景别</span>
              <el-select v-model="s.setup.size" size="small" style="width:110px" @change="save(s)">
                <el-option v-for="x in sizes" :key="x" :label="x" :value="x" />
              </el-select>
              <span class="dm-muted">运镜</span>
              <el-select v-model="s.setup.camera" size="small" style="width:140px" @change="save(s)">
                <el-option v-for="x in cameras" :key="x" :label="x" :value="x" />
              </el-select>
              <el-tooltip content="生成时自动抽取上一镜成片的最后一帧作为本镜首帧；请按镜号顺序生成，上一镜尚无成片时回退手动首帧" placement="top">
                <el-checkbox v-model="s.setup.linkPrev" size="small" @change="save(s)">接上一镜</el-checkbox>
              </el-tooltip>
              <el-tag v-if="s.setup?.linkPrev" size="small" :type="linkState(s).type" effect="plain">{{ linkState(s).label }}</el-tag>
            </div>
            <div class="dm-label" style="margin-top:8px">对白 / 声景</div>
            <el-input v-model="s.dialogue" size="small" placeholder="对白" @blur="save(s)" />
            <el-input v-model="s.setup.soundscape" size="small" placeholder="整体声景" style="margin-top:6px" @blur="save(s)" />
            <div class="dm-shot__meta">
              <span class="dm-muted">转场</span>
              <el-input v-model="s.transition" size="small" style="width:90px" @blur="save(s)" />
              <span class="dm-muted">出镜角色</span>
              <el-select v-model="s.character_ids" multiple size="small" style="width:200px" @change="save(s)">
                <el-option v-for="a in assetsByType('character')" :key="a.id" :label="a.name" :value="a.id" />
              </el-select>
              <span class="dm-muted">场景</span>
              <el-select v-model="s.scene_asset_id" clearable size="small" style="width:140px" @change="save(s)">
                <el-option v-for="a in assetsByType('scene')" :key="a.id" :label="a.name" :value="a.id" />
              </el-select>
              <span class="dm-muted">道具</span>
              <el-select v-model="s.prop_ids" multiple size="small" style="width:180px" @change="save(s)">
                <el-option v-for="a in assetsByType('prop')" :key="a.id" :label="a.name" :value="a.id" />
              </el-select>
            </div>
            <div class="dm-shot__assets">
              <template v-for="a in boundAssets(s)" :key="a.id">
                <span class="dm-asset-chip" :title="`${a.type}：${a.name}`">
                  <img v-if="a.type !== 'audio' && a.type !== 'video' && assetThumb(a)" :src="assetThumb(a)" alt="" />
                  <b v-else-if="a.type === 'audio'" class="dm-asset-chip__icon">♪</b>
                  <b v-else-if="a.type === 'video'" class="dm-asset-chip__icon">▶</b>
                  <b>{{ a.name }}</b>
                </span>
              </template>
              <span v-for="name in missingVoices(s)" :key="'v_' + name" class="dm-warn-chip">
                角色「{{ name }}」还没有音色
              </span>
              <span v-if="s.extra?.unmatchedScene" class="dm-warn-chip">
                场景「{{ s.extra.unmatchedScene }}」与场次对不上，请核对参考图
              </span>
              <span v-if="!boundAssets(s).length" class="dm-muted" style="font-size:12px">
                本镜尚未绑定参考图、参考视频或参考音频
              </span>
            </div>
            <div v-if="shotMedia(s).length" class="dm-shot__media">
              <el-button size="small" link @click="toggleMedia(s.id)">
                {{ mediaOpen[s.id] === false ? '▸' : '▾' }} 参考素材预览（{{ shotMedia(s).length }}）
              </el-button>
              <div v-if="mediaOpen[s.id] !== false" class="dm-shot__media-list">
                <div v-for="(m, i) in shotMedia(s)" :key="i" class="dm-media-item" :title="`${m.source}：${m.name}`">
                  <img v-if="m.kind === 'image'" :src="m.url" :alt="m.name" @click="openMediaPreview(m)" />
                  <audio v-else-if="m.kind === 'audio'" :src="m.url" controls preload="none" />
                  <video v-else :src="m.url" controls preload="metadata" />
                  <div class="dm-media-item__cap"><span>{{ m.source }}</span> {{ m.name }}</div>
                </div>
              </div>
            </div>
          </div>

          <div class="dm-shot__col">
            <div class="dm-shot__tabs">
              <el-radio-group v-model="promptMode[s.id]" size="small">
                <el-radio-button value="h3">结构化 H3 提示词</el-radio-button>
                <el-radio-button value="raw">原文提示词</el-radio-button>
              </el-radio-group>
              <div style="flex:1"></div>
              <el-button size="small" link @click="openHistory(s, 'prompt')">提示词历史 ({{ s.prompt_history?.length || 0 }})</el-button>
              <el-button size="small" link @click="openHistory(s, 'setup')">设定历史 ({{ s.setup_history?.length || 0 }})</el-button>
            </div>
            <template v-if="promptMode[s.id] === 'h3'">
              <div v-for="f in h3Fields" :key="f.key" class="dm-h3-field">
                <div class="dm-label">{{ f.label }}</div>
                <el-input v-model="s.prompt[f.key]" type="textarea" :rows="2" :placeholder="f.ph" @blur="save(s)" />
              </div>
              <el-button size="small" link @click="syncH3(s)">汇总到原文提示词</el-button>
            </template>
            <template v-else>
              <el-input v-model="s.prompt.prompt" type="textarea" :rows="9" placeholder="≤7000 字" @blur="save(s)" />
              <el-input v-model="s.prompt.negative_prompt" size="small" placeholder="negative prompt" style="margin-top:6px" @blur="save(s)" />
            </template>

            <div class="dm-shot__media">
              <div class="dm-shot__video">
                <template v-if="s.video_url">
                  <video :src="s.video_url" controls preload="metadata" />
                  <div class="dm-shot__video-actions">
                    <el-button size="small" link :loading="frameBusy[s.id + ':first']" @click="extractFrame(s, 'first')">抽取成片首帧</el-button>
                    <el-button size="small" link :loading="frameBusy[s.id + ':last']" @click="extractFrame(s, 'last')">抽取成片尾帧</el-button>
                    <el-button size="small" link type="danger" @click="clearVideo(s)">清空成片</el-button>
                  </div>
                </template>
                <div v-else class="dm-muted" style="font-size:12px">尚未生成视频</div>
              </div>
              <div class="dm-shot__frames">
                <div class="dm-frame-card" @click="previewFrame(s, 'first')">
                  <div class="dm-frame-card__cap">首帧 · {{ firstFrameCaption(s) }}</div>
                  <img v-if="firstFrameUrl(s)" :src="firstFrameUrl(s)" alt="首帧" />
                  <div v-else class="dm-frame-card__empty">暂无首帧</div>
                </div>
                <div class="dm-frame-card" @click="previewFrame(s, 'last')">
                  <div class="dm-frame-card__cap">尾帧 · {{ ownTailUrl(s) ? '本镜成片尾帧' : '参考尾帧' }}</div>
                  <img v-if="tailFrameUrl(s)" :src="tailFrameUrl(s)" alt="尾帧" />
                  <div v-else class="dm-frame-card__empty">暂无尾帧</div>
                </div>
              </div>
              <div class="dm-shot__refs">
                <span class="dm-muted">首帧参考</span>
                <el-input v-model="s.start_image" size="small"
                  :placeholder="s.setup?.linkPrev ? '留空即可；上一镜无成片时回退到此首帧 / 场景图' : 'URL / 媒体库路径（可留空，回退场景参考图）'" @blur="save(s)" />
                <span class="dm-muted">尾帧参考</span>
                <el-input v-model="s.end_image" size="small" placeholder="URL / 媒体库路径（可选，仅支持尾帧参数的工作流生效）" @blur="save(s)" />
              </div>
              <div v-if="continuityText(s)" class="dm-shot__continuity dm-muted">{{ continuityText(s) }}</div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <el-dialog v-model="histVisible" :title="`${histKind === 'prompt' ? '提示词' : '分镜设定'}历史`" width="640px">
      <div v-for="h in histRows" :key="h.id" class="dm-hist-row">
        <span class="dm-muted">{{ fmt(h.created_at) }}</span>
        <el-button size="small" link type="primary" @click="restoreHist(h)">替换为此版本</el-button>
        <pre>{{ JSON.stringify(h.payload).slice(0, 200) }}</pre>
      </div>
      <div v-if="!histRows.length" class="dm-muted">暂无历史版本</div>
    </el-dialog>

    <el-dialog v-model="mediaPreviewOpen" :title="mediaPreviewItem?.name || '素材预览'" width="760px" append-to-body>
      <div style="text-align:center">
        <img v-if="mediaPreviewItem?.kind === 'image'" :src="mediaPreviewItem.url" style="max-width:100%;max-height:70vh" alt="" />
        <video v-else-if="mediaPreviewItem?.kind === 'video'" :src="mediaPreviewItem.url" controls style="max-width:100%;max-height:70vh" />
        <audio v-else-if="mediaPreviewItem?.kind === 'audio'" :src="mediaPreviewItem.url" controls style="width:100%" />
      </div>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, watch, inject } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { useStudio } from '../store/studio';
import { startProgress, updateProgress, finishProgress } from '../common/progress';
import { runBatch } from '../common/batchClient';
import { api } from '../api/client';
import EpisodeNav from '../components/EpisodeNav.vue';
import StageCompleteMark from '../components/StageCompleteMark.vue';

const store = useStudio();
const stageCtx = inject('directorStage', {});
const project = computed(() => store.studio?.project || null);
const episodes = computed(() => store.studio?.episodes || []);
const assets = computed(() => store.studio?.assets || []);
const currentStage = computed(() => (project.value?.stages || []).find(s => s.key === 'board') || null);
const episodeId = ref(store.episodeId || episodes.value[0]?.id || '');
const shots = ref([]);
const checked = ref([]);
const promptMode = ref({});
const mediaOpen = ref({});
const mediaPreviewOpen = ref(false);
const mediaPreviewItem = ref(null);
const genBusy = ref(false);
const promptBatchBusy = ref(false);
const frameBusy = ref({});
const histVisible = ref(false);
const histKind = ref('prompt');
const histShot = ref(null);
const histRows = ref([]);

const modes = [
  { key: 't2v', label: '文生视频' },
  { key: 'i2v', label: '图生视频' },
  { key: 'fl2v', label: '首尾帧' },
  { key: 'r2v', label: '参考生视频' },
];
const sizes = ['远景', '全景', '中景', '近景', '特写', '大特写'];
const cameras = ['Static Shot', 'Pan', 'Tilt', 'Dolly In', 'Dolly Out', 'Tracking', 'Handheld', 'Crane'];
const h3Fields = [
  { key: 'subject_definitions', label: '① 主体定义', ph: '人物、外貌、服装、场景、关键道具' },
  { key: 'retention_analysis', label: '② 保留分析', ph: '必须保持不变的身份与空间要素' },
  { key: 'detailed_description', label: '③ 详细描述', ph: '逐秒动作、镜头、光影、氛围' },
  { key: 'overall_soundscape', label: '④ 整体声景', ph: '环境音、对白、音效' },
  { key: 'non_diegetic_music', label: '⑤ 非叙事配乐', ph: '配乐风格与情绪' },
  { key: 'body', label: '⑥ 综合描述', ph: '可直接送模型的完整提示词' },
];

const assetsByType = (t) => assets.value.filter(a => a.type === t);
const assetById = (id) => assets.value.find(a => a.id === id);
const assetThumb = (a) => {
  const p = a?.image_path || '';
  return p ? (/^https?:\/\/|^\//.test(p) ? p : '/api/media/' + p.replace(/^\/?(api\/media\/|media\/)/, '')) : '';
};

function mediaUrl(p) {
  const raw = String(p || '').trim();
  if (!raw) return '';
  if (/^(https?:|data:|blob:)/i.test(raw)) return raw;
  if (/^\/api\/media\//.test(raw)) return raw;
  if (/^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith('/')) {
    return '/api/media/file?path=' + encodeURIComponent(raw) + (project.value?.id ? '&project_id=' + encodeURIComponent(project.value.id) : '');
  }
  return '/api/media/' + raw.replace(/^\/?media\//, '');
}

const reasonLabel = (r) => ({
  no_previous_shot: '已是首镜', previous_video_missing: '上一镜尚无成片', extract_failed: '上一镜尾帧抽取失败',
}[r] || r || '待生成');

function linkState(s) {
  if (!s.setup?.linkPrev) return { type: 'info', label: '' };
  const c = s.extra?.continuity;
  if (!c || !c.enabled) return { type: 'info', label: '待生成时衔接' };
  if (c.status === 'linked') return { type: 'success', label: `已衔接镜 ${c.prev_shot_number || ''} 尾帧` };
  if (c.status === 'fallback_manual') return { type: 'warning', label: '已回退手动首帧：' + reasonLabel(c.reason) };
  return { type: 'info', label: '待生成时衔接' };
}

function firstFrameCaption(s) {
  const c = s.extra?.continuity;
  if (s.setup?.linkPrev) {
    if (c?.enabled && c.status === 'linked') return `自动衔接镜 ${c.prev_shot_number || ''} 尾帧`;
    return '生成时自动取上一镜尾帧';
  }
  return '手动 / 参考';
}

// 判断 extra 中自动抽取的尾帧是否仍归属于当前成片，避免清空或替换成片后展示旧尾帧。
function tailIsFresh(s) {
  const e = s.extra || {};
  return Boolean(e.tail_frame && (!e.tail_frame_video || e.tail_frame_video === (e.video_path || '')));
}
function ownTailUrl(s) { return tailIsFresh(s) ? mediaUrl(s.extra.tail_frame) : ''; }

function firstFrameUrl(s) {
  const c = s.extra?.continuity;
  if (s.setup?.linkPrev && c?.enabled && c.status === 'linked' && c.first_frame_path) return mediaUrl(c.first_frame_path);
  if (s.extra?.head_frame) return mediaUrl(s.extra.head_frame);
  return mediaUrl(s.start_image || '');
}
function tailFrameUrl(s) {
  const own = ownTailUrl(s);
  if (own) return own;
  return mediaUrl(s.end_image || '');
}

function frameApplyText(fi) {
  if (!fi) return '';
  const parts = [];
  if (fi.firstRequested) parts.push(fi.firstApplied ? '首帧已注入' : '首帧未注入');
  if (fi.lastRequested) parts.push(fi.lastApplied ? '尾帧已注入' : '尾帧未注入');
  if (fi.skipped?.length) parts.push('跳过：' + fi.skipped.join('、'));
  return parts.join('，');
}

function continuityText(s) {
  if (!s.setup?.linkPrev) return '';
  const c = s.extra?.continuity;
  if (!c || !c.enabled) return '已开启衔接：下次生成本镜时会自动抽取上一镜成片的最后一帧作为首帧。';
  if (c.status === 'linked') {
    const fi = frameApplyText(c.frame_input);
    return `已用第 ${c.prev_shot_number || '?'} 镜的成片尾帧作为本镜首帧${fi ? '；首尾帧参数：' + fi : ''}。`;
  }
  if (c.status === 'fallback_manual') {
    return `上次生成未能取到上一镜尾帧（${reasonLabel(c.reason)}），已回退到本镜手动首帧 / 场景参考图。`;
  }
  return '';
}

function previewFrame(s, which) {
  const url = which === 'first' ? firstFrameUrl(s) : tailFrameUrl(s);
  if (!url) { ElMessage.info(which === 'first' ? '该镜头暂无首帧可预览' : '该镜头暂无尾帧可预览'); return; }
  mediaPreviewItem.value = { kind: 'image', name: `镜 ${s.number} · ${which === 'first' ? firstFrameCaption(s) : (ownTailUrl(s) ? '成片尾帧' : '参考尾帧')}`, url };
  mediaPreviewOpen.value = true;
}

async function extractFrame(s, which) {
  const key = s.id + ':' + which;
  if (frameBusy.value[key]) return;
  frameBusy.value = { ...frameBusy.value, [key]: true };
  try {
    const r = await api.post(`/api/shots/${s.id}/extract-frame`, { which });
    s.extra = r.extra || { ...(s.extra || {}) };
    ElMessage.success(which === 'first' ? '已更新成片首帧' : '已更新成片尾帧');
  } catch (e) {
    ElMessage.error('抽取画面帧失败：' + (e.response?.data?.error || e.message));
  } finally {
    frameBusy.value = { ...frameBusy.value, [key]: false };
  }
}
function boundAssets(s) {
  const ids = [s.scene_asset_id, ...(s.character_ids || []), ...(s.prop_ids || []), ...(s.extra?.audio_ids || [])];
  return [...new Set(ids.filter(Boolean))].map(assetById).filter(Boolean);
}
function shotMedia(s) {
  const out = [];
  const seen = new Set();
  const add = (kind, name, url, assetId, source) => {
    if (!url) return;
    const key = kind + '|' + url;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ kind, name: name || String(url).split('/').pop() || kind, url, assetId, source });
  };
  for (const a of boundAssets(s)) {
    const kind = a.type === 'audio' ? 'audio' : a.type === 'video' ? 'video' : 'image';
    add(kind, a.name, a.media_url || a.voice_url || assetThumb(a), a.id, '绑定资产');
  }
  for (const m of (s.reference_media || [])) add(m.kind, m.name, m.url, m.assetId, m.source || '参考素材');
  return out;
}
function toggleMedia(id) { mediaOpen.value[id] = mediaOpen.value[id] === false; }
function openMediaPreview(m) { mediaPreviewItem.value = m; mediaPreviewOpen.value = true; }
function missingVoices(s) {
  const names = s.voiceNames || s.voice_names || s.setup?.voiceNames || s.extra?.voiceNames || [];
  const allAudio = assetsByType('audio');
  return names.filter(n => !allAudio.some(a => a.name.includes(String(n)) || String(n).includes(a.name.replace(/的音色$/, ''))));
}
const allSelected = computed({
  get: () => shots.value.length > 0 && checked.value.length === shots.value.length,
  set: () => {},
});
const fmt = (t) => t ? new Date(t).toLocaleString('zh-CN', { hour12: false }) : '—';

function toggleAll(v) { checked.value = v ? shots.value.map(s => s.id) : []; }
function toggleCheck(id, v) {
  checked.value = v ? [...new Set([...checked.value, id])] : checked.value.filter(x => x !== id);
}

async function load() {
  if (!episodeId.value && episodes.value.length) episodeId.value = episodes.value[0].id;
  if (!project.value || !episodeId.value) { shots.value = []; return; }
  store.activeEpisodeId = episodeId.value;
  const rows = await api.get(`/api/projects/${project.value.id}/shots`, { episode_id: episodeId.value });
  for (const s of rows) {
    if (!promptMode.value[s.id]) promptMode.value[s.id] = s.prompt?.h3 ? 'h3' : 'raw';
    s.prompt = Object.assign({ prompt: '', negative_prompt: '', h3: '', frame_prompt: '' }, s.prompt || {});
    if (typeof s.prompt.h3 === 'string' && s.prompt.h3.trim().startsWith('{')) {
      try { s.prompt.h3 = JSON.parse(s.prompt.h3); } catch {}
    }
    if (typeof s.prompt.h3 !== 'object' || !s.prompt.h3) s.prompt.h3 = {};
    if (!s.prompt.prompt) s.prompt.prompt = s.visual || '';
  }
  shots.value = rows;
  checked.value = checked.value.filter(id => rows.some(s => s.id === id));
}

async function save(s) {
  try {
    const body = {
      episode_id: s.episode_id, scene_id: s.scene_id, number: s.number,
      duration_sec: s.duration_sec, mode: s.mode, visual: s.visual,
      dialogue: s.dialogue, transition: s.transition,
      prompt: s.prompt.prompt, negative_prompt: s.prompt.negative_prompt,
      h3: typeof s.prompt.h3 === 'string' ? s.prompt.h3 : JSON.stringify(s.prompt.h3 || {}),
      frame_prompt: s.prompt.frame_prompt,
      prompt_status: s.prompt.prompt ? 'ready' : 'empty',
      selected: s.selected, character_ids: s.character_ids,
      scene_asset_id: s.scene_asset_id, prop_ids: s.prop_ids,
      start_image: s.start_image, end_image: s.end_image,
      extra: s.extra, setup: s.setup,
    };
    const saved = await api.put(`/api/shots/${s.id}`, body);
    Object.assign(s, { setup: saved.setup, prompt: saved.prompt, prompt_history: saved.prompt_history, setup_history: saved.setup_history });
    await store.openProject(project.value.id);
  } catch (e) { ElMessage.error('保存分镜失败：' + e.message); }
}

function syncH3(s) {
  const h = s.prompt.h3 || {};
  s.prompt.prompt = ['integrated_multimodal_description:', h.body || '', '', 'overall_soundscape:', h.overall_soundscape || '', '', 'non_diegetic_music:', h.non_diegetic_music || ''].join('\n');
  save(s);
}

async function addShot() {
  const created = await api.post('/api/shots', {
    episode_id: episodeId.value,
    number: shots.value.length + 1,
    duration_sec: 5, mode: 't2v', visual: '', setup: { title: `镜头 ${shots.value.length + 1}`, beats: [], size: '中景', camera: 'Static Shot', linkPrev: false },
  });
  await load();
  await store.openProject(project.value.id);
  ElMessage.success('已加一镜');
}

async function removeShot(s) {
  await api.del(`/api/shots/${s.id}`);
  checked.value = checked.value.filter(x => x !== s.id);
  await load(); await store.openProject(project.value.id);
}

async function deleteChecked() {
  await ElMessageBox.confirm(`删除勾选的 ${checked.value.length} 个分镜？`, '确认', { type: 'warning' });
  for (const id of checked.value) await api.del(`/api/shots/${id}`);
  checked.value = [];
  await load(); await store.openProject(project.value.id);
}

async function clearEpisode() {
  await ElMessageBox.confirm('删除该集所有分镜？', '确认', { type: 'warning' });
  for (const s of shots.value) await api.del(`/api/shots/${s.id}`);
  checked.value = [];
  await load(); await store.openProject(project.value.id);
}

async function mergeChecked() {
  await ElMessageBox.confirm(`合并勾选的 ${checked.value.length} 个分镜？将保留第一镜的编号与设定。`, '确认', { type: 'warning' });
  await api.post('/api/shots/merge', { ids: checked.value });
  checked.value = [];
  await load(); await store.openProject(project.value.id);
  ElMessage.success('已合并分镜');
}

async function enqueue(ids) {
  genBusy.value = true;
  try {
    await runBatch({ kind: 'shot_video', project_id: project.value.id, episode_id: episodeId.value, shot_ids: ids }, (b) => {
      const ok = b.items.filter(x => x.status === 'completed').length;
      ElMessage[b.status === 'cancelled' || b.failed ? 'warning' : 'success'](
        b.status === 'cancelled' ? `镜头视频已取消，已完成 ${ok}/${b.total} 项`
          : `镜头视频完成：${ok}/${b.total} 成功${b.failed ? `，${b.failed} 失败` : ''}`);
    });
  } catch (e) { ElMessage.error(e.response?.data?.error || e.message); }
  finally { genBusy.value = false; }
}
const generateOne = (s) => enqueue([s.id]);
const batchGenerate = () => enqueue(checked.value.length ? checked.value : shots.value.map(s => s.id));

async function generatePrompts(ids) {
  if (!ids.length || promptBatchBusy.value) return;
  promptBatchBusy.value = true;
  try {
    await runBatch({
      kind: 'shot_prompt', project_id: project.value.id, episode_id: episodeId.value, shot_ids: ids,
      skill_key: 'drama-05-shot-h3', sessionId: store.selectedSession?.id || '',
      instruction: `为选中的 ${ids.length} 个分镜生成 H3 视频生成提示词，结合各自画面设定、绑定参考资产与剧本，必须在提示词声音段落逐字保留每个分镜的对白/旁白原文与对应音色，不要修改分镜设定。`,
      llmOverride: store.agentLlm?.provider ? { provider: store.agentLlm.provider, model: store.agentLlm.model || '' } : {},
    }, async (b) => {
      await load();
      await store.openProject(project.value.id);
      checked.value = [];
      const ok = b.items.filter(x => x.status === 'completed').length;
      ElMessage[b.status === 'cancelled' || b.failed ? 'warning' : 'success'](
        b.status === 'cancelled' ? `分镜提示词已取消，已完成 ${ok}/${b.total} 项`
          : `分镜提示词完成：${ok}/${b.total} 成功${b.failed ? `，${b.failed} 失败` : ''}`);
    });
  } catch (e) { ElMessage.error(e.response?.data?.error || e.message || '生成分镜提示词失败'); }
  finally { promptBatchBusy.value = false; }
}
const generateShotPrompt = (s) => generatePrompts([s.id]);
const batchGeneratePrompts = () => generatePrompts([...checked.value]);

async function exportPack() {
  if (!project.value) return;
  try {
    const item = await api.post(`/api/projects/${project.value.id}/packs/export`, { episode_id: episodeId.value });
    ElMessage.success(`已导出导演包 ${item.name}（${item.summary}），可在「导演包」页查看`);
  } catch (e) { ElMessage.error(e.response?.data?.error || e.message); }
}

function openAgent(ctx = {}) {
  stageCtx.openAgent?.({
    phraseSet: 'board',
    episodeId: episodeId.value,
    opScope: 'all',
    taskType: 'board',
    ...ctx,
  });
}
function openShotAgent(s) {
  openAgent({ phraseSet: 'shot', shotId: s.id, opScope: 'single', taskType: 'board_revise' });
}
async function onAgentApplied() {
  await load();
  if (project.value) await store.openProject(project.value.id);
}

async function confirmStage() {
  await api.setStageStatus(project.value.id, { stage: 'board', status: 'confirmed' });
  await store.openProject(project.value.id);
  ElMessage.success('分镜阶段已确认，进入导演包');
}
async function unconfirmStage() {
  await api.setStageStatus(project.value.id, { stage: 'board', status: 'draft' });
  await store.openProject(project.value.id);
}
function clearVideo(s) {
  s.extra = {
    ...(s.extra || {}), video_path: '', tail_frame: '', head_frame: '', tail_frame_video: '',
  };
  s.video_url = '';
  save(s);
}

function openHistory(s, kind) {
  histShot.value = s; histKind.value = kind;
  histRows.value = kind === 'prompt' ? (s.prompt_history || []) : (s.setup_history || []);
  histVisible.value = true;
}
async function restoreHist(h) {
  await api.post(`/api/shots/${histShot.value.id}/history/${histKind.value}/${h.id}/restore`, {});
  histVisible.value = false;
  await load();
  ElMessage.success('已替换为此版本');
}

watch(episodes, (list) => { if (!episodeId.value && list.length) episodeId.value = list[0].id; }, { immediate: true });
watch(() => [store.studio?.project?.updated_at, store.studio?.shots], () => load());
watch(episodeId, () => load());
onMounted(load);
</script>

<style scoped>
.dm-stage { display: flex; flex-direction: column; gap: 12px; padding: 18px 22px; overflow-y: auto; }
.dm-stage__head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
.dm-stage__head h2 { margin: 0 0 4px; font-size: 20px; }
.dm-stage__head p { margin: 0; font-size: 12px; }
.dm-stage__actions { display: flex; gap: 8px; flex-wrap: wrap; }
.dm-board-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 8px 12px; border: 1px solid var(--dm-border, #2b2b2b); border-radius: 8px; }
.dm-board-tip { font-size: 12px; line-height: 1.6; padding: 0 2px; }
.dm-empty { padding: 40px; text-align: center; color: var(--dm-muted, #888); }
.dm-shot { border: 1px solid var(--dm-border, #2b2b2b); border-radius: 8px; background: var(--dm-card, #1b1b1b); margin-bottom: 12px; }
.dm-shot.is-checked { border-color: rgba(232,201,138,.6); }
.dm-shot__head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-bottom: 1px solid var(--dm-border, #2b2b2b); flex-wrap: wrap; }
.dm-shot__num { font-weight: 700; color: var(--dm-menu, #e8c98a); min-width: 44px; }
.dm-shot__grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; padding: 12px; }
.dm-shot__col { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.dm-shot__meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.dm-shot__tabs { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.dm-label { font-size: 11px; color: var(--dm-muted, #999); }
.dm-h3-field { display: flex; flex-direction: column; gap: 2px; }
.dm-shot__media { margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--dm-border, #2b2b2b); }
.dm-shot__video { display: flex; align-items: center; gap: 10px; }
.dm-shot__video video { max-width: 260px; max-height: 150px; border-radius: 6px; background: #000; }
.dm-shot__video-actions { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; }
.dm-shot__frames { display: flex; gap: 8px; margin-top: 8px; }
.dm-frame-card { width: 156px; border: 1px solid var(--dm-border, #2b2b2b); border-radius: 6px; overflow: hidden; background: #111; cursor: zoom-in; }
.dm-frame-card__cap { font-size: 11px; color: var(--dm-muted, #aaa); padding: 3px 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dm-frame-card img { display: block; width: 100%; height: 86px; object-fit: cover; }
.dm-frame-card__empty { height: 86px; display: flex; align-items: center; justify-content: center; font-size: 12px; color: var(--dm-muted, #888); }
.dm-shot__continuity { font-size: 12px; line-height: 1.5; margin-top: 4px; }
.dm-shot__refs { display: flex; align-items: center; gap: 6px; margin-top: 6px; flex-wrap: wrap; }
.dm-shot__assets { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 4px; }
.dm-asset-chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px; border: 1px solid var(--dm-border, #333); border-radius: 12px; font-size: 11px; }
.dm-asset-chip img { width: 20px; height: 20px; object-fit: cover; border-radius: 50%; }
.dm-asset-chip__icon { color: var(--dm-accent, #e8b26a); font-size: 12px; }
.dm-warn-chip { padding: 2px 6px; border: 1px solid #a87030; color: #e8b26a; border-radius: 12px; font-size: 11px; }
.dm-shot__media { margin-top: 6px; }
.dm-shot__media-list { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 4px; }
.dm-media-item { width: 148px; padding: 5px; border: 1px solid var(--dm-border, #333); border-radius: 8px; background: rgba(255,255,255,.03); }
.dm-media-item img, .dm-media-item video { display: block; width: 100%; height: 84px; object-fit: cover; border-radius: 4px; cursor: zoom-in; background: #111; }
.dm-media-item audio { display: block; width: 100%; height: 34px; margin: 14px 0; }
.dm-media-item__cap { font-size: 11px; color: var(--dm-muted, #aaa); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 4px; }
.dm-media-item__cap span { color: var(--dm-accent, #e8b26a); margin-right: 4px; }
.dm-hist-row { padding: 8px 0; border-bottom: 1px solid var(--dm-border, #2b2b2b); display: flex; align-items: center; gap: 10px; }
.dm-hist-row pre { flex: 1; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin: 0; color: var(--dm-muted, #999); }
@media (max-width: 1000px) { .dm-shot__grid { grid-template-columns: 1fr; } }
</style>
