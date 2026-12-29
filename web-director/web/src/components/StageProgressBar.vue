<template>
  <div class="dm-stage-bar">
    <template v-for="(s, i) in stages" :key="s.key">
      <button
        class="dm-stage-node"
        :class="{ 'is-done': s.status === 'confirmed' && s.done, 'is-draft': s.status === 'draft', 'is-active': s.key === active }"
        :title="tooltip(s)"
        @click="$emit('navigate', s.key)"
      >
        <span class="dm-stage-node__icon">
          <span v-if="s.status === 'confirmed' && s.done" class="dm-stage-check">✓</span>
          <span v-else>{{ i + 1 }}</span>
        </span>
        <span class="dm-stage-node__label">{{ s.label }}</span>
      </button>
      <span v-if="i < stages.length - 1" class="dm-stage-arrow" :class="{ 'is-passed': s.status === 'confirmed' && s.done }">→</span>
    </template>
  </div>
</template>

<script setup>
defineProps({ stages: { type: Array, default: () => [] }, active: { type: String, default: '' } });
defineEmits(['navigate']);
const tooltip = s => ({
  confirmed: `${s.label} · 已确认完成`,
  draft: `${s.label} · 草稿（Agent 已写入，待确认）`,
  idle: `${s.label} · 未开始`,
}[s.status] || s.label);
</script>

<style scoped>
/* 覆盖 main.css 旧进度条规则（height:3px; overflow:hidden），否则节点会被裁成一条线 */
.dm-stage-bar { display: flex; align-items: center; gap: 2px; width: 100%; height: auto; min-height: 30px;
  margin-top: 0; background: transparent; border-radius: 0; overflow: visible; }
.dm-stage-node { flex: 1 1 0; min-width: 0; display: inline-flex; align-items: center; justify-content: center; gap: 5px; padding: 4px 6px; border: 1px solid transparent; border-radius: 999px; background: transparent; color: #8b8b8b; font-size: 12px; cursor: pointer; white-space: nowrap; transition: all .15s; }
.dm-stage-node__label { white-space: nowrap; }
.dm-stage-arrow { flex: 0 0 auto; }
.dm-stage-node:hover { background: rgba(255,255,255,.06); color: #e8e8e8; }
.dm-stage-node__icon { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; border-radius: 50%; border: 1px solid #555; font-size: 10px; line-height: 1; }
.dm-stage-node.is-active { color: #e8c98a; border-color: rgba(232,201,138,.45); background: rgba(232,201,138,.1); font-weight: 600; }
.dm-stage-node.is-active .dm-stage-node__icon { border-color: #e8c98a; background: rgba(232,201,138,.2); }
.dm-stage-node.is-done { color: #4fd18b; }
.dm-stage-node.is-done .dm-stage-node__icon { border-color: #4fd18b; background: rgba(79,209,139,.16); color: #4fd18b; }
.dm-stage-check { font-size: 11px; font-weight: 700; }
.dm-stage-node.is-draft .dm-stage-node__icon { border-color: #d9a441; color: #d9a441; }
.dm-stage-arrow { color: #4b4b4b; font-size: 11px; }
.dm-stage-arrow.is-passed { color: #4fd18b; }
</style>
