<template>
  <div class="dm-pack">
    <div class="dm-pack__head">
      <div>
        <h2>导演包</h2>
        <p class="dm-muted">H3 导演包（含分镜提示词与参考素材）导出到 director-packs 文件夹；确认后进入成片阶段</p>
      </div>
      <div class="dm-pack__actions">
        <el-input v-model="q" size="small" clearable placeholder="搜索导演包（文件名 / 范围）" style="width:220px" />
        <el-select v-model="exportScope" size="small" style="width:130px">
          <el-option label="全部镜头" value="all" />
          <el-option label="当前集" value="episode" />
          <el-option label="当前镜" value="shot" />
        </el-select>
        <el-button size="small" type="primary" plain @click="exportDirectorPack">导出导演包</el-button>
        <el-button size="small" plain @click="openFolder">打开导演包目录</el-button>
        <el-button size="small" class="dm-agent-entry" @click="openAgent">💡 智能 Agent</el-button>
      </div>
    </div>

    <div v-if="exporting" class="dm-pack__progress">
      <div class="dm-pack__progress-head">
        <span>{{ store.packProgress?.label || '正在导出导演包' }}</span>
        <span>{{ store.packProgress?.percent || 0 }}%</span>
        <el-button size="small" link type="danger" :disabled="aborting" @click="abortExport">
          {{ aborting ? '正在中止…' : '中止' }}
        </el-button>
      </div>
      <el-progress :percentage="store.packProgress?.percent || 0" :stroke-width="6" :show-text="false" />
    </div>

    <div v-if="loading" class="dm-muted">正在读取导演包…</div>
    <template v-else-if="packs.length">
      <div class="dm-pack__count">当前项目 {{ packs.length }} 个</div>
      <el-table :data="filtered" size="small" stripe :row-class-name="rowClass">
        <el-table-column prop="name" label="文件" min-width="260" show-overflow-tooltip>
          <template #default="{ row }">
            <span class="dm-pack__name">{{ row.name }}</span>
            <el-tag v-if="row.name === focusName" size="small" type="success" effect="plain" style="margin-left:6px">刚导出</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="scopeText" label="范围" width="180" show-overflow-tooltip />
        <el-table-column label="大小" width="100">
          <template #default="{ row }">{{ fmtSize(row.size) }}</template>
        </el-table-column>
        <el-table-column label="导出时间" width="180">
          <template #default="{ row }">{{ fmt(row.mtime) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="220">
          <template #default="{ row }">
            <el-button size="small" link type="primary" @click="preview(row)">预览</el-button>
            <a class="dm-link-btn" :href="row.url" :download="row.name">下载</a>
            <el-popconfirm :title="`删除「${row.name}」？文件会从 director-packs 文件夹里去掉。`"
              confirm-button-text="删除" cancel-button-text="取消" @confirm="remove(row.name)">
              <template #reference><el-button size="small" link type="danger">删除</el-button></template>
            </el-popconfirm>
          </template>
        </el-table-column>
      </el-table>
      <div v-if="q && !filtered.length" class="dm-muted" style="margin-top:10px">没有匹配的导演包。</div>
      <p class="dm-muted" style="margin-top:10px">导出目录：<code>{{ packDir }}</code></p>
    </template>
    <div v-else class="dm-empty">这个项目还没有导演包。在分镜页导出后，会出现在这里。</div>

    <el-dialog v-model="previewOpen" :title="previewName" width="70%" top="5vh">
      <pre class="dm-pack__preview">{{ previewText }}</pre>
    </el-dialog>

    <StageCompleteMark v-if="currentStage" :status="currentStage.status" :done="currentStage.done"
      next-label="成片" @confirm="confirmStage" @unconfirm="unconfirmStage" />
  </div>
</template>

<script setup>
import { ref, computed, onMounted, watch, inject } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import { useStudio } from '../store/studio';
import { api } from '../api/client';
import StageCompleteMark from '../components/StageCompleteMark.vue';

const store = useStudio();
const route = useRoute();
const directorStage = inject('directorStage', {});
function openAgent() {
  directorStage.openAgent?.({
    phraseSet: 'pack', taskType: 'video', episodeId: store.episodeId || '',
    allowedSkillKeys: ['drama-06-h3-prompt', 'drama-06-frame-prompt'],
  });
}
const project = computed(() => store.studio?.project || null);
const currentStage = computed(() => (project.value?.stages || []).find(s => s.key === 'pack') || null);
const packDir = computed(() => `${store.paths?.workspace || 'workspace'}/director-packs`);
const packs = ref([]);
const q = ref('');
const loading = ref(false);
const exporting = ref(false);
const aborting = ref(false);
const exportScope = ref('all');
const focusName = ref(String(route.query.file || ''));
const previewOpen = ref(false);
const previewName = ref('');
const previewText = ref('');
let controller = null;

