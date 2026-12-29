<template>
  <div v-loading="loading" element-loading-text="正在读取剧本…" class="dm-sc-shell dm-stage-fill">
    <!-- 左侧分集导航（原版 EpisodeNav） -->
    <aside class="dm-sc-nav">
      <div class="dm-sc-nav__head">分集目录 <span>{{ (store.studio?.episodes || []).length }}</span></div>
      <div class="dm-sc-nav__list">
        <button v-for="ep in episodes" :key="ep.id" class="dm-sc-nav__item"
          :class="{'is-active': ep.id === currentId}" @click="selectEpisode(ep.id)">
          <span class="dm-sc-nav__no">{{ String(ep.number).padStart(2,'0') }}</span>
          <span class="dm-sc-nav__body">
            <strong>{{ ep.title || '未命名' }}</strong>
            <small>{{ epSceneCount(ep.id) }} 场 · {{ epCharCount(ep.id) }} 字</small>
          </span>
          <span v-if="ep.script_confirmed" class="dm-sc-nav__ok">✓</span>
        </button>
      </div>
      <div class="dm-sc-nav__stat">本集剧本字数 {{ currentChars }} 字</div>
    </aside>

    <!-- 主区域 -->
    <div class="dm-sc-main">
      <div v-if="!episodes.length" class="dm-card">
        <el-empty description="还没有剧集，请到大纲页加集，或打开 Agent 说「加一集」" />
      </div>
      <template v-else-if="ep">
        <header class="dm-sc-head">
          <div class="dm-sc-head__title">
            <span class="dm-sc__ep-no">{{ ordinalLabel }}</span>
            <input v-if="editingName" ref="nameInput" v-model="epName" class="dm-script__ep-input" maxlength="40"
              placeholder="给这一集起个名字" @blur="commitEpName" @keydown.enter="commitEpName" @keydown.esc="editingName=false" />
            <span v-else class="dm-script__ep-name" :class="{'is-empty':!ep.title}" :title="locked ? '完成状态下只读' : '点击修改集名'"
              @click="startEditName">{{ ep.title || '未命名' }}</span>
            <span class="dm-script__dur">{{ currentChars }} 字</span>
          </div>
          <div class="dm-sc-head__actions">
            <el-alert v-if="locked" type="warning" :closable="false" show-icon class="dm-sc__lock-note"
              title="当前阶段已完成，只可阅读。要修改，请先取消「已完成」。" />
            <el-button v-else size="small" @click="openAgent" class="dm-agent-entry">💡 智能 Agent</el-button>
            <el-button v-if="scenes.length" size="small" @click="toggleViewMode">
              {{ viewMode === 'source' ? '场次模式' : '原文模式' }}
            </el-button>
            <el-button v-if="scenes.length && viewMode !== 'source'" size="small" @click="toggleAllScenes">
              {{ allCollapsed ? '展开场次' : '折叠场次' }}
            </el-button>
            <el-button v-if="!locked && viewMode !== 'source'" size="small" type="primary" plain @click="addScene">加一场</el-button>
          </div>
        </header>

        <!-- 本集摘要 / 看点（Agent 上下文） -->
        <div class="dm-sc-meta dm-card">
          <div class="dm-sc-meta__item">
            <span class="dm-script__card-label">本集摘要，可作 Agent 写剧本上下文</span>
            <EditableText :model-value="ep.synopsis" :rows="2" placeholder="双击填写本集摘要" :readonly="locked"
              @update:model-value="v => patchEpisode({ synopsis: v })" />
          </div>
          <div class="dm-sc-meta__item">
            <span class="dm-script__card-label">本集看点 / 一句话卖点</span>
            <EditableText :model-value="ep.logline" :rows="2" placeholder="双击填写本集看点" :readonly="locked"
              @update:model-value="v => patchEpisode({ logline: v })" />
          </div>
        </div>

        <el-alert v-if="ep.script_confirmed" type="success" :closable="false" show-icon class="dm-sc__confirmed"
          title="剧本已保存为正式稿。下一步到资产页提炼角色、场景和道具。" />

        <!-- 原文模式 -->
        <div v-if="viewMode === 'source'" class="dm-card dm-sc-source">
          <div class="dm-sc-source__hint">
            1. 地点 · 日夜 · 内外<br/>
            动作/描述：画面<br/>
            角色（情绪）：对白<br/>
            旁白：画外音
          </div>
          <el-input v-model="sourceText" type="textarea" :rows="20" :readonly="locked"
            class="dm-script__source-input" @blur="commitSource" />
          <div class="dm-sc-source__foot">
            <span>改场次会自动写回这里。改原文会自动保存到场次。单独一行写成「角色（情绪）：对白」会解析成对白，不会并进上一条动作。</span>
            <el-button v-if="!locked" size="small" type="primary" plain @click="reparseSource">按原文重排场次</el-button>
          </div>
        </div>

        <!-- 场次模式 -->
        <template v-else>
          <div v-if="!scenes.length" class="dm-card dm-script__empty">
            <el-empty description="还没有场次。打开左侧 Agent 写一版草稿并保存，或点「加一场」手写" :image-size="60">
              <el-button v-if="!locked" type="primary" @click="addScene">加一场</el-button>
            </el-empty>
          </div>
          <div v-else class="dm-sc-scenes">
            <div v-for="(sc, i) in scenes" :key="sc.id" class="dm-scene"
              :class="{'is-drag-over': dragOverId === sc.id}"
              draggable="true" @dragstart="sceneDragStart(sc)" @dragover.prevent="sceneDragOver(sc)"
              @drop.prevent="sceneDrop(sc)" @dragend="dragOverId = ''">
              <div class="dm-scene__bar">
                <span class="dm-scene__grip" title="拖动调整场次顺序">⠿</span>
                <span class="dm-scene__no">场次 {{ sc.number }}</span>
                <input v-model="sc.heading" class="dm-scene__heading" :readonly="locked" placeholder="地点 · 日夜 · 内外"
                  @blur="saveScene(sc)" @keydown.enter="saveScene(sc)" />
                <div class="dm-scene__cast">
                  <span v-for="name in sceneCast(sc)" :key="name" class="dm-scene__cast-tag">{{ name }}</span>
                </div>
                <span class="dm-scene__dur" title="可修改。留空则按正文估算">
                  <el-input-number v-model="sc.duration_sec" :min="1" :max="600" size="small" controls-position="right"
                    :disabled="locked" placeholder="自动" @change="saveScene(sc)" />
                  <small>s</small>
                </span>
                <el-button size="small" link @click="toggleSceneFold(sc.id)">
                  {{ folded.has(sc.id) ? '展开场次' : '折叠场次' }}
                </el-button>
                <el-button v-if="!locked" size="small" link type="danger" title="删除场次" @click="removeScene(sc)">删除场次</el-button>
              </div>
              <div v-show="!folded.has(sc.id)" class="dm-scene__body">
                <div v-for="(line, li) in parseDialogues(sc)" :key="line.__k || li" class="dm-line"
                  :class="{'dm-line--action': line.type === 'action', 'dm-line--voiceover': line.type === 'voiceover'}"
                  draggable="true" @dragstart.stop="lineDragStart(sc, li)" @dragover.prevent @drop.prevent="lineDrop(sc, li)">
                  <span v-if="!locked" class="dm-line__grip" title="拖动调整顺序">⠿</span>
                  <template v-if="line.type === 'dialogue'">
                    <span class="dm-line__avatar">{{ String(line.speaker || '角')[0] }}</span>
                    <el-select v-model="line.speaker" size="small" class="dm-line__speaker-select" :disabled="locked"
                      filterable allow-create default-first-option @change="saveLines(sc)">
                      <el-option v-for="n in castOptions" :key="n" :label="n" :value="n" />
                    </el-select>
                    <span class="dm-line__paren-wrap">
                      <input v-model="line.emotion" class="dm-line__paren" :readonly="locked" placeholder="情绪 / 预期"
                        @blur="saveLines(sc)" />
                    </span>
                  </template>
                  <span v-else class="dm-line__role">{{ line.type === 'voiceover' ? '旁白' : '动作' }}</span>
                  <el-input v-model="line.text" type="textarea" :rows="1" autosize size="small" class="dm-line__text"
                    :readonly="locked"
                    :placeholder="line.type === 'voiceover' ? '旁白内容' : line.type === 'dialogue' ? '角色说的话' : '人物行为、环境与画面'"
                    @blur="saveLines(sc)" />
                  <el-button v-if="!locked" size="small" link class="dm-line__rm" @click="removeLine(sc, li)">×</el-button>
                </div>
                <div v-if="!locked" class="dm-line-add">
                  <el-button size="small" class="dm-line-add__btn" @click="addLine(sc, 'action')">+ 动作/描述</el-button>
                  <el-button size="small" class="dm-line-add__btn" @click="addLine(sc, 'dialogue')">+ 角色对白</el-button>
                  <el-button size="small" class="dm-line-add__btn" @click="addLine(sc, 'voiceover')">+ 旁白</el-button>
                </div>
              </div>
            </div>
          </div>
        </template>

        <StageCompleteMark v-if="currentStage" :status="currentStage.status" :done="currentStage.done"
          next-label="资产" @confirm="confirmScript" @unconfirm="unconfirmScript" />
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed, inject, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { useStudio } from '../store/studio';
import { api } from '../api/client';
import EditableText from '../components/EditableText.vue';
import StageCompleteMark from '../components/StageCompleteMark.vue';

