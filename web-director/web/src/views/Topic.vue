<template>
  <div class="dm-topic dm-stage-fill" v-if="project">
    <div class="dm-head-row" style="flex-wrap:wrap;gap:8px">
      <div>
        <h2 class="dm-gold" style="margin:0">选题</h2>
        <div class="dm-sub">剧名和创作方向双击编辑 · 自动保存 · 右上角智能 Agent 可参与</div>
      </div>
      <div style="display:flex;gap:8px;align-items:center">
        <span class="dm-muted" style="font-size:12px">{{ saveHint }}</span>
        <el-radio-group v-model="viewMode" size="small">
          <el-radio-button value="visual">可视化编辑</el-radio-button>
          <el-radio-button value="json">JSON 源码</el-radio-button>
        </el-radio-group>
        <el-button size="small" class="dm-agent-entry" @click="openAgent">💡 智能 Agent</el-button>
      </div>
    </div>

    <!-- 可视化编辑 -->
    <template v-if="viewMode==='visual'">
      <div class="dm-topic__head">
        <div class="dm-topic__view dm-topic__view--title" @dblclick="startEdit('title')">
          <span class="dm-topic__label">剧名 <small>双击编辑</small></span>
          <el-input v-if="editKey==='title'" ref="editInput" v-model="topic.title" size="large"
            @blur="finishEdit" @keyup.enter="finishEdit" @keyup.esc="finishEdit" placeholder="双击填写剧名" />
          <div v-else class="dm-topic__title">{{ topic.title || '双击填写剧名' }}</div>
        </div>
      </div>

      <div class="dm-topic__body">
        <!-- 题材 -->
        <div class="dm-topic__axis-row">
          <div class="dm-topic__axis-name">题材</div>
          <div class="dm-topic__chips">
            <span v-for="g in TOPIC_OPTIONS.genres" :key="g" class="dm-topic__chip"
              :class="{ 'is-on': topic.genre===g }" @click="pickGenre(g)">{{ g }}</span>
            <span v-if="topic.genre && !TOPIC_OPTIONS.genres.includes(topic.genre)" class="dm-topic__chip dm-topic__chip--custom is-on">{{ topic.genre }}</span>
            <span class="dm-topic__chip dm-topic__chip--custom" @click="showCustomGenre=!showCustomGenre">+ 自定义</span>
          </div>
          <div v-if="showCustomGenre" class="dm-topic__custom-row">
            <el-input v-model="customGenre" size="small" placeholder="输入题材，回车添加" @keyup.enter="addCustomGenre" style="max-width:260px" />
            <el-button size="small" type="primary" plain @click="addCustomGenre">添加</el-button>
          </div>
        </div>

        <!-- 受众 -->
        <div class="dm-topic__axis-row">
          <div class="dm-topic__axis-name">受众</div>
          <div class="dm-topic__axis">
            <div class="dm-topic__chips">
              <span v-for="g in TOPIC_OPTIONS.audienceGenders" :key="g" class="dm-topic__chip"
                :class="{ 'is-on': topic.audienceGender===g }" @click="pickAudienceGender(g)">{{ g }}</span>
            </div>
            <div class="dm-topic__chips">
              <span v-for="a in TOPIC_OPTIONS.audienceAges" :key="a" class="dm-topic__chip"
                :class="{ 'is-on': topic.audienceAge===a }" @click="pickAudienceAge(a)">{{ a }}</span>
            </div>
          </div>
          <div class="dm-topic__custom-row">
            <el-tag v-if="topic.audience" size="small" closable @close="topic.audience=''">{{ topic.audience }}</el-tag>
            <el-input v-model="customAudience" size="small" placeholder="输入受众，回车确定" @keyup.enter="applyCustomAudience" style="max-width:260px" />
            <el-button size="small" plain @click="applyCustomAudience">确定</el-button>
          </div>
        </div>

        <!-- 调性 -->
        <div class="dm-topic__axis-row">
          <div class="dm-topic__axis-name">调性</div>
          <div class="dm-topic__chips">
            <span v-for="t in TOPIC_OPTIONS.tones" :key="t" class="dm-topic__chip"
              :class="{ 'is-on': topic.tone===t }" @click="pickTone(t)">{{ t }}</span>
            <span v-if="topic.tone && !TOPIC_OPTIONS.tones.includes(topic.tone)" class="dm-topic__chip dm-topic__chip--custom is-on">{{ topic.tone }}</span>
            <span class="dm-topic__chip dm-topic__chip--custom" @click="showCustomTone=!showCustomTone">+ 自定义</span>
          </div>
          <div v-if="showCustomTone" class="dm-topic__custom-row">
            <el-input v-model="customTone" size="small" placeholder="输入调性，回车确定" @keyup.enter="applyCustomTone" style="max-width:260px" />
            <el-button size="small" type="primary" plain @click="applyCustomTone">添加</el-button>
          </div>
        </div>

        <!-- 结局 + 语言 -->
        <div class="dm-topic__axis-row">
          <div class="dm-topic__axis-name">结局</div>
          <div class="dm-topic__chips">
            <span v-for="e in TOPIC_OPTIONS.endings" :key="e" class="dm-topic__chip"
              :class="{ 'is-on': endingList.includes(e) }" @click="pickEnding(e)">{{ e }}</span>
            <span v-for="e in customEndingList" :key="e" class="dm-topic__chip dm-topic__chip--custom is-on">{{ e }}</span>
            <span class="dm-topic__chip dm-topic__chip--custom" @click="showCustomEnding=!showCustomEnding">+ 自定义</span>
          </div>
          <div class="dm-topic__axis-name" style="width:auto;margin-left:18px">语言</div>
          <div class="dm-topic__seg">
            <span class="dm-topic__chip" :class="{ 'is-on': topic.language==='zh-CN' }" @click="topic.language='zh-CN'">中文</span>
            <span class="dm-topic__chip" :class="{ 'is-on': topic.language==='English' }" @click="topic.language='English'">English</span>
          </div>
          <div v-if="showCustomEnding" class="dm-topic__custom-row">
            <el-input v-model="customEnding" size="small" placeholder="如：开放+番外" @keyup.enter="applyCustomEnding" style="max-width:260px" />
            <el-button size="small" type="primary" plain @click="applyCustomEnding">添加</el-button>
          </div>
        </div>

        <!-- 集数 + 时长 -->
        <div class="dm-topic__count-row">
          <div class="dm-topic__field">
            <div class="dm-topic__label">集数 <small>不选则由模型决定</small></div>
            <div class="dm-topic__chips">
              <span v-for="n in TOPIC_OPTIONS.epPresets" :key="n" class="dm-topic__chip"
                :class="{ 'is-on': topic.episodeCount===n }" @click="pickEpisodes(n)">{{ n }} 集</span>
            </div>
            <el-input-number v-model="topic.episodeCount" :min="1" :max="200" size="small" style="margin-top:8px" />
          </div>
          <div class="dm-topic__field">
            <div class="dm-topic__label">每集时长（分钟）</div>
            <div class="dm-topic__chips">
              <span class="dm-topic__chip" :class="{ 'is-on': !topic.durationMinutes }" @click="pickDurationMinutes(0)">模型决定</span>
              <span v-for="m in TOPIC_OPTIONS.durationPresets" :key="m" class="dm-topic__chip"
                :class="{ 'is-on': topic.durationMinutes===m }" @click="pickDurationMinutes(m)">{{ m }} 分钟</span>
            </div>
            <div class="dm-muted" style="font-size:11px;margin-top:6px">每集时长由模型根据原文剧情决定，不要默认成固定的分钟数。</div>
          </div>
        </div>

        <!-- 画风 -->
        <div class="dm-topic__axis-row">
          <div class="dm-topic__axis-name">画风 <small>单选，后续出图沿用</small></div>
          <div class="dm-topic__chips">
            <span v-for="s in TOPIC_OPTIONS.styles" :key="s" class="dm-topic__chip"
              :class="{ 'is-on': topic.style===s }" @click="pickStyle(s)">{{ s }}</span>
            <span v-if="topic.style && !TOPIC_OPTIONS.styles.includes(topic.style)" class="dm-topic__chip dm-topic__chip--custom is-on">{{ topic.style }}</span>
            <span class="dm-topic__chip dm-topic__chip--custom" @click="showCustomStyle=!showCustomStyle">+ 自定义</span>
          </div>
          <div v-if="showCustomStyle" class="dm-topic__custom-row">
            <el-input v-model="customStyle" size="small" placeholder="例如：水墨夜色，冷青调" @keyup.enter="applyCustomStyle" style="max-width:260px" />
            <el-button size="small" type="primary" plain @click="applyCustomStyle">添加</el-button>
          </div>
        </div>

        <!-- 创作方向 -->
        <div class="dm-topic__view dm-topic__view--notes" @dblclick="startEdit('direction')">
          <span class="dm-topic__label">创作方向 <small>一段话说这部片子要做成什么样 · 双击编辑</small></span>
          <el-input v-if="editKey==='direction'" ref="editInput" v-model="topic.direction" type="textarea"
            :autosize="{ minRows: 2, maxRows: 6 }" @blur="finishEdit" placeholder="例如：5 集温暖儿童动画，每集一个小任务，结局要让小观众安心" />
          <div v-else class="dm-topic__direction">{{ topic.direction || '一段话说这部片子要做成什么样 · 双击编辑' }}</div>
        </div>

        <!-- 补充条目 -->
        <div class="dm-topic__memo">
          <div class="dm-topic__memo-h">
            <b>补充条目</b>
            <span class="dm-muted" style="font-size:11px">选项里放不下、后面环节还要记住的说明</span>
            <div style="flex:1"></div>
            <el-button size="small" plain @click="addSupplement">+ 添加一条</el-button>
          </div>
          <div class="dm-topic__memo-list">
            <div v-for="(s, i) in topic.supplements" :key="s.id" class="dm-topic__memo-item">
              <div class="dm-topic__memo-main">
                <span class="dm-topic__memo-idx">{{ String(i + 1).padStart(2, '0') }}</span>
                <el-input v-model="s.title" size="small" placeholder="名称，例如：参考作品" style="width:180px" />
                <el-input v-model="s.body" type="textarea" :autosize="{ minRows: 1, maxRows: 5 }" placeholder="具体要记住的设定、对标或规则" />
              </div>
              <el-button size="small" text type="danger" @click="removeSupplement(i)">删除这条</el-button>
            </div>
            <el-empty v-if="!topic.supplements?.length" description="暂无补充条目" :image-size="40" />
          </div>
        </div>

        <div class="dm-topic__field" style="margin-top:12px">
          <div class="dm-topic__label">Agent 约束 / 备注</div>
          <el-input v-model="topic.notes" type="textarea" :rows="2" placeholder="例如：5 集温暖儿童动画，每集一个小任务，结局要让小观众安心" />
        </div>
      </div>
    </template>

    <!-- JSON 源码编辑 -->
    <div v-else class="dm-card" style="padding:14px">
      <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px">
        <span class="dm-muted" style="font-size:12px">底层数据保存在 project.extra.topic 与 dm_project_topic，与桌面端互通</span>
        <div style="flex:1"></div>
        <el-button size="small" plain @click="formatJson">格式化</el-button>
        <el-button size="small" type="primary" @click="saveJson">保存 JSON</el-button>
      </div>
      <el-input v-model="jsonText" type="textarea" :rows="22" spellcheck="false" />
    </div>

    <!-- Agent 生成与审批 -->
    <div class="dm-card" style="margin-top:14px;padding:14px">
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <b class="dm-gold">选题 · 智能 Agent</b>
        <el-tag size="small" effect="plain">drama-topic</el-tag>
        <el-tag size="small" :type="engineLabel==='local-template'?'info':'success'" effect="plain">{{ engineLabel }}</el-tag>
        <div style="flex:1"></div>
        <el-input v-model="agentInstruction" size="small" placeholder="补充创作指令，例如：改成悬疑向、8 集、每集 2 分钟" style="max-width:360px" @keyup.enter="runTopicAgent" />
        <el-button size="small" type="primary" :loading="agentBusy" @click="runTopicAgent">生成选题提案</el-button>
      </div>
      <div v-if="latestProposal" class="dm-proposal" style="margin-top:10px">
        <div class="kind">{{ latestProposal.skill_key }} · {{ latestProposal.status }} · {{ fmt(latestProposal.created_at) }}</div>
        <div class="title">{{ latestProposal.title }}</div>
        <div class="dm-muted" style="font-size:12px;line-height:1.6">{{ latestProposal.summary }}</div>
        <div style="display:flex;gap:8px;margin-top:8px;align-items:center">
          <el-button size="small" link @click="jsonDlg=true">查看 Payload</el-button>
          <template v-if="latestProposal.status==='pending'">
            <el-button size="small" type="success" @click="applyLatest">采用并落库</el-button>
            <el-button size="small" @click="rejectLatest">拒绝</el-button>
          </template>
          <span v-else class="dm-muted" style="font-size:12px">{{ latestProposal.status==='applied'||latestProposal.status==='accepted' ? '已从 Agent 更新' : '已拒绝' }}</span>
        </div>
      </div>
      <div v-else class="dm-muted" style="font-size:12px;margin-top:8px">暂无选题提案；可先手动可视化编辑，或点右上角「智能 Agent」生成后审批采用（采用后为草稿，需确认完成才置绿）。</div>
    </div>

    <!-- 分集计划 -->
    <div class="dm-subcard" style="margin-top:14px">
      <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px">
        <h4 style="margin:0">已确认选题 → 分集计划（{{ store.studio?.episodes?.length || 0 }} 集）</h4>
        <div style="flex:1"></div>
        <el-button size="small" plain @click="reconcile((store.studio?.episodes?.length || 0) + 1)">+ 增加 1 集</el-button>
        <el-button size="small" plain @click="reconcile(Math.max(1, (store.studio?.episodes?.length || 0) - 1))">- 减少 1 集</el-button>
      </div>
      <el-table :data="store.studio?.episodes || []" size="small" border>
        <el-table-column prop="number" label="集" width="60" />
        <el-table-column prop="title" label="标题" />
        <el-table-column prop="logline" label="梗概" show-overflow-tooltip />
        <el-table-column label="操作" width="90">
          <template #default="{row}">
            <el-button size="small" link type="primary" @click="editEpisode(row)">编辑</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <StageCompleteMark
      :status="currentStage?.status || 'idle'"
      :done="stageDone"
      next-label="大纲"
      @confirm="goNext"
      @unconfirm="directorStage.unconfirmStage?.('topic')"
    />

    <el-dialog v-model="epDlg" title="编辑分集" width="520px">
      <el-form :model="epForm" label-width="80px">
        <el-form-item label="标题"><el-input v-model="epForm.title" /></el-form-item>
        <el-form-item label="梗概"><el-input v-model="epForm.logline" type="textarea" :rows="3" /></el-form-item>
      </el-form>
      <template #footer><el-button @click="epDlg=false">取消</el-button><el-button type="primary" @click="saveEpisode">保存</el-button></template>
    </el-dialog>

    <el-dialog v-model="jsonDlg" title="Agent 提案 Payload" width="760px">
      <pre class="dm-diff-pre">{{ JSON.stringify(latestProposal?.payload || {}, null, 2) }}</pre>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, computed, watch, nextTick, onBeforeUnmount, inject } from 'vue';
