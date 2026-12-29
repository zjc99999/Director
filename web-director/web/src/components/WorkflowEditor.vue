<template>
  <el-dialog :model-value="true" :title="`编辑工作流 · ${workflow?.name || ''}`" width="1000px" top="3vh"
             @update:model-value="$emit('close')" destroy-on-close>
    <el-form :model="form" label-width="100px" size="small">
      <el-row :gutter="12">
        <el-col :span="12"><el-form-item label="工作流名称"><el-input v-model="form.name" /></el-form-item></el-col>
        <el-col :span="12">
          <el-form-item label="所属服务商">
            <el-select v-model="form.providerId" clearable filterable style="width:100%">
              <el-option v-for="p in providers" :key="p.id" :label="`${p.name} (${p.id})`" :value="p.id" />
            </el-select>
          </el-form-item>
        </el-col>
      </el-row>
      <div class="dm-muted" style="font-size:12px;margin:-4px 0 10px 100px;line-height:1.6">
        文件：<code>{{ workflow?.file || '—' }}</code>（节点 {{ workflow?.nodeCount ?? '—' }}）
        <el-link v-if="workflow?.fileUrl" :href="workflow.fileUrl" target="_blank" type="primary" style="margin-left:10px">查看原始工作流 JSON</el-link>
      </div>
    </el-form>

    <el-tabs v-model="activeTab">
      <el-tab-pane :label="`暴露参数 (${form.parameters.length})`" name="exposed">
        <div class="we-toolbar">
          <el-input v-model="keyword" clearable placeholder="搜索参数名 / 节点" size="small" style="width:260px" />
          <el-button size="small" @click="addParam('parameters')">+ 新增参数</el-button>
          <span class="dm-muted" style="font-size:12px">勾选即暴露到生成表单；auto=自动写入提示词，random=每次随机，sort=显示顺序</span>
          <span v-if="section==='music'" class="dm-muted" style="font-size:12px">音乐工作流会自动标出「风格 / 歌词 / 时长」，可在此手动调整。</span>
        </div>
        <el-table :data="filtered(form.parameters)" size="small" border max-height="420">
          <el-table-column label="暴露" width="56">
            <template #default="{ row }"><el-checkbox :model-value="true" @change="toggle(row, 'parameters')" /></template>
          </el-table-column>
          <el-table-column label="显示名 / 字段名" width="190">
            <template #default="{ row }">
              <el-input v-model="row.label" size="small" placeholder="label" />
              <el-input v-model="row.name" size="small" class="we-sub" placeholder="name" />
            </template>
          </el-table-column>
          <el-table-column label="节点 / 类型" width="180">
            <template #default="{ row }">
              <div class="we-cell">{{ row.nodeTitle || row.classType || '—' }}</div>
              <div class="we-sub-text">{{ row.nodeId }}:{{ row.inputKey }} · {{ row.type }}</div>
            </template>
          </el-table-column>
          <el-table-column label="默认值" width="220">
            <template #default="{ row }">
              <el-input v-if="row.type==='string'" v-model="row.default" :type="row.multiline?'textarea':'text'" :rows="row.multiline?2:1" size="small" />
              <el-input-number v-else-if="row.type==='number'" v-model="row.default" size="small" controls-position="right" style="width:100%" />
              <el-switch v-else-if="row.type==='boolean'" v-model="row.default" />
              <el-input v-else :model-value="String(row.default ?? '')" size="small" @input="v => row.default = v" />
            </template>
          </el-table-column>
          <el-table-column label="自动/随机" width="110">
            <template #default="{ row }">
              <el-checkbox v-model="row.auto" size="small">自动</el-checkbox>
              <el-checkbox v-model="row.random" size="small">随机</el-checkbox>
            </template>
          </el-table-column>
          <el-table-column v-if="section==='music'" label="音乐角色 / 顺序" width="190">
            <template #default="{ row }">
              <el-select v-model="row.promptRole" size="small" clearable placeholder="文本角色" style="width:74px">
                <el-option label="风格" value="style" /><el-option label="歌词" value="lyrics" />
              </el-select>
              <el-select v-model="row.valueRole" size="small" clearable placeholder="数值" style="width:66px;margin-left:4px">
                <el-option label="时长" value="duration" />
              </el-select>
              <el-input-number v-model="row.sort" size="small" controls-position="right" :min="0" style="width:66px;margin-left:4px" />
            </template>
          </el-table-column>
          <el-table-column v-else label="角色/顺序" width="170">
            <template #default="{ row }">
              <el-select v-model="row.promptRole" size="small" clearable placeholder="提示词角色" style="width:84px">
                <el-option label="正向" value="positive" /><el-option label="负向" value="negative" />
              </el-select>
              <el-input-number v-model="row.sort" size="small" controls-position="right" :min="0" style="width:70px;margin-left:4px" />
            </template>
          </el-table-column>
          <el-table-column label="操作" width="100">
            <template #default="{ row, $index }">
              <el-button link size="small" :disabled="$index===0" @click="move(form.parameters, $index, -1)">↑</el-button>
              <el-button link size="small" :disabled="$index===form.parameters.length-1" @click="move(form.parameters, $index, 1)">↓</el-button>
              <el-button link size="small" type="danger" @click="remove(form.parameters, row)">删</el-button>
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <el-tab-pane :label="`候选参数 (${form.candidates.length})`" name="candidates">
        <div class="we-toolbar">
          <el-input v-model="keyword" clearable placeholder="搜索参数名 / 节点" size="small" style="width:260px" />
          <el-button size="small" @click="addParam('candidates')">+ 新增参数</el-button>
          <span class="dm-muted" style="font-size:12px">勾选「暴露」后保存到上方暴露参数，供出图/配音表单填写</span>
        </div>
        <el-table :data="filtered(form.candidates)" size="small" border max-height="420">
          <el-table-column label="暴露" width="60">
            <template #default="{ row }"><el-checkbox :model-value="false" @change="toggle(row, 'candidates')" /></template>
          </el-table-column>
          <el-table-column prop="label" label="字段名" width="150" show-overflow-tooltip />
          <el-table-column label="节点" width="200" show-overflow-tooltip>
            <template #default="{ row }">{{ row.nodeTitle || row.classType || '—' }} <span class="dm-muted">({{ row.nodeId }}:{{ row.inputKey }})</span></template>
          </el-table-column>
          <el-table-column label="类型" width="80"><template #default="{ row }">{{ row.type }}</template></el-table-column>
          <el-table-column label="默认值" show-overflow-tooltip>
            <template #default="{ row }"><code>{{ short(row.default) }}</code></template>
          </el-table-column>
          <el-table-column label="操作" width="60">
            <template #default="{ row }"><el-button link size="small" type="danger" @click="remove(form.candidates, row)">删</el-button></template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <el-tab-pane label="高级：完整注册 JSON" name="json">
        <el-input v-model="form.jsonText" type="textarea" :rows="16" class="dm-code-input" />
        <div class="dm-muted" style="font-size:12px;margin-top:6px;line-height:1.6">
          修改后保存以上方 JSON 为准（可修改 name / providerId / parameters / candidates / file）。未修改则保留原注册对象全部字段并应用表格改动。
        </div>
      </el-tab-pane>

      <el-tab-pane label="工作流图 JSON（API）" name="graph">
        <div class="we-toolbar">
          <el-button size="small" @click="loadGraph">加载当前工作流 JSON</el-button>
          <el-checkbox v-model="syncParams" size="small">保存后从新图重新解析参数（保留已暴露项）</el-checkbox>
          <span class="dm-muted" style="font-size:12px">ComfyUI「Save (API Format)」格式：{"nodeId":{"class_type":"…","inputs":{…}}}；保存前自动备份 .bak</span>
        </div>
        <el-input v-model="graphText" type="textarea" :rows="15" class="dm-code-input"
                  placeholder='点击「加载当前工作流 JSON」或粘贴 {"nodeId":{"class_type":"...","inputs":{...}}}' />
      </el-tab-pane>
    </el-tabs>

    <template #footer>
      <el-button @click="$emit('close')">取消</el-button>
      <el-button v-if="activeTab==='graph'" type="primary" @click="saveGraph">保存工作流图 JSON</el-button>
      <el-button v-else type="primary" @click="save">保存工作流配置</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../api/client';

