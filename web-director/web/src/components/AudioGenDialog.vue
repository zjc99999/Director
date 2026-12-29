<template>
  <el-dialog :model-value="modelValue" :title="isCharacter ? `生成音色 · ${characterName || ''}` : '生成音频'"
    width="640px" append-to-body destroy-on-close @update:model-value="v => emit('update:modelValue', v)">
    <div v-loading="loadingChoices" class="dm-ag">
      <el-alert v-if="!choices.length && !loadingChoices" type="warning" :closable="false" show-icon
        title="还没有可用的音频服务。请先到「系统设置 → 音频服务」添加 ComfyUI，并导入工作流。">
        <template #default>
          <el-button size="small" link type="primary" @click="goSettings">打开系统设置</el-button>
        </template>
      </el-alert>

      <template v-else>
        <el-form label-position="top" size="small">
          <el-form-item label="音频服务">
            <el-select v-model="choiceId" style="width:100%" :disabled="running" @change="onChoice">
              <el-option v-for="c in choices" :key="c.id" :label="`${c.name}（${c.providerName || 'ComfyUI'}）`" :value="c.id" />
            </el-select>
          </el-form-item>

          <el-form-item label="音频名称">
            <el-input v-model="name" :placeholder="isCharacter ? `${characterName}的音色` : '生成的音频'" :disabled="running" />
          </el-form-item>

          <el-form-item label="正向提示词 / 朗读文本（传给工作流的 text）">
            <el-input v-model="prompt" type="textarea" :rows="3" :disabled="running"
              placeholder="输入要朗读的台词或正向提示词（例如：江南好，风景旧曾谙……）" />
          </el-form-item>

          <el-form-item label="音色设计说明 / instruct（年龄、性别、语速、情绪与咬字）">
            <el-input v-model="instruct" type="textarea" :rows="2" :disabled="running"
              placeholder="例如：中年男性，朗诵，富有感情，洪亮" />
          </el-form-item>

          <template v-if="isVoiceClone">
            <el-divider content-position="left">音色克隆参考</el-divider>
            <el-form-item label="参考音频（5–30 秒干净人声 / 角色试听音频）">
              <div class="dm-ag__upload">
                <el-upload :show-file-list="false" :auto-upload="false" :disabled="running"
                  accept="audio/*" :on-change="onRefFile">
                  <el-button size="small" :loading="uploadingRef">{{ refAudio ? '更换参考音频' : '上传参考音频' }}</el-button>
                </el-upload>
                <span v-if="refAudio" class="dm-muted">{{ refAudioName || refAudio }}</span>
                <el-button v-if="refAudio" link type="danger" size="small" @click="clearRefAudio">清除</el-button>
              </div>
            </el-form-item>
            <el-form-item label="参考音频逐字稿 ref_text（与音频内容一字不差，必填）">
              <el-input v-model="refText" type="textarea" :rows="2" :disabled="running"
                placeholder="填写参考音频里实际念出的原话；不要写（动作、语气）等舞台提示" />
            </el-form-item>
          </template>

          <el-divider v-if="extraParams.length || extraCandidates.length" content-position="left">工作流参数</el-divider>
          <div v-for="p in extraParams" :key="p.id || p.name" class="dm-ag__field">
            <label>{{ p.label || p.name }}</label>
            <el-input v-if="p.type === 'number'" v-model.number="workflowValues[p.name]" type="number" size="small" :disabled="running" />
            <el-input v-else v-model="workflowValues[p.name]" size="small" :disabled="running" :placeholder="String(p.default || '')" />
          </div>
          <div v-for="p in extraCandidates" :key="p.id || p.name" class="dm-ag__field">
            <label>{{ p.label || p.name }}</label>
            <el-input v-model="workflowValues[p.name]" size="small" :disabled="running" :placeholder="String(p.default || '')" />
          </div>
        </el-form>

        <div v-if="running" class="dm-ag__progress">
          <el-progress :percentage="progress" :status="progress >= 100 ? 'success' : undefined" />
          <span class="dm-muted">{{ progressText }}</span>
        </div>
      </template>
    </div>

    <template #footer>
      <el-button size="small" @click="emit('update:modelValue', false)">取消</el-button>
      <el-button size="small" type="primary" :loading="running"
        :disabled="!choices.length || !prompt.trim() || !choiceId || (isVoiceClone && (!refAudio || !refText.trim()))" @click="submit">
        {{ isCharacter ? '生成音色' : '生成音频' }}
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api } from '../api/client';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  projectId: { type: [String, Number], default: '' },
  assetId: { type: String, default: '' },
  characterId: { type: String, default: '' },
  characterName: { type: String, default: '' },
  initialPrompt: { type: String, default: '' },
  initialInstruct: { type: String, default: '' },
  initialName: { type: String, default: '' },
  initialRefAudio: { type: String, default: '' },
  initialRefText: { type: String, default: '' },
});
const emit = defineEmits(['update:modelValue', 'done']);
const router = useRouter();