import { ElMessage } from 'element-plus';
import { useStudio } from '../store/studio';
import { api } from '../api/client';
import { TOPIC_OPTIONS } from '../common/specs';
import StageCompleteMark from '../components/StageCompleteMark.vue';

const store = useStudio();
const directorStage = inject('directorStage', {});
const project = computed(() => store.studio?.project || null);
const currentStage = computed(() => (store.studio?.project?.stages || []).find(s => s.key === 'topic') || null);
const stageDone = computed(() => currentStage.value?.done || false);
const latestProposal = computed(() => (store.proposals || []).find(p => p.kind === 'topic' || (p.skill_key || '').includes('topic')) || null);

const blankTopic = () => ({
  title: '', direction: '', genre: '', genres: [], audience: '', audienceGender: '', audienceAge: '',
  style: '', tone: '', ending: '', language: 'zh-CN', episodeCount: 1, episodeMode: 'single',
  durationMinutes: 0, supplements: [], notes: '', clearEpisodeDuration: true,
});
const topic = reactive(blankTopic());
const viewMode = ref('visual');
const jsonText = ref('{}');
const saveHint = ref('已自动保存');
const editKey = ref('');
const editInput = ref(null);
const showCustomGenre = ref(false);
const showCustomStyle = ref(false);
const showCustomTone = ref(false);
const showCustomEnding = ref(false);
const customGenre = ref('');
const customStyle = ref('');
const customTone = ref('');
const customEnding = ref('');
const customAudience = ref('');
const agentInstruction = ref('');
const agentBusy = ref(false);
const engineLabel = ref('local-template');
const epDlg = ref(false);
const epForm = ref({});
const jsonDlg = ref(false);

