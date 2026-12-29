<template>
  <div class="dm-card" v-if="store.studio">
    <!-- ① 选题（由 Topic.vue 可视化编辑承载） -->
    <template v-if="stage==='topic'">
      <div class="dm-head-row"><h2 class="dm-gold" style="margin:0">① 选题设定</h2></div>
      <el-empty description="请通过选题页进行可视化编辑" />
    </template>

    <!-- ② 大纲 -->
    <template v-else-if="stage==='outline'">
      <div class="dm-head-row">
        <h2 class="dm-gold" style="margin:0">② 故事大纲</h2>
        <div style="display:flex;gap:8px">
          <el-radio-group v-model="viewMode" size="small">
            <el-radio-button value="visual">分集可视化</el-radio-button>
            <el-radio-button value="json">JSON 源码</el-radio-button>
          </el-radio-group>
          <el-button size="small" type="primary" @click="saveDoc('outline')">保存大纲</el-button>
          <el-button size="small" class="dm-agent-entry" @click="openAgent">💡 智能 Agent</el-button>
        </div>
      </div>
      <ProposalStrip :skill="store.scriptSkillFor('outline') || 'drama-01-outline'" :kinds="['outline']" title="大纲 Agent" placeholder="补充核心冲突、人物弧光或付费卡点" />
      <el-form v-if="viewMode==='json'" :model="doc" label-width="110px">
        <el-form-item label="大纲数据(JSON)">
          <el-input v-model="docText" type="textarea" :rows="12" spellcheck="false" />
        </el-form-item>
      </el-form>
      <div style="margin-top:12px">
        <h3 class="dm-gold" style="font-size:15px">分集大纲（{{ store.studio.outlineEpisodes.length }} / {{ store.studio.episodes.length }} 集）</h3>
        <el-table :data="store.studio.outlineEpisodes" size="small" border style="margin-top:8px">
          <el-table-column prop="episode_number" label="集" width="60" />
          <el-table-column prop="title" label="标题" />
          <el-table-column prop="logline" label="Logline" show-overflow-tooltip />
          <el-table-column prop="synopsis" label="梗概" show-overflow-tooltip />
          <el-table-column label="操作" width="180">
            <template #default="{row}">
              <el-button size="small" link type="primary" @click="editOutlineEp(row)">编辑</el-button>
              <el-button size="small" link type="danger" @click="delOutlineEp(row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
        <el-button size="small" plain style="margin-top:8px" @click="addOutlineEp">+ 新增分集大纲</el-button>
      </div>
    </template>

    <!-- ③ 剧本 -->
    <template v-else-if="stage==='script'">
      <div class="dm-head-row">
        <h2 class="dm-gold" style="margin:0">③ 剧本 · 场次（{{ store.studio.scenes.length }}）</h2>
        <div style="display:flex;gap:8px;align-items:center">
          <el-radio-group v-model="scriptSource" size="small" @change="onScriptSource">
            <el-radio-button value="scenes">场次模式</el-radio-button>
            <el-radio-button value="plain">原文模式</el-radio-button>
          </el-radio-group>
          <el-button size="small" type="primary" @click="addScene">+ 新增场次</el-button>
          <el-button size="small" class="dm-agent-entry" @click="openAgent">💡 智能 Agent</el-button>
        </div>
      </div>
      <ProposalStrip :skill="store.scriptSkillFor('script') || 'drama-04-script'" :kinds="['script']" title="剧本 Agent" placeholder="例如：按原文拆分场次，强化第 2 集冲突" />
      <template v-if="scriptSource==='plain'">
        <el-form label-width="90px">
          <el-form-item label="原剧本全文"><el-input v-model="plainScript" type="textarea" :rows="18" placeholder="粘贴完整剧本原文，可交由 Agent 拆分为场次与镜头" /></el-form-item>
          <el-form-item><el-button type="primary" @click="saveScriptPlain">保存原文</el-button></el-form-item>
        </el-form>
      </template>
      <template v-else>
        <el-table :data="store.studio.scenes" size="small" border>
          <el-table-column prop="number" label="# " width="55" />
          <el-table-column prop="heading" label="场景标题" width="180" />
          <el-table-column prop="action" label="动作" show-overflow-tooltip />
          <el-table-column prop="dialogue" label="对白" show-overflow-tooltip />
          <el-table-column prop="emotion" label="情绪" width="110" />
          <el-table-column label="时长" width="80"><template #default="{row}">{{ row.duration_sec ?? '—' }}s</template></el-table-column>
          <el-table-column label="操作" width="140">
            <template #default="{row}">
              <el-button size="small" link type="primary" @click="editScene(row)">编辑</el-button>
              <el-button size="small" link type="danger" @click="delScene(row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
        <el-empty v-if="!store.studio.scenes.length" description="暂无场次，等待 Agent 提案或手动录入" />
      </template>
    </template>

    <!-- ④ 资产（由 Assets.vue 承载） -->
    <template v-else-if="stage==='assets'">
      <div class="dm-head-row"><h2 class="dm-gold" style="margin:0">④ 资产设定</h2></div>
      <el-empty description="请通过资产页进行可视化编辑" />
    </template>

    <!-- ⑤ 分镜 -->
    <template v-else-if="stage==='board'">
      <div class="dm-head-row">
        <h2 class="dm-gold" style="margin:0">⑤ 分镜表（{{ store.studio.shots.length }} 镜）</h2>
        <div style="display:flex;gap:8px;align-items:center">
          <el-select v-model="episodeFilter" size="small" clearable placeholder="全部集" style="width:120px">
            <el-option v-for="e in store.studio.episodes" :key="e.id" :label="`第${e.number}集 ${e.title||''}`" :value="e.id" />
          </el-select>
          <el-button size="small" type="primary" @click="addShot">+ 新增镜头</el-button>
          <el-button size="small" plain @click="submitTask('storyboard')">分镜预览</el-button>
          <el-button size="small" plain @click="submitTask('episode_export')">导出成片</el-button>
          <el-button size="small" class="dm-agent-entry" @click="openAgent">💡 智能 Agent</el-button>
        </div>
      </div>
      <ProposalStrip skill="drama-05-board" :kinds="['board', 'video_prompt']" title="分镜 Agent" placeholder="例如：第 3 集加一个空镜、按 H3 格式写提示词" />
      <el-table :data="shotFiltered" size="small" border max-height="640">
        <el-table-column prop="number" label="#" width="55" />
        <el-table-column prop="duration_sec" label="秒" width="60" />
        <el-table-column prop="mode" label="模式" width="75" />
        <el-table-column prop="visual" label="画面" show-overflow-tooltip min-width="200" />
        <el-table-column prop="dialogue" label="对白" show-overflow-tooltip min-width="150" />
        <el-table-column prop="prompt_status" label="提示词" width="90" />
        <el-table-column label="成片" width="90">
          <template #default="{row}">
            <a v-if="row.extra?.video_path" :href="mediaUrl(row.extra.video_path)" target="_blank" style="color:#e8c98a">▶ 查看</a>
            <span v-else style="color:#5f7694">—</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="270">
          <template #default="{row}">
            <el-button size="small" link type="primary" @click="editShot(row)">编辑</el-button>
            <el-button size="small" link @click="openShotSetup(row)">出镜设置</el-button>
            <el-button size="small" link type="warning" @click="submitTask('shot_video', { shot_id: row.id, episode_id: row.episode_id })">生视频</el-button>
            <el-button size="small" link type="success" @click="submitTask('shot_video', { shot_id: row.id, episode_id: row.episode_id, engine:'tela', frames:25, size:'672x384' })">Tela 快渲</el-button>
            <el-button size="small" link type="danger" @click="delShot(row)">删</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!shotFiltered.length" description="暂无镜头" />
    </template>

    <!-- ⑥ 导演包 -->
    <template v-else-if="stage==='pack'">
      <div class="dm-head-row">
        <h2 class="dm-gold" style="margin:0">⑥ 导演包</h2>
        <div style="display:flex;gap:8px">
          <el-button size="small" class="dm-agent-entry" @click="openAgent">💡 智能 Agent</el-button>
          <el-button size="small" type="primary" plain @click="exportPkg">导出项目包</el-button>
        </div>
      </div>
      <div class="dm-card">
        <div class="dm-gold" style="font-weight:600;margin-bottom:8px">分集导演包清单（{{ store.studio.episodes.length }} 集）</div>
        <el-table :data="store.studio.episodes" size="small" border>
          <el-table-column prop="number" label="集" width="60" />
          <el-table-column prop="title" label="标题" />
          <el-table-column label="梗概" show-overflow-tooltip><template #default="{row}">{{ row.logline || '—' }}</template></el-table-column>
          <el-table-column label="分镜数" width="90"><template #default="{row}">{{ (store.studio.shots || []).filter(s => s.episode_id === row.id).length }}</template></el-table-column>
          <el-table-column label="导演包" width="140"><template #default="{row}"><el-button size="small" link type="primary" @click="exportEpisode(row)">导出本集包</el-button></template></el-table-column>
        </el-table>
      </div>
    </template>

    <!-- ⑦ 成片 -->
    <template v-else-if="stage==='cut'">
      <div class="dm-head-row">
        <h2 class="dm-gold" style="margin:0">⑦ 成片与视频任务</h2>
        <div style="display:flex;gap:8px">
          <el-button size="small" class="dm-agent-entry" @click="openAgent">💡 智能 Agent</el-button>
          <el-button size="small" type="primary" plain @click="submitTask('episode_export')">合成导出成片</el-button>
        </div>
      </div>
      <h3 class="dm-gold" style="font-size:14px">分集导出产物（{{ store.studio.episodes.length }} 集）</h3>
      <el-table :data="store.studio.episodes" size="small" border style="margin-bottom:16px">
        <el-table-column prop="number" label="集" width="60" />
        <el-table-column prop="title" label="标题" />
        <el-table-column prop="status" label="状态" width="110" />
        <el-table-column label="成片" width="160"><template #default="{row}"><a v-if="row.extra?.film_path" :href="mediaUrl(row.extra.film_path)" target="_blank" style="color:#e8c98a">▶ 查看成片</a><span v-else class="dm-muted">—</span></template></el-table-column>
        <el-table-column label="操作" width="140"><template #default="{row}"><el-button size="small" link type="primary" @click="submitTask('episode_export', { episode_id: row.id })">导出本集</el-button></template></el-table-column>
      </el-table>
      <h3 class="dm-gold" style="font-size:14px">视频生成记录（{{ store.studio.videoCalls.length }}）</h3>
      <el-table :data="store.studio.videoCalls" size="small" border>
        <el-table-column prop="shot_number" label="镜" width="60" />
        <el-table-column prop="provider_name" label="Provider" width="150" />
        <el-table-column prop="model" label="模型" width="150" />
        <el-table-column prop="status" label="状态" width="110" />
        <el-table-column prop="video_path" label="输出" show-overflow-tooltip />
      </el-table>
      <el-empty v-if="!store.studio.videoCalls.length" description="暂无视频生成记录" />
    </template>

    <!-- Agent 对话 -->
    <template v-else-if="stage==='chats'">
      <h2 class="dm-gold" style="margin:0 0 12px">Agent 会话记录</h2>
      <el-table :data="store.studio.agentSessions" size="small" border @row-click="onSession" highlight-current-row>
        <el-table-column prop="task_type" label="类型" width="150" />
        <el-table-column prop="title" label="标题" />
        <el-table-column prop="skill_key" label="技能" width="160" />
        <el-table-column label="更新" width="180"><template #default="{row}">{{ fmt(row.updated_at) }}</template></el-table-column>
      </el-table>
      <div style="margin-top:16px">
        <div class="dm-gold" style="font-weight:600;margin-bottom:8px">消息（{{ store.messages.length }}）</div>
        <div v-for="m in store.messages" :key="m.id" class="dm-proposal">
          <div class="kind">{{ m.role }} · {{ m.skill || m.id }}</div>
          <div style="white-space:pre-wrap;font-size:13px;line-height:1.6">{{ m.text }}</div>
        </div>
        <el-empty v-if="!store.messages.length" description="选择上方会话查看消息" />
      </div>
    </template>

    <StageCompleteMark
      v-if="currentStage"
      :status="currentStage.status"
      :done="currentStage.done"
      :next-label="nextLabel"
      @confirm="confirmCurrent"
      @unconfirm="directorStage.unconfirmStage?.(stage)"
    />
  </div>

  <el-dialog v-model="shotDlg" title="编辑镜头" width="640px">
    <el-form :model="shotForm" label-width="90px">
      <el-form-item label="所属集"><el-select v-model="shotForm.episode_id" clearable style="width:220px"><el-option v-for="e in store.studio?.episodes || []" :key="e.id" :label="`第${e.number}集 ${e.title||''}`" :value="e.id" /></el-select></el-form-item>
      <el-form-item label="编号"><el-input-number v-model="shotForm.number" :min="1" /></el-form-item>
      <el-form-item label="时长(秒)"><el-input-number v-model="shotForm.duration_sec" :min="0.5" :step="0.5" /></el-form-item>
      <el-form-item label="模式"><el-select v-model="shotForm.mode" style="width:180px"><el-option v-for="m in SHOT_MODES" :key="m" :label="m" :value="m" /></el-select></el-form-item>
      <el-form-item label="画面"><el-input v-model="shotForm.visual" type="textarea" :rows="2" /></el-form-item>
      <el-form-item label="对白"><el-input v-model="shotForm.dialogue" type="textarea" :rows="2" /></el-form-item>
      <el-form-item label="H3 提示词"><el-input v-model="shotForm.prompt" type="textarea" :rows="5" /></el-form-item>
    </el-form>
    <template #footer><el-button @click="shotDlg=false">取消</el-button><el-button type="primary" @click="saveShot">保存</el-button></template>
  </el-dialog>

  <el-dialog v-model="sceneDlg" title="编辑场次" width="640px">
    <el-form :model="sceneForm" label-width="90px">
      <el-form-item label="编号"><el-input-number v-model="sceneForm.number" :min="1" /></el-form-item>
      <el-form-item label="集"><el-select v-model="sceneForm.episode_id" clearable style="width:220px"><el-option v-for="e in store.studio?.episodes || []" :key="e.id" :label="`第${e.number}集 ${e.title||''}`" :value="e.id" /></el-select></el-form-item>
      <el-form-item label="场景标题"><el-input v-model="sceneForm.heading" /></el-form-item>
      <el-form-item label="动作"><el-input v-model="sceneForm.action" type="textarea" :rows="3" /></el-form-item>
      <el-form-item label="对白"><el-input v-model="sceneForm.dialogue" type="textarea" :rows="4" /></el-form-item>
      <el-form-item label="情绪"><el-input v-model="sceneForm.emotion" /></el-form-item>
      <el-form-item label="时长(秒)"><el-input-number v-model="sceneForm.duration_sec" :min="1" /></el-form-item>
    </el-form>
    <template #footer><el-button @click="sceneDlg=false">取消</el-button><el-button type="primary" @click="saveScene">保存</el-button></template>
  </el-dialog>

  <el-dialog v-model="assetDlg" title="编辑资产" width="620px">
    <el-form :model="assetForm" label-width="90px">
      <el-form-item label="类型"><el-select v-model="assetForm.type" style="width:180px"><el-option v-for="t in ASSET_TYPES" :key="t.value" :label="t.label" :value="t.value" /></el-select></el-form-item>
      <el-form-item label="名称"><el-input v-model="assetForm.name" /></el-form-item>
      <el-form-item label="设定描述"><el-input v-model="assetForm.profile" type="textarea" :rows="5" /></el-form-item>
      <el-form-item label="身份锁"><el-switch v-model="assetForm.identityLock" /></el-form-item>
      <el-form-item label="出图提示词"><el-input v-model="assetForm.prompt" type="textarea" :rows="3" /></el-form-item>
    </el-form>
    <template #footer><el-button @click="assetDlg=false">取消</el-button><el-button type="primary" @click="saveAsset">保存</el-button></template>
  </el-dialog>

  <el-dialog v-model="episodeDlg" title="编辑分集" width="520px">
    <el-form :model="episodeForm" label-width="90px">
      <el-form-item label="集号"><el-input-number v-model="episodeForm.number" :min="1" /></el-form-item>
      <el-form-item label="标题"><el-input v-model="episodeForm.title" /></el-form-item>
      <el-form-item label="梗概"><el-input v-model="episodeForm.logline" type="textarea" :rows="3" /></el-form-item>
    </el-form>
    <template #footer><el-button @click="episodeDlg=false">取消</el-button><el-button type="primary" @click="saveEpisode">保存</el-button></template>
  </el-dialog>

  <el-dialog v-model="historyDlg" :title="historyTitle" width="760px">
    <div v-for="h in historyRows" :key="h.id" class="dm-proposal">
      <div class="kind">{{ h.table_name || h.kind }} · {{ fmt(h.created_at) }}</div>
      <div style="font-size:12px;white-space:pre-wrap;max-height:140px;overflow:auto">{{ JSON.stringify(h.payload || h.data || {}, null, 2) }}</div>
    </div>
    <el-empty v-if="!historyRows.length" description="暂无历史版本" />
  </el-dialog>

  <el-dialog v-model="outlineEpDlg" title="编辑分集大纲" width="560px">
    <el-form :model="outlineEpForm" label-width="90px">
      <el-form-item label="集号"><el-input-number v-model="outlineEpForm.episode_number" :min="1" /></el-form-item>
      <el-form-item label="标题"><el-input v-model="outlineEpForm.title" /></el-form-item>
      <el-form-item label="Logline"><el-input v-model="outlineEpForm.logline" type="textarea" :rows="2" /></el-form-item>
      <el-form-item label="梗概"><el-input v-model="outlineEpForm.synopsis" type="textarea" :rows="4" /></el-form-item>
    </el-form>
    <template #footer><el-button @click="outlineEpDlg=false">取消</el-button><el-button type="primary" @click="saveOutlineEp">保存</el-button></template>
  </el-dialog>

  <el-dialog v-model="setupDlg" title="镜头出镜设置" width="700px">
    <pre class="dm-diff-pre">{{ JSON.stringify(setupData, null, 2) }}</pre>
  </el-dialog>