const loadingChoices = ref(false);
const choices = ref([]);
const choiceId = ref('');
const name = ref('');
const prompt = ref('');
const instruct = ref('');
const refAudio = ref('');
const refAudioName = ref('');
const refText = ref('');
const uploadingRef = ref(false);
const workflowValues = ref({});
const running = ref(false);
const progress = ref(0);
const progressText = ref('');
let pollTimer = null;

const isCharacter = computed(() => Boolean(props.characterId));
const active = computed(() => choices.value.find(c => c.id === choiceId.value) || null);
const isVoiceClone = computed(() => Boolean(active.value?.isVoiceClone));
const isHandled = p => /^(prompt|text|positive|instruct|seed)$/i.test(String(p.label || '')) || p.auto === true;
const extraParams = computed(() => (active.value?.parameters || []).filter(p => !isHandled(p)));
const extraCandidates = computed(() => (active.value?.candidates || []).filter(p => /language|repo_id|source|precision|attention|speaker|voice/i.test(String(p.label || ''))));

function applyChoice(c) {
  if (!c) return;
  workflowValues.value = {};
  for (const p of c.candidates || []) {
    if (/language|repo_id|source|precision|attention|speaker/i.test(String(p.label || ''))) {
      workflowValues.value[p.name] = p.default ?? '';
    }
  }
  for (const p of c.parameters || []) {
    if (/seed/i.test(String(p.label || ''))) workflowValues.value[p.name] = p.default ?? Math.floor(Math.random() * 2 ** 31);
  }
}

/** Pick a workflow for THIS dialog only; never rewrites the global default. */
function pickLocalChoice(preferClone = false) {
  const clone = choices.value.find(c => c.isVoiceClone);
  const design = choices.value.find(c => !c.isVoiceClone);
  return (preferClone ? clone || design : design || clone) || choices.value[0] || null;
}

async function loadChoices() {
  loadingChoices.value = true;
  try {
    const r = await api.listAudioChoices();
    choices.value = r?.choices || [];
    // 已有参考音频与逐字稿时用克隆，否则默认音色设计（不受全局默认误选克隆影响）
    const hasRefs = Boolean(props.initialRefAudio && props.initialRefText);
    const picked = pickLocalChoice(hasRefs);
    choiceId.value = picked?.id || '';
    applyChoice(picked);
  } catch (e) { ElMessage.error(e.response?.data?.error || '读取音频服务失败'); }
  finally { loadingChoices.value = false; }
}

watch(() => props.modelValue, open => {
  if (open) {
    name.value = props.initialName || (props.characterName ? `${props.characterName}的音色` : '生成的音频');
    prompt.value = props.initialPrompt || '';
    instruct.value = props.initialInstruct || '';
    refAudio.value = props.initialRefAudio || '';
    refAudioName.value = '';
    refText.value = props.initialRefText || '';
    progress.value = 0;
    progressText.value = '';
    loadChoices();
  } else if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
});