let hydrating = false;
let saving = false;
let saveTimer = null;
const fmt = ts => ts ? new Date(ts).toLocaleString('zh-CN') : '—';
const endingList = computed(() => String(topic.ending || '').split(/[+＋、,/，|]/).map(s => s.trim()).filter(Boolean));
const customEndingList = computed(() => endingList.value.filter(e => !TOPIC_OPTIONS.endings.includes(e)));

function hydrate() {
  hydrating = true;
  const p = project.value;
  const raw = p?.extra?.topic || store.studio?.topic?.data || {};
  Object.assign(topic, blankTopic(), raw || {});
  topic.title = topic.title || p?.name || '';
  topic.direction = topic.direction || p?.logline || '';
  topic.style = topic.style || p?.style_lock || '';
  topic.episodeCount = Number(topic.episodeCount || p?.extra?.episodeCount || store.studio?.episodes?.length || 1);
  topic.durationMinutes = p?.episode_duration_sec ? Math.round(p.episode_duration_sec / 60) : (topic.durationMinutes || 0);
  if (!Array.isArray(topic.supplements)) topic.supplements = [];
  jsonText.value = JSON.stringify(topic, null, 2);
  saveHint.value = '已自动保存';
  nextTick(() => { hydrating = false; });
}

watch(() => [project.value?.id, store.studio?.topic?.data, project.value?.updated_at], () => {
  if (!project.value || saving) return;
  hydrate();
}, { immediate: true });

