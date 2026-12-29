<template>
  <div class="tela-fields">
    <el-alert type="info" :closable="false" show-icon class="tela-hint"
      title="点击「测试连接」会自动启动本机 Tela 服务（tela serve --start-free，模型在首次生成时加载）；若显存被 ComfyUI 等程序占满，请先释放显存或调低 vramBudget。" />
    <el-collapse v-model="open" class="tela-collapse">
      <el-collapse-item title="引擎与路径（binPath / modelDir / 端口 / 显存）" name="engine">
        <el-row :gutter="12">
          <el-col v-for="f in groups.engine" :key="f.key" :span="f.full ? 24 : 12">
            <el-form-item :label="f.label" class="tela-item">
              <el-tooltip v-if="f.tip" :content="f.tip" placement="top" :show-after="300">
                <el-icon class="tela-tip"><InfoFilled /></el-icon>
              </el-tooltip>
              <el-input v-if="f.type === 'text'" v-model="root[f.key]" :placeholder="f.placeholder || ''" />
              <el-select v-else-if="f.type === 'select'" v-model="root[f.key]" filterable allow-create default-first-option clearable style="width:100%">
                <el-option v-for="o in f.options" :key="o" :label="o" :value="o" />
              </el-select>
              <el-input v-else :model-value="root[f.key] ?? ''" :placeholder="f.placeholder || ''"
                        @input="v => setNum(root, f.key, v)" />
            </el-form-item>
          </el-col>
        </el-row>
      </el-collapse-item>

      <el-collapse-item title="模型文件路径（底模 / 文本编码器 / 视频 VAE / 音频 VAE / LoRA）" name="models">
        <el-row :gutter="12">
          <el-col v-for="f in groups.models" :key="f.key" :span="12">
            <el-form-item :label="f.label" class="tela-item">
              <el-input v-model="models[f.key]" :placeholder="f.placeholder || ''" />
            </el-form-item>
          </el-col>
        </el-row>
        <el-form-item label="LoRA 列表 (tela.loras)" class="tela-item">
          <el-input :model-value="lorasText" type="textarea" :rows="2"
                    placeholder='每行一条，如 "path/to/lora.safetensors, 1.0, fold" 或 JSON 数组'
                    @input="v => setLoras(v)" />
          <div class="tela-hint">对应 --lora，可重复；写法为 文件、强度、fold/branch/ref，官方示例先传 --lora none。</div>
        </el-form-item>
      </el-collapse-item>

      <el-collapse-item title="采样与引擎（采样器 / 步数 / Shift / Spark / 缓存 / 种子 / 编码）" name="tela">
        <el-row :gutter="12">
          <el-col v-for="f in groups.tela" :key="f.key" :span="f.full ? 24 : 12">
            <el-form-item :label="f.label" class="tela-item">
              <el-tooltip v-if="f.tip" :content="f.tip" placement="top" :show-after="300">
                <el-icon class="tela-tip"><InfoFilled /></el-icon>
              </el-tooltip>
              <el-select v-if="f.type === 'select'" v-model="tela[f.key]" filterable allow-create default-first-option clearable style="width:100%">
                <el-option v-for="o in f.options" :key="o" :label="o" :value="o" />
              </el-select>
              <el-input v-else-if="f.type === 'text'" v-model="tela[f.key]" :placeholder="f.placeholder || ''" />
              <el-input v-else :model-value="tela[f.key] ?? ''" :placeholder="f.placeholder || ''"
                        @input="v => setNum(tela, f.key, v)" />
            </el-form-item>
          </el-col>
        </el-row>
        <el-form-item label="成片声音" class="tela-item">
          <el-tooltip content="对应 --audio。生成会做出 32 kHz 立体声。沿用原声会把参考视频或单独音轨原样放进成片。不要声音则成片无声。沿用原声时可以再填起点和终点，只锁定这一段，其余部分重新生成。" placement="top" :show-after="300">
            <el-icon class="tela-tip"><InfoFilled /></el-icon>
          </el-tooltip>
          <div class="audio-modes">
            <button type="button" class="audio-btn" :class="{ 'is-on': audioMode === 'generate' }" @click="setAudioMode('')">生成</button>
            <button type="button" class="audio-btn" :class="{ 'is-on': audioMode === 'forced' }" @click="setAudioMode('forced')">沿用原声</button>
            <button type="button" class="audio-btn" :class="{ 'is-on': audioMode === 'none' }" @click="setAudioMode('none')">不要声音</button>
          </div>
        </el-form-item>
        <el-row v-if="audioMode === 'forced'" :gutter="12">
          <el-col :span="12">
            <el-form-item label="锁定起点（秒）" class="tela-item">
              <el-input :model-value="tela.audioStart ?? ''" inputmode="decimal" placeholder="锁定起点，秒，可留空"
                        @input="v => setNum(tela, 'audioStart', v)" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="锁定终点（秒）" class="tela-item">
              <el-input :model-value="tela.audioEnd ?? ''" inputmode="decimal" placeholder="锁定终点，秒，可留空"
                        @input="v => setNum(tela, 'audioEnd', v)" />
            </el-form-item>
          </el-col>
        </el-row>
      </el-collapse-item>
    </el-collapse>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { InfoFilled } from '@element-plus/icons-vue';

