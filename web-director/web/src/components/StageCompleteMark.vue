<template>
  <div class="dm-stage-footer">
    <span class="dm-muted" style="font-size:12px">
      <template v-if="status === 'confirmed' && done">✓ 本阶段已确认，进度条已置绿</template>
      <template v-else-if="status === 'draft'">Agent 已生成草稿 · 确认后进入下一阶段</template>
      <template v-else>完成后点击确认，进度条变绿并进入下一阶段</template>
    </span>
    <div style="display:flex;gap:8px;align-items:center">
      <el-button v-if="status === 'confirmed' && done" size="small" plain @click="$emit('unconfirm')">取消确认</el-button>
      <el-button
        class="dm-confirm-btn"
        type="warning"
        :disabled="status === 'confirmed' && done"
        :loading="busy"
        @click="$emit('confirm')"
      >
        {{ status === 'confirmed' && done ? '已确认完成' : `确认完成${nextLabel ? ' · 进入' + nextLabel + ' →' : ''}` }}
      </el-button>
    </div>
  </div>
</template>

<script setup>
defineProps({
  status: { type: String, default: 'idle' },
  done: { type: Boolean, default: false },
  nextLabel: { type: String, default: '' },
  busy: { type: Boolean, default: false },
});
defineEmits(['confirm', 'unconfirm']);
</script>

<style scoped>
.dm-stage-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; margin-top: 16px; border-top: 1px solid rgba(232,201,138,.16); background: rgba(232,201,138,.03); border-radius: 8px; }
.dm-confirm-btn { background: linear-gradient(90deg,#e8c98a,#cfaa63) !important; border-color: #e8c98a !important; color: #1c160c !important; font-weight: 700; }
.dm-confirm-btn.is-disabled { background: rgba(79,209,139,.15) !important; border-color: rgba(79,209,139,.4) !important; color: #4fd18b !important; }
</style>