watch(topic, () => {
  if (hydrating) return;
  jsonText.value = JSON.stringify(topic, null, 2);
  saveHint.value = '自动保存中…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, 700);
}, { deep: true });

onBeforeUnmount(() => { clearTimeout(saveTimer); });

async function persist() {
  if (!project.value || hydrating) return;
  saving = true;
  try {
    await api.saveTopic(project.value.id, JSON.parse(JSON.stringify(topic)));
    saveHint.value = '已自动保存';
    await store.refreshProjects();
  } catch (e) {
    saveHint.value = '保存失败';
    ElMessage.error(e.response?.data?.error || e.message);
  } finally {
    saving = false;
  }
}

function startEdit(key) { editKey.value = key; nextTick(() => editInput.value?.focus()); }
function finishEdit() { editKey.value = ''; }
function pickGenre(g) { topic.genre = topic.genre === g ? '' : g; topic.genres = topic.genre ? [g] : []; }
function addCustomGenre() { const v = customGenre.value.trim(); if (v) { pickGenre(v); customGenre.value = ''; showCustomGenre.value = false; } }
function pickAudienceGender(g) {
  topic.audienceGender = topic.audienceGender === g ? '' : g;
  composeAudience();
}
function pickAudienceAge(a) {
  topic.audienceAge = topic.audienceAge === a ? '' : a;
  composeAudience();
}
function composeAudience() { topic.audience = [topic.audienceGender, topic.audienceAge].filter(Boolean).join(' · '); }
function applyCustomAudience() { const v = customAudience.value.trim(); if (v) { topic.audience = v; customAudience.value = ''; } }
function pickStyle(s) { topic.style = topic.style === s ? '' : s; }
function applyCustomStyle() { const v = customStyle.value.trim(); if (v) { topic.style = v; customStyle.value = ''; showCustomStyle.value = false; } }
function pickTone(t) { topic.tone = topic.tone === t ? '' : t; }
function applyCustomTone() { const v = customTone.value.trim(); if (v) { topic.tone = v; customTone.value = ''; showCustomTone.value = false; } }
function pickEnding(e) {
  const list = endingList.value;
  const next = list.includes(e) ? list.filter(x => x !== e) : (list.length >= 2 ? [list[1], e] : [...list, e]);
  topic.ending = next.join('+');
}
function applyCustomEnding() {
  const v = customEnding.value.trim();
  if (!v) return;
  const list = endingList.value;
  topic.ending = (list.includes(v) ? list : (list.length >= 2 ? [list[1], v] : [...list, v])).join('+');
  customEnding.value = ''; showCustomEnding.value = false;
}
function pickEpisodes(n) { topic.episodeCount = n; }
function pickDurationMinutes(m) { topic.durationMinutes = m; topic.clearEpisodeDuration = m === 0; }
function addSupplement() {
  topic.supplements.push({ id: `sup_${Date.now()}_${Math.floor(Math.random() * 1000)}`, title: '', body: '' });
}
function removeSupplement(i) { topic.supplements.splice(i, 1); }
function formatJson() {
  try { jsonText.value = JSON.stringify(JSON.parse(jsonText.value), null, 2); ElMessage.success('已格式化'); }
  catch (e) { ElMessage.error('JSON 格式错误: ' + e.message); }
}
async function saveJson() {
  let obj;
  try { obj = JSON.parse(jsonText.value); } catch (e) { return ElMessage.error('JSON 格式错误: ' + e.message); }
  Object.assign(topic, blankTopic(), obj);
  await persist();
  ElMessage.success('已保存并同步项目设置');
}
async function switchView(m) {
  viewMode.value = m;
  if (m === 'visual') { clearTimeout(saveTimer); hydrate(); }
  else jsonText.value = JSON.stringify(topic, null, 2);
}
watch(viewMode, switchView);