const store = useStudio();
const route = useRoute();
const projectId = computed(() => route.params.id);
const stageCtx = inject('directorStage', {});

const loading = ref(false);
const currentId = ref('');
const viewMode = ref('scenes');
const sourceText = ref('');
const folded = ref(new Set());
const allCollapsed = ref(false);
const editingName = ref(false);
const epName = ref('');
const nameInput = ref(null);
let saveTimer = null;

const episodes = computed(() => store.studio?.episodes || []);
const ep = computed(() => episodes.value.find(e => e.id === currentId.value) || episodes.value[0] || null);
const scenes = computed(() => (store.studio?.scenes || []).filter(s => s.episode_id === ep.value?.id).sort((a,b) => a.number - b.number));
const currentStage = computed(() => (store.studio?.project?.stages || []).find(s => s.key === 'script') || null);
const locked = computed(() => currentStage.value?.done || currentStage.value?.status === 'confirmed');
const currentChars = computed(() => scenes.value.reduce((n, s) => n + sourceOf(s).length, 0));
const castOptions = computed(() => {
  const s = new Set();
  for (const sc of scenes.value) for (const l of parseDialogues(sc)) if (l.speaker) s.add(l.speaker);
  return [...s];
});
const ordinalLabel = computed(() => ep.value ? `第 ${ep.value.number} 集` : '');
const episodeLabel = computed(() => ep.value ? `第 ${ep.value.number} 集${ep.value.title ? ' · ' + ep.value.title : ''}` : '');