const props = defineProps({
  section: { type: String, required: true },
  workflow: { type: Object, required: true },
  providers: { type: Array, default: () => [] },
});
const emit = defineEmits(['close', 'saved']);

const activeTab = ref('exposed');
const keyword = ref('');
const graphText = ref('');
const syncParams = ref(false);
const initialJson = JSON.stringify(props.workflow, null, 2);
const form = ref({
  name: props.workflow.name || '',
  providerId: props.workflow.providerId || '',
  parameters: JSON.parse(JSON.stringify(props.workflow.parameters || [])),
  candidates: JSON.parse(JSON.stringify(props.workflow.candidates || [])),
  jsonText: initialJson,
});

function short(v) {
  const s = typeof v === 'string' ? v : JSON.stringify(v ?? '');
  return s.length > 140 ? s.slice(0, 140) + '…' : s;
}
function filtered(list) {
  const q = keyword.value.trim().toLowerCase();
  if (!q) return list;
  return list.filter(p => [p.name, p.label, p.nodeTitle, p.classType, p.nodeId, p.inputKey].some(v => String(v || '').toLowerCase().includes(q)));
}
function toggle(row, from) {
  if (from === 'parameters') { form.value.parameters = form.value.parameters.filter(x => x !== row); form.value.candidates.push({ ...row, exposed: false }); }
  else { form.value.candidates = form.value.candidates.filter(x => x !== row); form.value.parameters.push({ ...row, exposed: true }); }
}
function move(list, idx, delta) {
  const to = idx + delta;
  if (to < 0 || to >= list.length) return;
  const [item] = list.splice(idx, 1);
  list.splice(to, 0, item);
}
function remove(list, row) { const i = list.indexOf(row); if (i >= 0) list.splice(i, 1); }
function addParam(target) {
  const n = form.value[target].length + 1;
  form.value[target].push({ id: `manual_${Date.now()}_${n}`, name: `param_${n}`, label: `参数 ${n}`, type: 'string', nodeId: '', inputKey: '', default: '', exposed: target === 'parameters', auto: false, random: false, promptRole: '', valueRole: '' });
}

