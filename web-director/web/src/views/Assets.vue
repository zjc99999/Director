<template>
  <div v-loading="loading" element-loading-text="正在读取资产…" class="dm-as-shell dm-stage-fill">
    <header class="dm-as-head">
      <div>
        <h2>资产</h2>
        <p class="dm-muted">角色定妆、场景空景、关键道具、站位调度与参考图 · 自动保存 · Agent 可智能补全</p>
      </div>
      <div class="dm-as-head__actions">
        <el-alert v-if="locked" type="warning" :closable="false" show-icon class="dm-as-lock"
          title="当前阶段已完成，只可阅读。要修改，请先取消「已完成」。" />
        <template v-else>
          <el-button size="small" class="dm-agent-entry" @click="openAgent()">💡 智能 Agent</el-button>
          <el-button v-if="activeSkill" size="small" @click="smartFill" :loading="filling">✨ 智能补全缺失{{ noun }}</el-button>
          <el-button v-if="promptSkill" size="small" plain :loading="batchingPrompts"
            :disabled="batchBusy || locked"
            @click="batchGeneratePrompts">批量生成{{ tab === 'audio' ? '音色' : noun }}提示词</el-button>
          <el-button v-if="tab === 'audio'" size="small" type="primary" plain :loading="batchingAudio"
            :disabled="batchBusy || !listed.length" @click="batchGenerateAudio">批量生成音频</el-button>
          <el-button v-if="tab === 'audio'" size="small" type="primary" :disabled="batchBusy"
            @click="openAudioGen()">🎵 生成音频</el-button>
        </template>
      </div>
    </header>

    <div class="dm-as-tabs">
      <button v-for="t in TYPES" :key="t.key" class="dm-as-tab" :class="{ 'is-on': tab === t.key }"
        @click="switchTab(t.key)">
        <span>{{ t.label }}</span><em>{{ countOf(t.key) }}</em>
      </button>
    </div>

    <div class="dm-as-toolbar">
      <el-input v-model="query" size="small" clearable :placeholder="`搜索${noun}名称、简介或提示词`"
        style="max-width:300px" />
      <span class="dm-as-hint">{{ hint }}</span>
      <el-checkbox v-if="listed.length" v-model="allSelected" size="small" @change="toggleSelectAll">全选本页</el-checkbox>
      <span v-if="selectedIds.length" class="dm-as-hint">已选 {{ selectedIds.length }} 项</span>
      <div style="flex:1"></div>
      <el-button v-if="!isMedia && !locked" size="small" type="primary" plain
        :disabled="batchBusy || !listed.length"
        :loading="batchingImages" @click="generateImagesBatch">批量生成参考图</el-button>
      <span v-if="imageBatchProgress" class="dm-as-hint">{{ imageBatchProgress }}</span>
      <el-button size="small" :disabled="locked || !listed.length" @click="setLock(true)">锁定全部</el-button>
      <el-button size="small" :disabled="locked || !listed.length" @click="setLock(false)">解锁全部</el-button>
      <el-button size="small" :disabled="locked" @click="pickFile">{{ uploadLabel }}</el-button>
      <el-button v-if="tab === 'character'" size="small" plain @click="voiceLibOpen = true">音频库</el-button>
      <el-button v-if="!isMedia" size="small" type="primary" plain :disabled="locked" @click="createAsset">新建{{ noun }}</el-button>
      <input ref="fileInput" type="file" :accept="acceptAttr" hidden @change="onFile" />
    </div>

    <div v-if="!listed.length" class="dm-card dm-as-empty">
      <el-empty :description="query ? `没有找到与「${query}」匹配的${noun}` : `还没有${noun} · ${emptyTip}`" />
    </div>

    <div v-else class="dm-as-grid">
      <article v-for="a in listed" :key="a.id" class="dm-as-card" :class="{ 'is-locked': a.locked, 'is-selected': selectedIds.includes(a.id) }">
        <div class="dm-as-card__media" @click="openDetail(a)">
          <el-checkbox v-if="!locked" class="dm-as-card__check" :model-value="selectedIds.includes(a.id)"
            @click.stop @change="toggleSelected(a.id)" />
          <img v-if="a.type !== 'audio' && previewUrl(a)" :src="previewUrl(a)" :alt="a.name" />
          <div v-else-if="a.type === 'audio'" class="dm-as-card__audio-ph" @click.stop>
            <el-icon :size="28"><Headset /></el-icon>
            <span>{{ voiceUrl(a) ? '音色 / 音频' : '待生成音频' }}</span>
            <audio v-if="voiceUrl(a)" :src="voiceUrl(a)" controls class="dm-as-card__audio" />
          </div>
          <div v-else class="dm-as-card__ph">
            <el-icon :size="30"><component :is="iconOf(a.type)" /></el-icon>
            <span>暂无设定图</span>
          </div>
          <span v-if="a.locked" class="dm-as-card__lock">🔒 已锁定</span>
        </div>
        <div class="dm-as-card__body">
          <div class="dm-as-card__name">
            <EditableText :model-value="a.name" :readonly="locked || !!a.locked" placeholder="未命名"
              @update:model-value="v => patch(a, { name: v })" />
            <el-tag v-if="a.locked" size="small" type="warning" effect="plain">定稿</el-tag>
          </div>
          <EditableText class="dm-as-card__desc" :model-value="a.description" :rows="2"
            :readonly="locked || !!a.locked" placeholder="双击填写简介"
            @update:model-value="v => patch(a, { description: v })" />
          <div v-if="a.type === 'character' && (a.attrs?.identityLock || a.identity_lock)" class="dm-as-card__identity">
            身份锁：{{ a.attrs?.identityLock || a.identity_lock }}
          </div>
          <div v-if="(a.type === 'character' || a.type === 'audio') && (a.attrs?.voiceNotes || a.extra?.voiceNotes)" class="dm-as-card__prompt"
            :title="a.attrs?.voiceNotes || a.extra?.voiceNotes">音色设计：{{ a.attrs?.voiceNotes || a.extra?.voiceNotes }}</div>
          <div v-if="(a.type === 'character' || a.type === 'audio') && (a.attrs?.voicePrompt || a.extra?.voicePrompt)" class="dm-as-card__prompt"
            :title="a.attrs?.voicePrompt || a.extra?.voicePrompt">朗读文本：{{ a.attrs?.voicePrompt || a.extra?.voicePrompt }}</div>
          <audio v-if="a.type === 'character' && voiceUrl(a)" :src="voiceUrl(a)" controls class="dm-as-card__audio" />
          <div v-if="a.type !== 'audio' && a.image_prompt" class="dm-as-card__prompt" :title="a.image_prompt">{{ a.image_prompt }}</div>
          <div class="dm-as-card__foot">
            <el-button v-if="activeSkill" size="small" link :disabled="locked"
              @click="openAgent({ assetId: a.id, opScope: 'single', phraseSet: tab })">智能 Agent</el-button>
            <el-button v-if="promptSkill" size="small" link :disabled="locked"
              @click="openPrompt(a)">生成提示词</el-button>
            <el-button v-if="a.type === 'character'" size="small" link :disabled="locked"
              @click="openVoiceLib(a)">音频库</el-button>
            <el-button v-if="a.type === 'character' || a.type === 'audio'" size="small" link :disabled="locked"
              @click="openAudioGen(a)">{{ a.type === 'character' ? '生成音色' : '生成音频' }}</el-button>
            <el-button v-if="!isMedia" size="small" link type="primary" :disabled="locked || !!a.locked"
              @click="generateImage(a)">生成参考图</el-button>
            <el-button size="small" link @click="openDetail(a)">详情 / 历史</el-button>
            <span style="flex:1"></span>
            <el-button size="small" link :disabled="locked" :title="a.locked ? '解锁后可批量出图覆盖定妆' : '锁定后视为定妆定稿，批量出图会跳过'"
              @click="patch(a, { locked: a.locked ? 0 : 1 })">{{ a.locked ? '解锁' : '锁定' }}</el-button>
            <el-button size="small" link :disabled="locked" @click="duplicate(a)">复制</el-button>
            <el-button size="small" link type="danger" :disabled="locked" @click="remove(a)">删除</el-button>
          </div>
        </div>
      </article>
    </div>

    <!-- 资产详情 / 历史 / 提示词 -->
    <el-drawer v-model="detailOpen" :title="detail?.name || '资产详情'" size="560px">
      <div v-if="detail" class="dm-as-detail">
        <img v-if="isImageType && previewUrl(detail)" :src="previewUrl(detail)" class="dm-as-detail__img" />
        <audio v-else-if="detail.type === 'audio' && previewUrl(detail)" :src="previewUrl(detail)" controls class="dm-as-detail__audio" />
        <video v-else-if="detail.type === 'video' && previewUrl(detail)" :src="previewUrl(detail)" controls class="dm-as-detail__img" />

        <el-form label-position="top" size="small">
          <el-form-item label="名称">
            <el-input v-model="detail.name" :disabled="locked || !!detail.locked" @blur="patch(detail, { name: detail.name })" />
          </el-form-item>
          <el-form-item label="简介">
            <el-input v-model="detail.description" type="textarea" :rows="2" :disabled="locked || !!detail.locked"
              @blur="patch(detail, { description: detail.description })" />
          </el-form-item>
          <el-form-item v-if="detail.type !== 'audio'" label="出图提示词（可粘贴完整设定，生成参考图时使用）">
            <el-input v-model="detail.image_prompt" type="textarea" :rows="6" :disabled="locked || !!detail.locked"
              @blur="patch(detail, { image_prompt: detail.image_prompt })" />
          </el-form-item>
          <el-form-item v-if="detail.type === 'character'" label="身份锁（跨镜头保持一致的辨识特征）">
            <el-input v-model="detail.attrs.identityLock" :disabled="locked || !!detail.locked"
              @blur="patch(detail, { attrs: { identityLock: detail.attrs.identityLock } })" />
          </el-form-item>
          <el-form-item v-if="detail.type === 'character' || detail.type === 'audio'" label="朗读文本 / 正向提示词（传给音频工作流的 text）">
            <el-input v-model="detail.attrs.voicePrompt" type="textarea" :rows="3" :disabled="locked || !!detail.locked"
              @blur="patch(detail, { attrs: { voicePrompt: detail.attrs.voicePrompt } })" />
          </el-form-item>
          <el-form-item v-if="detail.type === 'character' || detail.type === 'audio'" label="音色设计说明 / instruct（年龄、性别、语速、情绪与咬字）">
            <el-input v-model="detail.attrs.voiceNotes" type="textarea" :rows="2" :disabled="locked || !!detail.locked"
              @blur="patch(detail, { attrs: { voiceNotes: detail.attrs.voiceNotes } })" />
          </el-form-item>
          <el-form-item v-if="detail.type === 'character' || detail.type === 'audio'" label="音色克隆参考音频（media 下路径，留空则用 voicePath）">
            <el-input v-model="detail.attrs.ref_audio" :disabled="locked || !!detail.locked"
              placeholder="例如 generated/xxxx.flac 或 projects/.../assets/voices/xxx.flac"
              @blur="patch(detail, { attrs: { ref_audio: detail.attrs.ref_audio } })" />
          </el-form-item>
          <el-form-item v-if="detail.type === 'character' || detail.type === 'audio'" label="参考音频逐字稿 ref_text（音色克隆用，去掉舞台提示）">
            <el-input v-model="detail.attrs.ref_text" type="textarea" :rows="2" :disabled="locked || !!detail.locked"
              @blur="patch(detail, { attrs: { ref_text: detail.attrs.ref_text } })" />
          </el-form-item>
          <el-form-item v-if="detail.type !== 'audio'" label="负面提示词">
            <el-input v-model="detail.attrs.negativePrompt" type="textarea" :rows="2" :disabled="locked || !!detail.locked"
              @blur="patch(detail, { attrs: { negativePrompt: detail.attrs.negativePrompt } })" />
          </el-form-item>
          <el-form-item v-if="detail.type !== 'audio'" label="自定义属性 JSON（attrs）">
            <el-input v-model="attrsJson" type="textarea" :rows="8" :disabled="locked || !!detail.locked" />
          </el-form-item>
          <el-button v-if="detail.type !== 'audio' && !locked && !detail.locked" size="small" type="primary" plain @click="saveAttrsJson">保存属性 JSON</el-button>
          <el-button v-if="promptSkill && !locked" size="small" @click="openPrompt(detail)">生成{{ detail.type === 'audio' ? '音色' : '提示词' }}</el-button>
          <el-button v-if="detail.type === 'character' && !locked" size="small" plain @click="openVoiceLib(detail)">从音频库选用音色</el-button>
          <el-button v-if="(detail.type === 'character' || detail.type === 'audio') && !locked" size="small" type="primary" plain
            @click="openAudioGen(detail)">{{ detail.type === 'character' ? '生成音色' : '重新生成音频' }}</el-button>
          <el-button v-if="!isMediaType && !locked && !detail.locked" size="small" @click="generateImage(detail)">生成参考图</el-button>
        </el-form>

        <el-divider content-position="left">设定历史（{{ profileHistory.length }}）</el-divider>
        <div v-if="!profileHistory.length" class="dm-muted">暂无设定版本</div>
        <div v-for="h in profileHistory" :key="h.id" class="dm-as-hist">
          <div class="dm-as-hist__main">
            <span class="dm-muted">{{ fmt(h.created_at) }}</span>
            <div class="dm-as-hist__prompt">{{ h.payload?.summary || h.payload?.reason || '设定更新' }}</div>
          </div>
        </div>

        <template v-if="detail.type !== 'audio'">
          <el-divider content-position="left">出图历史（{{ history.length }}）</el-divider>
          <div v-if="!history.length" class="dm-muted">暂无历史版本</div>
          <div v-for="h in history" :key="h.id" class="dm-as-hist">
            <div class="dm-as-hist__main">
              <span class="dm-muted">{{ fmt(h.created_at) }}</span>
              <span v-if="h.payload?.provider" class="dm-muted">· {{ h.payload.provider }}</span>
              <div class="dm-as-hist__prompt">{{ h.payload?.prompt || h.payload?.image_prompt || '—' }}</div>
            </div>
            <el-button size="small" link type="primary" :disabled="locked || !!detail.locked"
              @click="restoreImage(h)">恢复此版</el-button>
          </div>
        </template>
      </div>
    </el-drawer>

    <AudioGenDialog v-model="audioGenOpen" :project-id="projectId" :asset-id="audioGenAsset?.id || ''"
      :character-id="audioGenAsset?.type === 'character' ? audioGenAsset.id : ''"
      :character-name="audioGenAsset?.type === 'character' ? audioGenAsset.name : ''"
      :initial-name="audioGenAsset?.type === 'audio' ? audioGenAsset.name : ''"
      :initial-prompt="audioGenAsset?.attrs?.voicePrompt || audioGenAsset?.extra?.voicePrompt || ''"
      :initial-instruct="audioGenAsset?.attrs?.voiceNotes || audioGenAsset?.extra?.voiceNotes || ''"
      :initial-ref-audio="audioGenAsset?.attrs?.ref_audio || audioGenAsset?.extra?.ref_audio || ''"
      :initial-ref-text="audioGenAsset?.attrs?.ref_text || audioGenAsset?.extra?.ref_text || ''"
      @done="onAudioDone" />
    <VoiceLibraryDialog v-model="voiceLibOpen" :assets="all" :target-character="voiceLibTarget"
      @done="onAudioDone" />

    <StageCompleteMark v-if="currentStage" :status="currentStage.status" :done="currentStage.done"
      next-label="分镜" @confirm="confirmStage" @unconfirm="unconfirmStage" />
  </div>