function parseJson(v, fallback = []) { try { return typeof v === 'string' ? JSON.parse(v) : (v || fallback); } catch { return fallback; } }
function parseDialogues(sc) {
  const list = Array.isArray(sc.dialogues) ? sc.dialogues : parseJson(sc.dialogues, []);
  if (list.length) return list.map((l, i) => ({ ...l, __k: `${sc.id}-${i}` }));
  // 兼容旧版 action/dialogue 文本
  const out = [];
  if (sc.action) out.push({ type: 'action', text: sc.action, speaker: '', emotion: '', __k: `${sc.id}-a` });
  const lines = String(sc.dialogue || '').split(/\n/).map(x => x.trim()).filter(Boolean);
  for (const line of lines) {
    const m = line.match(/^(.+?)(?:（([^）]*)）)?：(.*)$/);
    if (m && m[1].length <= 12) out.push({ type: 'dialogue', speaker: m[1], emotion: m[2] || '', text: m[3], __k: `${sc.id}-d${out.length}` });
    else out.push({ type: 'action', text: line, speaker: '', emotion: '', __k: `${sc.id}-t${out.length}` });
  }
  return out;
}
function sourceOf(sc) { return serializeScene(sc); }
function serializeScene(sc) {
  const heading = String(sc.heading || '').trim() || '场';
  const body = parseDialogues(sc).map(l => {
    const text = String(l.text || '').trim();
    if (l.type === 'action') return text ? '动作/描述：' + text : '';
    if (l.type === 'voiceover') return text ? '旁白：' + text : '';
    const sp = String(l.speaker || '角色').trim() || '角色';
    return (text || l.emotion) ? `${sp}${l.emotion ? '（' + l.emotion + '）' : ''}：${text}` : '';
  }).filter(Boolean).join('\n');
  return `${sc.number}. ${heading}${body ? '\n' + body : ''}`;
}
function serializeAll(list) { return list.map(serializeScene).filter(s => s.trim()).join('\n\n'); }
function cueFromSourceLine(line) {
  const s = String(line || '').trim();
  if (!s) return null;
  let m = s.match(/^动作\/描述[：:]\s*(.*)$/);
  if (m) return { type: 'action', text: m[1].trim(), speaker: '', emotion: '' };
  m = s.match(/^旁白[：:]\s*(.*)$/);
  if (m) return { type: 'voiceover', text: m[1].trim(), speaker: '', emotion: '' };
  m = s.match(/^([^：:]{1,16})(?:（([^）]*)）)?[：:]\s*(.*)$/);
  if (m) return { type: 'dialogue', speaker: m[1].trim(), emotion: (m[2] || '').trim(), text: m[3].trim() };
  return { type: 'action', text: s, speaker: '', emotion: '' };
}
function parseSourceScenes(text) {
  const out = [];
  let current = null;
  const flush = () => { if (current && (current.heading || current.lines.length)) out.push(current); };
  for (const raw of String(text || '').split(/\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^(\d+)\.\s*(.+)$/);
    if (m && !/^[：:]/.test(m[2])) {
      flush();
      current = { number: Number(m[1]), heading: m[2].trim(), lines: [] };
      continue;
    }
    if (!current) current = { number: out.length + 1, heading: '场', lines: [] };
    const cue = cueFromSourceLine(line);
    if (cue) {
      const prev = current.lines[current.lines.length - 1];
      if (prev && prev.type === 'action' && cue.type === 'action') prev.text += '\n' + cue.text;
      else current.lines.push(cue);
    }
  }
  flush();
  return out.map((s, i) => ({ ...s, number: i + 1 }));
}
function estimateDuration(sc) {
  if (Number(sc.duration_sec) > 0) return Number(sc.duration_sec);
  const sec = parseDialogues(sc).reduce((n, l) => {
    const len = String(l.text || '').length;
    return n + (l.type === 'dialogue' ? Math.max(1.2, len / 6) : l.type === 'voiceover' ? Math.max(1.2, len / 7) : Math.max(1.5, len / 20));
  }, 1.5);
  return Math.max(2, Math.min(180, Math.round(sec * 10) / 10));
}
function epSceneCount(eid) { return (store.studio?.scenes || []).filter(s => s.episode_id === eid).length; }
function epCharCount(eid) { return (store.studio?.scenes || []).filter(s => s.episode_id === eid).reduce((n, s) => n + sourceOf(s).length, 0); }
function sceneCast(sc) { return [...new Set(parseDialogues(sc).filter(l => l.type === 'dialogue' && l.speaker).map(l => l.speaker))]; }