async function loadGraph() {
  if (!props.workflow?.fileUrl) { ElMessage.warning('该工作流没有关联 JSON 文件'); return; }
  try {
    const r = await fetch(props.workflow.fileUrl);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const doc = await r.json();
    graphText.value = JSON.stringify(doc, null, 2);
    ElMessage.success(`已加载 ${Object.keys(doc).length} 个节点`);
  } catch (e) { ElMessage.error(`加载失败：${e.message}`); }
}

async function saveGraph() {
  try {
    const r = await api.saveWorkflowGraph(props.section, props.workflow.id, graphText.value, syncParams.value);
    ElMessage.success(`工作流图已保存（${r.nodeCount} 个节点，原文件已备份 .bak）`);
    emit('saved');
  } catch (e) { ElMessage.error(e?.response?.data?.error || e.message); }
}

async function save() {
  let patch;
  if (form.value.jsonText !== initialJson) {
    try {
      const obj = JSON.parse(form.value.jsonText);
      patch = { name: obj.name ?? form.value.name, providerId: obj.providerId ?? form.value.providerId, parameters: obj.parameters ?? form.value.parameters, candidates: obj.candidates ?? form.value.candidates };
      if ('file' in obj) patch.file = obj.file;
    } catch (e) { ElMessage.error(`JSON 解析失败：${e.message}`); return; }
  } else {
    patch = { name: form.value.name, providerId: form.value.providerId, parameters: form.value.parameters, candidates: form.value.candidates };
  }
  try {
    await api.saveWorkflow(props.section, props.workflow.id, patch);
    ElMessage.success('工作流配置已保存并同步至原平台配置库');
    emit('saved');
  } catch (e) { ElMessage.error(e?.response?.data?.error || e.message); }
}
</script>

<style scoped>
.we-toolbar { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; flex-wrap: wrap; }
.we-sub { margin-top: 4px; font-size: 11px; color: #8ea4be; }
.we-cell { font-size: 12px; }
.we-sub-text { font-size: 11px; color: #8ea4be; }
</style>
