<template>
  <div class="dm-page">
    <div class="dm-head-row">
      <div>
        <h1 class="dm-page-title">项目工作台</h1>
        <div class="dm-sub">每个项目一个本地目录，封面、剧本、分镜都在里面 · 与桌面端共享 studio.sqlite</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <el-button @click="pickImport"><el-icon><Upload /></el-icon> 导入项目包</el-button>
        <input ref="importInput" type="file" accept=".json,.dmproj,.dmproj.json" style="display:none" @change="onImportFile" />
        <el-button type="primary" @click="openCreate('topic')"><el-icon><Plus /></el-icon> 新建项目</el-button>
      </div>
    </div>

    <el-row :gutter="14" style="margin-bottom:18px">
      <el-col :span="6"><div class="dm-card"><div class="dm-muted">项目总数</div><div class="dm-big">{{ store.projects.length }}</div></div></el-col>
      <el-col :span="6"><div class="dm-card"><div class="dm-muted">SQLite 表</div><div class="dm-big">{{ store.health?.tables || '—' }}</div></div></el-col>
      <el-col :span="6"><div class="dm-card"><div class="dm-muted">任务总数</div><div class="dm-big">{{ store.health?.stats?.dm_tasks ?? '—' }}</div></div></el-col>
      <el-col :span="6"><div class="dm-card"><div class="dm-muted">待审提案</div><div class="dm-big">{{ pendingTotal }}</div></div></el-col>
    </el-row>

    <div class="dm-card dm-toolbar">
      <el-input v-model="keyword" placeholder="搜索项目名称 / 梗概 / ID" clearable style="width:280px">
        <template #prefix><el-icon><Search /></el-icon></template>
      </el-input>
      <el-select v-model="kindFilter" placeholder="全部类型" clearable style="width:150px">
        <el-option v-for="k in KINDS" :key="k.value" :label="k.label" :value="k.value" />
      </el-select>
      <el-select v-model="sortBy" style="width:160px">
        <el-option label="最近更新" value="updated" />
        <el-option label="创建时间" value="created" />
        <el-option label="名称排序" value="name" />
        <el-option label="镜头数量" value="shots" />
      </el-select>
      <el-button :type="pinnedOnly ? 'primary' : 'default'" plain @click="pinnedOnly = !pinnedOnly">
        <el-icon><Star /></el-icon> 仅看置顶
      </el-button>
      <el-button text @click="store.refreshProjects()"><el-icon><Refresh /></el-icon> 刷新</el-button>
      <span class="dm-muted" style="margin-left:auto">共 {{ filtered.length }} 个项目</span>
    </div>

    <div class="dm-shelf">
      <div v-for="p in paged" :key="p.id" class="dm-tile dm-card" @click="open(p.id)">
        <div class="dm-tile__poster" :style="posterStyle(p)">
          <img v-if="p.coverUrl" :src="p.coverUrl" :alt="p.name" loading="lazy" />
          <div v-else class="dm-tile__blank"><span>{{ (p.name || '未命名项目').slice(0, 1) }}</span><small>{{ kindLabel(p.kind) }}</small></div>
          <div class="dm-tile__tools" @click.stop>
            <el-tooltip content="置顶 / 取消置顶"><el-button size="small" circle :type="p.pinned ? 'warning' : 'default'" @click="togglePin(p)"><el-icon><Star /></el-icon></el-button></el-tooltip>
            <el-tooltip content="项目设置"><el-button size="small" circle @click="router.push(`/projects/${p.id}/settings`)"><el-icon><Setting /></el-icon></el-button></el-tooltip>
            <el-tooltip content="复制项目"><el-button size="small" circle @click="duplicate(p)"><el-icon><CopyDocument /></el-icon></el-button></el-tooltip>
            <el-tooltip content="导出 .dmproj 项目包"><el-button size="small" circle @click="exportPkg(p)"><el-icon><Download /></el-icon></el-button></el-tooltip>
            <el-tooltip content="删除项目"><el-button size="small" circle type="danger" @click="remove(p)"><el-icon><Delete /></el-icon></el-button></el-tooltip>
          </div>
          <span v-if="p.pinned" class="dm-tile__pin"><el-icon><Star /></el-icon> 置顶</span>
        </div>
        <div class="dm-tile__meta">
          <div class="dm-tile__name">{{ p.name }} <small v-if="modeLabel(p)" class="dm-mode-tag">{{ modeLabel(p) }}</small></div>
          <div class="dm-sub" style="min-height:34px">{{ p.logline || '暂无一句话梗概' }}</div>
          <div class="dm-stat-row">
            <span class="dm-stat"><b>{{ p.counts.episodes }}</b>集</span>
            <span class="dm-stat"><b>{{ p.counts.assets }}</b>资产</span>
            <span class="dm-stat"><b>{{ p.counts.shots }}</b>镜头</span>
            <span v-if="p.counts.tasks" class="dm-stat"><b>{{ p.counts.tasks }}</b>任务</span>
            <span v-if="p.counts.proposals" class="dm-stat dm-warn"><b>{{ p.counts.proposals }}</b>待审</span>
          </div>
          <div class="dm-stage-bar"><div :style="{ width: `${(p.stageDone / Math.max(1, p.stages.length)) * 100}%` }"></div></div>
          <div class="dm-muted" style="font-size:11px;margin-top:8px">{{ kindLabel(p.kind) }} · {{ p.aspect }} · {{ fmt(p.updated_at) }}</div>
        </div>
      </div>
      <el-empty v-if="!paged.length" :description="store.projects.length ? '没有匹配的项目' : '还没有项目，点击右上角新建'" />
    </div>

    <div v-if="filtered.length > pageSize" class="dm-shelf__pager">
      <el-pagination layout="prev, pager, next" :total="filtered.length" :page-size="pageSize" v-model:current-page="page" background />
    </div>

    <!-- 与原版工作台新建项目流程对齐：从选题开始 / 从剧本开始 / 自由模式 -->
    <el-dialog v-model="dialog" title="新建项目" width="760px" destroy-on-close class="dm-new-project">
      <div class="dm-start-modes">
        <button v-for="m in START_MODES" :key="m.id" type="button" class="dm-start-mode"
                :class="{ 'is-active': startMode === m.id }" @click="startMode = m.id">
          <span class="dm-start-mode__icon" v-html="m.icon" />
          <span class="dm-start-mode__text"><b>{{ m.label }}</b><small>{{ m.hint }}</small></span>
        </button>
      </div>
      <div class="dm-stage-strip">
        <span v-for="(s, i) in CANON_STAGES" :key="s.id"><i>{{ i + 1 }}</i>{{ s.label }}</span>
      </div>

      <!-- 从选题开始 -->
      <div v-if="startMode === 'topic'" style="margin-top:16px">
        <el-form :model="form" label-width="108px">
          <el-form-item label="创作方向">
            <el-input v-model="form.logline" type="textarea" :rows="4"
                      placeholder="题材、主角、核心冲突、受众与调性……提交后自动调用 Agent 生成选题设定" />
          </el-form-item>
          <el-row :gutter="10">
            <el-col :span="8"><el-form-item label="画幅"><el-select v-model="form.aspect" style="width:100%" @change="onAspect"><el-option v-for="(v,k) in ASPECT_PRESETS" :key="k" :label="v.label" :value="k" /></el-select></el-form-item></el-col>
            <el-col :span="16"><el-form-item label="临时项目名"><el-input v-model="form.name" placeholder="选填，默认「未命名项目」，生成选题后可修改" /></el-form-item></el-col>
          </el-row>
          <el-form-item label="工作空间目录">
            <div style="display:flex;gap:8px;width:100%">
              <el-input :model-value="form.workspace_dir" readonly placeholder="选填，点击「浏览…」选择本项目的资产存储目录" />
              <el-button @click="folderPickerOpen = true">浏览…</el-button>
              <el-button v-if="form.workspace_dir" @click="form.workspace_dir = ''">清空</el-button>
            </div>
            <div class="dm-muted" style="font-size:11px">选择后，该项目生成的图片/音频/视频与上传文件将保存在所选目录的 media\ 下。</div>
          </el-form-item>
        </el-form>
      </div>

      <!-- 从剧本开始：上传剧本并自动立项 -->
      <div v-else-if="startMode === 'script'" style="margin-top:16px">
        <div class="dm-script-drop" :class="{ 'is-busy': uploading, 'is-dragover': dragOver }" @click="pickScript"
             @dragenter.prevent="dragOver = true" @dragover.prevent="dragOver = true"
             @dragleave.prevent="dragOver = false" @drop.prevent="onScriptDrop">
          <template v-if="uploading">
            <div class="dm-script-drop__icon"><el-icon class="is-loading"><Loading /></el-icon></div>
            <div class="dm-script-drop__title">正在读取剧本内容…</div>
          </template>
          <template v-else-if="script.filePath">
            <div class="dm-script-drop__icon"><el-icon><Document /></el-icon></div>
            <div class="dm-script-drop__title">{{ script.name || '已上传剧本' }}</div>
            <div class="dm-sub">{{ script.charCount >= 0 ? `${script.charCount} 字` : '' }} · 点击或拖拽可重新选择</div>
            <el-tag v-if="script.overCharLimit" type="warning" size="small" style="margin-top:6px">字数超出建议（5 万字），已选择继续</el-tag>
          </template>
          <template v-else>
            <div class="dm-script-drop__icon"><el-icon><UploadFilled /></el-icon></div>
            <div class="dm-script-drop__title"> 上传剧本 </div>
            <div class="dm-sub">支持 pdf、docx、doc、txt、md，可拖拽到此处，或点击下方按钮选择文件。</div>
            <el-button type="primary" size="small" style="margin-top:10px" @click.stop="pickScript">浏览添加剧本</el-button>
          </template>
        </div>
        <div v-if="scriptError" class="dm-script-error">{{ scriptError }}</div>
        <input ref="scriptInput" type="file" accept=".pdf,.docx,.doc,.txt,.md" style="display:none" @change="onScriptFile" />
        <div class="dm-muted" style="font-size:11px;margin:6px 0 12px">温馨提示：建议正文不超过 5 万字，上传后自动按「从剧本开始」立项并生成选题。</div>

        <el-form v-if="script.filePath" :model="form" label-width="108px">
          <el-row :gutter="10">
            <el-col :span="12"><el-form-item label="项目名称"><el-input v-model="form.name" :placeholder="script.projectName || '默认取剧本文件名'" /></el-form-item></el-col>
            <el-col :span="12"><el-form-item label="画幅"><el-select v-model="form.aspect" style="width:100%" @change="onAspect"><el-option v-for="(v,k) in ASPECT_PRESETS" :key="k" :label="v.label" :value="k" /></el-select></el-form-item></el-col>
          </el-row>
          <el-row :gutter="10">
            <el-col :span="8"><el-form-item label="改编幅度"><el-select v-model="script.adapt" style="width:100%"><el-option v-for="a in ADAPT_LEVELS" :key="a.value" :label="a.label" :value="a.value" /></el-select></el-form-item></el-col>
            <el-col :span="8"><el-form-item label="画风参考"><el-select v-model="script.artStyle" style="width:100%"><el-option v-for="a in ART_STYLES" :key="a.value" :label="a.label" :value="a.value" /></el-select></el-form-item></el-col>
            <el-col :span="8"><el-form-item label="每集时长">
              <el-select v-model="script.durationPick" style="width:100%"><el-option v-for="d in DURATION_CHOICES" :key="d.value" :label="d.label" :value="d.value" /></el-select>
            </el-form-item></el-col>
          </el-row>
          <el-row v-if="script.durationPick === 'custom'" :gutter="10">
            <el-col :span="12"><el-form-item label="自定义时长"><el-input-number v-model="script.customMinutes" :min="1" :max="60" style="width:100%" /><span class="dm-muted" style="font-size:11px">分钟 / 集</span></el-form-item></el-col>
          </el-row>
          <div class="dm-muted" style="font-size:11px;margin:-4px 0 12px 108px">每集时长由模型根据原文剧情决定，不要默认成固定的分钟数。</div>
          <el-form-item label="补充说明"><el-input v-model="script.notes" type="textarea" :rows="2" placeholder="选填，附加到自动发送的立项指令中" /></el-form-item>
          <el-form-item label="工作空间目录">
            <div style="display:flex;gap:8px;width:100%">
              <el-input :model-value="form.workspace_dir" readonly placeholder="选填" />
              <el-button @click="folderPickerOpen = true">浏览…</el-button>
              <el-button v-if="form.workspace_dir" @click="form.workspace_dir = ''">清空</el-button>
            </div>
          </el-form-item>
        </el-form>
      </div>

      <!-- 自由模式：完整参数 -->
      <div v-else style="margin-top:16px">
        <el-form :model="form" label-width="108px">
          <el-form-item label="项目名称"><el-input v-model="form.name" placeholder="填写剧名，创建后可在选题页修改" /></el-form-item>
          <el-form-item label="创作方向"><el-input v-model="form.logline" type="textarea" :rows="2" placeholder="一段话说明这部片子要做成什么样" /></el-form-item>
          <el-form-item label="工作空间目录">
            <div style="display:flex;gap:8px;width:100%">
              <el-input :model-value="form.workspace_dir" readonly placeholder="选填，点击「浏览…」选择本项目的资产存储目录" />
              <el-button @click="folderPickerOpen = true">浏览…</el-button>
              <el-button v-if="form.workspace_dir" @click="form.workspace_dir = ''">清空</el-button>
            </div>
            <div class="dm-muted" style="font-size:11px">选择后，该项目生成的图片/音频/视频与上传文件将保存在所选目录的 media\ 下；不选则使用默认工作区。</div>
          </el-form-item>
          <el-row :gutter="10">
            <el-col :span="12"><el-form-item label="画幅"><el-select v-model="form.aspect" style="width:100%" @change="onAspect"><el-option v-for="(v,k) in ASPECT_PRESETS" :key="k" :label="v.label" :value="k" /></el-select></el-form-item></el-col>
            <el-col :span="12"><el-form-item label="分辨率"><div style="display:flex;gap:6px;width:100%"><el-input-number v-model="form.width" :min="64" :max="4096" controls-position="right" style="width:50%" /><el-input-number v-model="form.height" :min="64" :max="4096" controls-position="right" style="width:50%" /></div></el-form-item></el-col>
          </el-row>
          <el-row :gutter="10">
            <el-col :span="8"><el-form-item label="集数"><el-input-number v-model="form.episode_count" :min="1" :max="200" style="width:100%" /></el-form-item></el-col>
            <el-col :span="8"><el-form-item label="每集分钟"><el-input-number v-model="form.duration_minutes" :min="0" :max="60" style="width:100%" /><div class="dm-muted" style="font-size:11px">0 = 由模型决定</div></el-form-item></el-col>
            <el-col :span="8"><el-form-item label="帧率"><el-select v-model="form.fps" style="width:100%"><el-option :value="24" label="24 fps" /><el-option :value="25" label="25 fps" /><el-option :value="30" label="30 fps" /></el-select></el-form-item></el-col>
          </el-row>
          <el-row :gutter="10">
            <el-col :span="12"><el-form-item label="对白语言"><el-select v-model="form.dialogue_lang" style="width:100%"><el-option label="中文 (zh-CN)" value="zh" /><el-option label="English" value="en" /></el-select></el-form-item></el-col>
            <el-col :span="12"><el-form-item label="默认出镜"><el-select v-model="form.default_shot_mode" style="width:100%"><el-option v-for="m in SHOT_MODES" :key="m.value" :label="m.label" :value="m.value" /></el-select></el-form-item></el-col>
          </el-row>
          <el-form-item label="风格锁定"><el-input v-model="form.style_lock" type="textarea" :rows="2" placeholder="角色画风、色调约束，生成资产时保持一致" /></el-form-item>
        </el-form>
      </div>
      <template #footer>
        <el-button @click="dialog=false">取消</el-button>
        <el-button type="primary" :loading="creating" @click="create">{{ submitLabel }}</el-button>
      </template>
    </el-dialog>
    <FolderPickerDialog v-model="folderPickerOpen" title="选择项目工作空间目录"
                        :initial-path="form.workspace_dir" @confirm="p => form.workspace_dir = p" />
  </div>
