<template>
  <div v-loading="loading" element-loading-text="正在读取大纲…" class="dm-ol dm-stage-fill">
    <!-- 顶部 -->
    <div class="dm-ol__head">
      <div>
        <h2 class="dm-gold" style="margin:0">创作大纲</h2>
        <div class="dm-ol__hint">对齐短剧创作大纲 · 双击编辑 · 自动保存 · 右上角 Agent 可生成</div>
      </div>
      <div class="dm-ol__head-right">
        <span class="dm-ol__save-hint">{{ saveHint }}</span>
        <el-button size="small" @click="viewMode = viewMode === 'visual' ? 'json' : 'visual'">
          {{ viewMode === 'visual' ? 'JSON 源码' : '可视化编辑' }}
        </el-button>
        <el-button size="small" class="dm-agent-entry" @click="openAgent">💡 智能 Agent</el-button>
        <el-button size="small" type="primary" plain @click="goScript">去写剧本 →</el-button>
      </div>
    </div>

    <!-- JSON 源码模式 -->
    <div v-if="viewMode === 'json'" class="dm-card">
      <div class="dm-ol__chapter-h">
        <span class="dm-ol__chapter-idx">JSON</span>
        <span class="dm-ol__chapter-title">大纲数据</span>
        <el-button size="small" type="primary" @click="applyJson">应用 JSON 并保存</el-button>
      </div>
      <el-input v-model="jsonText" type="textarea" :rows="28" />
    </div>

    <!-- 可视化模式：原版十章 -->
    <template v-else>
      <!-- 01 角色设计 -->
      <section class="dm-ol__chapter">
        <div class="dm-ol__chapter-h">
          <span class="dm-ol__chapter-idx">01</span>
          <span class="dm-ol__chapter-title">角色设计</span>
          <em class="dm-ol__chapter-hint">确认大纲草稿时会同步写入；定妆 / 身份锁到左侧「资产」页细写</em>
          <el-button size="small" class="dm-ol__ghost-btn" @click="addCharacter">+ 角色</el-button>
        </div>
        <div class="dm-ol__chars">
          <div v-for="(c, i) in d.characters" :key="c.id || i" class="dm-ol__char">
            <div class="dm-ol__char-main">
              <EditableText :model-value="c.name" placeholder="未命名角色" :multiline="false" @update:model-value="v => { c.name = v; touch(); }" />
              <EditableText :model-value="c.desc" placeholder="一句话定位 / 功能" :rows="2" @update:model-value="v => { c.desc = v; touch(); }" />
              <div class="dm-ol__link">与「资产」页共用资产库数据，可先在此点 + 角色，或去「资产」页用 Agent 生成完整卡。</div>
            </div>
            <el-button size="small" link type="danger" class="dm-ol__char-del" @click="removeCharacter(i)">删除</el-button>
          </div>
          <el-empty v-if="!d.characters.length" description="尚无角色，点击「+ 角色」添加或用 Agent 生成" :image-size="48" />
        </div>
      </section>

      <!-- 02 时空背景 -->
      <section class="dm-ol__chapter">
        <div class="dm-ol__chapter-h">
          <span class="dm-ol__chapter-idx">02</span>
          <span class="dm-ol__chapter-title">时空背景</span>
          <em class="dm-ol__chapter-hint">剧名已在选题阶段确定，此处不再重复</em>
        </div>
        <div class="dm-ol__block dm-ol__block--grid">
          <Field label="年代 / 时期" v-model="d.setting.era" @change="touch" />
          <Field label="主要活动场所" v-model="d.setting.location" @change="touch" />
        </div>
        <div class="dm-ol__block dm-ol__block--grid">
          <Field label="社会环境" placeholder="制度、风气、生存压力" v-model="d.setting.society" @change="touch" />
          <Field label="阶层关系" placeholder="谁压制谁、谁依附谁" v-model="d.setting.classRelation" @change="touch" />
        </div>
        <div class="dm-ol__block">
          <Field label="世界规则" placeholder="本故事世界的硬规则（可空）" v-model="d.setting.worldRules" @change="touch" />
        </div>
      </section>

      <!-- 03 故事线 -->
      <section class="dm-ol__chapter">
        <div class="dm-ol__chapter-h"><span class="dm-ol__chapter-idx">03</span><span class="dm-ol__chapter-title">故事线</span></div>
        <div class="dm-ol__block">
          <Field label="一句话故事" placeholder="谁，在什么处境下，想要什么，最大阻碍是什么" v-model="d.logline" @change="touch" />
        </div>
        <div class="dm-ol__block dm-ol__block--grid">
          <Field label="核心冲突" placeholder="对立双方 / 不可调和的矛盾" v-model="d.coreConflict" @change="touch" />
          <Field label="故事梗概" placeholder="一段话说清起因、发展、结局走向；不必写对白" v-model="d.synopsis" :rows="4" @change="touch" />
        </div>
        <div class="dm-ol__block dm-ol__block--grid dm-ol__block--grid-4">
          <Field label="Want（外在目标）" placeholder="主角想得到什么" v-model="d.want" @change="touch" />
          <Field label="Need（内在需求）" placeholder="主角真正需要什么" v-model="d.need" @change="touch" />
          <Field label="性格缺陷" placeholder="阻碍成长的性格缺陷" v-model="d.flaw" @change="touch" />
        </div>
      </section>

      <!-- 04 三幕结构 -->
      <section class="dm-ol__chapter">
        <div class="dm-ol__chapter-h">
          <span class="dm-ol__chapter-idx">04</span><span class="dm-ol__chapter-title">三幕结构</span>
          <em class="dm-ol__chapter-hint">编剧常用骨架：建置 → 对抗 → 高潮与结局，用来划清全剧集数段落</em>
        </div>
        <div class="dm-ol__cards">
          <div class="dm-ol__card">
            <div class="dm-ol__card-idx">第一幕 · 建置</div>
            <Field label="集数范围" placeholder="如 1–8 集" v-model="d.acts.act1.range" @change="touch" />
            <Field label="关键事件" placeholder="开场钩子、人物亮相、冲突埋设" v-model="d.acts.act1.events" @change="touch" />
            <Field label="人物关系" placeholder="主要关系如何建立" v-model="d.acts.act1.relations" @change="touch" />
          </div>
          <div class="dm-ol__card">
            <div class="dm-ol__card-idx">第二幕 · 对抗</div>
            <Field label="集数范围" placeholder="如 9–50 集" v-model="d.acts.act2.range" @change="touch" />
            <Field label="关键事件" placeholder="升级对抗、爽点铺排、关系纠葛" v-model="d.acts.act2.events" @change="touch" />
            <Field label="中点转折" placeholder="局势/认知如何翻转" v-model="d.acts.act2.turning" @change="touch" />
          </div>
          <div class="dm-ol__card">
            <div class="dm-ol__card-idx">第三幕 · 高潮与结局</div>
            <Field label="集数范围" placeholder="如 51–80 集" v-model="d.acts.act3.range" @change="touch" />
            <Field label="关键事件" placeholder="决战、真相、高潮戏" v-model="d.acts.act3.events" @change="touch" />
            <Field label="结局落点" placeholder="主线如何收束" v-model="d.acts.act3.ending" @change="touch" />
          </div>
        </div>
      </section>

      <!-- 05 节奏曲线 -->
      <section class="dm-ol__chapter">
        <div class="dm-ol__chapter-h"><span class="dm-ol__chapter-idx">05</span><span class="dm-ol__chapter-title">节奏曲线</span></div>
        <div class="dm-ol__seg-grid">
          <Field label="前段如何抓人" v-model="d.rhythm.rising" @change="touch" />
          <Field label="中段如何加压" v-model="d.rhythm.climbing" @change="touch" />
          <Field label="高潮前的最大危机" v-model="d.rhythm.storm" @change="touch" />
          <Field label="收尾节奏与余韵" v-model="d.rhythm.finale" @change="touch" />
        </div>
        <div class="dm-ol__block">
          <Field label="波形备注" placeholder="整体起伏 / 卡点密度 / 情绪波形描述" v-model="d.rhythm.waveform" @change="touch" />
        </div>
      </section>

      <!-- 06 爽点矩阵 -->
      <section class="dm-ol__chapter">
        <div class="dm-ol__chapter-h"><span class="dm-ol__chapter-idx">06</span><span class="dm-ol__chapter-title">爽点矩阵</span></div>
        <div class="dm-ol__block">
          <Field label="主打爽点" placeholder="打脸 / 逆袭 / 甜宠 / 虐心 / 悬疑 / 燃 / 搞笑 / 感动 —— 列出本剧主打爽点与分布" v-model="d.satisfaction" :rows="3" @change="touch" />
        </div>
      </section>

      <!-- 07 结局设计 -->
      <section class="dm-ol__chapter">
        <div class="dm-ol__chapter-h"><span class="dm-ol__chapter-idx">07</span><span class="dm-ol__chapter-title">结局设计</span></div>
        <div class="dm-ol__block dm-ol__block--grid">
          <div class="dm-ol__pair">
            <span class="dm-ol__label--sub">结局类型</span>
            <EditableText :model-value="d.endingDesign.type" placeholder="如 HE / 开放式 / 反转" :multiline="false" @update:model-value="v => { d.endingDesign.type = v; touch(); }" />
          </div>
          <Field label="主线结局" placeholder="主角目标与核心冲突如何落定" v-model="d.endingDesign.main" @change="touch" />
        </div>
        <div class="dm-ol__block dm-ol__block--grid">
          <Field label="感情线结局" placeholder="感情线如何收束（可空）" v-model="d.endingDesign.romance" @change="touch" />
          <Field label="情绪回收 / 伏笔兑现" placeholder="结局需回收的情绪承诺与伏笔" v-model="d.endingDesign.payoffs" @change="touch" />
        </div>
      </section>

      <!-- 08 分集目录 -->
      <section class="dm-ol__chapter">
        <div class="dm-ol__chapter-h">
          <span class="dm-ol__chapter-idx">08</span><span class="dm-ol__chapter-title">分集目录</span>
          <em class="dm-ol__chapter-hint">已写 {{ d.episodes.filter(e => e.synopsis || e.logline).length }} / {{ totalEpisodes }} 集</em>
          <el-button size="small" class="dm-ol__ghost-btn" @click="addEpisode">+ 一集</el-button>
        </div>
        <div class="dm-ol__eps">
          <div v-for="(ep, i) in d.episodes" :key="ep.number || i" class="dm-ol__ep">
            <div class="dm-ol__ep-h">
              <span class="dm-ol__ep-no">{{ String(ep.number).padStart(2, '0') }}</span>
              <div class="dm-ol__grow">
                <EditableText :model-value="ep.title" placeholder="未命名" :multiline="false" @update:model-value="v => { ep.title = v; touch(); }" />
              </div>
              <el-button size="small" link type="danger" @click="removeEpisode(i)">删除剧集</el-button>
            </div>
            <div class="dm-ol__view dm-ol__view--note">
              <Field label="本集摘要" placeholder="本集要发生什么、落到哪" v-model="ep.synopsis" :rows="2" @change="touch" />
              <Field label="本集看点 / 一句话卖点" placeholder="本集一句话卖点" v-model="ep.logline" @change="touch" />
            </div>
          </div>
          <el-empty v-if="!d.episodes.length" description="还没有写好的分集。生成大纲后，这里只显示已经有摘要的集。" :image-size="48" />
        </div>
      </section>

      <!-- 09 付费卡点 -->
      <section class="dm-ol__chapter">
        <div class="dm-ol__chapter-h">
          <span class="dm-ol__chapter-idx">09</span><span class="dm-ol__chapter-title">付费卡点</span>
          <em class="dm-ol__chapter-hint">分集定好后，添加关键付费卡点：集数、类型与悬念钩子；约占全集 10–15%，对照分集目录落点</em>
          <el-button size="small" class="dm-ol__ghost-btn" @click="addPaywall">+ 添加</el-button>
        </div>
        <div v-for="(pw, i) in d.paywalls" :key="i" class="dm-ol__pay">
          <div class="dm-ol__pay-fields">
            <div class="dm-ol__pair"><span class="dm-ol__label--sub">第几集</span><el-input-number v-model="pw.episode" :min="1" size="small" @change="touch" /></div>
            <div class="dm-ol__pair"><span class="dm-ol__label--sub">类型</span><EditableText :model-value="pw.type" placeholder="如 身份揭晓 / 生死危机" :multiline="false" @update:model-value="v => { pw.type = v; touch(); }" /></div>
            <el-button size="small" link type="danger" @click="removePaywall(i)">删除</el-button>
          </div>
          <Field label="悬念钩子" placeholder="让观众必须点下一集的钩子" v-model="pw.suspense" @change="touch" />
        </div>
        <div v-if="!d.paywalls.length" class="dm-ol__hint" style="padding:8px 0">分集定好后，添加关键付费卡点：集数、类型与悬念钩子。</div>
      </section>

      <!-- 10 自定义模块 -->
      <section class="dm-ol__chapter dm-ol__chapter--extras">
        <div class="dm-ol__chapter-h">
          <span class="dm-ol__chapter-idx">10</span><span class="dm-ol__chapter-title">自定义模块</span>
          <em class="dm-ol__chapter-hint">世界观、规则、场景、改编备注</em>
          <el-button size="small" class="dm-ol__ghost-btn" @click="addExtra">+ 添加</el-button>
        </div>
        <div v-for="(ex, i) in d.extras" :key="i" class="dm-ol__extra">
          <div class="dm-ol__extra-h">
            <EditableText :model-value="ex.title" placeholder="模块标题" :multiline="false" @update:model-value="v => { ex.title = v; touch(); }" />
            <el-button size="small" link type="danger" @click="removeExtra(i)">删除</el-button>
          </div>
          <Field label="" placeholder="双击填写正文 / 世界观、规则、场景、改编备注" v-model="ex.text" :rows="3" @change="touch" />
        </div>
        <div v-if="!d.extras.length" class="dm-ol__hint" style="padding:8px 0">尚无自定义模块。需要补充正式板块之外的内容时，点右上角添加。</div>
      </section>
    </template>

    <StageCompleteMark
      v-if="currentStage"
      :status="currentStage.status"
      :done="currentStage.done"
      next-label="剧本"
      @confirm="directorStage.confirmStage?.('outline')"
      @unconfirm="directorStage.unconfirmStage?.('outline')"
    />
  </div>