</template>

<script setup>
import { computed, ref, watch, reactive, inject } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { useStudio } from '../store/studio';
import { api } from '../api/client';
import { STAGE_LABELS } from '../common/stages';
import ProposalStrip from '../components/ProposalStrip.vue';
import StageCompleteMark from '../components/StageCompleteMark.vue';
const store = useStudio();
const route = useRoute();
const router = useRouter();
const directorStage = inject('directorStage', {});
const stage = computed(() => route.name);
const currentStage = computed(() => (store.studio?.project?.stages || []).find(s => s.key === stage.value) || null);
const nextLabel = computed(() => {
  const list = store.studio?.project?.stages || [];
  const i = list.findIndex(s => s.key === stage.value);
  return i >= 0 && i < list.length - 1 ? STAGE_LABELS[list[i + 1].key] || '' : '';
});
function confirmCurrent() { directorStage.confirmStage?.(stage.value); }
function openAgent() { directorStage.openAgent?.(); }
function exportPkg() { router.push(`/projects/${route.params.id}/settings`); }
async function exportEpisode(row) {
  try {
    const pkg = await api.exportProject(route.params.id);
    const out = { ...pkg, episode: row, shots: (store.studio.shots || []).filter(s => s.episode_id === row.id) };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }));
    a.download = `${store.studio.project.name}-第${row.number}集-导演包.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    ElMessage.success('已导出本集导演包');
  } catch (e) { ElMessage.error(e.response?.data?.error || e.message); }
}
const docText = ref('{}');
const viewMode = ref('visual');
const shotDlg = ref(false);
const shotForm = ref({});
const sceneDlg = ref(false);
const sceneForm = ref({});
const assetDlg = ref(false);
const assetForm = ref({});
const episodeDlg = ref(false);
const episodeForm = ref({});
const historyDlg = ref(false);
const historyTitle = ref('历史版本');
const historyRows = ref([]);
const setupDlg = ref(false);
const setupData = ref({});
const outlineEpDlg = ref(false);
const outlineEpForm = ref({});
const assetTypeFilter = ref('');
const episodeFilter = ref('');
const snippet = ref('');
const scriptSource = ref('scenes');
const plainScript = ref('');
const assetFileInputs = reactive({});
const ASSET_TYPES = [
  { value: 'character', label: '角色' }, { value: 'scene', label: '场景' },
  { value: 'prop', label: '道具' }, { value: 'audio', label: '音频' }, { value: 'wardrobe', label: '服装' },
];
const SHOT_MODES = ['r2v', 'fl2v', 't2v', 'i2v', 'ref2v'];
const fmt = ts => ts ? new Date(ts).toLocaleString('zh-CN') : '—';
const mediaUrl = rel => `/api/media/${String(rel).replace(/^\/?media\//, '')}`;
const assetFiltered = computed(() => (store.studio?.assets || []).filter(a => !assetTypeFilter.value || a.type === assetTypeFilter.value));
const shotFiltered = computed(() => (store.studio?.shots || []).filter(s => !episodeFilter.value || s.episode_id === episodeFilter.value));
watch(() => [stage.value, store.studio?.project?.id, store.studio?.topic?.data, store.studio?.outline?.data], () => {
  if (stage.value === 'topic') docText.value = JSON.stringify(store.studio?.topic?.data || {}, null, 2);
  if (stage.value === 'outline') docText.value = JSON.stringify(store.studio?.outline?.data || {}, null, 2);
  if (stage.value === 'script') {
    const src = store.scriptOrigin ? 'plain' : (store.studio?.project?.extra?.script_source || 'scenes');
    scriptSource.value = src;
    plainScript.value = snippet.value || store.studio?.project?.extra?.plainScript || '';
  }
}, { immediate: true });
async function saveDoc(kind) {
  let data;
  try { data = JSON.parse(docText.value); } catch (e) { return ElMessage.error('JSON 格式错误: ' + e.message); }
  await api.putDoc(kind, store.studio.project.id, data);
  await store.openProject(store.studio.project.id);
  ElMessage.success('已保存');
}
async function onScriptSource(v) {
  await api.patchProject(store.studio.project.id, { extra: { ...(store.studio.project.extra || {}), script_source: v, mode: v === 'plain' ? 'script' : '' } });
  await store.openProject(store.studio.project.id);
}
async function saveScriptPlain() {
  await api.patchProject(store.studio.project.id, { extra: { ...(store.studio.project.extra || {}), plainScript: plainScript.value, script_source: 'plain', mode: 'script' } });
  await store.openProject(store.studio.project.id);
  ElMessage.success('原剧本已保存');
}
function editShot(row) { shotForm.value = { ...row }; shotDlg.value = true; }
function addShot() {
  const max = Math.max(0, ...(store.studio?.shots || []).map(s => Number(s.number) || 0));
  shotForm.value = { number: max + 1, duration_sec: 3, mode: 'r2v', episode_id: episodeFilter.value || store.studio?.episodes?.[0]?.id, visual: '', dialogue: '', prompt: '' };
  shotDlg.value = true;
}
async function saveShot() {
  await api.upsertShot({ ...shotForm.value, prompt_status: shotForm.value.prompt ? 'ready' : 'empty' });
  await store.openProject(store.studio.project.id);
  shotDlg.value = false;
  ElMessage.success('镜头已保存');
}
async function delShot(row) {
  await ElMessageBox.confirm(`删除镜头 #${row.number}？关联的提示词/版本记录一并删除。`, '删除镜头', { type: 'warning' });
  await api.deleteShot(row.id);
  await store.openProject(store.studio.project.id);
  ElMessage.success('镜头已删除');
}
async function openShotSetup(row) { setupData.value = await api.shotSetup(row.id).catch(() => ({})); setupDlg.value = true; }
function editScene(row) { sceneForm.value = { ...row }; sceneDlg.value = true; }
function addScene() {
  const max = Math.max(0, ...(store.studio?.scenes || []).map(s => Number(s.number) || 0));
  sceneForm.value = { number: max + 1, heading: '', action: '', dialogue: '', emotion: '', duration_sec: 5 };
  sceneDlg.value = true;
}
async function saveScene() {
  await api.upsertScene(sceneForm.value);
  await store.openProject(store.studio.project.id);
  sceneDlg.value = false;
  ElMessage.success('场次已保存');
}
async function delScene(row) {
  await ElMessageBox.confirm(`删除场次 #${row.number}？其下镜头一并删除。`, '删除场次', { type: 'warning' });
  await api.deleteScene(row.id);
  await store.openProject(store.studio.project.id);
  ElMessage.success('场次已删除');
}
function editEpisode(row) { episodeForm.value = { ...row }; episodeDlg.value = true; }
async function saveEpisode() {
  await api.upsertEpisode(episodeForm.value);
  await store.openProject(store.studio.project.id);
  episodeDlg.value = false;
  ElMessage.success('分集已保存');
}
async function delEpisode(row) {
  await ElMessageBox.confirm(`删除第 ${row.number} 集？场次与镜头一并删除。`, '删除分集', { type: 'warning' });
  await api.deleteEpisode(row.id);
  await store.openProject(store.studio.project.id);
  ElMessage.success('分集已删除');
}
function editOutlineEp(row) { outlineEpForm.value = { ...row }; outlineEpDlg.value = true; }
function addOutlineEp() {
  const max = Math.max(0, ...(store.studio?.outlineEpisodes || []).map(e => Number(e.episode_number) || 0));
  outlineEpForm.value = { episode_number: max + 1, title: '', logline: '', synopsis: '' };
  outlineEpDlg.value = true;
}
async function saveOutlineEp() {
  await api.putOutlineEpisode(store.studio.project.id, {
    episode_number: outlineEpForm.value.episode_number,
    title: outlineEpForm.value.title || '',
    synopsis: outlineEpForm.value.synopsis || '',
    logline: outlineEpForm.value.logline || '',
  });
  await store.openProject(store.studio.project.id);
  outlineEpDlg.value = false;
  ElMessage.success('分集大纲已保存');
}
async function delOutlineEp(row) {
  await ElMessageBox.confirm(`删除第 ${row.episode_number} 集分集大纲？`, '删除', { type: 'warning' });
  await api.deleteOutlineEpisode(store.studio.project.id, row.episode_number);
  await store.openProject(store.studio.project.id);
  ElMessage.success('分集大纲已删除');
}
function editAsset(a) {
  assetForm.value = { id: a.id, type: a.type, name: a.name, profile: a.profile || '',
    identityLock: Boolean(a.extra?.identity_lock), prompt: a.extra?.prompt || '' };
  assetDlg.value = true;
}
function addAsset() { assetForm.value = { type: 'character', name: '', profile: '', identityLock: false, prompt: '' }; assetDlg.value = true; }
async function saveAsset() {
  const ex = { ...(store.studio.assets.find(a => a.id === assetForm.value.id)?.extra || {}),
    identity_lock: assetForm.value.identityLock, prompt: assetForm.value.prompt };
  await api.upsertAsset({ id: assetForm.value.id || undefined, type: assetForm.value.type, name: assetForm.value.name,
    profile: assetForm.value.profile, extra: ex });
  await store.openProject(store.studio.project.id);
  assetDlg.value = false;
  ElMessage.success('资产已保存');
}
async function delAsset(a) {
  await ElMessageBox.confirm(`删除资产「${a.name}」？`, '删除资产', { type: 'warning' });
  await api.deleteAsset(a.id);
  await store.openProject(store.studio.project.id);
  ElMessage.success('资产已删除');
}
function uploadAssetImage(a) { assetFileInputs[a.id]?.click(); }
async function onAssetImageFile(a, e) {
  const f = e.target.files?.[0]; if (!f) return;
  try {
    const dataBase64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
    const up = await api.uploadMedia(f.name, dataBase64, 'assets', store.studio?.project?.id);
    await api.upsertAsset({ id: a.id, name: a.name, type: a.type, profile: a.profile, extra: { ...(a.extra || {}), image_path: up.path } });
    await store.openProject(store.studio.project.id);
    ElMessage.success('资产图已更新');
  } catch (err) { ElMessage.error(err.response?.data?.error || err.message); }
  e.target.value = '';
}
async function openAssetHistory(a) {
  historyTitle.value = `资产「${a.name}」历史版本`;
  const [img, prof] = await Promise.all([api.assetImageHistory(a.id).catch(() => []), api.assetProfileHistory(a.id).catch(() => [])]);
  historyRows.value = [...(img || []), ...(prof || [])];
  historyDlg.value = true;
}
async function reconcile(n) {
  await api.reconcileEpisodes(store.studio.project.id, n);
  await store.openProject(store.studio.project.id);
  ElMessage.success(`已调整为 ${n} 集`);
}
async function submitTask(kind, extra = {}) {
  try { await store.enqueueTask(kind, { project_id: store.studio?.project?.id, ...extra }); ElMessage.success('任务已加入队列'); }
  catch (e) { ElMessage.error(e.response?.data?.error || String(e)); }
}
function onSession(row) { store.selectSession(row); }
</script>

<style scoped>
.dm-asset-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px; }
.dm-asset-card { background: var(--dm-panel-2); border-color: var(--dm-border) !important; }
.dm-asset-thumb { position: relative; aspect-ratio: 3/4; border-radius: 6px; overflow: hidden; background: #12161e; }
.dm-asset-thumb img { width: 100%; height: 100%; object-fit: cover; }
.dm-asset-badges { position: absolute; left: 6px; top: 6px; display: flex; gap: 4px; }
.dm-diff-pre { max-height: 460px; overflow: auto; margin: 0; font-size: 12px; line-height: 1.5; white-space: pre-wrap; word-break: break-all; }
.dm-agent-entry { background: linear-gradient(90deg,#e8c98a,#cfaa63) !important; border-color: #e8c98a !important; color: #1c160c !important; font-weight: 700; }
</style>