function onChoice() {
  applyChoice(active.value);
}

function clearRefAudio() {
  refAudio.value = '';
  refAudioName.value = '';
  if (isVoiceClone.value && !refText.value.trim()) {
    const c = pickLocalChoice(false);
    if (c) { choiceId.value = c.id; applyChoice(c); }
  }
}

async function onRefFile(file) {
  const raw = file?.raw || file;
  if (!raw) return;
  uploadingRef.value = true;
  try {
    const base64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
      reader.onerror = reject;
      reader.readAsDataURL(raw);
    });
    const r = await api.uploadMedia(raw.name, base64, 'audio', props.projectId || undefined);
    refAudio.value = r?.path || r?.file || '';
    refAudioName.value = raw.name;
    // 上传参考音频后自动切到克隆工作流，但只影响本次弹窗
    if (!isVoiceClone.value) {
      const c = pickLocalChoice(true);
      if (c?.isVoiceClone) { choiceId.value = c.id; applyChoice(c); }
    }
    ElMessage.success('参考音频已上传');
  } catch (e) {
    ElMessage.error(e.response?.data?.error || '上传参考音频失败');
  } finally {
    uploadingRef.value = false;
  }
}

function goSettings() {
  emit('update:modelValue', false);
  router.push({ path: '/settings', query: { tab: 'audio' } });
}

async function submit() {
  if (!prompt.value.trim()) return;
  running.value = true;
  progress.value = 10;
  progressText.value = '已提交音频生成任务…';
  try {
    let assetId = props.assetId;
    if (!assetId) {
      const created = await api.upsertAsset({ project_id: props.projectId, type: 'audio', name: name.value.trim() || '生成的音频' });
      assetId = created?.id;
    }
    const r = await api.generateAssetAudio(assetId, {
      prompt: prompt.value.trim(),
      instruct: instruct.value.trim(),
      workflowValues: workflowValues.value,
      audioProviderId: choiceId.value,
      name: name.value.trim(),
      characterId: props.characterId || undefined,
      refAudio: isVoiceClone.value ? refAudio.value : '',
      refText: isVoiceClone.value ? refText.value.trim() : '',
    });
    const taskId = r?.tasks?.[0]?.id;
    if (taskId) await pollTask(taskId);
    else {
      progress.value = 100;
      progressText.value = '生成完成';
    }
    ElMessage.success(isCharacter.value ? '已生成音色，并放入音频页' : '已生成音频，并放入音频页');
    emit('done', { name: name.value.trim(), taskId });
    emit('update:modelValue', false);
  } catch (e) {
    ElMessage.error(e.response?.data?.error || '生成音频失败');
  } finally {
    running.value = false;
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
  }
}

function pollTask(taskId) {
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        const list = await api.listTasks(props.projectId || undefined);
        const task = (list || []).find(t => t.id === taskId);
        if (!task) { progress.value = 55; progressText.value = '排队中…'; }
        else if (task.status === 'completed') { progress.value = 100; progressText.value = '生成完成'; resolve(task); return; }
        else if (task.status === 'failed') { reject(new Error(task.error || '音频生成失败')); return; }
        else {
          progress.value = Math.min(92, Math.max(20, progress.value + 9));
          progressText.value = task.detail || '音频生成中…';
        }
        pollTimer = setTimeout(tick, 1200);
      } catch (e) { reject(e); }
    };
    pollTimer = setTimeout(tick, 700);
  });
}
</script>

<style scoped>
.dm-ag__field { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; font-size: 12px; }
.dm-ag__field label { width: 130px; flex: none; text-align: right; color: var(--dm-muted, #999); }
.dm-ag__field :deep(.el-input) { flex: 1; }
.dm-ag__progress { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; font-size: 12px; }
.dm-ag__upload { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.dm-ag__upload .dm-muted { font-size: 12px; max-width: 300px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