</template>

<script setup>
import { computed, reactive, ref, watch, inject } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { useStudio } from '../store/studio';
import { api } from '../api/client';
import EditableText from '../components/EditableText.vue';
import OutlineField from '../components/OutlineField.vue';
import StageCompleteMark from '../components/StageCompleteMark.vue';

const Field = OutlineField;

const store = useStudio();
const route = useRoute();
const router = useRouter();
const directorStage = inject('directorStage', {});
const projectId = computed(() => route.params.id);
const loading = ref(false);
const saveHint = ref('');
const viewMode = ref('visual');
const jsonText = ref('{}');
let timer = null;
const d = reactive(blankOutline());

const currentStage = computed(() => (store.studio?.project?.stages || []).find(s => s.key === 'outline') || null);
const totalEpisodes = computed(() => Number(store.studio?.project?.episode_count || store.studio?.episodes?.length || d.episodes.length) || 0);

function blankOutline() {
  return {
    setting: { era: '', location: '', society: '', classRelation: '', worldRules: '' },
    characters: [],
    logline: '', coreConflict: '', synopsis: '', want: '', need: '', flaw: '',
    acts: {
      act1: { range: '', events: '', relations: '' },
      act2: { range: '', events: '', turning: '' },
      act3: { range: '', events: '', ending: '' },
    },
    rhythm: { rising: '', climbing: '', storm: '', finale: '', waveform: '' },
    satisfaction: '',
    endingDesign: { type: '', main: '', romance: '', payoffs: '' },
    emotionAnchor: '',
    paywalls: [],
    extras: [],
    episodes: [],
  };
}
function fill(target, src) {
  const b = blankOutline();
  const o = src && typeof src === 'object' ? src : {};
  Object.assign(target, b);
  for (const k of ['setting', 'acts', 'rhythm', 'endingDesign']) {
    target[k] = { ...b[k], ...(o[k] || {}) };
    if (k === 'acts') for (const a of ['act1', 'act2', 'act3']) target.acts[a] = { ...b.acts[a], ...(o.acts?.[a] || {}) };
  }
  for (const k of ['logline', 'coreConflict', 'synopsis', 'want', 'need', 'flaw', 'satisfaction', 'emotionAnchor', 'generatedBy', 'generatedAt']) target[k] = String(o[k] || '');
  for (const k of ['characters', 'paywalls', 'extras', 'episodes']) target[k] = Array.isArray(o[k]) ? JSON.parse(JSON.stringify(o[k])) : [];
  target.episodes = target.episodes.map((e, i) => ({ ...e, number: Number(e.number || e.episode_number || e.episode) || i + 1 }));
  if (target.endingDesign.payoffs && !target.emotionAnchor) target.emotionAnchor = target.endingDesign.payoffs;
}

