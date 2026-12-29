<template>
  <div class="dm-edit" :class="{ 'is-editing': editing }" @dblclick.stop="start">
    <el-input
      v-if="editing"
      ref="inp"
      v-model="draft"
      :type="multiline ? 'textarea' : 'text'"
      :rows="rows"
      :autosize="multiline ? { minRows: rows, maxRows: 12 } : undefined"
      size="small"
      @blur="commit"
      @keydown.enter.native="onEnter"
      @keydown.esc.native="cancel"
    />
    <div v-else class="dm-edit__view" :class="{ 'is-empty': !modelValue }">
      {{ modelValue || placeholder }}
    </div>
  </div>
</template>

<script setup>
import { ref, nextTick } from 'vue';
const props = defineProps({
  modelValue: { type: String, default: '' },
  placeholder: { type: String, default: '双击编辑' },
  multiline: { type: Boolean, default: true },
  rows: { type: Number, default: 2 },
});
const emit = defineEmits(['update:modelValue']);
const editing = ref(false);
const draft = ref('');
const inp = ref(null);
async function start() {
  draft.value = props.modelValue;
  editing.value = true;
  await nextTick();
  inp.value?.focus?.();
}
function commit() {
  if (!editing.value) return;
  editing.value = false;
  if (draft.value !== props.modelValue) emit('update:modelValue', draft.value);
}
function cancel() { editing.value = false; }
function onEnter(e) {
  if (!props.multiline) { e.preventDefault(); inp.value?.blur?.(); }
}
</script>

<style scoped>
.dm-edit { min-height: 24px; cursor: text; border-radius: 4px; }
.dm-edit:hover:not(.is-editing) { background: rgba(232,201,138,.06); }
.dm-edit__view { white-space: pre-wrap; font-size: 13px; line-height: 1.65; color: #e4e2dc; }
.dm-edit__view.is-empty { color: #6e6e6e; font-style: italic; }
</style>
