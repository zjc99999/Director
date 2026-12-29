<template>
  <div v-if="episodes.length" class="dm-ep-nav">
    <button v-for="e in episodes" :key="e.id" class="dm-ep-nav__item"
      :class="{ 'is-active': e.id === active }" @click="$emit('change', e.id)">
      第 {{ e.number || e.episode_number }} 集 · {{ e.title || '未命名' }}
    </button>
  </div>
</template>

<script setup>
defineProps({
  episodes: { type: Array, default: () => [] },
  active: { type: String, default: '' },
});
defineEmits(['change']);
</script>

<style scoped>
.dm-ep-nav { display: flex; gap: 6px; flex-wrap: wrap; margin: 8px 0 12px; }
.dm-ep-nav__item { padding: 6px 12px; border-radius: 6px; border: 1px solid var(--dm-border, #2b2b2b);
  background: transparent; color: var(--dm-text, #ddd); font-size: 12px; cursor: pointer; }
.dm-ep-nav__item.is-active { border-color: rgba(232,201,138,.55); background: rgba(232,201,138,.14); color: var(--dm-menu, #e8c98a); font-weight: 600; }
</style>