async function load() {
  if (!projectId.value) return;
  loading.value = true;
  try {
    const studio = await api.loadStudio(projectId.value);
    store.studio = studio;
    fill(d, studio.outline?.data || studio.project?.extra?.outline || {});
    syncCharactersFromAssets();
    syncFromEpisodes();
    jsonText.value = JSON.stringify(d, null, 2);
  } catch (e) { ElMessage.error(e.response?.data?.error || e.message); }
  finally { loading.value = false; }
}
function syncCharactersFromAssets() {
  // 「角色设计」与「资产」页共用资产库：大纲 JSON 未单独维护角色表时，从角色资产恢复显示。
  const byName = new Map(d.characters.map(c => [String(c.name || '').trim(), c]));
  for (const a of (store.studio?.assets || []).filter(x => x.type === 'character')) {
    const name = String(a.name || '').trim();
    if (!name) continue;
    const cur = byName.get(name);
    if (!cur) {
      const item = { id: a.id, name, desc: String(a.description || '') };
      d.characters.push(item);
      byName.set(name, item);
    } else if (!cur.id && a.id) cur.id = a.id;
  }
}
function syncFromEpisodes() {
  const eps = store.studio?.episodes || [];
  const outlineEps = store.studio?.outlineEpisodes || [];
  for (const e of [...outlineEps, ...eps]) {
    const num = Number(e.number || e.episode_number || e.episode);
    if (!num || d.episodes.some(x => Number(x.number) === num)) continue;
    d.episodes.push({ number: num, title: e.title || '', logline: e.logline || '', synopsis: e.synopsis || '' });
  }
  d.episodes.sort((a, b) => a.number - b.number);
}
watch(projectId, load, { immediate: true });
watch(() => store.studio?.project?.updated_at, () => load());

