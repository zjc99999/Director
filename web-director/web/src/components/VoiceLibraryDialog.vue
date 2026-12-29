<template>
  <el-dialog :model-value="modelValue" title="音频库" width="620px" append-to-body destroy-on-close
    @update:model-value="v => emit('update:modelValue', v)">
    <div class="dm-vl">
      <div class="dm-vl__bar">
        <el-input v-model="q" clearable size="small" placeholder="搜索音色名称" />
        <span class="dm-muted">共 {{ list.length }} 个音色 · 点击「选用」绑定到角色</span>
      </div>
      <div v-if="!list.length" class="dm-vl__empty">暂无音色，请先到音频页「生成音频」</div>
      <div v-else class="dm-vl__list">
        <div v-for="a in list" :key="a.id" class="dm-vl__row">
          <el-button size="small" circle :type="playingId === a.id ? 'primary' : 'default'"
            @click="togglePlay(a)">{{ playingId === a.id ? '❚❚' : '▶' }}</el-button>
          <div class="dm-vl__name">
            <strong>{{ a.name }}</strong>
            <span class="dm-muted">{{ a.attrs?.voiceNotes || a.extra?.voiceNotes || '' }}</span>
          </div>
          <el-button size="small" type="primary" plain :loading="bindingId === a.id"
            @click="pick(a)">选用</el-button>
        </div>
      </div>
      <audio v-if="audioEl" ref="audioPlayer" :src="audioEl" @ended="playingId = ''" />
    </div>
    <template #footer>
      <el-button size="small" @click="emit('update:modelValue', false)">关闭</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../api/client';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  targetCharacter: { type: Object, default: null },
  assets: { type: Array, default: () => [] },
});
const emit = defineEmits(['update:modelValue', 'done']);

const q = ref('');
const bindingId = ref('');
const playingId = ref('');
const audioUrl = ref('');
const audioPlayer = ref(null);

const voiceUrl = a => a?.type === 'audio'
  ? (a?.media_url || a?.voice_url || a?.image_path || '')
  : (a?.voice_url || a?.attrs?.voicePath || a?.extra?.voicePath || '');
const list = computed(() => (props.assets || []).filter(a => a.type === 'audio' && voiceUrl(a)
  && (!q.value.trim() || String(a.name || '').includes(q.value.trim()))));

function togglePlay(a) {
  if (playingId.value === a.id) {
    audioPlayer.value?.pause();
    playingId.value = '';
    return;
  }
  audioUrl.value = voiceUrl(a);
  playingId.value = a.id;
  setTimeout(() => audioPlayer.value?.play().catch(() => { playingId.value = ''; }), 60);
}

async function pick(a) {
  if (!props.targetCharacter?.id) return;
  bindingId.value = a.id;
  try {
    await api.bindCharacterVoice(props.targetCharacter.id, a.id);
    ElMessage.success(`已为「${props.targetCharacter.name}」选用音色「${a.name}」`);
    emit('done', { audio: a });
    emit('update:modelValue', false);
  } catch (e) { ElMessage.error(e.response?.data?.error || '绑定音色失败'); }
  finally { bindingId.value = ''; }
}

watch(() => props.modelValue, open => { if (!open) { audioPlayer.value?.pause(); playingId.value = ''; q.value = ''; } });
</script>

<style scoped>
.dm-vl__bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px; font-size: 12px; }
.dm-vl__bar :deep(.el-input) { max-width: 260px; }
.dm-vl__empty { text-align: center; padding: 36px 0; color: var(--dm-muted, #999); font-size: 13px; }
.dm-vl__list { display: flex; flex-direction: column; gap: 8px; max-height: 420px; overflow: auto; }
.dm-vl__row { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border: 1px solid var(--dm-border, #2a2a2e); border-radius: 6px; }
.dm-vl__name { flex: 1; display: flex; flex-direction: column; gap: 2px; font-size: 13px; overflow: hidden; }
.dm-vl__name span { font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>