async function runTopicAgent() {
  agentBusy.value = true;
  try {
    const r = await store.generate(store.scriptSkillFor('topic') || 'drama-topic', agentInstruction.value.trim());
    engineLabel.value = r?.engine || engineLabel.value;
    if (r?.warning) ElMessage.warning(r.warning);
    if (r?.proposal) ElMessage.success(`已生成提案：${r.proposal.title}（可在下方采用并落库）`);
  } catch (e) { ElMessage.error(e.message || '生成失败'); }
  finally { agentBusy.value = false; }
}
async function applyLatest() {
  if (!latestProposal.value) return;
  const res = await store.decideProposal(latestProposal.value.id, 'applied');
  hydrate();
  await store.openProject(project.value.id);
  ElMessage.success(`已从 Agent 更新（${res?.applied?.topic ? '选题已同步' : '已落库'}）`);
}
async function rejectLatest() {
  if (!latestProposal.value) return;
  await store.decideProposal(latestProposal.value.id, 'rejected');
  ElMessage.info('已拒绝该提案');
}
function openAgent() { directorStage.openAgent ? directorStage.openAgent() : runTopicAgent(); }
function goNext() { directorStage.confirmStage ? directorStage.confirmStage('topic') : null; }
async function reconcile(n) {
  await api.reconcileEpisodes(project.value.id, n);
  topic.episodeCount = n;
  await store.openProject(project.value.id);
  ElMessage.success(`已调整为 ${n} 集`);
}
function editEpisode(row) { epForm.value = { id: row.id, title: row.title || '', logline: row.logline || '' }; epDlg.value = true; }
async function saveEpisode() {
  await api.upsertEpisode(epForm.value);
  await store.openProject(project.value.id);
  epDlg.value = false;
  ElMessage.success('分集已保存');
}
</script>