</template>

<script setup>
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Picture, Location, Box, Aim, VideoPlay, Headset, Files } from '@element-plus/icons-vue';
import { useStudio } from '../store/studio';
import { api } from '../api/client';
import EditableText from '../components/EditableText.vue';
import StageCompleteMark from '../components/StageCompleteMark.vue';
import AudioGenDialog from '../components/AudioGenDialog.vue';
import VoiceLibraryDialog from '../components/VoiceLibraryDialog.vue';
import { useBatchProgress, startProgress, updateProgress, finishProgress } from '../common/progress';
import { runBatch } from '../common/batchClient';

const TYPES = [
  { key: 'character', label: '角色', hint: '定妆 · 人设卡', skill: 'drama-02-character', noun: '角色', icon: Picture },
  { key: 'scene', label: '场景', hint: '空景 · 地标', skill: 'drama-03-scene', noun: '场景', icon: Location },
  { key: 'prop', label: '道具', hint: '关键道具', skill: 'drama-03-prop', noun: '道具', icon: Box },
  { key: 'standing', label: '站位', hint: '人物站位 · 调度图', skill: 'drama-03-standing', noun: '站位', icon: Aim },
  { key: 'video', label: '视频', hint: '本项目用到的视频（关联镜头首尾帧与视频生成）', skill: 'drama-05-shot-h3', noun: '视频', icon: VideoPlay },
  { key: 'audio', label: '音频', hint: '本项目用到的音频（角色音色 / TTS / 配乐）', skill: 'audio-voice-design', noun: '音频', icon: Headset },
  { key: 'reference', label: '参考图', hint: '本项目用到的参考图', skill: 'image-scene', noun: '参考图', icon: Files },
];
const MEDIA_TYPES = new Set(['video', 'audio']);
const PROMPT_SKILLS = {
  character: 'image-character-details-zh',
  scene: 'image-scene-master',
  prop: 'image-prop',
  standing: 'image-standing',
  audio: 'audio-voice-design',
  video: 'drama-05-shot-h3',
  reference: 'image-scene',
};

