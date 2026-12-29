<template>
  <div v-if="store.studio" class="dm-layout" :class="{ 'dm-focus-mode': focusMode, 'has-agent-dock': agentOpen && agentLayout === 'dock' }">
    <div class="dm-rail-vert">
      <div class="dm-rail-item" title="工作台" @click="router.push('/')"><el-icon size="17"><HomeFilled /></el-icon><span>项目</span></div>
      <div class="dm-rail-sep"></div>
      <div
        v-for="s in stages"
        :key="s.key"
        class="dm-rail-item"
        :class="{ active: current === s.key, done: s.status === 'confirmed' && s.done }"
        :title="`${s.label}${s.status === 'confirmed' ? ' · 已确认' : ''}`"
        @click="go(s.key)"
      >
        <span class="dm-rail-glyph">{{ s.status === 'confirmed' && s.done ? '✓' : s.label[0] }}</span>
        <span>{{ s.label }}</span>
      </div>
      <div style="flex:1"></div>
      <div class="dm-rail-item" title="会话" @click="go('chats')"><el-icon size="16"><ChatDotRound /></el-icon><span>会话</span></div>
      <div class="dm-rail-item" title="任务中心" @click="go('tasks')"><el-icon size="16"><List /></el-icon><span>任务</span></div>
      <div class="dm-rail-item" title="项目设置" @click="go('settings')"><el-icon size="16"><Setting /></el-icon><span>设置</span></div>
      <div class="dm-rail-item" title="导出项目包" @click="exportPkg"><el-icon size="16"><Download /></el-icon><span>导出</span></div>
      <div class="dm-rail-item" title="复制项目" @click="duplicate"><el-icon size="16"><CopyDocument /></el-icon><span>复制</span></div>
      <div class="dm-rail-item" :class="{ active: focusMode }" title="专注模式：隐藏侧栏" @click="focusMode = !focusMode"><el-icon size="16"><Aim /></el-icon><span>{{ focusMode ? '退出' : '专注' }}</span></div>
      <div class="dm-rail-item danger" title="删除项目" @click="removeProject"><el-icon size="16"><Delete /></el-icon><span>删除</span></div>
    </div>

    <div class="dm-main">
      <div class="dm-topbar">
        <div class="dm-topbar__row">
          <div class="dm-topbar__title" @click="renameProject" title="点击修改项目名称">{{ project.name }}</div>
          <div class="dm-topbar__right">
          <el-button size="small" link @click="go('tasks')" title="任务中心">
            任务<span v-if="runningTasks" class="dm-task-count">{{ runningTasks }}</span>
          </el-button>
          <img v-if="project.coverUrl" :src="project.coverUrl" class="dm-topbar__cover" />
          <el-button size="small" link title="刷新项目数据" @click="store.openProject(project.id)">↻</el-button>
          <el-button size="small" link title="更多操作" @click="moreVisible = !moreVisible">···</el-button>
          <el-button class="dm-agent-entry" size="small" @click="openStageAgent({ phraseSet: stageKey, episodeId: store.episodeId || '' })">💡 智能 Agent</el-button>
          <el-button
            v-if="currentStage"
            size="small"
            :type="currentStage.done ? 'success' : 'warning'"
            plain
            :loading="confirming"
            @click="currentStage.done ? unconfirmStage(currentStage.key) : confirmStage(currentStage.key)"
          >
            {{ currentStage.done ? '✓ 已确认' : '标记完成' }}
          </el-button>
          </div>
        </div>
        <div class="dm-topbar__flow">
          <StageProgressBar :stages="stages" :active="current" @navigate="go" />
        </div>
      </div>

      <div v-if="moreVisible" class="dm-more-menu">
        <el-button size="small" text @click="go('settings'); moreVisible=false">项目设置</el-button>
        <el-button size="small" text @click="exportPkg; moreVisible=false">导出项目包</el-button>
        <el-button size="small" text @click="duplicate; moreVisible=false">复制项目</el-button>
        <el-button size="small" text @click="renameProject; moreVisible=false">重命名</el-button>
      </div>

      <div class="dm-stage-body">
        <router-view />
      </div>
    </div>

    <StageAgentDock
      v-model:open="agentOpen"
      :stage-key="stageKey"
      :skill-key="agentCtx.skillKey || currentStage?.skillKey || ''"
      :subtitle="currentStage ? `${stageIdx + 1} ${project.name} · ${currentStage.label}` : project.name"
      :phrase-set="agentCtx.phraseSet"
      :asset-kind="agentCtx.assetKind"
      :asset-id="agentCtx.assetId"
      :shot-id="agentCtx.shotId"
      :episode-id="agentCtx.episodeId"
      :episode-label="agentCtx.episodeLabel"
      :op-scope="agentCtx.opScope"
      :allowed-skill-keys="agentCtx.allowedSkillKeys"
      :script-origin="agentCtx.scriptOrigin"
      :task-type-prop="agentCtx.taskType"
      :include="agentCtx.include"
      @applied="onAgentApplied"
      @generated="onAgentApplied"
    />
  </div>
