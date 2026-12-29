<template>
  <div v-if="store.studio?.project" class="dm-card">
    <div class="dm-head-row" style="margin-bottom:16px">
      <div>
        <h2 class="dm-page-title" style="font-size:19px">项目设置 · {{ p.name }}</h2>
        <div class="dm-sub" style="margin:0">创建于 {{ fmt(p.created_at) }} · {{ p.id }} · 与桌面端共享字段</div>
      </div>
      <div style="display:flex;gap:8px">
        <el-button @click="router.push(`/projects/${p.id}/topic`)">返回工作台</el-button>
        <el-button type="primary" :loading="saving" @click="save"><el-icon><Check /></el-icon> 保存设置</el-button>
      </div>
    </div>

    <div class="dm-split">
      <div>
        <div class="dm-subcard">
          <h4>作品标识</h4>
          <el-form :model="form" label-width="110px">
            <el-form-item label="作品名称"><el-input v-model="form.name" maxlength="80" /></el-form-item>
            <el-form-item label="一句话说明"><el-input v-model="form.logline" type="textarea" :rows="2" placeholder="一句话说明这部作品在讲什么" /></el-form-item>
            <el-form-item label="项目类型"><el-select v-model="form.kind" style="width:220px"><el-option v-for="k in KINDS" :key="k.value" :label="k.label" :value="k.value" /></el-select></el-form-item>
            <el-form-item label="风格锁定"><el-input v-model="form.style_lock" type="textarea" :rows="3" placeholder="画风、色彩、人物一致性的硬约束" /></el-form-item>
            <el-form-item label="对白语言"><el-select v-model="form.dialogue_lang" style="width:160px"><el-option label="中文" value="zh" /><el-option label="English" value="en" /><el-option label="日文" value="ja" /></el-select></el-form-item>
          </el-form>
        </div>

        <div class="dm-subcard">
          <h4>资产存储目录</h4>
          <el-form label-width="110px">
            <el-form-item label="工作空间目录">
              <div style="display:flex;gap:8px;width:100%">
                <el-input :model-value="p.extra?.workspace_dir || ''" readonly
                          placeholder="未单独指定，使用默认工作区" />
                <el-button @click="workspacePickerOpen = true">浏览…</el-button>
                <el-button v-if="p.extra?.workspace_dir" @click="clearWorkspace">恢复默认</el-button>
              </div>
              <div class="dm-muted" style="font-size:11px">设置后，本项目新生成的图片/音频/视频与上传文件会保存在所选目录的 media\ 下；已有媒体仍可从原位置读取，不会自动迁移。</div>
            </el-form-item>
          </el-form>
        </div>

        <div class="dm-subcard">
          <h4>画幅与镜头规格</h4>
          <el-form :model="form" label-width="110px">
            <el-row :gutter="12">
              <el-col :span="8"><el-form-item label="画幅"><el-select v-model="form.aspect" @change="applyAspect"><el-option v-for="(v,k) in ASPECT_PRESETS" :key="k" :label="v.label" :value="k" /></el-select></el-form-item></el-col>
              <el-col :span="8"><el-form-item label="宽 × 高"><div class="dm-inline-form"><el-input-number v-model="form.width" :min="64" :max="4096" size="small" /><span>×</span><el-input-number v-model="form.height" :min="64" :max="4096" size="small" /></div></el-form-item></el-col>
              <el-col :span="8"><el-form-item label="帧率"><el-select v-model="form.fps"><el-option :value="24" label="24 fps" /><el-option :value="25" label="25 fps" /><el-option :value="30" label="30 fps" /></el-select></el-form-item></el-col>
            </el-row>
            <el-row :gutter="12">
              <el-col :span="8"><el-form-item label="单集时长(秒)"><el-input-number v-model="form.episode_duration_sec" :min="0" :max="3600" /><div class="dm-muted" style="font-size:11px">0 = 由模型决定</div></el-form-item></el-col>
              <el-col :span="8"><el-form-item label="单镜时长下限"><el-input-number v-model="form.shotDurationMin" :min="1" :max="60" /></el-form-item></el-col>
              <el-col :span="8"><el-form-item label="单镜时长上限"><el-input-number v-model="form.shotDurationMax" :min="2" :max="60" /></el-form-item></el-col>
            </el-row>
            <el-form-item label="默认出镜模式"><el-select v-model="form.default_shot_mode" style="width:220px"><el-option label="参考生视频 r2v" value="r2v" /><el-option label="首尾帧 fl2v" value="fl2v" /><el-option label="文生视频 t2v" value="t2v" /></el-select></el-form-item>
          </el-form>
        </div>

        <div class="dm-subcard">
          <h4>分集计划</h4>
          <div class="dm-inline-form" style="margin-bottom:10px">
            <span class="dm-muted">当前 {{ store.studio.episodes?.length || 0 }} 集</span>
            <el-tag size="small" effect="plain">{{ form.episode_mode === 'multi' ? '多集模式' : '单集模式' }}</el-tag>
            <el-tag v-if="form.episodePlanLocked" size="small" type="warning">已由选题确认，锁定集数</el-tag>
          </div>
          <el-form :model="form" label-width="110px">
            <el-form-item label="总集数"><el-input-number v-model="form.episode_count" :min="1" :max="200" @change="onEpisodeCount" /></el-form-item>
            <el-form-item label="分集计划"><el-input v-model="form.episodePlan" type="textarea" :rows="3" placeholder="选填：每集梗概与付费卡点" /></el-form-item>
            <el-form-item label="集数来源"><el-select v-model="form.episodeSource" style="width:220px"><el-option label="项目设置手动确定" value="manual" /><el-option label="由选题确认" value="topic" /></el-select></el-form-item>
          </el-form>
        </div>

        <div class="dm-subcard">
          <h4>项目级生成偏好（Provider 记忆）</h4>
          <el-form :model="form" label-width="110px">
            <el-form-item label="图片服务商 ID"><el-input v-model="form.imageProviderId" placeholder="对应设置中的服务商 id" /></el-form-item>
            <el-form-item label="默认图片模型"><el-input v-model="form.imageDefaultId" placeholder="对应设置中的工作流 id" /></el-form-item>
            <el-form-item label="参考图路径"><el-input v-model="form.referenceImages" placeholder="多个路径用英文逗号分隔" /></el-form-item>
            <el-form-item label="工作流参数"><el-input v-model="form.workflowValues" type="textarea" :rows="2" placeholder="JSON，例如 steps 20" /></el-form-item>
          </el-form>
        </div>
      </div>

      <div>
        <div class="dm-subcard">
          <h4>电影海报封面</h4>
          <div class="dm-tile__poster" style="aspect-ratio:3/4;border-radius:8px;border:1px solid var(--dm-border)">
            <img v-if="form.coverUrl" :src="form.coverUrl" style="width:100%;height:100%;object-fit:cover" />
            <div v-else class="dm-tile__blank"><span>{{ (form.name || '项').slice(0,1) }}</span><small>暂无海报</small></div>
          </div>
          <el-input v-model="form.coverPrompt" type="textarea" :rows="3" style="margin-top:10px" placeholder="电影海报，片名《…》，无文字，无水印，无字幕" />
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
            <el-button size="small" type="primary" :loading="generating" @click="genCover">生成海报</el-button>
            <el-button size="small" @click="pickCover">上传封面</el-button>
            <el-button size="small" @click="usePromptCover">使用提示词</el-button>
            <input ref="coverInput" type="file" accept="image/*" style="display:none" @change="onCoverFile" />
          </div>
          <div class="dm-muted" style="font-size:11px;margin-top:8px">封面路径：{{ form.cover || '未设置' }}</div>
        </div>
        <div class="dm-subcard">
          <h4>封面历史（{{ coverHistory.length }}）</h4>
          <div v-if="!coverHistory.length" class="dm-muted" style="font-size:12px">暂无历史记录</div>
          <div v-for="h in coverHistory" :key="h.id" style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
            <img v-if="h.payload?.cover" :src="mediaUrl(h.payload.cover)" style="width:34px;height:46px;object-fit:cover;border-radius:4px" />
            <div style="flex:1;min-width:0">
              <div style="font-size:11px;color:var(--dm-gold)">{{ h.payload?.providerName || '历史封面' }}</div>
              <div class="dm-muted" style="font-size:10px">{{ fmt(h.created_at) }}</div>
            </div>
            <el-button size="small" text @click="restoreCover(h.id)">恢复</el-button>
          </div>
        </div>
      </div>
    </div>
  </div>
  <FolderPickerDialog v-model="workspacePickerOpen" title="选择本项目资产存储目录"
                      :initial-path="p?.extra?.workspace_dir || ''" @confirm="setWorkspace" />