const props = defineProps({ form: { type: Object, required: true } });
const open = ref(['engine', 'models', 'tela']);

const SAMPLERS = ['lcm', 'euler', 'piflow', 'res_2s', 'euler_ancestral', 'res_multistep', 'dpmpp_2m', 'dpmpp_2m_sde', 'er_sde', 'dpmpp_3m_sde'];
const OFF_ON_AUTO = ['off', 'on', 'auto'];
const STEP_CACHE = ['off', 'reuse', 'tea', 'taylor', 'liteca', 'reuse+tea', 'reuse+taylor'];
const REF_CACHE = ['off', 'auto', 'dna'];

const groups = {
  engine: [
    { key: 'binPath', label: 'tela.exe 路径', type: 'text', full: true, placeholder: '选择 bin 目录里的 tela.exe' },
    { key: 'modelDir', label: '模型目录', type: 'text', full: true },
    { key: 'comfyModels', label: 'ComfyUI 模型目录', type: 'text', full: true },
    { key: 'port', label: '服务端口', type: 'number', placeholder: '8765' },
    { key: 'vramMode', label: '显存模式', type: 'select', options: ['resident', 'auto', 'stream'], tip: 'resident 常驻；选自动时由 Tela 自己决定最多占用多少显存。' },
    { key: 'vramBudget', label: '显存上限 (vramBudget)', type: 'select', options: ['auto', '6GB', '8GB', '10GB', '12GB', '16GB', '20GB', '24GB'], tip: '对应 --vram-budget，默认 auto。显存硬上限，管扩散模型、文本编码器和 VAE；选自动时不传。' },
    { key: 'checkpoint', label: '默认底模文件名', type: 'text', full: true },
  ],
  models: [
    { key: 'checkpoint', label: '底模 (checkpoint)', placeholder: 'diffusion_models/...safetensors' },
    { key: 'textEncoder', label: '文本编码器', placeholder: 'text_encoders/...safetensors' },
    { key: 'videoVae', label: '视频 VAE', placeholder: 'vae/...safetensors' },
    { key: 'audioVae', label: '音频 VAE', placeholder: 'vae/...safetensors' },
    { key: 'lora', label: 'LoRA', placeholder: '可留空' },
  ],
  tela: [
    { key: 'sampler', label: '采样器', type: 'select', options: SAMPLERS, tip: '对应 --sampler，默认 lcm。Pika 6 步常用 lcm，LightX2V 8 步和底模 25 步常用 euler。' },
    { key: 'steps', label: '采样步数', type: 'number', placeholder: '如 6 / 8 / 25', tip: '步数对应 --steps，与采样节点 --knots 互斥；步数会按 shift 自动生成 sigma 日程，官方更推荐。' },
    { key: 'knots', label: '采样节点 (knots)', type: 'text', placeholder: '从 1 递减到 0', tip: '手写 sigma 阶梯，必须从 1 递减到 0，用来放 Pika、LightX2V 蒸馏配方；与 steps 互斥。' },
    { key: 'schedule', label: '日程 (schedule)', type: 'text' },
    { key: 'cfg', label: 'CFG', type: 'number', placeholder: '默认 1.0', tip: '对应 --cfg，默认 1.0；大于 1 才会使用负面提示词，分窗出片必须是 1.0。' },
    { key: 'shift', label: 'Flow Shift (视频/音频)', type: 'text', placeholder: '如 12/3、6/3、3/3', tip: '对应 --shift，默认 12/3；LightX2V 8 步 FL2VA 用 6/3，静图底模常用 3/3。' },
    { key: 'spark', label: 'Spark 稀疏注意力', type: 'select', options: OFF_ON_AUTO, tip: '对应 --spark，给长视频和 8MP 以上静图用；不传则沿用 Tela 默认。' },
    { key: 'sparkTopk', label: 'Spark top-k', type: 'number', placeholder: '默认 0.2', tip: '对应 --spark-topk，默认 0.2；25 步底模可收到 0.15。' },
    { key: 'sparkWarmup', label: 'Spark warmup', type: 'number', placeholder: '默认 0.2', tip: '对应 --spark-warmup，默认 0.2；开头这一段比例仍用稠密注意力，25 步底模可收到 0.12。' },
    { key: 'sparkMinRows', label: 'Spark 最少行数', type: 'number', placeholder: '默认 12288', tip: '对应 --spark-min-rows，序列行数低于此值时退回稠密注意力。' },
    { key: 'sparkTau', label: 'Spark tau', type: 'number', placeholder: '默认 1.0', tip: '对应 --spark-tau，默认 1.0。' },
    { key: 'preview', label: '实时预览', type: 'select', options: OFF_ON_AUTO, tip: '对应 --preview，默认 auto；只在启动时生效，不改变成片。' },
    { key: 'encodeCache', label: '编码缓存', type: 'select', options: OFF_ON_AUTO, tip: '对应 --encode-cache，按内容缓存提示词/参考图/参考视频/音频编码；官方低显存示例用 off。' },
    { key: 'stepCache', label: '步缓存', type: 'select', options: STEP_CACHE, tip: '对应 --step-cache，默认 off。reuse 复用已算步，tea 是 TeaCache，taylor 是 TaylorSeer，liteca 适合 10 步以上确定性采样。' },
    { key: 'stepCacheThresh', label: '步缓存阈值', type: 'number', placeholder: '如 0.30 / 0.22', tip: '25 步欧拉常用阈值 0.30，其它常用 0.22。' },
    { key: 'refCache', label: '参考 KV 缓存', type: 'select', options: REF_CACHE, tip: '对应 --ref-cache，默认 off；auto 在参考 token 达到 35% 时启用，dna 只刷新第 0 步(和中间步)。' },
    { key: 'ramBudget', label: '系统内存上限', type: 'select', options: ['auto', '8GB', '16GB', '24GB', '32GB'], tip: '对应 --ram-budget，默认 auto；内存紧时把不常驻块写到磁盘临时文件，桌面系统留出 1.5~2GB。' },
    { key: 'seedMode', label: '种子模式', type: 'select', options: ['random', 'fixed'], tip: '每次随机对应 -1，由 Tela 取 32 位随机种子；固定则每次都用填写的整数。' },
    { key: 'seed', label: '种子', type: 'number', placeholder: '默认 666', tip: '对应 --seed，默认 0；固定种子可复现同一结果。' },
    { key: 'crf', label: 'MP4 CRF', type: 'number', placeholder: '默认 16', tip: '对应 --crf，默认 16；H.264 质量，范围 0~51，0 无损。' },
    { key: 'pixFmt', label: '像素格式', type: 'select', options: ['yuv420p', 'yuv444p'], tip: '对应 --pix-fmt，默认 yuv420p；yuv444p 保留完整色度。' },
    { key: 'extendFrames', label: '连续镜头续写帧数', type: 'number', placeholder: '默认 39', tip: '交给 --extend 的帧数，官方示例 39；画面和声音一起锁定时须落在 39、90、141 这一档。' },
  ],
};