const store = useStudio();
const route = useRoute();
const stageCtx = inject('directorStage', {});
const projectId = computed(() => route.params.id);
const loading = ref(false);
const filling = ref(false);
const batchingPrompts = ref(false);
const batchingImages = ref(false);
const batchingAudio = ref(false);
const imageBatchProgress = ref('');
const batchState = useBatchProgress();
const batchBusy = computed(() => batchState.current?.status === 'running');
const selectedIds = ref([]);
const allSelected = ref(false);
const tab = ref('character');
const query = ref('');
const fileInput = ref(null);
const detailOpen = ref(false);
const detail = ref(null);
const history = ref([]);
const profileHistory = ref([]);
const attrsJson = ref('{}');
const audioGenOpen = ref(false);
const audioGenAsset = ref(null);
const voiceLibOpen = ref(false);
const voiceLibTarget = ref(null);

const current = computed(() => TYPES.find(t => t.key === tab.value) || TYPES[0]);
const activeTitle = computed(() => current.value.label);
const activeSkill = computed(() => current.value.skill);
const promptSkill = computed(() => PROMPT_SKILLS[tab.value] || '');
const noun = computed(() => current.value.noun);
const hint = computed(() => current.value.hint);
const isMedia = computed(() => MEDIA_TYPES.has(tab.value));
const isImageType = computed(() => !MEDIA_TYPES.has(detail.value?.type));
const uploadLabel = computed(() => tab.value === 'audio' ? '上传音频' : tab.value === 'video' ? '上传视频' : '上传图片');
const acceptAttr = computed(() => tab.value === 'audio' ? '.mp3,.wav,.flac,.m4a,.ogg'
  : tab.value === 'video' ? '.mp4,.mov,.webm' : '.png,.jpg,.jpeg,.webp,.gif');
