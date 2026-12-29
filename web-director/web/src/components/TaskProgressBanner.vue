<template>
  <div v-if="p.active" class="dm-progress-banner" role="status" aria-live="polite">
    <div class="dm-progress-banner__head">
      <span class="dm-progress-banner__spin" aria-hidden="true"></span>
      <div class="dm-progress-banner__text">
        <strong>{{ p.active.phase }}</strong>
        <span>{{ p.active.label }}</span>
      </div>
      <span class="dm-progress-banner__timer">{{ elapsedText }} · {{ pctText }}</span>
      <button v-if="p.active.onCancel" class="dm-progress-banner__stop" @click="p.active.onCancel()">停止</button>
    </div>
    <div class="dm-progress-banner__bar">
      <div class="dm-progress-banner__fill" :class="{ 'is-indeterminate': !p.active.total }" :style="fillStyle"></div>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { useProgress } from '../common/progress';
const p = useProgress();
const elapsedText = computed(() => {
  const s = p.active?.elapsed || 0;
  return s < 60 ? `已等待 ${s} 秒` : `已等待 ${Math.floor(s / 60)} 分 ${s % 60} 秒`;
});
const pctText = computed(() => {
  const a = p.active;
  return a?.total > 0 ? `${Math.min(a.done, a.total)}/${a.total}` : '执行中';
});
const fillStyle = computed(() => {
  const a = p.active;
  return a?.total > 0 ? { width: `${Math.min(100, Math.round((a.done / a.total) * 100))}%` } : {};
});
</script>

<style scoped>
.dm-progress-banner {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 120;
  width: 380px;
  max-width: calc(100vw - 40px);
  padding: 12px 14px;
  border: 1px solid rgba(232, 201, 138, .45);
  border-radius: 12px;
  background: #26262c;
  color: var(--el-text-color-primary, #f4e4c4);
  box-shadow: 0 14px 36px rgba(0, 0, 0, .48);
  box-sizing: border-box;
}
.dm-progress-banner__head { display: flex; align-items: center; gap: 10px; }
.dm-progress-banner__spin {
  flex: 0 0 auto; width: 16px; height: 16px; border-radius: 50%;
  border: 2px solid rgba(232, 201, 138, .25); border-top-color: #e8c98a;
  animation: dm-spin .8s linear infinite;
}
.dm-progress-banner__text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.dm-progress-banner__text strong { font-size: 13px; color: #e8c98a; font-weight: 650; }
.dm-progress-banner__text span { font-size: 11px; color: #ffffffa6; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dm-progress-banner__timer { flex: 0 0 auto; font-size: 11px; color: #ffffff8c; font-variant-numeric: tabular-nums; }
.dm-progress-banner__stop {
  flex: 0 0 auto; height: 24px; padding: 0 8px; border: 1px solid rgba(232, 201, 138, .4);
  border-radius: 6px; background: transparent; color: #e8c98a; font-size: 11px; cursor: pointer;
}
.dm-progress-banner__stop:hover { background: rgba(232, 201, 138, .16); }
.dm-progress-banner__bar { height: 4px; margin-top: 10px; border-radius: 4px; background: rgba(255, 255, 255, .1); overflow: hidden; }
.dm-progress-banner__fill { height: 100%; width: 35%; border-radius: 4px; background: linear-gradient(90deg, #c6a36a, #f4e4c4); transition: width .25s ease; }
.dm-progress-banner__fill.is-indeterminate { animation: dm-slide 1.3s ease-in-out infinite; }
@keyframes dm-spin { to { transform: rotate(360deg); } }
@keyframes dm-slide { 0% { transform: translateX(-110%); } 100% { transform: translateX(320%); } }
</style>