<style scoped>
.dm-topic { padding: 4px 2px 20px; }
.dm-topic__head { background: var(--dm-panel-2, #171c26); border: 1px solid var(--dm-border, #2a3242); border-radius: 10px; padding: 18px 20px; margin-top: 12px; }
.dm-topic__view { margin-bottom: 14px; }
.dm-topic__view:last-child { margin-bottom: 0; }
.dm-topic__label { display: block; font-size: 12px; color: #b9c1d0; margin-bottom: 6px; }
.dm-topic__label small, .dm-topic__axis-name small { color: #7c8799; font-weight: 400; margin-left: 6px; }
.dm-topic__title { font-size: 26px; font-weight: 700; color: var(--dm-gold, #e8c98a); cursor: text; min-height: 36px; }
.dm-topic__direction { font-size: 14px; line-height: 1.7; color: #d6dce8; cursor: text; white-space: pre-wrap; }
.dm-topic__body { margin-top: 12px; background: var(--dm-panel-2, #171c26); border: 1px solid var(--dm-border, #2a3242); border-radius: 10px; padding: 16px 20px; }
.dm-topic__axis-row { display: flex; gap: 14px; align-items: flex-start; padding: 9px 0; border-bottom: 1px dashed var(--dm-border, #2a3242); flex-wrap: wrap; }
.dm-topic__axis-name { width: 96px; flex: none; font-weight: 600; color: #e8e2d4; padding-top: 4px; font-size: 13px; }
.dm-topic__axis { display: flex; flex-direction: column; gap: 6px; }
.dm-topic__chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; flex: 1; }
.dm-topic__chip { padding: 4px 11px; border-radius: 999px; border: 1px solid var(--dm-border, #2a3242); color: #b9c1d0; font-size: 12px; cursor: pointer; user-select: none; transition: .15s; }
.dm-topic__chip:hover { border-color: var(--dm-gold, #e8c98a); color: var(--dm-gold, #e8c98a); }
.dm-topic__chip.is-on { background: rgba(232,201,138,.16); border-color: var(--dm-gold, #e8c98a); color: var(--dm-gold, #e8c98a); font-weight: 600; }
.dm-topic__chip--custom { border-style: dashed; }
.dm-topic__custom-row { display: flex; gap: 8px; align-items: center; margin-top: 6px; width: 100%; }
.dm-topic__seg { display: flex; gap: 8px; }
.dm-topic__count-row { display: flex; gap: 18px; flex-wrap: wrap; padding: 12px 0; border-bottom: 1px dashed var(--dm-border, #2a3242); }
.dm-topic__field { flex: 1; min-width: 260px; }
.dm-topic__memo-h { display: flex; gap: 10px; align-items: center; padding: 10px 0 6px; }
.dm-topic__memo-item { display: flex; gap: 8px; align-items: flex-start; padding: 6px 0; border-bottom: 1px solid var(--dm-border, #2a3242); }
.dm-topic__memo-main { display: flex; gap: 8px; align-items: flex-start; flex: 1; }
.dm-topic__memo-idx { color: var(--dm-gold, #e8c98a); font-size: 12px; padding-top: 6px; }
.dm-agent-entry { background: linear-gradient(90deg,#e8c98a,#cfaa63) !important; border-color: #e8c98a !important; color: #1c160c !important; font-weight: 700; }
</style>