function touch() {
  d.emotionAnchor = d.endingDesign.payoffs;
  saveHint.value = '保存中…';
  clearTimeout(timer);
  timer = setTimeout(persist, 600);
}
async function persist(silent = true) {
  clearTimeout(timer);
  if (!projectId.value) return;
  try {
    const payload = JSON.parse(JSON.stringify(d));
    jsonText.value = JSON.stringify(payload, null, 2);
    const res = await api.saveOutline(projectId.value, payload);
    if (store.studio) {
      store.studio.project = res;
      store.studio.outline = { ...(store.studio.outline || {}), data: payload };
    }
    store.refreshProjects?.();
    saveHint.value = '已自动保存';
    if (!silent) ElMessage.success('大纲已保存');
  } catch (e) { saveHint.value = '自动保存失败'; if (!silent) ElMessage.error(e.response?.data?.error || e.message); }
}
function applyJson() {
  try {
    const o = JSON.parse(jsonText.value);
    fill(d, o);
    persist(false);
  } catch (e) { ElMessage.error('JSON 格式错误：' + e.message); }
}
function openAgent() {
  directorStage.openAgent?.({
    phraseSet: 'outline',
    scriptOrigin: store.scriptOrigin,
    skillKey: store.scriptSkillFor('outline') || 'drama-01-outline',
    taskType: 'outline',
    allowedSkillKeys: ['drama-01-outline', 'drama-01-outline-from-script', 'drama-01-outline-check-from-script'],
  });
}
function goScript() { router.push(`/projects/${projectId.value}/script`); }
function addCharacter() { d.characters.push({ id: `char_${Date.now()}`, name: '未命名角色', desc: '' }); touch(); }
async function removeCharacter(i) {
  const c = d.characters[i];
  if (!c) return;
  d.characters.splice(i, 1);
  const asset = (store.studio?.assets || []).find(a => a.type === 'character' && String(a.name) === String(c.name));
  if (asset?.id) {
    try {
      await api.deleteAsset(asset.id);
      store.studio.assets = (store.studio.assets || []).filter(a => a.id !== asset.id);
    } catch (e) { ElMessage.error(e.response?.data?.error || e.message || '删除角色资产失败'); }
  }
  touch();
}
function addEpisode() { d.episodes.push({ number: Math.max(0, ...d.episodes.map(e => Number(e.number) || 0)) + 1, title: '', logline: '', synopsis: '' }); touch(); }
async function removeEpisode(i) {
  const ep = d.episodes[i];
  try {
    await ElMessageBox.confirm(`删除第 ${ep.number} 集「${ep.title || '未命名'}」？剧本与分镜中该集数据会一并删除。`, '删除剧集', { type: 'warning' });
    const row = (store.studio?.episodes || []).find(e => Number(e.number) === Number(ep.number));
    if (row) await api.deleteEpisode(row.id);
    d.episodes.splice(i, 1);
    await load();
    saveHint.value = '已删除剧集';
  } catch {}
}
function addPaywall() { d.paywalls.push({ episode: Math.min(totalEpisodes.value || 1, d.episodes.length || 1), type: '', suspense: '' }); touch(); }
function removePaywall(i) { d.paywalls.splice(i, 1); touch(); }
function addExtra() { d.extras.push({ title: '', text: '' }); touch(); }
function removeExtra(i) { d.extras.splice(i, 1); touch(); }
</script>