async function load(keepId = false) {
  if (!projectId.value) return;
  loading.value = true;
  try {
    const studio = await api.loadStudio(projectId.value);
    store.studio = studio;
    const eps = studio.episodes || [];
    if (!keepId || !eps.some(e => e.id === currentId.value)) currentId.value = eps[0]?.id || '';
    const src = String(ep.value?.script_source || '');
    if (!scenes.value.length && src) viewMode.value = 'source';
    sourceText.value = src || serializeAll(scenes.value);
  } catch (e) { ElMessage.error(e.response?.data?.error || e.message); }
  finally { loading.value = false; }
}
watch(projectId, () => load(), { immediate: true });
watch(() => store.studio?.project?.updated_at, () => reloadQuiet());
watch(currentId, () => { sourceText.value = String(ep.value?.script_source || '') || serializeAll(scenes.value); editingName.value = false; });
// 切换左侧剧集时同步 Agent 上下文：已打开的对话框必须立即指向新剧集，不能继续生成上一集。
watch([() => ep.value?.id, episodeLabel], ([id, label]) => {
  store.activeEpisodeId = id || '';
  const ctx = stageCtx.agentCtx;
  if (ctx && (ctx.phraseSet === 'script' || ctx.episodeId)) {
    ctx.episodeId = id || '';
    ctx.episodeLabel = label || '';
  }
}, { immediate: true });

