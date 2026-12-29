<template>
  <div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:8px">
      <h2 class="dm-gold" style="margin:0">任务中心（{{ store.tasks.length }}）</h2>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <el-tag :type="store.sseConnected?'success':'info'" size="small">SSE {{ store.sseConnected?'实时':'离线' }}</el-tag>
        <el-button size="small" type="primary" plain @click="submit('storyboard')">生成分镜预览</el-button>
        <el-button size="small" plain @click="submit('episode_export')">导出成片</el-button>
      </div>
    </div>
    <el-alert v-if="playerUrl" type="success" :closable="false" style="margin-bottom:12px">
      <template #title>离线成片播放器已就绪 · <a :href="playerUrl" target="_blank" style="color:#b98d4b">点击播放</a></template>
    </el-alert>
    <el-table :data="store.tasks" size="small" border max-height="620">
      <el-table-column prop="action_name" label="动作" width="180" show-overflow-tooltip />
      <el-table-column prop="kind" label="类型" width="130" />
      <el-table-column prop="status" label="状态" width="100">
        <template #default="{row}"><el-tag :type="tagType(row.status)" size="small" effect="plain">{{ row.status }}</el-tag></template>
      </el-table-column>
      <el-table-column prop="detail" label="详情" show-overflow-tooltip />
      <el-table-column prop="error" label="错误" show-overflow-tooltip width="180" />
      <el-table-column label="创建" width="170"><template #default="{row}">{{ fmt(row.created_at) }}</template></el-table-column>
      <el-table-column label="操作" width="90">
        <template #default="{row}">
          <el-button v-if="row.status==='queued'||row.status==='running'" size="mini" type="danger" plain @click="cancel(row.id)">取消</el-button>
        </template>
      </el-table-column>
    </el-table>
    <el-empty v-if="!store.tasks.length" description="暂无任务" />
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { ElMessage } from 'element-plus';
import { useStudio } from '../store/studio';
const store = useStudio();
function tagType(s) { return s==='completed'||s==='done'||s==='success'?'success':s==='failed'?'danger':s==='running'?'warning':'info'; }
function fmt(ts) { return ts ? new Date(ts).toLocaleString('zh-CN') : '—'; }
const playerUrl = computed(() => {
  const t = store.tasks.find(x => x.status === 'completed' && /player\.html/.test(x.detail || ''));
  if (!t) return '';
  const m = t.detail.match(/(media\/[^\s）)]+player\.html)/);
  return m ? `/api/media/${m[1]}` : '';
});
async function submit(kind) {
  try { await store.enqueueTask(kind); ElMessage.success('任务已加入队列'); }
  catch (e) { ElMessage.error(e.response?.data?.error || String(e)); }
}
async function cancel(id) {
  try { await store.cancelTask(id); ElMessage.info('已请求取消'); }
  catch (e) { ElMessage.error(e.response?.data?.error || String(e)); }
}
</script>
