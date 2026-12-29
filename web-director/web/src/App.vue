<template>
  <div class="dm-app">
    <header class="dm-topbar">
      <router-link to="/" class="dm-brand">
        <el-icon><Film /></el-icon> 导演大师 <small>Web Studio v0.1</small>
      </router-link>
      <nav class="dm-nav">
        <router-link to="/">项目</router-link>
        <router-link to="/settings">系统设置</router-link>
      </nav>
      <div class="dm-spacer"></div>
      <el-tag :type="store.sseConnected ? 'success' : 'info'" size="small" effect="dark">
        <el-icon><Connection /></el-icon> {{ store.sseConnected ? '任务流已连接' : '任务流离线' }}
      </el-tag>
      <span class="dm-muted" style="font-size:12px">{{ shortWorkspace }}</span>
    </header>
    <router-view />
    <TaskProgressBanner />
    <BatchProgressDialog />
  </div>
</template>

<script setup>
import { computed, onMounted } from 'vue';
import { ElMessage } from 'element-plus';
import { useStudio } from './store/studio';
import { restoreRunningBatch } from './common/batchClient';
import TaskProgressBanner from './components/TaskProgressBanner.vue';
import BatchProgressDialog from './components/BatchProgressDialog.vue';
const store = useStudio();
onMounted(() => {
  store.init().catch(e => ElMessage.error('初始化失败: ' + e.message));
  // Refresh must never lose sight of a batch that is still running on the server.
  restoreRunningBatch(async () => {
    if (store.studio?.project?.id) await store.openProject(store.studio.project.id).catch(() => {});
  });
});
const shortWorkspace = computed(() => store.health?.workspace || '—');
</script>