const root = computed(() => props.form);
const models = computed(() => props.form.models || (props.form.models = {}));
const tela = computed(() => props.form.tela || (props.form.tela = {}));
const audioMode = computed(() => {
  const v = String(tela.value.audio ?? '').trim();
  if (v === 'none') return 'none';
  if (v === 'forced' || v.startsWith('forced:') || /[:\\/]/.test(v)) return 'forced';
  return 'generate';
});
function setAudioMode(mode) { tela.value.audio = mode; }

const lorasText = computed(() => {
  const v = tela.value.loras;
  if (Array.isArray(v)) return v.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join('\n');
  return v ? String(v) : '';
});

function setNum(obj, key, val) {
  if (val === '' || val === null || val === undefined) obj[key] = null;
  else { const n = Number(val); obj[key] = Number.isFinite(n) ? n : val; }
}
function setLoras(val) {
  const lines = String(val || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (!lines.length) { tela.value.loras = []; return; }
  if (lines.length === 1 && lines[0].startsWith('[')) {
    try { const parsed = JSON.parse(lines[0]); if (Array.isArray(parsed)) { tela.value.loras = parsed; return; } } catch {}
  }
  tela.value.loras = lines;
}

function init() {
  if (!props.form.models || typeof props.form.models !== 'object' || Array.isArray(props.form.models)) props.form.models = {};
  if (!props.form.tela || typeof props.form.tela !== 'object' || Array.isArray(props.form.tela)) props.form.tela = {};
  for (const f of groups.models) if (!(f.key in props.form.models)) props.form.models[f.key] = '';
  for (const f of groups.tela) if (!(f.key in props.form.tela)) props.form.tela[f.key] = null;
  if (!('audio' in props.form.tela) || props.form.tela.audio === null || props.form.tela.audio === undefined) props.form.tela.audio = '';
  if (!Array.isArray(props.form.tela.loras)) props.form.tela.loras = [];
}
onMounted(init);
watch(() => props.form, init, { deep: false });
</script>

<style scoped>
.tela-collapse :deep(.el-collapse-item__header) { color: #e8c98a; font-weight: 600; }
.tela-collapse :deep(.el-collapse-item__wrap) { background: transparent; }
.tela-item { margin-bottom: 10px; }
.tela-tip { margin-right: 6px; color: #9fb3cc; cursor: help; }
.tela-hint { font-size: 11px; color: #8ea4be; line-height: 1.5; margin-top: 4px; }
.tela-fields > .tela-hint { margin: 0 0 10px; }
.audio-modes { display: inline-flex; gap: 6px; }
.audio-btn { border: 1px solid #31435f; background: #162238; color: #9fb3cc; border-radius: 4px; padding: 5px 12px; font-size: 12px; cursor: pointer; }
.audio-btn.is-on { background: #e8c98a; border-color: #e8c98a; color: #111c2e; font-weight: 600; }
</style>
