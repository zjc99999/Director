<template>
  <div class="dm-ol__pair">
    <span v-if="label" class="dm-ol__label--sub">{{ label }}</span>
    <EditableText
      :model-value="modelValue || ''"
      :placeholder="placeholder || '双击编辑'"
      :rows="rows || 2"
      @update:model-value="v => { $emit('update:modelValue', v); $emit('change'); }"
    />
  </div>
</template>

<script setup>
import EditableText from './EditableText.vue';

defineProps(['modelValue', 'label', 'placeholder', 'rows']);
defineEmits(['update:modelValue', 'change']);
</script>