const all = computed(() => store.studio?.assets || []);
const listed = computed(() => all.value.filter(a => a.type === tab.value).filter(a => {
  const q = query.value.trim().toLowerCase();
  return !q || [a.name, a.description, a.image_prompt, a.attrs?.voiceNotes, a.attrs?.voicePrompt,
    a.extra?.voiceNotes, a.extra?.voicePrompt].some(v => String(v || '').toLowerCase().includes(q));
}));
const currentStage = computed(() => (store.studio?.project?.stages || []).find(s => s.key === 'assets') || null);
const locked = computed(() => currentStage.value?.done || currentStage.value?.status === 'confirmed');

function countOf(k) { return all.value.filter(a => a.type === k).length; }
function iconOf(t) { return TYPES.find(x => x.key === t)?.icon || Picture; }
function fmt(ts) { return ts ? new Date(Number(ts)).toLocaleString('zh-CN', { hour12: false }) : ''; }
function previewUrl(a) { return a?.media_url || a?.voice_url || ''; }
function voiceUrl(a) {
  if (a?.type === 'audio') return a.media_url || a.voice_url || '';
  return (a?.attrs?.voicePath || a?.extra?.voicePath) ? (a.voice_url || a.media_url || '') : '';
}
function switchTab(k) { tab.value = k; query.value = ''; selectedIds.value = []; allSelected.value = false; }
function toggleSelected(id) {
  selectedIds.value = selectedIds.value.includes(id)
    ? selectedIds.value.filter(x => x !== id) : [...selectedIds.value, id];
  allSelected.value = listed.value.length > 0 && listed.value.every(a => selectedIds.value.includes(a.id));
}
function toggleSelectAll(checked) {
  selectedIds.value = checked ? listed.value.map(a => a.id) : [];
  allSelected.value = Boolean(checked);
}