</template>

<script setup>
import { ref, reactive, computed } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { useStudio } from '../store/studio';
import { api } from '../api/client';
import { ASPECT_PRESETS, SHOT_MODES, KIND_OPTIONS as KINDS } from '../common/specs';
import FolderPickerDialog from '../components/FolderPickerDialog.vue';
const store = useStudio();
const router = useRouter();
const dialog = ref(false);
const folderPickerOpen = ref(false);
const importInput = ref(null);
const scriptInput = ref(null);
const keyword = ref('');
const kindFilter = ref('');
const sortBy = ref('updated');
const pinnedOnly = ref(false);
const page = ref(1);
const pageSize = 12;
const startMode = ref('topic');
const creating = ref(false);
const uploading = ref(false);
const dragOver = ref(false);
const scriptError = ref('');

const START_MODES = [
  { id: 'topic', label: '从选题开始', hint: '题材 · 受众 · 调性', icon: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 13.2 3.4 11 11.2 3.2a1.2 1.2 0 0 1 1.7 0l.9.9a1.2 1.2 0 0 1 0 1.7L6 13.6 3.8 14 3 13.2z"/></svg>' },
  { id: 'script', label: '从剧本开始', hint: '导入剧本 · 立项拆集', icon: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M4 2.5h5.2L12 5.3V13a.5.5 0 0 1-.5.5h-7.5A.5.5 0 0 1 3.5 13V3a.5.5 0 0 1 .5-.5z"/><path d="M9 2.6V5.2h2.6M5.2 8h5.6M5.2 10.4h4"/></svg>' },
  { id: 'chat', label: '自由模式', hint: '完整参数设置', icon: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 3.5h10v7H6.2L3 13.2V3.5z"/></svg>' },
];
const CANON_STAGES = [
  { id: 'topic', label: '选题' }, { id: 'outline', label: '大纲' }, { id: 'script', label: '剧本' },
  { id: 'assets', label: '资产' }, { id: 'board', label: '分镜' }, { id: 'video', label: '导演包' },
];
const ADAPT_LEVELS = [
  { value: 'extract', label: '提炼改编（抽核）' }, { value: 'faithful', label: '忠实还原' }, { value: 'rewrite', label: '深度改编' },
];
const ART_STYLES = [
  { value: 'semi', label: '半写实影视质感' }, { value: 'realistic', label: '写实电影' },
  { value: 'anime', label: '二次元动画' }, { value: 'ink', label: '国风手绘' },
];
const DURATION_CHOICES = [
  { value: 'auto', label: '由模型决定' }, { value: 2, label: '2 分钟' },
  { value: 3, label: '3 分钟' }, { value: 5, label: '5 分钟' }, { value: 'custom', label: '自定义时长' },
];
const form = reactive({
  name: '', logline: '', kind: 'short_drama', workspace_dir: '',
  aspect: '9:16', width: ASPECT_PRESETS['9:16'].width, height: ASPECT_PRESETS['9:16'].height,
  fps: 24, episode_count: 1, duration_minutes: 0, dialogue_lang: 'zh',
  default_shot_mode: 'r2v', style_lock: '',
});
const script = reactive({ filePath: '', name: '', preview: '', charCount: -1, overCharLimit: false, projectName: '', adapt: 'extract', artStyle: 'semi', durationPick: 'auto', customMinutes: 3, notes: '' });
function onAspect(k) {
  const preset = ASPECT_PRESETS[k];
  if (preset) { form.width = preset.width; form.height = preset.height; }
}
function openCreate(mode = 'topic') {
  startMode.value = mode;
  dialog.value = true;
}

const submitLabel = computed(() => startMode.value === 'topic' ? '从选题开始创作' : startMode.value === 'script' ? '导入剧本并立项' : '创建并进入选题');
const adaptLabel = computed(() => ADAPT_LEVELS.find(a => a.value === script.adapt)?.label || '提炼改编');
const scriptDurationLine = computed(() => {
  if (script.durationPick === 'auto' || script.durationPick === '') return '';
  if (script.durationPick === 'custom') return `${Number(script.customMinutes) || 0} 分钟`;
  return `${script.durationPick} 分钟`;
});
const scriptDurationSeconds = computed(() => {
  const n = script.durationPick === 'custom' ? Number(script.customMinutes) : Number(script.durationPick);
  return n > 0 ? Math.round(n * 60) : 0;
});
function buildScriptPrompt() {
  const lines = ['请根据已上传的原文，分析故事并生成选题。', `改编幅度：${adaptLabel.value}`, `画幅：${form.aspect}`];
  if (scriptDurationLine.value) lines.push(`每集时长：${scriptDurationLine.value}`);
  if (String(script.notes || '').trim()) lines.push(`补充说明：${String(script.notes).trim()}`);
  return lines.join('\n');
}

const pendingTotal = computed(() => store.projects.reduce((s, p) => s + (p.counts?.proposals || 0), 0));
const kindLabel = k => KINDS.find(x => x.value === k)?.label || k || '短剧';
const modeLabel = p => {
  const extra = typeof p.extra === 'string' ? (() => { try { return JSON.parse(p.extra); } catch { return {}; } })() : (p.extra || {});
  const m = extra.mode || p.mode;
  return START_MODES.find(x => x.id === m)?.label || (m === 'free' ? '自由模式' : '');
};
const filtered = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  let rows = store.projects.filter(p => {
    if (kindFilter.value && p.kind !== kindFilter.value) return false;
    if (pinnedOnly.value && !p.pinned) return false;
    if (kw && ![p.name, p.logline, p.id].some(x => String(x || '').toLowerCase().includes(kw))) return false;
    return true;
  });
  rows = [...rows].sort((a, b) => {
    if (pinnedOnly.value === false && a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (sortBy.value === 'created') return (b.created_at || 0) - (a.created_at || 0);
    if (sortBy.value === 'name') return String(a.name).localeCompare(String(b.name), 'zh-CN');
    if (sortBy.value === 'shots') return (b.counts?.shots || 0) - (a.counts?.shots || 0);
    return (b.updated_at || 0) - (a.updated_at || 0);
  });
  return rows;
});
const paged = computed(() => filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize));
const posterStyle = p => p.pinned ? { borderColor: '#e8c98a' } : {};

function open(id) { router.push(`/projects/${id}/topic`); }
function fmt(ts) { return ts ? new Date(ts).toLocaleString('zh-CN') : '—'; }
function pickScript() { scriptInput.value?.click(); }
function onScriptDrop(e) { dragOver.value = false; const f = e.dataTransfer?.files?.[0]; if (f) uploadScriptFile(f); }
function onScriptFile(e) { const f = e.target.files?.[0]; if (f) uploadScriptFile(f); e.target.value = ''; }
function readAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}
async function uploadScriptFile(file) {
  uploading.value = true;
  scriptError.value = '';
  try {
    const dataBase64 = await readAsBase64(file);
    const res = await api.uploadScript(file.name, dataBase64, '');
    Object.assign(script, res, {
      filePath: res.filePath || res.path || '',
      adapt: script.adapt, artStyle: script.artStyle, durationPick: 'auto', customMinutes: 3, notes: '',
    });
    form.name = res.projectName || '';
    ElMessage.success(`剧本已读取：${script.name}（${script.charCount} 字）`);
    if (res.overCharLimit) ElMessage.warning('字数超出建议（5 万字），已选择继续');
  } catch (e) {
    scriptError.value = e.response?.data?.error || e.message || '剧本上传失败';
    ElMessage.error(scriptError.value);
  }
  finally { uploading.value = false; }
}
async function create() {
  if (creating.value) return;
  if (startMode.value === 'topic' && !form.logline.trim()) return ElMessage.warning('请先填写创作方向');
  if (startMode.value === 'script') {
    if (!script.filePath) return ElMessage.warning('请先上传剧本');
    if (script.durationPick === 'custom' && !Number(script.customMinutes)) return ElMessage.warning('请先填写自定义的每集时长');
  }
  if (startMode.value === 'chat' && !form.name.trim()) return ElMessage.warning('请填写项目名称');
  creating.value = true;
  try {
    const mode = startMode.value === 'chat' ? 'free' : startMode.value;
    const payload = { ...form, mode, episode_duration_sec: Math.max(0, Number(form.duration_minutes) || 0) * 60 };
    let autoPrompt = '';
    let skillKey = 'drama-topic';
    if (mode === 'topic') {
      payload.name = form.name.trim() || '未命名项目';
      payload.logline = form.logline.trim();
      payload.episodePlan = { source: 'topic' };
      autoPrompt = `请根据以下创作方向生成选题设定。\n${form.logline.trim()}`;
    } else if (mode === 'script') {
      payload.name = form.name.trim() || script.projectName || String(script.name || '').replace(/\.[^.]+$/, '') || '未命名项目';
      payload.logline = '从剧本开始';
      payload.novelFilePath = script.filePath;
      payload.scriptFileName = script.name;
      payload.episode_duration_sec = scriptDurationSeconds.value;
      payload.extra = {
        mode: 'script', adapt: script.adapt, artStyle: script.artStyle,
        episodeDurationAsk: scriptDurationLine.value,
        topic: { episodeDuration: scriptDurationLine.value },
        novelFilePath: script.filePath,
      };
      autoPrompt = buildScriptPrompt();
      skillKey = 'drama-topic-from-script';
    }
    const p = await api.createProject(payload);
    dialog.value = false;
    Object.assign(form, { name: '', logline: '', workspace_dir: '', style_lock: '', episode_count: 1, duration_minutes: 0 });
    Object.assign(script, { filePath: '', name: '', preview: '', charCount: -1, overCharLimit: false, projectName: '', notes: '' });
    onAspect(form.aspect);
    await store.refreshProjects();
    if (autoPrompt) {
      try {
        const res = await api.generateAgent({
          project_id: p.id, skill_key: skillKey, instruction: autoPrompt,
          scriptOrigin: mode, stage: 'topic',
        });
        // 与原版一致：立项后即由 Agent 生成选题框架与资料；WebGUI 自动采用为草稿，
        // 进入项目即可看到完整选题内容，右侧智能 Agent 保留完整生成对话，仍需「确认完成」才进入大纲。
        if (res?.proposal?.id) await api.applyProposal(res.proposal.id, 'applied');
        ElMessage.success('智能 Agent 已生成项目选题框架与资料，可在右侧 Agent 查看');
      } catch (e) {
        ElMessage.warning(`项目已创建，自动立项未启动：${e.response?.data?.error || e.message}`);
      }
    }
    open(p.id);
  } catch (e) { ElMessage.error(e.response?.data?.error || e.message); }
  finally { creating.value = false; }
}
async function togglePin(p) {
  await api.patchProject(p.id, { extra: { pinned: !p.pinned } });
  await store.refreshProjects();
}
async function duplicate(p) {
  try {
    const copy = await api.duplicateProject(p.id);
    await store.refreshProjects();
    ElMessage.success(`已复制为「${copy.name}」`);
  } catch (e) { ElMessage.error(e.response?.data?.error || e.message); }
}
async function exportPkg(p) {
  try {
    const pkg = await api.exportProject(p.id);
    const blob = new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${p.name || 'project'}.dmproj.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    ElMessage.success('项目包已导出（含全部数据表）');
  } catch (e) { ElMessage.error(e.response?.data?.error || e.message); }
}
function pickImport() { importInput.value?.click(); }
async function onImportFile(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const pkg = JSON.parse(await file.text());
    const p = await api.importProject(pkg);
    await store.refreshProjects();
    ElMessage.success(`已导入为新项目「${p.name}」，原有项目未受影响`);
  } catch (err) { ElMessage.error(err.response?.data?.error || err.message || '项目包解析失败'); }
  e.target.value = '';
}
async function remove(p) {
  try {
    await ElMessageBox.confirm(`删除「${p.name}」及本地素材？不可恢复。`, '删除项目', { type: 'warning', confirmButtonText: '删除项目', cancelButtonText: '取消' });
  } catch { return; }
  await api.deleteProject(p.id);
  await store.refreshProjects();
  ElMessage.success('项目已经删除');
}
</script>