async function reloadQuiet() {
  try {
    const studio = await api.loadStudio(projectId.value);
    store.studio = studio;
    sourceText.value = String(ep.value?.script_source || '') || serializeAll(scenes.value);
  } catch {}
}
async function patchEpisode(fields) {
  if (!ep.value || locked.value) return;
  await api.upsertEpisode(ep.value.id, fields);
  await reloadQuiet();
}
async function commitEpName() {
  editingName.value = false;
  const v = String(epName.value || '').trim().slice(0, 40);
  if (v && v !== ep.value?.title) await patchEpisode({ title: v });
}
async function startEditName() {
  if (locked.value) return;
  epName.value = ep.value?.title || '';
  editingName.value = true;
  await nextTick(); nameInput.value?.focus();
}
function selectEpisode(id) { currentId.value = id; }
function openAgent() {
  stageCtx.openAgent?.({
    phraseSet: 'script',
    episodeId: ep.value?.id || '',
    episodeLabel: episodeLabel.value,
    scriptOrigin: store.scriptOrigin,
    skillKey: store.scriptSkillFor('script') || 'drama-04-script',
    taskType: 'script',
    allowedSkillKeys: ['drama-04-script', 'drama-04-script-from-script', 'drama-04-script-revise', 'drama-04-script-check-from-script'],
  });
}

function toggleViewMode() {
  if (viewMode.value === 'source') {
    commitSource();
    viewMode.value = 'scenes';
  } else {
    sourceText.value = String(ep.value?.script_source || '') || serializeAll(scenes.value);
    viewMode.value = 'source';
  }
}
function toggleAllScenes() {
  allCollapsed.value = !allCollapsed.value;
  folded.value = new Set(allCollapsed.value ? scenes.value.map(s => s.id) : []);
}
function toggleSceneFold(id) {
  const next = new Set(folded.value);
  if (next.has(id)) next.delete(id); else next.add(id);
  folded.value = next;
}
function scheduleSourceSync() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    if (!ep.value || locked.value) return;
    await api.upsertEpisode(ep.value.id, { script_source: serializeAll(scenes.value) });
    await reloadQuiet();
  }, 500);
}
onBeforeUnmount(() => clearTimeout(saveTimer));

async function addScene() {
  if (!ep.value || locked.value) return;
  const max = Math.max(0, ...scenes.value.map(s => Number(s.number) || 0));
  await api.upsertScene({ episode_id: ep.value.id, number: max + 1, heading: '地点 · 日夜 · 内外', dialogues: [] });
  await reloadQuiet();
}
async function saveScene(sc) {
  if (locked.value) return;
  const lines = parseDialogues(sc).map(({ __k, ...l }) => l);
  await api.upsertScene(sc.id, {
    heading: sc.heading, duration_sec: sc.duration_sec || null,
    dialogues: lines, action: lines.filter(l => l.type === 'action').map(l => l.text).join('\n'),
    dialogue: lines.filter(l => l.type === 'dialogue').map(l => `${l.speaker}${l.emotion ? '（'+l.emotion+'）' : ''}：${l.text}`).join('\n'),
  });
  scheduleSourceSync();
}
async function saveLines(sc) {
  if (locked.value) return;
  await saveScene(sc);
  await reloadQuiet();
}
async function removeScene(sc) {
  if (locked.value) return;
  try {
    await ElMessageBox.confirm(`删除场次 ${sc.number}「${sc.heading || '未命名'}」？其下镜头一并删除。`, '删除场次', { type: 'warning' });
    await api.deleteScene(sc.id);
    await reloadQuiet();
    ElMessage.success('场次已删除');
  } catch {}
}
async function addLine(sc, type) {
  if (locked.value) return;
  const lines = parseDialogues(sc).map(({ __k, ...l }) => l);
  lines.push({ type, text: '', speaker: type === 'dialogue' ? (castOptions.value[0] || '角色') : '', emotion: '' });
  sc.dialogues = lines;
  await saveLines(sc);
}
async function removeLine(sc, idx) {
  if (locked.value) return;
  const lines = parseDialogues(sc).map(({ __k, ...l }) => l);
  lines.splice(idx, 1);
  sc.dialogues = lines;
  await saveLines(sc);
}