async function reload() {
  loading.value = true;
  try { await store.openProject(projectId.value); }
  finally { loading.value = false; }
}
watch(() => route.params.id, () => { if (route.params.id) reload(); }, { immediate: true });

async function patch(a, changes) {
  try { await api.upsertAsset({ id: a.id, ...changes }); await reload(); }
  catch (e) { ElMessage.error(e.response?.data?.error || '保存失败'); }
}

async function createAsset() {
  try {
    const a = await api.upsertAsset({ project_id: projectId.value, type: tab.value, name: `新${noun.value}` });
    await reload();
    openDetail(a);
  } catch (e) { ElMessage.error(e.response?.data?.error || '创建失败'); }
}

async function setLock(flag) {
  const ids = listed.value.map(a => a.id);
  if (!ids.length) return;
  try {
    if (flag) await api.lockAssets(projectId.value, { ids });
    else await api.unlockAssets(projectId.value, { ids });
    await reload();
  } catch (e) { ElMessage.error(e.response?.data?.error || '锁定失败'); }
}

async function duplicate(a) {
  try { await api.duplicateAsset(a.id); await reload(); ElMessage.success('已复制'); }
  catch (e) { ElMessage.error(e.response?.data?.error || '复制失败'); }
}

async function remove(a) {
  try {
    await ElMessageBox.confirm(`确定删除「${a.name}」？删除后不能恢复。`, '删除资产', { type: 'warning' });
    await api.deleteAsset(a.id);
    await reload();
  } catch (e) { if (e !== 'cancel') ElMessage.error('删除失败'); }
}