</template>

<script setup>
import { computed, ref, reactive, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import FolderPickerDialog from '../components/FolderPickerDialog.vue';
import { useStudio } from '../store/studio';
import { api } from '../api/client';
import { ASPECT_PRESETS, SHOT_MODES, KIND_OPTIONS as KINDS } from '../common/specs';
const store = useStudio();
const p = computed(() => store.studio?.project);
const route = useRoute();
const router = useRouter();
const saving = ref(false);
const generating = ref(false);
const coverHistory = ref([]);
const coverInput = ref(null);
const workspacePickerOpen = ref(false);
const form = reactive({
  name: '', logline: '', kind: 'short_drama', style_lock: '', dialogue_lang: 'zh',
  aspect: '9:16', width: 480, height: 864, fps: 24, episode_duration_sec: 60,
  shotDurationMin: 3, shotDurationMax: 10, default_shot_mode: 'r2v',
  episode_mode: 'single', episode_count: 1, episodePlan: '', episodePlanLocked: false, episodeSource: 'manual',
  cover: '', coverUrl: '', coverPrompt: '', coverRev: 0,
  imageProviderId: '', imageDefaultId: '', referenceImages: '', workflowValues: '',
});
const fmt = ts => ts ? new Date(ts).toLocaleString('zh-CN') : '—';
const mediaUrl = rel => `/api/media/${String(rel).replace(/^\/?media\//, '')}`;

async function setWorkspace(path) {
  try {
    await api.setProjectWorkspace(p.value.id, path);
    ElMessage.success('已更新本项目资产存储目录');
    await store.openProject(p.value.id);
  } catch (e) { ElMessage.error(e.response?.data?.error || e.message || '设置失败'); }
}
async function clearWorkspace() {
  try {
    await api.patchProject(p.value.id, { extra: { workspace_dir: '' } });
    ElMessage.success('已恢复默认工作区');
    await store.openProject(p.value.id);
  } catch (e) { ElMessage.error(e.response?.data?.error || e.message || '设置失败'); }
}

function load() {
  const p = store.studio?.project;
  if (!p) return;
  const ex = p.extra || {};
  const plan = store.studio.meta?.data?.episodePlan || {};
  Object.assign(form, {
    name: p.name || '', logline: p.logline || '', kind: p.kind || 'short_drama',
    style_lock: p.style_lock || '', dialogue_lang: p.dialogue_lang || 'zh',
    aspect: p.aspect || '9:16', width: p.width || 480, height: p.height || 864, fps: p.fps || 24,
    episode_duration_sec: p.episode_duration_sec ?? 60,
    shotDurationMin: ex.shotDurationMin ?? 3, shotDurationMax: ex.shotDurationMax ?? 10,
    default_shot_mode: p.default_shot_mode || 'r2v',
    episode_mode: p.episode_mode || 'single', episode_count: store.studio.episodes?.length || 1,
    episodePlan: typeof plan === 'string' ? plan : (plan.text || ''),
    episodePlanLocked: Boolean(plan.locked),
    episodeSource: plan.source || (ex.episodeSource || 'manual'),
    cover: p.cover || '', coverUrl: p.coverUrl || '',
    coverPrompt: ex.coverPrompt || `电影海报，片名《${p.name}》，${p.logline || ''}，无文字，无水印，无字幕`,
    coverRev: ex.coverRev || 0,
    imageProviderId: ex.imageProviderId || '', imageDefaultId: ex.imageDefaultId || '',
    referenceImages: Array.isArray(ex.referenceImages) ? ex.referenceImages.join(', ') : (ex.referenceImages || ''),
    workflowValues: typeof ex.workflowValues === 'object' ? JSON.stringify(ex.workflowValues) : (ex.workflowValues || ''),
  });
  api.coverHistory(p.id).then(r => { coverHistory.value = r || []; }).catch(() => {});
}
watch(() => store.studio?.project?.id, load, { immediate: true });
watch(() => store.studio?.project?.updated_at, () => { if (store.studio?.project) load(); });

function applyAspect() {
  const preset = ASPECT_PRESETS[form.aspect];
  if (preset) { form.width = preset.width; form.height = preset.height; }
}
async function onEpisodeCount(n) {
  const p = store.studio?.project;
  if (!p || !n || n === store.studio.episodes?.length) return;
  await api.reconcileEpisodes(p.id, n);
  await store.openProject(p.id);
  ElMessage.success(`已调整为 ${n} 集`);
}
async function save() {
  const p = store.studio?.project;
  if (!p) return;
  saving.value = true;
  try {
    let workflowValues = {};
    try { workflowValues = form.workflowValues ? JSON.parse(form.workflowValues) : {}; } catch { return ElMessage.error('工作流参数不是合法 JSON'); }
    const extra = {
      ...(p.extra || {}),
      shotDurationMin: Number(form.shotDurationMin), shotDurationMax: Number(form.shotDurationMax),
      coverPrompt: form.coverPrompt, coverRev: Number(form.coverRev) + 1,
      imageProviderId: form.imageProviderId, imageDefaultId: form.imageDefaultId,
      referenceImages: form.referenceImages.split(/[,，]/).map(s => s.trim()).filter(Boolean),
      workflowValues,
      episodeSource: form.episodeSource,
    };
    await api.patchProject(p.id, {
      name: form.name, logline: form.logline, kind: form.kind,
      style_lock: form.style_lock, dialogue_lang: form.dialogue_lang,
      aspect: form.aspect, width: Number(form.width), height: Number(form.height), fps: Number(form.fps),
      episode_duration_sec: Number(form.episode_duration_sec), default_shot_mode: form.default_shot_mode,
      episode_mode: form.episode_count > 1 ? 'multi' : 'single',
      cover: form.cover, extra,
    });
    const meta = store.studio.meta?.data || {};
    await api.putDoc('meta', p.id, { ...meta, episodePlan: { text: form.episodePlan, locked: form.episodePlanLocked, source: form.episodeSource } });
    await store.openProject(p.id);
    await store.refreshProjects();
    ElMessage.success('设置已保存');
  } catch (e) { ElMessage.error(e.response?.data?.error || e.message); }
  finally { saving.value = false; }
}
function pickCover() { coverInput.value?.click(); }
async function onCoverFile(e) {
  const f = e.target.files?.[0];
  if (!f) return;
  try {
    const dataBase64 = await new Promise((res, rej) => {
      const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f);
    });
    const up = await api.uploadMedia(f.name, dataBase64, 'covers', store.studio?.project?.id);
    form.cover = up.path;
    form.coverUrl = up.url;
    await save();
    ElMessage.success('已设为项目封面');
  } catch (err) { ElMessage.error(err.response?.data?.error || err.message); }
  e.target.value = '';
}
async function usePromptCover() {
  form.cover = '';
  form.coverUrl = '';
  await save();
  ElMessage.success('已清除当前封面，可使用海报提示词生成');
}
async function genCover() {
  const p = store.studio?.project;
  if (!p) return;
  generating.value = true;
  try {
    const r = await api.generateCover(p.id, form.coverPrompt);
    form.cover = r.path; form.coverUrl = r.url;
    await store.openProject(p.id);
    ElMessage.success('海报已生成并设为项目封面');
  } catch (e) { ElMessage.error(e.response?.data?.error || e.message || '生成封面失败'); }
  finally { generating.value = false; }
}
async function restoreCover(hid) {
  const p = store.studio?.project;
  await api.restoreCover(p.id, hid);
  await store.openProject(p.id);
  load();
  ElMessage.success('已恢复历史封面');
}
</script>