// 拖动调整场次/行顺序
let sceneDragFrom = null, lineDragFrom = null;
function sceneDragStart(sc) { if (locked.value) return; sceneDragFrom = sc.id; }
function sceneDragOver(sc) { if (sceneDragFrom && sceneDragFrom !== sc.id) dragOverId.value = sc.id; }
async function sceneDrop(target) {
  const fromId = sceneDragFrom; sceneDragFrom = null; dragOverId.value = '';
  if (!fromId || fromId === target.id || locked.value) return;
  const list = [...scenes.value];
  const fi = list.findIndex(s => s.id === fromId), ti = list.findIndex(s => s.id === target.id);
  if (fi < 0 || ti < 0) return;
  const [moved] = list.splice(fi, 1); list.splice(ti, 0, moved);
  for (let i = 0; i < list.length; i++) { list[i].number = i + 1; await api.upsertScene(list[i].id, { number: i + 1 }); }
  await reloadQuiet();
}
function lineDragStart(sc, li) { if (!locked.value) lineDragFrom = { sceneId: sc.id, index: li }; }
async function lineDrop(sc, li) {
  const f = lineDragFrom; lineDragFrom = null;
  if (!f || f.sceneId !== sc.id || f.index === li || locked.value) return;
  const lines = parseDialogues(sc).map(({ __k, ...l }) => l);
  const [moved] = lines.splice(f.index, 1); lines.splice(li, 0, moved);
  sc.dialogues = lines;
  await saveLines(sc);
}

async function commitSource() {
  if (!ep.value || locked.value) return;
  await api.upsertEpisode(ep.value.id, { script_source: sourceText.value });
}
async function reparseSource() {
  if (!ep.value || locked.value) return;
  const parsed = parseSourceScenes(sourceText.value);
  if (!parsed.length) { ElMessage.warning('没有识别到场次。每个场次用一行「1. 地点 · 日夜 · 内外」开头'); return; }
  try {
    await ElMessageBox.confirm(`按原文重排为 ${parsed.length} 场？现有场次会被替换（镜头保留但可能失去关联）。`, '按原文重排场次', { type: 'warning' });
    for (const s of scenes.value) await api.deleteScene(s.id);
    for (const s of parsed) {
      await api.upsertScene({
        episode_id: ep.value.id, number: s.number, heading: s.heading,
        dialogues: s.lines, action: s.lines.filter(l => l.type === 'action').map(l => l.text).join('\n'),
        dialogue: s.lines.filter(l => l.type === 'dialogue').map(l => `${l.speaker}${l.emotion ? '（'+l.emotion+'）' : ''}：${l.text}`).join('\n'),
        duration_sec: estimateDuration({ dialogues: s.lines }),
      });
    }
    await api.upsertEpisode(ep.value.id, { script_source: sourceText.value });
    await reloadQuiet();
    ElMessage.success('已按原文重排场次，并重新估算时长');
    viewMode.value = 'scenes';
  } catch {}
}

async function confirmScript() {
  if (!episodes.value.length) { ElMessage.warning('请先至少有一集并写好剧本'); return; }
  try {
    await api.confirmScript(projectId.value);
    sourceText.value = String(ep.value?.script_source || '') || serializeAll(scenes.value);
    await stageCtx.confirmStage?.('script');
    ElMessage.success('剧本已确认，场景与道具已补充到资产页');
  } catch (e) { ElMessage.error(e.response?.data?.error || e.message); }
}
async function unconfirmScript() { await stageCtx.unconfirmStage?.('script'); }
const dragOverId = ref('');
</script>