async function generateImage(a) {
  try {
    const r = await api.generateAssetImage(a.id, { size: 'landscape' });
    await reload();
    ElMessage.success(r?.url ? '参考图已生成' : '已提交出图');
  } catch (e) { ElMessage.error(e.response?.data?.error || '生成参考图失败'); }
}

let imagePollTimer = null;
onBeforeUnmount(() => { if (imagePollTimer) clearTimeout(imagePollTimer); });

async function generateImagesBatch() {
  if (locked.value || batchBusy.value) return;
  const ids = selectedIds.value.length ? [...selectedIds.value] : listed.value.map(a => a.id);
  if (!ids.length) { ElMessage.warning(`当前没有${noun.value}可生成参考图`); return; }
  batchingImages.value = true;
  try {
    await runBatch({ kind: 'asset_image', project_id: projectId.value, type: tab.value, assetIds: ids }, async (b) => {
      await reload();
      selectedIds.value = []; allSelected.value = false;
      const ok = b.items.filter(x => x.status === 'completed').length;
      ElMessage[b.status === 'cancelled' || b.failed ? 'warning' : 'success'](
        b.status === 'cancelled' ? `批量出图已取消，已完成 ${ok}/${b.total} 项`
          : `批量出图完成：${ok}/${b.total} 成功${b.failed ? `，${b.failed} 失败` : ''}`);
    });
  } catch (e) {
    ElMessage.error(e.response?.data?.error || '批量出图失败');
  } finally { batchingImages.value = false; imageBatchProgress.value = ''; }
}

function openAudioGen(a) {
  if (locked.value) return;
  // 角色卡「生成音色」既更新角色音色，也要在音频页生成对应音频资产；
  // AudioGenDialog 用 characterId 提交，queue.js 会同步创建 type:'audio' 资产并回绑角色。
  audioGenAsset.value = a || null;
  audioGenOpen.value = true;
}

function openVoiceLib(a) {
  voiceLibTarget.value = a || null;
  voiceLibOpen.value = true;
}

async function onAudioDone() { await reload(); }

function openPrompt(a) {
  openAgent({
    assetId: a?.id || undefined,
    opScope: a ? 'single' : 'all',
    skillKey: promptSkill.value,
    promptSkillId: promptSkill.value,
  });
}

async function batchGeneratePrompts() {
  if (!promptSkill.value || locked.value || batchBusy.value) return;
  const ids = selectedIds.value.length ? [...selectedIds.value] : listed.value.map(a => a.id);
  if (!ids.length) { ElMessage.warning(`当前没有${noun.value}可生成提示词`); return; }
  batchingPrompts.value = true;
  try {
    await runBatch({
      kind: 'asset_prompt', project_id: projectId.value, assetKind: tab.value, assetIds: ids,
      skill_key: promptSkill.value, sessionId: store.selectedSession?.id || '',
      instruction: `为${ids.length}个${noun.value}批量生成提示词，结合选题、大纲与风格锁，逐项写入对应资产。`,
      llmOverride: store.agentLlm?.provider ? { provider: store.agentLlm.provider, model: store.agentLlm.model || '' } : {},
    }, async (b) => {
      await reload();
      selectedIds.value = []; allSelected.value = false;
      const ok = b.items.filter(x => x.status === 'completed').length;
      ElMessage[b.status === 'cancelled' || b.failed ? 'warning' : 'success'](
        b.status === 'cancelled' ? `批量提示词已取消，已完成 ${ok}/${b.total} 项`
          : `已逐项写入 ${ok}/${b.total} 个${noun.value}提示词${b.failed ? `，${b.failed} 失败` : ''}`);
    });
  } catch (e) { ElMessage.error(e.response?.data?.error || '批量生成提示词失败'); }
  finally { batchingPrompts.value = false; }
}