<style scoped>
.dm-start-modes { display: flex; gap: 10px; }
.dm-start-mode { flex: 1; display: flex; align-items: center; gap: 10px; padding: 12px 14px; border: 1px solid var(--el-border-color); border-radius: 10px; background: var(--el-bg-color); cursor: pointer; text-align: left; transition: .15s; }
.dm-start-mode:hover { border-color: var(--el-color-primary-light-5); }
.dm-start-mode.is-active { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); box-shadow: 0 0 0 1px var(--el-color-primary) inset; }
.dm-start-mode__icon { width: 34px; height: 34px; display: inline-flex; align-items: center; justify-content: center; border-radius: 8px; background: var(--el-fill-color); color: var(--el-color-primary); flex: none; }
.dm-start-mode__icon :deep(svg) { width: 18px; height: 18px; }
.dm-start-mode__text { display: flex; flex-direction: column; gap: 2px; }
.dm-start-mode__text b { font-size: 14px; color: var(--el-text-color-primary); }
.dm-start-mode__text small { font-size: 11px; color: var(--el-text-color-secondary); }
.dm-stage-strip { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
.dm-stage-strip span { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; color: var(--el-text-color-secondary); background: var(--el-fill-color-light); border-radius: 12px; padding: 3px 9px 3px 4px; }
.dm-stage-strip i { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; border-radius: 50%; background: var(--el-color-primary-light-8); color: var(--el-color-primary); font-style: normal; font-size: 10px; }
.dm-script-drop { border: 1px dashed var(--el-border-color); border-radius: 10px; padding: 18px; text-align: center; cursor: pointer; background: var(--el-fill-color-lighter); transition: .15s; }
.dm-script-drop:hover, .dm-script-drop.is-dragover, .dm-script-drop.is-busy { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
.dm-script-drop__icon { font-size: 26px; color: var(--el-color-primary); margin-bottom: 6px; }
.dm-script-drop__title { font-size: 14px; font-weight: 600; color: var(--el-text-color-primary); }
.dm-script-error { margin-top: 6px; font-size: 12px; color: #f27a7a; }
.dm-mode-tag { font-size: 10px; font-weight: 400; color: var(--el-color-primary); border: 1px solid var(--el-color-primary-light-7); background: var(--el-color-primary-light-9); border-radius: 4px; padding: 0 5px; vertical-align: middle; }
</style>