<style scoped>
.dm-sc-shell { display: flex; gap: 16px; align-items: stretch; max-width: 1600px; }
.dm-sc-nav { width: 220px; flex: 0 0 220px; background: var(--dm-panel-2, #1c1c1c); border: 1px solid var(--dm-border, #2d2d2d); border-radius: 8px; padding: 12px; display: flex; flex-direction: column; }
.dm-sc-nav__head { font-size: 13px; font-weight: 700; color: #e8c98a; margin-bottom: 10px; display: flex; justify-content: space-between; }
.dm-sc-nav__list { display: flex; flex-direction: column; gap: 6px; flex: 1; overflow: auto; }
.dm-sc-nav__item { display: flex; align-items: center; gap: 8px; text-align: left; width: 100%; padding: 9px 10px; background: transparent; border: 1px solid transparent; border-radius: 6px; color: #d8d2c4; cursor: pointer; }
.dm-sc-nav__item:hover { background: rgba(232,201,138,.06); }
.dm-sc-nav__item.is-active { background: rgba(232,201,138,.12); border-color: #e8c98a; color: #f5ecd9; }
.dm-sc-nav__no { font-weight: 700; color: #e8c98a; font-size: 12px; }
.dm-sc-nav__body { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.dm-sc-nav__body strong { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dm-sc-nav__body small { font-size: 11px; color: #8a8578; }
.dm-sc-nav__ok { color: #6dc18a; font-size: 12px; }
.dm-sc-nav__stat { font-size: 11px; color: #8a8578; border-top: 1px solid var(--dm-border, #2d2d2d); padding-top: 8px; }
.dm-sc-main { flex: 1; min-width: 0; }
.dm-sc-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
.dm-sc-head__title { display: flex; align-items: baseline; gap: 10px; }
.dm-sc__ep-no { font-size: 15px; font-weight: 700; color: #e8c98a; }
.dm-script__ep-name { font-size: 18px; font-weight: 700; color: #f3ede0; cursor: pointer; }
.dm-script__ep-name.is-empty { color: #7d786c; font-weight: 400; }
.dm-script__ep-input { background: #242424; border: 1px solid #e8c98a; color: #f3ede0; border-radius: 4px; padding: 2px 8px; font-size: 17px; }
.dm-script__dur { font-size: 11px; color: #8a8578; }
.dm-sc-head__actions { display: flex; align-items: center; gap: 8px; }
.dm-sc__lock-note { padding: 4px 8px; }
.dm-sc-meta { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-bottom: 12px; }
.dm-script__card-label { display: block; font-size: 11px; color: #b9ad92; margin-bottom: 4px; }
.dm-sc__confirmed { margin-bottom: 12px; }
.dm-sc-source__hint { font-size: 11px; color: #9d9686; line-height: 1.7; margin-bottom: 8px; }
.dm-sc-source__foot { display: flex; justify-content: space-between; gap: 12px; align-items: center; font-size: 11px; color: #8a8578; margin-top: 8px; }
.dm-sc-scenes { display: flex; flex-direction: column; gap: 12px; margin-bottom: 14px; }
.dm-scene { background: var(--dm-panel-2, #1c1c1c); border: 1px solid var(--dm-border, #2d2d2d); border-radius: 8px; }
.dm-scene.is-drag-over { border-color: #e8c98a; }
.dm-scene__bar { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-bottom: 1px solid var(--dm-border, #2d2d2d); flex-wrap: wrap; }
.dm-scene__grip, .dm-line__grip { color: #777; cursor: grab; user-select: none; }
.dm-scene__no { font-size: 13px; font-weight: 700; color: #e8c98a; white-space: nowrap; }
.dm-scene__heading { flex: 1; min-width: 180px; background: transparent; border: 1px solid transparent; color: #f3ede0; font-size: 14px; font-weight: 600; padding: 2px 6px; border-radius: 4px; }
.dm-scene__heading:hover, .dm-scene__heading:focus { border-color: #4a453a; background: #232323; outline: none; }
.dm-scene__cast { display: flex; gap: 4px; flex-wrap: wrap; }
.dm-scene__cast-tag { font-size: 10px; padding: 1px 6px; border-radius: 10px; background: #2e2a22; color: #e8c98a; }
.dm-scene__dur { display: flex; align-items: center; gap: 2px; font-size: 11px; color: #8a8578; }
.dm-scene__dur :deep(.el-input-number) { width: 74px; }
.dm-scene__body { padding: 8px 12px 12px; }
.dm-line { display: flex; align-items: flex-start; gap: 8px; padding: 5px 4px; border-bottom: 1px dashed rgba(255,255,255,.05); }
.dm-line__avatar { width: 22px; height: 22px; border-radius: 50%; background: #4a3c22; color: #f3d99b; display: grid; place-items: center; font-size: 11px; flex: 0 0 22px; }
.dm-line__speaker-select { width: 110px; }
.dm-line__paren { width: 96px; background: #242424; border: 1px solid #393939; color: #b9ad92; border-radius: 4px; font-size: 11px; padding: 3px 6px; }
.dm-line__role { font-size: 11px; color: #8a8578; width: 28px; padding-top: 4px; flex: 0 0 28px; }
.dm-line__text { flex: 1; min-width: 0; }
.dm-line--action .dm-line__text :deep(textarea) { color: #cfc9bb; }
.dm-line-add { display: flex; gap: 8px; margin-top: 8px; }
.dm-line-add__btn { border-style: dashed !important; }
.dm-agent-entry { background: linear-gradient(90deg,#e8c98a,#cfaa63) !important; border-color: #e8c98a !important; color: #1c160c !important; font-weight: 700; }
</style>