async function batchGenerateAudio() {
  if (locked.value || batchBusy.value) return;
  const ids = selectedIds.value.length ? [...selectedIds.value] : listed.value.map(a => a.id);
  if (!ids.length) { ElMessage.warning('当前没有音频可生成'); return; }
  const choices = await api.listAudioChoices().catch(() => null);
  if (!choices?.choices?.length) {
    ElMessage.warning('请先在「系统设置 → 音频服务」配置 ComfyUI 音频工作流');
    return;
  }
  batchingAudio.value = true;
  try {
    await runBatch({
      kind: 'asset_audio', project_id: projectId.value, type: 'audio', assetIds: ids,
      audioProviderId: choices.defaultId || choices.choices[0].id,
    }, async (b) => {
      await reload();
      selectedIds.value = []; allSelected.value = false;
      const ok = b.items.filter(x => x.status === 'completed').length;
      ElMessage[b.status === 'cancelled' || b.failed ? 'warning' : 'success'](
        b.status === 'cancelled' ? `批量生成音频已取消，已完成 ${ok}/${b.total} 项`
          : `批量生成音频完成：${ok}/${b.total} 成功${b.failed ? `，${b.failed} 失败` : ''}`);
    });
  } catch (e) { ElMessage.error(e.response?.data?.error || '批量生成音频失败'); }
  finally { batchingAudio.value = false; }
}

async function smartFill() {
  filling.value = true;
  try {
    const r = await api.generateAgent({
      project_id: projectId.value, skill_key: activeSkill.value,
      instruction: `只补还没有的${noun.value}，同名资产保持不动。请按项目已有设定补全缺失项。`,
      stage: 'assets', stageKey: 'assets', phraseSet: tab.value, assetKind: tab.value,
      nodeAction: `asset:${tab.value}`, opScope: 'batch', taskType: 'assets',
      include: { topic: true, outline: true, script: true, board: true },
    });
    if (!r?.proposal_id && !r?.proposal?.id) { ElMessage.warning('Agent 未返回提案'); return; }
    await ElMessageBox.confirm('已生成补全提案，是否立即采用并落库？', '智能补全', { type: 'info' });
    await api.applyProposal(r.proposal_id || r.proposal.id, 'applied');
    await reload();
    ElMessage.success(`已补全${noun.value}`);
  } catch (e) { if (e !== 'cancel') ElMessage.error(e.response?.data?.error || '智能分析失败'); }
  finally { filling.value = false; }
}

function openAgent(ctx = {}) {
  stageCtx.openAgent?.({
    phraseSet: tab.value,
    assetKind: tab.value,
    opScope: 'all',
    taskType: 'assets',
    skillKey: activeSkill.value || promptSkill.value || '',
    include: { topic: true, outline: true, script: true, board: true },
    ...ctx,
  });
}
async function onAgentApplied() { await reload(); }

function pickFile() { fileInput.value?.click(); }
async function onFile(ev) {
  const f = ev.target.files?.[0];
  if (!f) return;
  ev.target.value = '';
  const dataBase64 = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).replace(/^data:.*?;base64,/, ''));
    fr.onerror = reject;
    fr.readAsDataURL(f);
  });
  try {
    const folder = tab.value === 'audio' ? 'audio' : tab.value === 'video' ? 'video' : 'assets';
    const up = await api.uploadMedia(f.name, dataBase64, folder, projectId.value);
    const field = folder === 'audio' ? { attrs: { voicePath: up.path } } : { image_path: up.path };
    const a = await api.upsertAsset({ project_id: projectId.value, type: tab.value,
      name: f.name.replace(/\.[^.]+$/, ''), ...field });
    await reload();
    ElMessage.success('已上传并加入资产');
    if (folder === 'audio') openDetail(a);
  } catch (e) { ElMessage.error(e.response?.data?.error || '上传失败'); }
}

async function openDetail(a) {
  detail.value = { ...a, attrs: { ...(a.attrs || {}) } };
  attrsJson.value = JSON.stringify(detail.value.attrs, null, 2);
  detailOpen.value = true;
  try { history.value = await api.assetImageHistory(a.id); }
  catch { history.value = []; }
  try { profileHistory.value = await api.assetProfileHistory(a.id); }
  catch { profileHistory.value = []; }
}

async function saveAttrsJson() {
  try {
    const attrs = JSON.parse(attrsJson.value || '{}');
    await patch(detail.value, { attrs });
    detail.value.attrs = attrs;
    ElMessage.success('属性已保存');
  } catch { ElMessage.error('JSON 格式有误'); }
}

async function restoreImage(h) {
  try { await api.restoreAssetImage(detail.value.id, h.id); await reload(); openDetail({ ...detail.value, ...(await api.getAsset(detail.value.id)) }); ElMessage.success('已恢复该版图片'); }
  catch (e) { ElMessage.error(e.response?.data?.error || '恢复失败'); }
}

