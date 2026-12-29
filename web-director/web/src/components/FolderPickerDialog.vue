<template>
  <el-dialog :model-value="modelValue" :title="title" width="720px" top="8vh" append-to-body destroy-on-close
             @update:model-value="v => emit('update:modelValue', v)" @open="load(initialPath)">
    <div class="fp-root">
      <div class="fp-toolbar">
        <el-button size="small" :disabled="!data?.parent" @click="load(data.parent)">↑ 上级目录</el-button>
        <el-select v-if="data?.drives?.length > 1" size="small" style="width:100px" :model-value="driveOf(data?.path)"
                   @change="d => load(d)">
          <el-option v-for="d in data.drives" :key="d" :label="d" :value="d" />
        </el-select>
        <el-input v-model="pathInput" size="small" placeholder="输入绝对路径后按回车" style="flex:1"
                  @keyup.enter="load(pathInput)" />
        <el-button size="small" @click="load(pathInput)">前往</el-button>
        <el-button size="small" :disabled="!data?.path" @click="createFolder">新建文件夹</el-button>
      </div>

      <div v-if="data?.breadcrumb?.length" class="fp-crumbs">
        <template v-for="(c, i) in data.breadcrumb" :key="c.path">
          <span v-if="i"> / </span>
          <a href="javascript:void(0)" @click="load(c.path)">{{ c.name }}</a>
        </template>
      </div>

      <div v-loading="loading" class="fp-list">
        <div v-if="!data?.children?.length" class="fp-empty dm-muted">此目录下没有可显示的子文件夹</div>
        <div v-for="d in data?.children || []" :key="d.path"
             class="fp-row" :class="{ 'is-selected': selected === d.path }"
             @click="selected = d.path" @dblclick="load(d.path)">
          <span class="fp-icon">📁</span>
          <span class="fp-name" :title="d.path">{{ d.name }}</span>
          <span v-if="d.hasChildren" class="dm-muted fp-hint">含子目录</span>
          <el-button link size="small" type="primary" @click.stop="load(d.path)">进入 →</el-button>
        </div>
      </div>

      <div class="fp-footer dm-muted">
        当前目录：<code class="fp-path">{{ data?.path || '—' }}</code>
        <span v-if="selected && selected !== data?.path"> · 已选中：<code class="fp-path">{{ selected }}</code></span>
        <span v-if="data && !data.exists" style="color:#e6a063"> · 原路径不存在，已定位到最近的上级目录</span>
      </div>
    </div>
    <template #footer>
      <el-button @click="emit('update:modelValue', false)">取消</el-button>
      <el-button type="primary" :disabled="!data?.path" @click="confirm">选择并确认</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../api/client';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  initialPath: { type: String, default: '' },
  title: { type: String, default: '选择目录' },
});
const emit = defineEmits(['update:modelValue', 'confirm']);

const data = ref(null);
const pathInput = ref('');
const selected = ref('');
const loading = ref(false);

function driveOf(p) {
  const m = /^([A-Za-z]:[\\/]|\/)/.exec(String(p || ''));
  return m ? (m[1].length === 3 ? m[1].toUpperCase() : m[1]) : '';
}

async function load(p) {
  loading.value = true;
  try {
    const r = await api.browseDirs(String(p || ''));
    data.value = r;
    pathInput.value = r.path;
    selected.value = '';
  } catch (e) {
    ElMessage.error(e.response?.data?.error || e.message || '读取目录失败');
  } finally {
    loading.value = false;
  }
}

async function createFolder() {
  if (!data.value?.path) return;
  try {
    const { value } = await ElMessageBox.prompt('在当前目录下新建文件夹', '新建文件夹', {
      confirmButtonText: '创建', cancelButtonText: '取消', inputPlaceholder: '文件夹名称',
      inputValidator: v => (!v || !v.trim() ? '请输入名称' : true),
    });
    const name = String(value || '').trim();
    if (!name) return;
    const r = await api.mkdir(data.value.path, name);
    await load(data.value.path);
    selected.value = r.path;
    pathInput.value = r.path;
  } catch (e) {
    if (e !== 'cancel' && e !== 'close') ElMessage.error(e.response?.data?.error || e.message || '创建失败');
  }
}

function confirm() {
  const chosen = selected.value || data.value?.path || '';
  if (!chosen) return;
  emit('confirm', chosen);
  emit('update:modelValue', false);
}
</script>

<style scoped>
.fp-root { display: flex; flex-direction: column; gap: 10px; }
.fp-toolbar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.fp-crumbs { font-size: 12px; color: var(--dm-muted); white-space: nowrap; overflow-x: auto; padding-bottom: 4px; border-bottom: 1px solid var(--dm-border); }
.fp-crumbs a { color: var(--dm-gold); text-decoration: none; }
.fp-crumbs a:hover { text-decoration: underline; }
.fp-list { height: 320px; overflow-y: auto; border: 1px solid var(--dm-border); border-radius: 8px; background: rgba(0,0,0,.15); }
.fp-row { display: flex; align-items: center; gap: 10px; padding: 7px 12px; cursor: pointer; border-bottom: 1px solid rgba(255,255,255,.04); }
.fp-row:hover { background: rgba(232,201,138,.08); }
.fp-row.is-selected { background: rgba(232,201,138,.18); box-shadow: inset 3px 0 0 var(--dm-gold); }
.fp-icon { font-size: 16px; }
.fp-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fp-hint { font-size: 11px; }
.fp-empty { text-align: center; padding: 40px 0; font-size: 13px; }
.fp-footer { font-size: 12px; line-height: 1.6; word-break: break-all; }
.fp-path { color: var(--dm-gold); }
</style>