<style scoped>
.dm-ol { max-width: 1280px; }
.dm-ol__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 18px; }
.dm-ol__hint { font-size: 12px; color: #8a8578; margin-top: 4px; }
.dm-ol__head-right { display: flex; align-items: center; gap: 8px; }
.dm-ol__save-hint { font-size: 11px; color: #7d9a82; }
.dm-ol__chapter { margin-bottom: 18px; padding: 16px 18px; background: var(--dm-panel-2, #1c1c1c); border: 1px solid var(--dm-border, #2d2d2d); border-radius: 8px; }
.dm-ol__chapter-h { display: flex; align-items: baseline; gap: 10px; margin-bottom: 12px; flex-wrap: wrap; }
.dm-ol__chapter-idx { font-size: 13px; font-weight: 700; color: #e8c98a; font-variant-numeric: tabular-nums; }
.dm-ol__chapter-title { font-size: 15px; font-weight: 700; color: #f3ede0; }
.dm-ol__chapter-hint { font-size: 11px; color: #8a8578; font-style: normal; margin-right: auto; }
.dm-ol__ghost-btn { border-style: dashed !important; }
.dm-ol__block { margin-bottom: 10px; }
.dm-ol__block--grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.dm-ol__block--grid-4 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.dm-ol__seg-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-bottom: 10px; }
.dm-ol__pair { margin-bottom: 8px; }
.dm-ol__label--sub { display: block; font-size: 11px; color: #b9ad92; margin-bottom: 3px; }
.dm-ol__chars, .dm-ol__cards, .dm-ol__eps { display: flex; flex-direction: column; gap: 10px; }
.dm-ol__cards { flex-direction: row; }
.dm-ol__card { flex: 1; min-width: 0; padding: 10px 12px; border: 1px solid var(--dm-border, #2d2d2d); border-radius: 6px; background: rgba(0,0,0,.18); }
.dm-ol__card-idx { font-size: 13px; font-weight: 700; color: #e8c98a; margin-bottom: 8px; }
.dm-ol__char, .dm-ol__ep, .dm-ol__extra { padding: 10px 12px; border: 1px solid var(--dm-border, #2d2d2d); border-radius: 6px; background: rgba(0,0,0,.18); }
.dm-ol__char { display: flex; gap: 10px; align-items: flex-start; }
.dm-ol__char-main { flex: 1; min-width: 0; }
.dm-ol__link { font-size: 11px; color: #6e6a60; margin-top: 4px; }
.dm-ol__ep-h, .dm-ol__extra-h, .dm-ol__pay-fields { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
.dm-ol__ep-no { font-size: 12px; font-weight: 700; color: #e8c98a; }
.dm-ol__grow { flex: 1; min-width: 0; }
.dm-ol__pay { padding: 8px 0; border-top: 1px dashed var(--dm-border, #2d2d2d); }
.dm-ol__pay-fields .dm-ol__pair { display: flex; align-items: center; gap: 6px; margin: 0; }
.dm-ol__pay-fields .dm-ol__label--sub { margin: 0; white-space: nowrap; }
.dm-agent-entry { background: linear-gradient(90deg,#e8c98a,#cfaa63) !important; border-color: #e8c98a !important; color: #1c160c !important; font-weight: 700; }
</style>