async function confirmStage() {
  try { await api.setStageStatus(projectId.value, { stage: 'assets', status: 'confirmed' }); await reload(); ElMessage.success('资产阶段已确认，进入分镜'); }
  catch (e) { ElMessage.error(e.response?.data?.error || '确认失败'); }
}
async function unconfirmStage() {
  try { await api.setStageStatus(projectId.value, { stage: 'assets', status: 'draft' }); await reload(); }
  catch (e) { ElMessage.error(e.response?.data?.error || '回退失败'); }
}
</script>

<style scoped>
.dm-as-shell { display: flex; flex-direction: column; gap: 12px; padding: 18px 22px; overflow-y: auto; }
.dm-as-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.dm-as-head h2 { margin: 0 0 4px; font-size: 20px; }
.dm-as-head p { margin: 0; font-size: 12px; }
.dm-as-lock { width: auto; }
.dm-as-tabs { display: flex; gap: 6px; flex-wrap: wrap; border-bottom: 1px solid var(--dm-border, #2b2b2b); padding-bottom: 8px; }
.dm-as-tab { display: inline-flex; align-items: center; gap: 6px; padding: 7px 14px; border: 1px solid transparent; border-radius: 6px;
  background: transparent; color: var(--dm-text, #ddd); cursor: pointer; font-size: 13px; }
.dm-as-tab.is-on { background: rgba(232, 201, 138, .14); border-color: rgba(232, 201, 138, .45); color: var(--dm-menu, #e8c98a); font-weight: 600; }
.dm-as-tab em { font-style: normal; font-size: 11px; opacity: .7; }
.dm-as-toolbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dm-as-hint { font-size: 12px; color: var(--dm-muted, #8c8c8c); }
.dm-as-empty { padding: 30px 0; }
.dm-as-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap: 14px; }
.dm-as-card { border: 1px solid var(--dm-border, #2b2b2b); border-radius: 8px; overflow: hidden; background: var(--dm-card, #1b1b1b); }
.dm-as-card.is-locked { border-color: rgba(232, 201, 138, .5); }
.dm-as-card.is-selected { border-color: var(--dm-menu, #e8c98a); box-shadow: 0 0 0 1px rgba(232, 201, 138, .35); }
.dm-as-card__check { position: absolute; top: 8px; left: 8px; z-index: 2; background: rgba(0,0,0,.65); border-radius: 4px; padding: 0 3px; }
.dm-as-card__media { position: relative; aspect-ratio: 16/9; background: #121212; cursor: pointer; }
.dm-as-card__media img { width: 100%; height: 100%; object-fit: cover; display: block; }
.dm-as-card__ph { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; color: #666; font-size: 12px; }
.dm-as-card__audio-ph { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;
  color: var(--dm-menu, #e8c98a); font-size: 12px; background: linear-gradient(135deg, rgba(232,201,138,.08), #121212); padding: 0 10px; }
.dm-as-card__audio-ph .dm-as-card__audio { margin: 4px 0 0; }
.dm-as-card__lock { position: absolute; top: 8px; right: 8px; background: rgba(0,0,0,.7); color: var(--dm-menu, #e8c98a); border-radius: 4px; padding: 2px 6px; font-size: 11px; }
.dm-as-card__body { padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
.dm-as-card__name { display: flex; align-items: center; gap: 8px; font-weight: 600; }
.dm-as-card__desc, .dm-as-card__prompt { font-size: 12px; color: var(--dm-muted, #999); }
.dm-as-card__prompt { max-height: 32px; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.dm-as-card__identity { font-size: 11px; color: var(--dm-menu, #e8c98a); background: rgba(232,201,138,.08); border-radius: 4px; padding: 4px 6px; }
.dm-as-card__foot { display: flex; align-items: center; gap: 2px; border-top: 1px solid var(--dm-border, #2b2b2b); padding-top: 6px; flex-wrap: wrap; }
.dm-as-card__foot .el-button { padding: 4px 5px; font-size: 11px; }
.dm-as-detail__img { width: 100%; max-height: 280px; object-fit: contain; background: #111; border-radius: 6px; margin-bottom: 12px; }
.dm-as-detail__audio, .dm-as-card__audio { width: 100%; margin-bottom: 12px; }
.dm-as-card__audio { height: 30px; margin: 0; }
.dm-as-hist { display: flex; align-items: center; gap: 8px; border-bottom: 1px solid var(--dm-border, #2b2b2b); padding: 8px 0; font-size: 12px; }
.dm-as-hist__main { flex: 1; min-width: 0; }
.dm-as-hist__prompt { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dm-muted, #999); }
</style>