const filtered = computed(() => {
  const s = q.value.trim().toLowerCase();
  return s ? packs.value.filter(p => p.name.toLowerCase().includes(s) || (p.scopeText || '').toLowerCase().includes(s)) : packs.value;
});
function fmtSize(n) {
  if (!n) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`;
  return `${(n / 1073741824).toFixed(2)} GB`;
}
const fmt = (t) => t ? new Date(Number(t)).toLocaleString('zh-CN', { hour12: false }) : '—';
const rowClass = ({ row }) => row.name === focusName.value ? 'dm-pack__focus' : '';

async function load() {
  if (!project.value) { packs.value = []; return; }
  loading.value = true;
  try { packs.value = await api.get(`/api/projects/${project.value.id}/packs`); }
  finally { loading.value = false; }
}
async function exportDirectorPack() {
  if (!project.value || exporting.value) return;
  exporting.value = true; aborting.value = false;
  controller = new AbortController();
  const payload = { h3: true, taskId: 'pack-export' };
  if (exportScope.value === 'episode' && store.activeEpisodeId) payload.episode_id = store.activeEpisodeId;
  if (exportScope.value === 'shot' && store.activeShotId) payload.shot_id = store.activeShotId;
  try {
    const item = await api.post(`/api/projects/${project.value.id}/packs/export`, payload, { signal: controller.signal });
    focusName.value = item.fileName || item.name;
    ElMessage.success(item.missing?.length
      ? `已导出到 director-packs 文件夹，有 ${item.missing.length} 个素材文件没找到`
      : `已导出 ${item.shotCount} 镜到 director-packs/${item.fileName}`);
    await load();
  } catch (e) {
    if (e.code === 'ERR_CANCELED') ElMessage.warning('已中止导出导演包');
    else ElMessage.error(e.response?.data?.error || e.message);
  } finally { exporting.value = false; controller = null; store.packProgress = null; }
}
function abortExport() { aborting.value = true; controller?.abort(); }
async function preview(row) {
  previewName.value = row.name;
  try {
    const data = await api.get(`/api/projects/${project.value.id}/packs/${encodeURIComponent(row.name)}/preview`);
    previewText.value = typeof data === 'string' ? data : (data?.text ?? JSON.stringify(data, null, 2));
  } catch (e) { previewText.value = `无法预览：${e.response?.data?.error || e.message}`; }
  previewOpen.value = true;
}
async function openFolder() {
  try { await api.post('/api/system/open-dir', { path: packDir.value }); }
  catch (e) { ElMessage.info(`目录：${packDir.value}`); }
}
async function remove(name) {
  await api.del(`/api/projects/${project.value.id}/packs/${encodeURIComponent(name)}`);
  ElMessage.success('导演包已删除');
  await load();
}
function confirmStage() { directorStage.confirmStage ? directorStage.confirmStage('pack') : api.post(`/api/projects/${project.value.id}/pack/confirm`, { status: 'confirmed' }).then(() => store.openProject(project.value.id)); }
function unconfirmStage() { directorStage.unconfirmStage ? directorStage.unconfirmStage('pack') : api.post(`/api/projects/${project.value.id}/pack/confirm`, { status: 'draft' }).then(() => store.openProject(project.value.id)); }
watch(() => store.studio?.project?.updated_at, () => load());
onMounted(load);
</script>

<style scoped>
.dm-pack { display: flex; flex-direction: column; gap: 14px; padding: 18px 22px; overflow-y: auto; }
.dm-pack__head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
.dm-pack__head h2 { margin: 0 0 4px; font-size: 20px; }
.dm-pack__head p { margin: 0; font-size: 12px; }
.dm-pack__actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.dm-pack__progress { padding: 10px 14px; border-radius: 8px; background: rgba(232,201,138,.07); border: 1px solid rgba(232,201,138,.2); }
.dm-pack__progress-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; font-size: 12px; margin-bottom: 6px; }
.dm-pack__count { font-size: 12px; color: var(--dm-muted, #888); }
.dm-pack__name { font-weight: 600; }
.dm-pack__preview { max-height: 65vh; overflow: auto; font-size: 12px; line-height: 1.5; white-space: pre-wrap; word-break: break-all; padding: 12px; background: rgba(0,0,0,.2); border-radius: 6px; }
.dm-empty { padding: 60px 20px; text-align: center; color: var(--dm-muted, #888); }
:deep(.dm-pack__focus) { background: rgba(79,209,139,.08) !important; }
.dm-link-btn { font-size: 12px; font-weight: 500; color: var(--el-color-primary, #409eff); text-decoration: none; cursor: pointer; margin: 0 6px; }
.dm-link-btn:hover { opacity: .8; text-decoration: underline; }
</style>