</template>

<script setup>
import { computed, ref, reactive, provide, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { HomeFilled, Setting, Download, CopyDocument, Aim, Delete, ChatDotRound, List } from '@element-plus/icons-vue';
import { useStudio } from '../store/studio';
import { api } from '../api/client';
import { stageIndex, nextStage } from '../common/stages';
import StageProgressBar from '../components/StageProgressBar.vue';
import StageAgentDock from '../components/StageAgentDock.vue';

const store = useStudio();
const route = useRoute();
const router = useRouter();
const project = computed(() => store.studio?.project || {});
const stages = computed(() => store.studio?.project?.stages || []);
const current = computed(() => route.name || 'topic');
const stageIdx = computed(() => stageIndex(stages.value, current.value));
const currentStage = computed(() => stages.value[stageIdx.value] || null);
const stageKey = computed(() => currentStage.value?.key || 'topic');
const runningTasks = computed(() => (store.tasks || []).filter(t => t.status === 'running' || t.status === 'pending').length);
const focusMode = ref(false);
const agentOpen = ref(true);
const agentCtx = reactive({ phraseSet: '', assetKind: '', assetId: '', shotId: '', episodeId: '', episodeLabel: '', opScope: 'all', allowedSkillKeys: [], scriptOrigin: '', taskType: '', skillKey: '', include: null });
function resetAgentCtx() {
  Object.assign(agentCtx, { phraseSet: '', assetKind: '', assetId: '', shotId: '', episodeId: '', episodeLabel: '', opScope: 'all', allowedSkillKeys: [], scriptOrigin: '', taskType: '', skillKey: '', include: null });
}
function openStageAgent(ctx) {
  resetAgentCtx();
  if (ctx && typeof ctx === 'object') Object.assign(agentCtx, ctx);
  agentOpen.value = true;
}
const agentLayout = ref(localStorage.getItem('dm_agent_panel_layout') || 'dock');
window.addEventListener('dm-agent-panel-layout', (e) => { agentLayout.value = e.detail || 'dock'; });
const moreVisible = ref(false);
const confirming = ref(false);
onMounted(async () => {
  if (!store.studio || store.studio.project.id !== route.params.id) await store.openProject(route.params.id);
});
watch(() => route.params.id, (id) => { if (id && store.studio?.project.id !== id) store.openProject(id); });
watch(() => route.name, () => resetAgentCtx());

function go(key) { router.push(`/projects/${route.params.id}/${key}`); }
async function confirmStage(key) {
  confirming.value = true;
  try {
    await api.setStageStatus(project.value.id, { stage: key, status: 'confirmed', manual: true });
    await store.openProject(project.value.id);
    const nxt = nextStage(stages.value, key);
    ElMessage.success(`「${currentStage.value?.label || key}」已确认完成${nxt ? `，进入「${nxt.label}」` : ''}`);
    if (nxt) go(nxt.route || nxt.key);
  } catch (e) { ElMessage.error(e.response?.data?.error || e.message); }
  finally { confirming.value = false; }
}
async function unconfirmStage(key) {
  await api.setStageStatus(project.value.id, { stage: key, status: 'draft', manual: false });
  await store.openProject(project.value.id);
  ElMessage.info('已取消阶段确认');
}
provide('directorStage', { confirmStage, unconfirmStage, openAgent: openStageAgent, agentCtx });

function onAgentApplied() { store.openProject(project.value.id).catch(() => {}); }
async function renameProject() {
  try {
    const { value } = await ElMessageBox.prompt('请输入新的项目名称', '重命名项目', {
      inputValue: project.value.name, confirmButtonText: '保存', cancelButtonText: '取消',
    });
    if (value && value.trim() && value.trim() !== project.value.name) {
      await api.patchProject(project.value.id, { name: value.trim() });
      await store.openProject(project.value.id);
      await store.refreshProjects();
      ElMessage.success('已重命名');
    }
  } catch {}
}
async function exportPkg() {
  try {
    const pkg = await api.exportProject(project.value.id);
    const blob = new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${project.value.name || 'project'}.dmproj.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    ElMessage.success('项目包已导出');
  } catch (e) { ElMessage.error(e.response?.data?.error || e.message); }
}
async function duplicate() {
  try {
    const c = await api.duplicateProject(project.value.id);
    await store.refreshProjects();
    ElMessage.success(`已复制为「${c.name}」`);
  } catch (e) { ElMessage.error(e.response?.data?.error || e.message); }
}
async function removeProject() {
  try {
    await ElMessageBox.confirm(`删除「${project.value.name}」及本地素材？不可恢复。`, '删除项目', { type: 'warning' });
  } catch { return; }
  await api.deleteProject(project.value.id);
  await store.refreshProjects();
  ElMessage.success('项目已经删除');
  router.push('/');
}
</script>

<style scoped>
.dm-rail-sep { height: 1px; background: var(--dm-border); margin: 6px 4px; }
.dm-rail-glyph { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; font-size: 11px; font-weight: 700; border-radius: 4px; background: rgba(255,255,255,.06); }
.dm-rail-item.done .dm-rail-glyph { color: #4fd18b; background: rgba(79,209,139,.15); }
/* 覆盖 main.css 的旧单行 .dm-topbar（height:56px; display:flex），否则两行布局会被压扁 */
.dm-topbar { display: block; height: auto; min-height: 0; padding: 0; gap: 0; position: sticky; top: 0; z-index: 20;
  border-bottom: 1px solid var(--dm-border); background: #171717; }
.dm-topbar__row { display: flex; align-items: center; gap: 12px; padding: 7px 14px; min-height: 44px; }
.dm-topbar__flow { padding: 0 14px 6px; }
.dm-topbar__title { font-size: 14px; font-weight: 700; color: #f3ede0; white-space: nowrap; max-width: 38%; overflow: hidden; text-overflow: ellipsis; cursor: pointer; }
.dm-topbar__title:hover { color: #e8c98a; }
.dm-topbar__right { display: flex; align-items: center; gap: 6px; margin-left: auto; white-space: nowrap; }
.dm-topbar__cover { width: 22px; height: 28px; object-fit: cover; border-radius: 3px; border: 1px solid var(--dm-border); }
.dm-agent-entry { background: linear-gradient(90deg,#e8c98a,#cfaa63) !important; border-color: #e8c98a !important; color: #1c160c !important; font-weight: 700; }
.dm-task-count { display: inline-block; margin-left: 4px; padding: 0 5px; border-radius: 9px; background: rgba(232,201,138,.2); color: #e8c98a; font-size: 10px; }
.dm-more-menu { position: absolute; right: 14px; top: 46px; z-index: 40; display: flex; flex-direction: column; padding: 6px; background: #202020; border: 1px solid var(--dm-border); border-radius: 6px; box-shadow: 0 8px 24px rgba(0,0,0,.5); }
.dm-stage-body { padding: 0 18px 24px; }
.dm-focus-mode .dm-main { max-width: 1200px; }
.has-agent-dock .dm-main { padding-right: 540px; }
</style>
