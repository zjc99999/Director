<template>
  <div v-if="open" class="dm-stage-agent-host" :class="{ 'is-overlay': panelLayout === 'overlay', 'is-fullscreen': fullscreen }">
    <div v-if="panelLayout === 'overlay' && !fullscreen" class="dm-stage-agent__backdrop" @click="$emit('update:open', false)" />
    <aside class="dm-stage-agent" :class="panelLayout === 'overlay' ? 'is-overlay' : 'is-dock'">
      <header class="dm-stage-agent__head">
        <div class="dm-stage-agent__head-main">
          <strong>{{ stageLabel }} · 智能 Agent</strong>
          <div class="dm-stage-agent__sess-name">
            <input v-if="renaming" v-model="renameDraft" class="dm-stage-agent__sess-input" maxlength="80"
              @keyup.enter="commitRename" @keyup.esc="renaming = false" @blur="commitRename" />
            <button v-else class="dm-stage-agent__sess-btn" title="点击修改会话名称" @click="startRename">{{ sessionTitle }}</button>
          </div>
          <em :title="subtitle">{{ subtitle || projectName }}</em>
          <span v-if="hint" class="dm-stage-agent__hint">{{ hint }}</span>
          <div v-if="activeEpisodeLabel" class="dm-stage-agent__target" :title="'本次生成针对：' + activeEpisodeLabel">
            生成目标 <b>{{ activeEpisodeLabel }}</b>
          </div>
        </div>
        <div class="dm-stage-agent__head-actions">
          <button class="dm-stage-agent__layout-btn" :class="{ 'is-on': showRecords }" title="查看本阶段生成记录（可回看）" @click="toggleRecords">记录</button>
          <div class="dm-stage-agent__layout">
            <button class="dm-stage-agent__layout-btn" :class="{ 'is-on': showLayoutMenu }" title="切换对话显示方式" @click="toggleLayoutMenu">
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                <path v-if="panelLayout === 'dock'" d="M9.5 2.5v11" /><rect v-if="panelLayout === 'dock'" x="10.2" y="5.2" width="2.2" height="5.6" />
                <rect v-else x="2.5" y="3" width="11" height="10" rx="1.5" />
              </svg>
              <span>{{ panelLayout === 'overlay' ? '浮层' : '右侧' }}</span>
            </button>
            <div v-if="showLayoutMenu" class="dm-stage-agent__layout-menu">
              <button :class="{ 'is-on': panelLayout === 'dock' }" @click="setLayout('dock')">
                <strong>右侧并排</strong><em>对话停在整页右边，正文仍可查看</em>
              </button>
              <button :class="{ 'is-on': panelLayout === 'overlay' }" @click="setLayout('overlay')">
                <strong>浮层</strong><em>盖在正文上，点空白处可收起</em>
              </button>
            </div>
          </div>
          <div class="dm-stage-agent__menu-wrap">
            <button class="dm-stage-agent__icon" :class="{ 'is-on': showSessions }" title="本阶段历史会话" @click="showSessions = !showSessions">☰</button>
            <div v-if="showSessions" class="dm-stage-sess">
              <div class="dm-stage-sess__bar">
                <strong>{{ stageLabel }}会话</strong>
                <button class="dm-stage-sess__new" :disabled="busy" @click="newChat">新建</button>
              </div>
              <div v-if="!stageSessions.length" class="dm-stage-sess__empty">还没有本阶段对话，点「新建」或右上角 + 开始。</div>
              <div v-else class="dm-stage-sess__list">
                <button v-for="s in stageSessions" :key="s.id" class="dm-stage-sess__row"
                  :class="{ 'is-on': s.id === store.selectedSession?.id }" @click="switchSession(s)">
                  <span class="dm-stage-sess__title">{{ s.title || '新对话' }}</span>
                  <em>{{ relativeTime(s.updated_at) }}</em>
                  <i title="删除" @click.stop="removeSession(s)">×</i>
                </button>
              </div>
            </div>
          </div>
          <div v-if="showRecords" class="dm-stage-records">
            <div class="dm-stage-sess__bar">
              <strong>{{ stageLabel }}生成记录</strong>
              <span class="dm-stage-records__bar-btns">
                <button class="dm-stage-sess__new" :disabled="recordsLoading" @click="loadRecords">刷新</button>
                <button class="dm-stage-sess__new" @click="showRecords = false">关闭</button>
              </span>
            </div>
            <div class="dm-stage-records__note">记录保存在项目数据库中，切换剧集、会话或刷新页面后仍可回看；点任一条可跳到对应对话。</div>
            <div v-if="recordsLoading" class="dm-stage-sess__empty">正在读取记录…</div>
            <div v-else-if="!recordRows.length" class="dm-stage-sess__empty">还没有生成记录，点下方黄色标签开始生成。</div>
            <div v-else class="dm-stage-records__list">
              <button v-for="r in recordRows" :key="r.id" class="dm-stage-records__row" @click="jumpToRecord(r)">
                <div class="dm-stage-records__head">
                  <b>{{ r.quick_label || '对话指令' }}</b>
                  <em v-if="r.episode_label">{{ r.episode_label }}</em>
                  <span>{{ fmtTime(r.created_at) }}</span>
                </div>
                <div class="dm-stage-records__text">{{ r.text }}</div>
                <small>{{ r.session_title || '会话' }}</small>
              </button>
            </div>
          </div>
          <button class="dm-stage-agent__icon" :title="fullscreen ? '退出全屏' : '全屏'" @click="fullscreen = !fullscreen">{{ fullscreen ? '⤡' : '⤢' }}</button>
          <button class="dm-stage-agent__icon" title="新对话" @click="newChat">＋</button>
          <button class="dm-stage-agent__icon" title="关闭" @click="$emit('update:open', false)">✕</button>
        </div>
      </header>
      <div v-if="showLayoutMenu || showSessions || showRecords" class="dm-stage-agent__sess-mask" @click="showLayoutMenu = false; showSessions = false; showRecords = false" />

      <section class="dm-stage-agent__card" :class="{ 'is-open': cardOpen }">
        <button class="dm-stage-agent__card-toggle" @click="cardOpen = !cardOpen">
          <strong>{{ stageLabel }}创作约定</strong>
          <span>{{ cardOpen ? '收起' : (contractSaved ? '已填写' : '展开编辑') }}</span>
        </button>
        <div v-if="cardOpen" class="dm-stage-agent__card-body">
          <p>写下后，{{ stageLabel }}页的会话都必须遵守；不随单次对话清空。</p>
          <div class="dm-stage-agent__card-field">
            <textarea class="dm-stage-agent__card-ta" v-model="contractDraft" :placeholder="contractPlaceholder" maxlength="4000" />
            <em class="dm-stage-agent__card-count">{{ contractDraft.length }}</em>
          </div>
          <div class="dm-stage-agent__card-actions">
            <button class="dm-stage-agent__card-btn" @click="contractDraft = contractSaved">还原</button>
            <button class="dm-stage-agent__card-btn dm-stage-agent__card-btn--primary" :disabled="contractSaving" @click="saveContract">
              {{ contractSaving ? '保存中…' : '保存约定' }}
            </button>
          </div>
        </div>
      </section>

      <div class="dm-stage-agent__log" ref="logEl">
        <div v-if="!messages.length" class="dm-stage-agent__empty">{{ composerPlaceholder }}</div>
        <template v-else>
          <button v-if="messages.length > historyShown" class="dm-stage-agent__earlier" @click="historyShown += 40">
            查看更早的 {{ messages.length - historyShown }} 条
          </button>
          <div v-if="messages.length > 40" class="dm-stage-agent__long">
            <span>当前会话已有 {{ messages.length }} 条消息。会话历史越多，消耗 Token 越多，同时会影响思考速度，建议新建会话。</span>
            <button @click="newChat">新建会话</button>
          </div>
          <div v-for="m in shownMessages" :key="m.id" class="dsh-turn">
            <div v-if="m.role === 'user'" class="dsh-user-wrap" :class="{ 'is-flash': highlightedMsgId === m.id }" :data-msg-id="m.id">
              <div class="dsh-user">
                <div class="dsh-turn__meta dsh-turn__meta--user">
                  <span>{{ fmtTime(m.created_at) }}</span>
                  <span v-if="metaOf(m).quick_label" class="dsh-turn__tag">{{ metaOf(m).quick_label }}</span>
                  <span v-if="turnEpisodeLabel(m)" class="dsh-turn__episode">{{ turnEpisodeLabel(m) }}</span>
                  <span v-if="metaOf(m).skill_name">{{ metaOf(m).skill_name }}</span>
                  <span v-if="metaOf(m).stage">{{ stageName(metaOf(m).stage) }}</span>
                  <span v-if="metaOf(m).asset_name" class="dsh-turn__asset">资产：{{ metaOf(m).asset_name }}</span>
                  <span v-if="metaOf(m).batch">批量 {{ metaOf(m).batch.total }} 项</span>
                </div>
                <div class="dsh-user__text">{{ m.text }}</div>
              </div>
            </div>
            <div v-else class="dsh-reply">
              <div class="dsh-turn__meta">
                <span class="dsh-turn__badge" :class="turnBadgeClass(m)">{{ turnStatusText(m) }}</span>
                <span v-if="metaOf(m).quick_label" class="dsh-turn__tag">{{ metaOf(m).quick_label }}</span>
                <span v-if="turnEpisodeLabel(m)" class="dsh-turn__episode">{{ turnEpisodeLabel(m) }}</span>
                <span v-if="metaOf(m).skill_name">{{ metaOf(m).skill_name }}</span>
                <span v-if="assetLabelOf(m)" class="dsh-turn__asset" :title="assetLabelOf(m)">资产：{{ assetLabelOf(m) }}</span>
                <span v-if="metaOf(m).engine">{{ engineText(metaOf(m).engine) }}</span>
                <span v-if="metaOf(m).model" :title="metaOf(m).provider || ''">{{ metaOf(m).model }}</span>
                <span v-if="metaOf(m).duration_ms">耗时 {{ durationText(metaOf(m).duration_ms) }}</span>
                <span v-if="metaOf(m).batch">{{ metaOf(m).batch.done }}/{{ metaOf(m).batch.total }} {{ metaOf(m).batch.noun || '项' }}</span>
                <span class="dsh-turn__time">{{ fmtTime(m.created_at) }}</span>
              </div>
              <div v-if="metaOf(m).warning" class="dsh-turn__warning">{{ metaOf(m).warning }}</div>
              <div class="dsh-reply__text">{{ m.text }}</div>
              <div v-if="targetAssetsOf(m).length" class="dsh-turn__assets">
                <button v-for="a in targetAssetsOf(m)" :key="a.id || a.name" class="dsh-turn__asset-chip" :title="'预览 ' + (a.name || a.id)" @click="openAssetPreview(a)">
                  <span class="dsh-turn__asset-chip__img" :class="{ 'is-empty': !previewThumbOf(a) }">
                    <img v-if="previewThumbOf(a)" :src="previewThumbOf(a)" alt="" />
                    <template v-else>◈</template>
                  </span>
                  <span class="dsh-turn__asset-chip__name">{{ a.name || a.id }}</span>
                  <em v-if="ASSET_KIND_LABEL[a.type]">{{ ASSET_KIND_LABEL[a.type] }}</em>
                </button>
              </div>
              <div class="dsh-turn__actions">
                <button @click="retryTurn(m)">重试</button>
                <button @click="copyTurn(m)">复制</button>
                <button v-if="metaOf(m).proposal_id" @click="showPayloadProposal = proposalFor(m) || { payload: {} }">查看 Payload</button>
              </div>
              <div v-if="proposalFor(m)" class="dm-proposal-card">
                <div class="dm-proposal-card__head">
                  <span class="dm-proposal-card__tag">确认{{ proposalFor(m).kind === 'add_episodes' ? '草稿' : '提案' }}</span>
                  <b>{{ proposalFor(m).title || '选题提案' }}</b>
                  <span class="dm-muted">{{ fmt(proposalFor(m).created_at) }}</span>
                </div>
                <div class="dm-proposal-card__summary">{{ proposalFor(m).summary || '—' }}</div>
                <div class="dm-proposal-card__actions">
                  <button v-if="proposalFor(m).status === 'pending'" class="dm-stage-agent__card-btn dm-stage-agent__card-btn--primary" @click="adopt(proposalFor(m))">{{ confirmLabel(proposalFor(m)) }}</button>
                  <button v-if="proposalFor(m).status === 'pending'" class="dm-stage-agent__card-btn" @click="reject(proposalFor(m))">放弃这版</button>
                  <button class="dm-stage-agent__card-btn" @click="showPayloadProposal = proposalFor(m)">查看 Payload</button>
                  <span v-if="proposalFor(m).status !== 'pending'" class="dm-proposal-card__status">{{ statusLabel(proposalFor(m).status) }}</span>
                </div>
              </div>
            </div>
          </div>
          <div v-if="busy" class="dsh-live-turn" role="status" aria-live="polite">
            <div class="dsh-live-turn__head">
              <span class="dsh-live-turn__spin" aria-hidden="true"></span>
              <strong>{{ livePhase }}</strong>
              <span class="dsh-live-turn__timer">{{ elapsedText }}</span>
              <button class="dsh-live-turn__stop" @click="stopTurn">停止生成</button>
            </div>
            <div class="dsh-live-turn__label">{{ liveLabel }}</div>
            <div class="dsh-live-turn__bar"><div class="dsh-live-turn__fill"></div></div>
          </div>
        </template>
      </div>

      <div class="dm-stage-agent__composer">
        <div class="dm-stage-agent__quick" aria-label="常用快捷用语">
          <button v-for="q in quickPrompts" :key="q.id || q.label || q" class="dm-stage-agent__quick-chip"
            :title="(typeof q === 'string' ? q : (q.text || q.label)) + '（点击直接生成；Shift+点击仅填入输入框）'"
            @click="sendQuick(q, $event)">{{ typeof q === 'string' ? q : (q.label || q.text) }}</button>
        </div>
        <div class="dm-agent-bar">
          <button class="dm-web-search" :class="{ 'is-on': webSearch }" :disabled="busy" @click="webSearch = !webSearch">网络搜索</button>
          <el-select v-model="taskType" size="small" class="dsh-chip dsh-chip--skill" placeholder="要干什么" :disabled="busy">
            <el-option v-for="t in taskTypes" :key="t.value" :label="t.label" :value="t.value" />
          </el-select>
          <el-select v-model="skill" size="small" class="dsh-chip dsh-chip--skill" placeholder="技能" :disabled="busy">
            <el-option label="不选技能" value="__none__" />
            <el-option-group label="当前">
              <el-option v-for="s in visibleSkills" :key="s.key" :label="`技能 · ${s.name || s.label || s.key}`" :value="s.key" />
            </el-option-group>
          </el-select>
          <el-select v-model="episodeDuration" size="small" class="dsh-chip dsh-chip--duration" placeholder="每集时长" :disabled="busy">
            <el-option label="模型决定" value="auto" />
            <el-option v-for="d in ['90秒', '2分钟', '3分钟', '5分钟', '12分钟']" :key="d" :label="d" :value="d" />
          </el-select>
          <el-popover v-model:visible="modelMenu" placement="top-end" :width="460" trigger="click" popper-class="dm-model-popper">
            <template #reference>
              <button class="dsh-chip dsh-chip--model" :class="{ 'is-on': conn.ok === true }">模型 · {{ shortModel }}</button>
            </template>
            <div class="dm-model-pop">
              <div class="dm-model-pop__row">
                <span class="dm-model-pop__label">API 服务商</span>
                <el-select v-model="providerId" size="small" style="width:150px" @change="onProviderChange">
                  <el-option v-for="p in providerOptions" :key="p.id" :label="p.name" :value="p.id" />
                </el-select>
                <el-button size="small" :loading="testing" @click="testConn">测试连接</el-button>
                <el-button size="small" link :loading="loadingModels" @click="loadModels">拉取模型</el-button>
              </div>
              <div class="dm-model-pop__row">
                <el-select v-model="modelId" size="small" filterable allow-create default-first-option
                  :filter-method="filterModels" style="flex:1" placeholder="输入关键字筛选模型（如 free / glm）">
                  <el-option v-for="m in modelChoices" :key="m" :label="m" :value="m" />
                </el-select>
              </div>
              <div class="dm-model-pop__status">
                <el-tag size="small" effect="plain" :type="conn.ok === true ? 'success' : conn.ok === false ? 'danger' : 'info'">
                  {{ conn.ok === true ? `已连接 · ${conn.model || modelId}` : conn.ok === false ? '连接失败' : '未测试连接' }}
                </el-tag>
                <span class="dm-muted">{{ activeBaseUrl || '未配置 API 地址' }}</span>
                <span v-if="allModelChoices.length > 30" class="dm-muted">
                  {{ allModelChoices.length }} 个模型 ·
                  <button v-for="kw in ['free','glm','qwen','claude']" :key="kw" class="dm-kw-btn"
                    :class="{ 'is-on': modelKeyword === kw }" @click="modelKeyword = modelKeyword === kw ? '' : kw">{{ kw }}</button>
                </span>
                <span v-if="conn.error" class="dm-agent-dock__err" :title="conn.error">{{ conn.error.slice(0, 120) }}</span>
                <div style="flex:1"></div>
                <el-button size="small" link type="primary" @click="router.push('/settings'); $emit('update:open', false)">配置 API</el-button>
              </div>
            </div>
          </el-popover>
        </div>
        <div class="dm-agent-input">
          <textarea ref="composerEl" v-model="instruction" class="dm-agent-input__ta" :rows="3"
            :placeholder="busy ? '正在生成中… Esc 或点击「停止生成」可中断等待' : composerPlaceholder + '（Enter 发送，Shift+Enter 换行）'"
            @keydown.enter.exact.prevent="run()" @keydown.esc.exact.prevent="stopTurn()" />
          <div class="dm-agent-input__foot">
            <span class="dm-muted">Enter 发送 · 确认提案后写入本页 · 已有数据时可直接说怎么改</span>
            <button v-if="busy" class="dm-agent-input__send dm-agent-input__send--stop" @click="stopTurn">■ 停止生成</button>
            <button v-else class="dm-agent-input__send" :disabled="!instruction.trim() && !pendingAction" @click="run()">发送 ↑</button>
          </div>
        </div>
      </div>
    </aside>
  </div>

  <el-dialog v-model="showPayload" title="提案 Payload" width="720px">
    <div v-if="payloadTargets.length" class="dm-payload-targets">
      <div class="dm-payload-targets__title">采用后将写入的内容（可读预览）</div>
      <div v-for="t in payloadTargets" :key="t.key" class="dm-payload-targets__row">
        <b>{{ t.label }}</b><span class="dm-muted">{{ t.field }}</span>
        <div v-if="t.text" class="dm-payload-targets__text">{{ t.text.slice(0, 240) }}{{ t.text.length > 240 ? '…' : '' }}</div>
      </div>
    </div>
    <pre class="dm-diff-pre">{{ JSON.stringify(showPayloadProposal?.payload || {}, null, 2) }}</pre>
  </el-dialog>

  <el-dialog v-model="showPreview" :title="(previewAsset?.name || '资产') + ' · 预览'" width="680px">
    <div class="dm-asset-preview">
      <img v-if="previewThumb" :src="previewThumb" class="dm-asset-preview__img" alt="" />
      <div v-else class="dm-asset-preview__empty">该资产暂无参考图（可在「资产」页生成）</div>
      <div class="dm-asset-preview__body">
        <div v-if="previewAsset?.generated_prompt" class="dm-asset-preview__sec">
          <div class="dm-asset-preview__label">本次提案提示词（采用后写入）</div>
          <div class="dm-asset-preview__text">{{ previewAsset.generated_prompt }}</div>
        </div>
        <div v-if="previewAsset?.description" class="dm-asset-preview__sec">
          <div class="dm-asset-preview__label">设定描述</div>
          <div class="dm-asset-preview__text">{{ previewAsset.description }}</div>
        </div>
        <div v-if="previewAsset?.image_prompt && !previewAsset?.generated_prompt" class="dm-asset-preview__sec">
          <div class="dm-asset-preview__label">当前图片提示词</div>
          <div class="dm-asset-preview__text">{{ previewAsset.image_prompt }}</div>
        </div>
        <div class="dm-asset-preview__meta">
          <span>资产：{{ previewAsset?.name || previewAsset?.id || '—' }}</span>
          <span v-if="previewAsset?.type">类型：{{ ASSET_KIND_LABEL[previewAsset.type] || previewAsset.type }}</span>
        </div>
      </div>
    </div>
  </el-dialog>
</template>

<script setup>
import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { useStudio } from '../store/studio';
import { api } from '../api/client';
import { STAGE_LABELS, STAGE_AGENT_HINTS, TASK_TYPES, STAGE_SKILL, resolveQuickPrompts } from '../common/stages';
import { startProgress, updateProgress, finishProgress, phaseByElapsed } from '../common/progress';
import { runBatch } from '../common/batchClient';

const props = defineProps({
  open: { type: Boolean, default: false },
  stageKey: { type: String, default: 'topic' },
  skillKey: { type: String, default: '' },
  subtitle: { type: String, default: '' },
  contractText: { type: String, default: '' },
  /** Original StageAgentEntry context props, passed to the panel and agent request. */
  phraseSet: { type: String, default: '' },
  assetKind: { type: String, default: '' },
  assetId: { type: String, default: '' },
  shotId: { type: String, default: '' },
  episodeId: { type: String, default: '' },
  episodeLabel: { type: String, default: '' },
  opScope: { type: String, default: 'all' },
  allowedSkillKeys: { type: Array, default: () => [] },
  scriptOrigin: { type: String, default: '' },
  taskTypeProp: { type: String, default: '' },
  include: { type: Object, default: null },
});
const emit = defineEmits(['update:open', 'applied', 'generated']);
const store = useStudio();
const router = useRouter();
const instruction = ref('');
const busy = ref(false);
const cardOpen = ref(false);
const contractDraft = ref('');
const contractSaving = ref(false);
const fullscreen = ref(false);
const showLayoutMenu = ref(false);
const showSessions = ref(false);
const showRecords = ref(false);
const recordRows = ref([]);
const recordsLoading = ref(false);
const highlightedMsgId = ref('');
const renaming = ref(false);
const renameDraft = ref('');
const modelMenu = ref(false);
const webSearch = ref(false);
const taskType = ref('');
const episodeDuration = ref('auto');
const historyShown = ref(40);
const showPayload = ref(false);
const showPayloadProposal = ref(null);
const logEl = ref(null);
const composerEl = ref(null);
const skills = ref([]);
const skill = ref('');
const pendingAction = ref(null);
const pendingNodeAction = ref('');
const pendingQuickLabel = ref('');

/** Live turn progress (original: 正在连接模型… → 正在思考… → 正在生成… + 读秒). */
const abortCtrl = ref(null);
const livePhase = ref('正在连接模型…');
const liveLabel = ref('');
const elapsedText = ref('已等待 0 秒');
let liveTimer = null;
function startLiveMeter(label) {
  stopLiveMeter();
  const t0 = Date.now();
  liveLabel.value = label || '';
  livePhase.value = '正在连接模型…';
  elapsedText.value = '已等待 0 秒';
  liveTimer = setInterval(() => {
    const s = Math.floor((Date.now() - t0) / 1000);
    elapsedText.value = s < 60 ? `已等待 ${s} 秒` : `已等待 ${Math.floor(s / 60)} 分 ${s % 60} 秒`;
    livePhase.value = phaseByElapsed(s, label);
  }, 250);
}
function stopLiveMeter() {
  if (liveTimer) { clearInterval(liveTimer); liveTimer = null; }
}
onBeforeUnmount(() => { stopLiveMeter(); try { abortCtrl.value?.abort(); } catch {} });

const metaOf = m => {
  try {
    const meta = typeof m.meta === 'string' ? JSON.parse(m.meta || '{}') : (m.meta || {});
    return meta && typeof meta === 'object' ? meta : {};
  } catch { return {}; }
};
const fmtTime = ts => {
  if (!ts) return '';
  const d = new Date(Number(ts) || ts);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('zh-CN', { hour12: false });
};
const durationText = ms => ms >= 60000 ? `${(ms / 60000).toFixed(1)} 分` : `${(ms / 1000).toFixed(1)} 秒`;
const engineText = e => ({ 'openai-compatible': '模型生成', 'local-template': '本地模板', 'local-action': '本地执行' }[e] || e);
const stageName = k => STAGE_LABELS[k] || k;
const ASSET_KIND_LABEL = { character: '角色', scene: '场景', prop: '道具', standing: '站位' };
const mediaUrl = p => {
  const s = String(p || '').replace(/^\/?(api\/media\/|media\/)/, '');
  return s ? `/api/media/${s}` : '';
};
const previewThumbOf = a => mediaUrl(a?.media_url || a?.image_path);
const assetMap = computed(() => {
  const map = new Map();
  for (const a of store.studio?.assets || []) {
    if (a.id) map.set(String(a.id), a);
    if (a.name) map.set(String(a.name).trim(), a);
  }
  return map;
});
function resolveAsset(ref, extra = {}) {
  if (!ref) return null;
  const key = String(typeof ref === 'object' ? (ref.id || ref.name || '') : ref).trim();
  const found = assetMap.value.get(key)
    || assetMap.value.get(String(typeof ref === 'object' ? (ref.name || '') : '').trim());
  const base = found || {
    id: typeof ref === 'object' ? (ref.id || '') : key,
    name: typeof ref === 'object' ? (ref.name || '') : key,
    type: typeof ref === 'object' ? (ref.type || ref.asset_kind || '') : '',
  };
  const clean = Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  return { ...base, ...clean };
}
function targetAssetsOf(m) {
  if (m.role === 'user') return [];
  const meta = metaOf(m);
  const payload = proposalFor(m)?.payload || {};
  const refs = [];
  if (meta.asset_id || meta.asset_name) refs.push([{ id: meta.asset_id, name: meta.asset_name, type: meta.asset_kind }, {}]);
  for (const u of payload.asset_updates || []) {
    refs.push([{ id: u.id, name: u.name, type: u.type }, { generated_prompt: u.image_prompt, description: u.description }]);
  }
  for (const a of payload.assets || []) refs.push([a, {}]);
  const seen = new Set();
  return refs.map(([r, extra]) => resolveAsset(r, extra)).filter(Boolean).filter(a => {
    const key = String(a.id || a.name || '');
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 8);
}
function assetLabelOf(m) {
  return targetAssetsOf(m).map(a => a.name || a.id).join('、');
}
const previewAsset = ref(null);
const showPreview = ref(false);
function openAssetPreview(a) { previewAsset.value = a; showPreview.value = true; }
const previewThumb = computed(() => previewThumbOf(previewAsset.value));
const payloadTargets = computed(() => {
  const payload = showPayloadProposal.value?.payload || {};
  const out = [];
  const seen = new Set();
  const push = (label, field, text, key) => {
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ label, field, text: String(text || ''), key });
  };
  (payload.asset_updates || []).forEach((u, i) => {
    const a = resolveAsset(u);
    push(`${a?.name || a?.id || u.id || '资产'}（更新）`, Object.keys(u).filter(k => k !== 'id').join(' / ') || 'asset_updates',
      u.image_prompt || u.description || JSON.stringify(u), `upd-${a?.id || u.id || i}`);
  });
  (payload.assets || []).forEach((a, i) => {
    push(`${a.name || a.id || '新增资产'}（新增）`, 'assets', a.description || a.image_prompt || '', `add-${a.id || a.name || i}`);
  });
  if (!out.length) {
    for (const [k, v] of Object.entries(payload)) {
      push(k, k, typeof v === 'string' ? v : JSON.stringify(v), `key-${k}`);
    }
  }
  return out;
});
function turnStatusText(m) {
  const meta = metaOf(m);
  if (meta.status === 'failed' || meta.warning || meta.error) return '失败/已回退';
  if (meta.status === 'stopped' || meta.stopped) return '已停止';
  if (meta.status === 'cancelled') return '已中断';
  if (meta.status === 'completed') return '已完成';
  if (meta.proposal_id || proposalFor(m)) return '待确认';
  return '已回复';
}
function turnBadgeClass(m) {
  const meta = metaOf(m);
  if (meta.status === 'failed' || meta.warning || meta.error) return 'is-fail';
  if (meta.status === 'stopped' || meta.stopped || meta.status === 'cancelled') return 'is-stop';
  if (meta.status === 'completed' && !proposalFor(m)) return 'is-done';
  return 'is-pending';
}

const panelLayout = ref(localStorage.getItem('dm_agent_panel_layout') || 'dock');
function setLayout(v) {
  panelLayout.value = v;
  showLayoutMenu.value = false;
  localStorage.setItem('dm_agent_panel_layout', v);
  window.dispatchEvent(new CustomEvent('dm-agent-panel-layout', { detail: v }));
}
function toggleLayoutMenu() {
  showSessions.value = false;
  showLayoutMenu.value = !showLayoutMenu.value;
}
window.addEventListener('dm-agent-panel-layout', (e) => { panelLayout.value = e.detail || 'dock'; });

const providerOptions = ref([]);
const providerId = ref('');
const modelId = ref('');
const liveModels = ref([]);
const modelKeyword = ref('');
const conn = ref({ ok: null, model: '', error: '' });
const testing = ref(false);
const loadingModels = ref(false);

const fmt = ts => ts ? new Date(Number(ts) || ts).toLocaleString('zh-CN') : '—';
const statusLabel = s => ({ pending: '待审批', applied: '已确认', accepted: '已采用', rejected: '已拒绝' }[s] || s);
const KIND_CONFIRM_LABELS = {
  topic: '写入选题页', outline: '写入创作大纲页', add_episodes: '确认加集',
  script: '保存为正式稿', script_check: '保存为正式稿', board: '写入本场分镜',
  asset: '写入资产库', asset_prompt: '写入提示词', asset_image: '写入提示词',
  video_prompt: '写入分镜图提示词', pack: '写入分镜图提示词', cut: '写入成片',
};
const confirmLabel = p => KIND_CONFIRM_LABELS[p?.kind] || '采用并落库';
const stageLabel = computed(() => STAGE_LABELS[props.stageKey] || '阶段');
const projectName = computed(() => store.activeProject?.name || '');
const hint = computed(() => STAGE_AGENT_HINTS[props.stageKey] || '');
const activeEpisodeId = computed(() => (props.stageKey === 'script' && store.activeEpisodeId)
  ? store.activeEpisodeId : (props.episodeId || store.activeEpisodeId || ''));
const activeEpisodeLabel = computed(() => {
  const ep = activeEpisodeId.value && (store.studio?.episodes || []).find(e => String(e.id) === String(activeEpisodeId.value));
  return ep ? `第 ${ep.number} 集${ep.title ? ' · ' + ep.title : ''}` : (props.stageKey === 'script' ? '' : (props.episodeLabel || ''));
});
const episodeLabelMap = computed(() => new Map((store.studio?.episodes || [])
  .map(e => [String(e.id), `第 ${e.number} 集${e.title ? ' · ' + e.title : ''}`])));
function turnEpisodeLabel(m) {
  const meta = metaOf(m);
  return meta.episode_label || episodeLabelMap.value.get(String(meta.episode_id || '')) || '';
}
const quickPrompts = computed(() => resolveQuickPrompts({
  stageKey: props.stageKey,
  phraseSet: props.phraseSet,
  assetKind: props.assetKind,
  selectedShotId: props.shotId,
  scriptOrigin: props.scriptOrigin || store.scriptOrigin,
}));
const messages = computed(() => store.messages || []);
const shownMessages = computed(() => messages.value.slice(-historyShown.value));
const proposals = computed(() => store.proposals || []);
const stageSessions = computed(() => (store.studio?.agentSessions || []).filter(s => !s.task_type || s.task_type === props.stageKey));
const sessionTitle = computed(() => store.selectedSession?.title || '新对话');
const contractSaved = computed(() => store.stageContracts?.[props.stageKey] || '');
const contractPlaceholder = computed(() => `例如：${props.stageKey === 'topic' ? '受众锁定女童；画风用扁平插画；不要恐怖元素……' : '本阶段必须遵守的设定、禁忌与风格要求……'}`);
const composerPlaceholder = computed(() => props.stageKey === 'topic'
  ? '说说给谁看、什么味道，或点下面的常用句。确认卡片后写入选题页；只改一项时，其他选项会保留。'
  : activeEpisodeLabel.value
    ? `当前目标：${activeEpisodeLabel.value}。点黄色标签直接生成，或用聊天生成草稿；确认后写入本页。`
    : '用聊天生成草稿，确认后写入本页；已有数据时可直接说怎么改。');
const taskTypes = computed(() => {
  const all = (props.stageKey === 'topic'
    ? TASK_TYPES.filter(t => ['topic', 'topic_from_script'].includes(t.value))
    : TASK_TYPES.filter(t => t.stage === props.stageKey || t.value === props.stageKey));
  return all.length ? all : [{ label: stageLabel.value + '创作', value: props.stageKey }];
});
const visibleSkills = computed(() => {
  const allowed = props.allowedSkillKeys || [];
  const byStage = skills.value.filter(s => !props.stageKey || s.stage === props.stageKey);
  return allowed.length
    ? skills.value.filter(s => allowed.includes(s.key))
    : byStage;
});

function proposalFor(m) {
  if (m.role !== 'assistant') return null;
  const mt = Number(m.created_at) || 0;
  return proposals.value.find(p => Math.abs((Number(p.created_at) || 0) - mt) <= 3000) || null;
}
function relativeTime(ts) {
  const t = Number(ts) || 0;
  if (!t) return '';
  const diff = Math.max(0, Date.now() - t);
  const min = Math.floor(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const hour = Math.floor(min / 60);
  if (hour < 24) return `${hour} 小时前`;
  return `${Math.floor(hour / 24)} 天前`;
}

const activeProvider = computed(() => providerOptions.value.find(p => p.id === providerId.value) || null);
const activeBaseUrl = computed(() => activeProvider.value?.baseUrl || '');
const shortModel = computed(() => {
  const m = modelId.value || activeProvider.value?.model || '未选';
  return m.length > 30 ? m.split('/').pop().slice(0, 30) : m;
});
const llmProviderRef = computed(() => ({ providerId: providerId.value || 'config' }));
const allModelChoices = computed(() => {
  const set = new Set();
  (activeProvider.value?.models || []).forEach(m => set.add(typeof m === 'string' ? m : m?.name));
  if (activeProvider.value?.model) set.add(activeProvider.value.model);
  if (activeProvider.value?.expandModel) set.add(activeProvider.value.expandModel);
  if (activeProvider.value?.reverseModel) set.add(activeProvider.value.reverseModel);
  if (modelId.value) set.add(modelId.value);
  liveModels.value.forEach(m => set.add(typeof m === 'string' ? m : m?.id || m?.name));
  return [...set].filter(Boolean).map(String);
});
const modelChoices = computed(() => {
  const kw = modelKeyword.value.trim().toLowerCase();
  const list = kw ? allModelChoices.value.filter(m => m.toLowerCase().includes(kw)) : allModelChoices.value;
  return list.slice(0, kw ? 200 : 120);
});
function filterModels(kw) { modelKeyword.value = kw || ''; }

async function loadProviders() {
  try {
    const info = await api.listLlmProviders();
    const withKind = (arr, kind) => (arr || []).map(p => ({ ...p, _kind: kind }));
    providerOptions.value = [
      ...withKind(info.providers, 'custom'),
      ...withKind(info.builtins, 'builtin'),
      info.configFallback ? { ...info.configFallback, _kind: 'config' } : null,
    ].filter(Boolean);
    const active = info.active || {};
    const defKey = String(info.defaultProvider || '');
    const defId = defKey.replace(/^(custom|builtin):/, '');
    const saved = store.agentLlm || {};
    const useSaved = saved.provider && providerOptions.value.some(p => p.id === saved.provider);
    providerId.value = useSaved ? saved.provider
      : (providerOptions.value.some(p => p.id === defId) ? defId : providerOptions.value[0]?.id) || '';
    modelId.value = useSaved ? (saved.model || activeProvider.value?.model || '')
      : (active.model || activeProvider.value?.model || activeProvider.value?.expandModel || activeProvider.value?.models?.[0] || '');
    syncAgentLlm();
    conn.value = { ok: null, model: '', error: '' };
  } catch (e) { conn.value = { ok: false, model: '', error: e.message }; }
}
function syncAgentLlm() {
  const choice = { provider: providerId.value, model: modelId.value };
  store.agentLlm = choice;
  try { localStorage.setItem('dm_agent_llm_choice', JSON.stringify(choice)); } catch {}
}
async function onProviderChange(id) {
  const p = providerOptions.value.find(x => x.id === id);
  modelId.value = p?.model || p?.expandModel || p?.models?.[0] || '';
  liveModels.value = [];
  modelKeyword.value = '';
  conn.value = { ok: null, model: '', error: '' };
  syncAgentLlm();
}
async function loadModels() {
  if (!activeBaseUrl.value && providerId.value === 'config') { ElMessage.warning('当前服务商未配置 API 地址'); return; }
  loadingModels.value = true;
  try {
    const r = await api.listLlmModelsByProvider({ ...llmProviderRef.value, model: modelId.value });
    if (r.ok) {
      liveModels.value = r.models || [];
      ElMessage.success(`已拉取 ${liveModels.value.length} 个模型`);
    } else ElMessage.warning(r.error || '拉取模型失败');
  } catch (e) { ElMessage.error(e.message); }
  finally { loadingModels.value = false; }
}
async function testConn() {
  testing.value = true;
  conn.value = { ok: null, model: '', error: '' };
  try {
    const r = await api.testLlm({ ...llmProviderRef.value, model: modelId.value });
    conn.value = { ok: Boolean(r.ok), model: r.model || modelId.value, error: r.error || '' };
    if (r.ok) ElMessage.success(`连接成功：${r.model || modelId.value}`);
    else ElMessage.error(r.error || '连接失败');
    if (r.models?.length) liveModels.value = r.models;
  } catch (e) { conn.value = { ok: false, model: '', error: e.message }; ElMessage.error(e.message); }
  finally { testing.value = false; }
}

function startRename() {
  renameDraft.value = sessionTitle.value;
  renaming.value = true;
}
async function commitRename() {
  if (!renaming.value) return;
  renaming.value = false;
  const t = renameDraft.value.trim();
  if (!t || t === sessionTitle.value || !store.selectedSession) return;
  try { await store.renameSession(store.selectedSession.id, t); } catch (e) { ElMessage.error(e.message); }
}
async function newChat() {
  showSessions.value = false;
  try {
    await store.createSession({ task_type: props.stageKey, skill_key: stageSkill(props.stageKey), title: '新对话' });
    historyShown.value = 40;
    instruction.value = '';
  } catch (e) { ElMessage.error(e.message); }
}
async function switchSession(s) {
  showSessions.value = false;
  await store.selectSession(s);
  historyShown.value = 40;
}
async function loadRecords() {
  recordsLoading.value = true;
  try { recordRows.value = await api.listAgentRecords(store.studio?.project?.id || '', props.stageKey); }
  catch (e) { ElMessage.error(e.message || '读取生成记录失败'); }
  finally { recordsLoading.value = false; }
}
async function toggleRecords() {
  showRecords.value = !showRecords.value;
  showSessions.value = false;
  showLayoutMenu.value = false;
  if (showRecords.value) await loadRecords();
}
async function jumpToRecord(r) {
  showRecords.value = false;
  const s = (store.studio?.agentSessions || []).find(x => String(x.id) === String(r.session_id));
  if (s && s.id !== store.selectedSession?.id) await switchSession(s);
  highlightedMsgId.value = r.id;
  await nextTick();
  const el = logEl.value?.querySelector(`[data-msg-id="${r.id}"]`);
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  setTimeout(() => { if (highlightedMsgId.value === r.id) highlightedMsgId.value = ''; }, 5000);
}
async function removeSession(s) {
  try { await store.removeSession(s.id); } catch (e) { ElMessage.error(e.message); }
}
function saveContract() {
  contractSaving.value = true;
  store.saveStageContract(props.stageKey, contractDraft.value)
    .then(() => { ElMessage.success('创作约定已保存'); cardOpen.value = false; })
    .catch(e => ElMessage.error(e.message))
    .finally(() => { contractSaving.value = false; });
}

watch(modelId, syncAgentLlm);
watch(() => props.stageKey, k => {
  const s = props.skillKey || stageSkill(k);
  skill.value = s || '';
  taskType.value = props.taskTypeProp || TASK_TYPES.find(t => t.stage === k)?.value || k;
  pendingAction.value = null;
  pendingNodeAction.value = '';
});
watch(() => props.skillKey, s => { if (s) skill.value = s; });
watch(() => store.scriptOrigin, () => { const s = props.skillKey || stageSkill(props.stageKey); if (s) skill.value = s; });
watch(contractSaved, v => { contractDraft.value = v || ''; }, { immediate: true });
watch(() => [props.open, messages.value.length], async () => {
  if (props.open) { await nextTick(); if (logEl.value) logEl.value.scrollTop = logEl.value.scrollHeight; }
});
watch(() => props.open, async open => {
  if (open) {
    try { skills.value = await api.listSkills(); } catch {}
    taskType.value = props.taskTypeProp || TASK_TYPES.find(t => t.stage === props.stageKey)?.value || props.stageKey;
    skill.value = props.skillKey || stageSkill(props.stageKey) || '';
    await loadProviders();
    const cur = store.selectedSession;
    if (!cur || (cur.task_type && cur.task_type !== props.stageKey)) {
      const last = stageSessions.value[0];
      if (last) await store.selectSession(last);
      else await newChat();
    }
    historyShown.value = 40;
  }
});

function stageSkill(k) { return store.scriptSkillFor(k) || STAGE_SKILL[k] || ''; }

/** Mirrors original StageAgentPanel.sendQuick(): fill composer + preset skill/webSearch/action, never call LLM directly. */
function pickQuick(item) {
  if (!item || busy.value) return;
  const text = String(typeof item === 'string' ? item : (item.text || item.label || '')).trim();
  if (!text && !(typeof item === 'object' && (item.action || item.op))) return;
  pendingAction.value = null;
  pendingNodeAction.value = '';
  pendingQuickLabel.value = typeof item === 'object' ? (item.label || '') : '';
  if (typeof item === 'object') {
    if (typeof item.webSearch === 'boolean') webSearch.value = item.webSearch;
    if (item.action === 'lockAll') { applyLockAll(item.assetKind || props.assetKind); return; }
    if (item.action) pendingAction.value = item.action;
    if (item.nodeAction) pendingNodeAction.value = item.nodeAction;
    if (item.taskType) taskType.value = item.taskType;
    if (item.clearSkill) skill.value = '__none__';
    else if ((item.promptSkill || item.skillKey) && !item.keepSkill) {
      skill.value = item.skillKey || (typeof item.promptSkill === 'string' ? item.promptSkill : '__none__');
    }
  }
  instruction.value = text;
  nextTick(() => {
    const ta = composerEl.value;
    if (!ta) return;
    ta.focus();
    const len = String(ta.value || '').length;
    if (typeof ta.setSelectionRange === 'function') ta.setSelectionRange(len, len);
  });
}

/** Quick chip click: original sendQuick() sends immediately; Shift+click only fills composer. */
function sendQuick(item, ev) {
  if (busy.value) return;
  pickQuick(item);
  if (ev?.shiftKey) return;
  nextTick(() => run());
}

function stopTurn() {
  try { abortCtrl.value?.abort(); } catch {}
  abortCtrl.value = null;
  busy.value = false;
  stopLiveMeter();
  finishProgress();
  ElMessage.info('已中断等待（若后台已开始生成，结果仍会作为提案返回）');
}
function retryTurn(m) {
  if (busy.value || !m) return;
  instruction.value = String(m.text || '').replace(/^【(?:模型生成|本地模板生成)】[^\n]*\n?/, '').trim();
  nextTick(() => run());
}
async function copyTurn(m) {
  try { await navigator.clipboard.writeText(String(m?.text || '')); ElMessage.success('已复制'); }
  catch { ElMessage.warning('浏览器未允许复制'); }
}

/** Mirrors original applyCharacterLock: lock all assets of one kind locally, no LLM call. */
async function applyLockAll(kind) {
  const pid = store.studio?.project?.id;
  const ids = (store.studio?.assets || []).filter(a => a.type === kind).map(a => a.id);
  if (!pid || !ids.length) { ElMessage.info('当前没有可锁定的资产'); return; }
  busy.value = true;
  try {
    await api.lockAssets(pid, { ids });
    ElMessage.success(`已锁定 ${ids.length} 项${({ character: '角色', scene: '场景', prop: '道具', standing: '站位' })[kind] || '资产'}`);
    emit('applied', { locked: ids });
  } catch (e) { ElMessage.error(e.message || '锁定失败'); }
  finally { busy.value = false; }
}

async function run(text, overrideSkill) {
  if (busy.value) return;
  const prompt = String(text ?? instruction.value).trim();
  const action = pendingAction.value;
  if (!prompt && !action) { ElMessage.warning('请输入创作指令'); return; }
  const label = prompt.slice(0, 60) || action || stageLabel.value;
  const nodeAction = pendingNodeAction.value || taskType.value || props.taskTypeProp || '';

  // 分镜黄色标签「生成所有分镜提示词」：逐镜生成并即时写库，Agent 会话框展示逐镜过程提示
  const wantsAllShots = pendingQuickLabel.value === '生成所有分镜提示词'
    || /生成(所有|全部|每|各)分镜(视频)?提示词/.test(prompt);
  const isAllShotPrompts = wantsAllShots
    || (props.stageKey === 'board' && props.opScope !== 'single' && !props.shotId && nodeAction === 'shot_h3');
  if (isAllShotPrompts) {
    const pid = store.studio?.project?.id;
    const epId = props.episodeId || activeEpisodeId.value || '';
    if (!pid) { busy.value = false; ElMessage.warning('请先打开项目'); return; }
    try {
      startProgress({ phase: '准备逐镜写入提示词…', title: '逐镜生成分镜提示词' });
      const pushLive = (d) => {
        const it = d.item || {};
        if (!store.selectedSession || !it.name) return;
        const isRunning = it.status === 'running';
        store.messages.push({
          id: `live-shot-h3-${Date.now()}-${d.index}`,
          session_id: store.selectedSession.id, role: 'assistant',
          text: isRunning
            ? `正在写入第 ${Number(d.index) + 1}/${d.total} 镜（${it.name}）H3 视频提示词…`
            : `${it.name}：${it.summary || it.status}`,
          meta: JSON.stringify({
            action: 'shot_h3_batch_step', status: it.status, skill_key: 'drama-05-shot-h3',
            skill_name: '分镜提示词', stage: 'board', shot_id: it.id,
            batch: { total: d.total, done: d.done, noun: '镜' },
          }),
          created_at: Date.now(),
        });
      };
      await runBatch({
        kind: 'shot_prompt', project_id: pid, episode_id: epId,
        skill_key: (typeof overrideSkill === 'string' ? overrideSkill : '') || 'drama-05-shot-h3',
        sessionId: store.selectedSession?.id || '',
        instruction: prompt || '根据每一镜自己的分镜设定和剧本，生成所有分镜的 H3 视频提示词；必须在声音段落逐字保留各镜对白/旁白原文与对应音色，不要改分镜设定。',
        llmOverride: { ...llmProviderRef.value, model: modelId.value },
        local: skill.value === '__none__',
      }, async (b) => {
        finishProgress();
        await store.openProject(pid);
        if (store.selectedSession) await store.selectSession(store.selectedSession).catch(() => {});
        const done = (b.items || []).filter(x => x.status === 'completed').length;
        ElMessage[b.status === 'cancelled' || b.failed ? 'warning' : 'success'](
          `逐镜提示词${b.status === 'cancelled' ? '已取消' : '完成'}：${done}/${b.total} 镜已写入`);
      }, (type, d) => { if (type === 'item') pushLive(d); });
      instruction.value = '';
    } catch (e) {
      finishProgress();
      ElMessage.error(e.response?.data?.error || e.message || '批量提示词生成失败');
    } finally {
      pendingAction.value = null; pendingNodeAction.value = '';
      pendingQuickLabel.value = '';
      busy.value = false; stopLiveMeter();
    }
    return;
  }

  // 批量提示词（黄色快捷标签「生成角色/场景/道具提示词」）：走逐项流式批处理，每项即时写入并可取消
  if (String(nodeAction).startsWith('asset_prompt:') && props.opScope !== 'single' && !props.assetId) {
    const kind = String(nodeAction).split(':')[1] || props.assetKind || 'character';
    const pid = store.studio?.project?.id;
    const ids = (store.studio?.assets || []).filter(a => a.type === kind && !a.locked).map(a => a.id);
    if (!pid || !ids.length) { busy.value = false; ElMessage.warning('当前没有可生成提示词的资产'); return; }
    try {
      await runBatch({
        kind: 'asset_prompt', project_id: pid, assetKind: kind, assetIds: ids,
        skill_key: overrideSkill || (skill.value === '__none__' ? '' : skill.value),
        sessionId: store.selectedSession?.id || '', instruction: prompt,
        llmOverride: { ...llmProviderRef.value, model: modelId.value },
      }, async (b) => {
        await store.openProject(pid);
        ElMessage[b.status === 'cancelled' || b.failed ? 'warning' : 'success'](
          `批量提示词${b.status === 'cancelled' ? '已取消' : '完成'}：${b.items.filter(x => x.status === 'completed').length}/${b.total} 项已写入`);
      });
      instruction.value = '';
    } catch (e) { ElMessage.error(e.response?.data?.error || e.message || '批量生成失败'); }
    finally {
      pendingAction.value = null; pendingNodeAction.value = '';
      pendingQuickLabel.value = '';
      busy.value = false; stopLiveMeter(); finishProgress();
    }
    return;
  }

  const ctrl = new AbortController();
  abortCtrl.value = ctrl;
  busy.value = true;
  startLiveMeter(activeEpisodeLabel.value ? `${activeEpisodeLabel.value} · ${label}` : label);
  startProgress({ label, phase: '正在连接模型…', onCancel: stopTurn });
  try {
    const r = await store.generate(overrideSkill || (skill.value === '__none__' ? '' : skill.value), prompt, {
      provider: providerId.value || 'config',
      model: modelId.value,
      task_type: taskType.value || props.stageKey,
      nodeAction: pendingNodeAction.value || taskType.value || props.taskTypeProp || '',
      web_search: webSearch.value,
      episode_duration: episodeDuration.value,
      stage: props.stageKey,
      stageKey: props.stageKey,
      action,
      opScope: props.opScope,
      assetKind: props.assetKind,
      assetId: props.assetId,
      shotId: props.shotId,
      episodeId: activeEpisodeId.value,
      episode_label: activeEpisodeLabel.value,
      quick_label: pendingQuickLabel.value,
      phraseSet: props.phraseSet,
      scriptOrigin: props.scriptOrigin || store.scriptOrigin,
      include: props.include || { topic: true, outline: true, script: true, board: true },
    }, { signal: ctrl.signal });
    updateProgress({ phase: '已完成', done: 1, total: 1 });
    if (r?.warning) ElMessage.warning(r.warning);
    else if (r?.proposal) ElMessage.success(`Agent 已生成「${r.proposal.title}」，采用后需确认完成`);
    else if (r?.message) ElMessage.success(r.message);
    instruction.value = '';
    historyShown.value = 40;
    emit('generated', r);
  } catch (e) {
    if (e.name === 'CanceledError' || e.code === 'ERR_CANCELED') ElMessage.info('已中断等待');
    else ElMessage.error(e.message || 'Agent 调用失败');
  } finally {
    pendingAction.value = null; pendingNodeAction.value = '';
    pendingQuickLabel.value = '';
    if (abortCtrl.value === ctrl) abortCtrl.value = null;
    busy.value = false; stopLiveMeter(); finishProgress();
  }
}
async function adopt(p) {
  if (!p) return;
  const res = await store.decideProposal(p.id, 'applied');
  ElMessage.success('提案已落库为草稿 · 点击「确认完成」后进度条变绿');
  emit('applied', res);
}
async function reject(p) {
  if (!p) return;
  await store.decideProposal(p.id, 'rejected');
  ElMessage.info('已拒绝提案');
}
</script>

<style scoped>
.dm-stage-agent-host { position: fixed; inset: 0; z-index: 60; display: flex; justify-content: flex-end; pointer-events: none; }
.dm-stage-agent-host.is-overlay { padding: 12px; }
.dm-stage-agent-host.is-fullscreen { padding: 0; }
.dm-stage-agent__backdrop { position: absolute; inset: 0; background: rgba(0,0,0,.45); pointer-events: auto; }
.dm-agent-dock__err { color: #f39c6b; max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dm-diff-pre { max-height: 460px; overflow: auto; margin: 0; font-size: 12px; line-height: 1.5; white-space: pre-wrap; word-break: break-all; }

/* Aligned with original Director StageAgentPanel-36827650.css */
.dm-stage-agent { width: 100%; height: 100%; min-width: 0; min-height: 0; display: flex; flex-direction: column; background: #2e2e34; border: 1px solid #ffffff29; border-radius: 12px; overflow: hidden; box-sizing: border-box; box-shadow: 0 0 0 1px #0000008c, 0 24px 64px #00000080, inset 0 1px #ffffff14; pointer-events: auto; }
.dm-stage-agent.is-overlay { width: min(640px, calc(100vw - 200px)); border-radius: 16px; flex: 1 1 auto; }
.dm-stage-agent.is-dock { width: 540px; border-radius: 0; box-shadow: none; border-top: 0; border-right: 0; border-bottom: 0; }
.dm-stage-agent-host.is-fullscreen .dm-stage-agent { width: 100%; border-radius: 0; }
.dm-stage-agent__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; padding: 16px 16px 12px; border-bottom: 1px solid #ffffff1a; background: color-mix(in srgb, #2e2e34 88%, #000); flex-shrink: 0; position: relative; z-index: 9; }
.dm-stage-agent__head-main { min-width: 0; flex: 1 1 auto; }
.dm-stage-agent__head strong { display: block; font-size: 13px; font-weight: 600; color: var(--el-text-color-secondary); }
.dm-stage-agent__sess-name { margin-top: 4px; min-width: 0; }
.dm-stage-agent__sess-btn { display: block; max-width: 100%; margin: 0; padding: 0; border: 0; background: transparent; color: var(--el-text-color-primary); font-size: 15px; font-weight: 650; line-height: 1.35; text-align: left; cursor: text; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dm-stage-agent__sess-btn:hover { color: var(--el-color-primary); }
.dm-stage-agent__sess-input { display: block; width: 100%; max-width: 360px; margin: 0; padding: 2px 6px; border: 1px solid var(--el-color-primary); border-radius: 6px; background: var(--el-bg-color); color: var(--el-text-color-primary); font-size: 15px; font-weight: 650; line-height: 1.35; outline: none; box-sizing: border-box; }
.dm-stage-agent__head em { display: block; margin-top: 4px; font-style: normal; font-size: 12px; color: var(--el-text-color-placeholder); line-height: 1.4; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dm-stage-agent__hint { display: inline-block; margin-top: 6px; padding: 2px 8px; border-radius: 4px; font-size: 11px; color: var(--dm-accent, var(--el-color-primary)); background: color-mix(in srgb, var(--dm-accent, var(--el-color-primary)) 12%, transparent); }
.dm-stage-agent__target { display: inline-flex; align-items: center; gap: 6px; margin-top: 6px; padding: 3px 9px; border: 1px solid rgba(232,201,138,.35); border-radius: 6px; font-size: 11px; color: #e8c98a; background: rgba(232,201,138,.1); }
.dm-stage-agent__target b { font-weight: 650; color: #f4e4c4; }
.dm-stage-agent__card { flex-shrink: 0; margin: 8px 12px 0; padding: 0; border: 1px solid var(--el-border-color-extra-light); border-radius: 14px; background: color-mix(in srgb, var(--el-bg-color) 80%, transparent); overflow: hidden; box-sizing: border-box; }
.dm-stage-agent__card-toggle { display: flex; align-items: center; justify-content: space-between; gap: 10px; width: 100%; margin: 0; padding: 10px 12px; border: 0; border-radius: 0; background: transparent; color: var(--el-text-color-regular); cursor: pointer; text-align: left; box-sizing: border-box; }
.dm-stage-agent__card-toggle:hover { background: var(--el-fill-color-light); }
.dm-stage-agent__card-toggle strong { font-size: 13px; font-weight: 650; color: var(--el-text-color-primary); }
.dm-stage-agent__card-toggle span { flex-shrink: 0; font-size: 12px; color: var(--el-text-color-placeholder); }
.dm-stage-agent__card-body { margin: 0; padding: 0 12px 12px; }
.dm-stage-agent__card.is-open .dm-stage-agent__card-toggle { border-bottom: 1px solid var(--el-border-color-extra-light); }
.dm-stage-agent__card-body p { margin: 10px 0; font-size: 12px; color: var(--el-text-color-secondary); line-height: 1.5; }
.dm-stage-agent__card-field { position: relative; }
.dm-stage-agent__card-ta { display: block; width: 100%; min-height: 96px; max-height: 220px; box-sizing: border-box; margin: 0; padding: 10px 12px 22px; border: 0; border-radius: 12px; resize: vertical; outline: none; background: var(--el-fill-color-light); color: var(--el-text-color-primary); font: inherit; font-size: 13px; line-height: 1.55; }
.dm-stage-agent__card-count { position: absolute; right: 10px; bottom: 8px; font-style: normal; font-size: 11px; color: var(--el-text-color-placeholder); pointer-events: none; }
.dm-stage-agent__card-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 10px; }
.dm-stage-agent__card-btn { height: 28px; margin: 0; padding: 0 12px; border: 0; border-radius: 8px; background: var(--el-fill-color-light); color: var(--el-text-color-primary); font-size: 12px; font-weight: 550; cursor: pointer; }
.dm-stage-agent__card-btn:hover:not(:disabled) { background: var(--el-fill-color); }
.dm-stage-agent__card-btn--primary { background: var(--el-color-primary); color: #fff; }
.dm-stage-agent__card-btn--primary:hover:not(:disabled) { background: var(--el-color-primary-light-3); color: #fff; }
.dm-stage-agent__card-btn:disabled { opacity: .55; cursor: default; }
.dm-stage-agent__head-actions { display: flex; gap: 4px; flex-shrink: 0; position: relative; z-index: 6; }
.dm-stage-agent__layout, .dm-stage-agent__menu-wrap { position: relative; z-index: 8; }
.dm-stage-agent__layout-btn { display: inline-flex; align-items: center; gap: 4px; height: 32px; margin: 0; padding: 0 8px; border: 1px solid var(--el-border-color); border-radius: 8px; background: var(--el-bg-color); color: var(--el-text-color-primary); cursor: pointer; font-size: 12px; font-weight: 650; line-height: 1; box-shadow: 0 6px 16px #0000001f; }
.dm-stage-agent__layout-btn span { white-space: nowrap; }
.dm-stage-agent__layout-btn.is-on, .dm-stage-agent__layout-btn:hover { border-color: color-mix(in srgb, var(--dm-menu, #e8c98a) 70%, var(--el-border-color)); background: color-mix(in srgb, var(--dm-menu, #e8c98a) 18%, var(--el-bg-color)); }
.dm-stage-agent__layout-menu { position: absolute; top: calc(100% + 6px); right: 0; z-index: 12; width: 220px; padding: 6px; border-radius: 10px; border: 1px solid var(--el-border-color-light); background: var(--el-bg-color-overlay); box-shadow: 0 12px 28px #00000047; box-sizing: border-box; }
.dm-stage-agent__layout-menu button { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; width: 100%; margin: 0; padding: 8px 10px; border: 0; border-radius: 8px; background: transparent; color: var(--el-text-color-primary); text-align: left; cursor: pointer; }
.dm-stage-agent__layout-menu button.is-on, .dm-stage-agent__layout-menu button:hover { background: color-mix(in srgb, var(--dm-menu, #e8c98a) 16%, transparent); }
.dm-stage-agent__layout-menu button strong { font-size: 13px; font-weight: 650; }
.dm-stage-agent__layout-menu button em { font-style: normal; font-size: 11px; line-height: 1.4; color: var(--el-text-color-secondary); white-space: normal; }
.dm-stage-agent__sess-mask { position: fixed; inset: 0; z-index: 8; background: transparent; }
.dm-stage-agent__icon { width: 32px; height: 32px; margin: 0; border: 0; border-radius: 6px; background: transparent; color: var(--el-text-color-secondary); cursor: pointer; font-size: 17px; line-height: 1; display: inline-flex; align-items: center; justify-content: center; position: relative; z-index: 9; }
.dm-stage-agent__icon:hover, .dm-stage-agent__icon.is-on { color: var(--el-text-color-primary); background: var(--el-fill-color); }
.dm-stage-sess { position: absolute; top: calc(100% + 6px); right: 0; z-index: 10; width: 300px; padding: 10px; border-radius: 10px; border: 1px solid var(--el-border-color-light); background: var(--el-bg-color-overlay); box-shadow: 0 10px 28px #00000047; text-align: left; box-sizing: border-box; }
.dm-stage-sess__bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.dm-stage-sess__bar strong { font-size: 13px; font-weight: 650; }
.dm-stage-sess__new { border: 0; background: transparent; color: var(--el-color-primary); cursor: pointer; font-size: 12px; padding: 0; }
.dm-stage-sess__empty { padding: 16px 4px; font-size: 12px; color: var(--el-text-color-placeholder); line-height: 1.5; }
.dm-stage-sess__list { display: flex; flex-direction: column; gap: 4px; max-height: 320px; overflow: auto; }
.dm-stage-sess__row { display: grid; grid-template-columns: 1fr auto auto; align-items: center; gap: 8px; width: 100%; margin: 0; padding: 8px 10px; border: 0; border-radius: 8px; background: transparent; color: var(--el-text-color-regular); cursor: pointer; text-align: left; }
.dm-stage-sess__row:hover { background: var(--el-fill-color-light); }
.dm-stage-sess__row.is-on { background: color-mix(in srgb, var(--el-color-primary) 12%, transparent); color: var(--el-color-primary); }
.dm-stage-sess__title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; font-weight: 550; }
.dm-stage-sess__row em { font-style: normal; font-size: 11px; color: var(--el-text-color-placeholder); white-space: nowrap; }
.dm-stage-sess__row i { font-style: normal; width: 18px; height: 18px; display: inline-flex; align-items: center; justify-content: center; border-radius: 4px; color: var(--el-text-color-placeholder); font-size: 14px; }
.dm-stage-sess__row i:hover { background: var(--el-fill-color); color: var(--el-color-danger); }
.dm-stage-records { position: absolute; top: calc(100% + 6px); right: 0; z-index: 10; width: 380px; max-width: calc(100vw - 24px); padding: 10px; border-radius: 10px; border: 1px solid var(--el-border-color-light); background: var(--el-bg-color-overlay); box-shadow: 0 10px 28px #00000047; text-align: left; box-sizing: border-box; }
.dm-stage-records__bar-btns { display: flex; gap: 10px; }
.dm-stage-records__note { margin: 0 0 8px; font-size: 11px; line-height: 1.45; color: var(--el-text-color-secondary); }
.dm-stage-records__list { display: flex; flex-direction: column; gap: 6px; max-height: 380px; overflow: auto; }
.dm-stage-records__row { display: block; width: 100%; margin: 0; padding: 8px 10px; border: 1px solid var(--el-border-color-extra-light); border-radius: 8px; background: var(--el-fill-color-blank); color: var(--el-text-color-regular); cursor: pointer; text-align: left; }
.dm-stage-records__row:hover { border-color: rgba(232,201,138,.5); background: color-mix(in srgb, var(--dm-menu, #e8c98a) 10%, var(--el-bg-color)); }
.dm-stage-records__head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; }
.dm-stage-records__head b { color: var(--dm-gold, #e8c98a); font-weight: 650; }
.dm-stage-records__head em { font-style: normal; padding: 1px 6px; border-radius: 4px; font-size: 11px; background: rgba(232,201,138,.12); color: #e8c98a; }
.dm-stage-records__head span { margin-left: auto; font-size: 11px; color: var(--el-text-color-placeholder); }
.dm-stage-records__text { margin-top: 5px; font-size: 12px; line-height: 1.45; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.dm-stage-records__row small { display: block; margin-top: 3px; font-size: 11px; color: var(--el-text-color-placeholder); }

.dm-stage-agent__log { flex: 1; min-height: 0; min-width: 0; overflow-x: hidden; overflow-y: auto; margin: 10px 12px 0; padding: 14px 12px; border-radius: 12px; background: #1b1b1f; border: 1px solid #ffffff14; box-sizing: border-box; display: flex; flex-direction: column; gap: 10px; }
.dm-stage-agent__log .dsh-user-wrap { display: flex; justify-content: flex-end; }
.dm-stage-agent__log .dsh-user { background: #3d3424; color: #f7f1e4; border-radius: 14px 14px 4px; padding: 10px 14px; max-width: 88%; font-size: 13px; line-height: 1.55; white-space: pre-wrap; box-shadow: 0 6px 16px #0000002e; }
.dm-stage-agent__log .dsh-reply { align-self: stretch; padding: 12px 14px; border-radius: 14px; background: #202024; border: 1px solid #ffffff14; font-size: 13px; line-height: 1.6; overflow-wrap: anywhere; }
.dsh-reply__text { white-space: pre-wrap; }
.dm-stage-agent__empty { padding: 28px 12px; text-align: center; font-size: 13px; line-height: 1.6; color: var(--el-text-color-secondary); }
.dm-stage-agent__earlier { display: block; margin: 2px auto 4px; border: 0; background: transparent; color: var(--dm-menu, #c6a36a); font: inherit; font-size: 12px; cursor: pointer; }
.dm-stage-agent__long { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 12px; color: #ffffff73; }
.dm-stage-agent__long span { flex: 1; }
.dm-stage-agent__long button { border: 0; background: transparent; color: #ffffff73; font-size: 12px; cursor: pointer; text-decoration: underline; }
.dm-proposal-card { margin-top: 10px; padding: 10px 12px; border: 1px dashed rgba(232,201,138,.45); border-radius: 10px; background: rgba(232,201,138,.06); }
.dm-proposal-card__head { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; font-size: 12px; }
.dm-proposal-card__tag { padding: 1px 6px; border-radius: 4px; background: rgba(232,201,138,.18); color: var(--dm-gold); font-size: 11px; }
.dm-proposal-card__summary { margin: 6px 0; font-size: 12px; color: var(--el-text-color-secondary); }
.dm-proposal-card__actions { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.dm-proposal-card__status { font-size: 11px; color: var(--dm-gold); }

.dm-stage-agent__composer { flex-shrink: 0; margin: 10px 12px 12px; padding: 8px 10px 10px; border: 1px solid #ffffff1f; border-radius: 14px; background: #26262c; }
.dm-stage-agent__quick { display: flex; flex-wrap: wrap; gap: 6px; padding: 4px 2px 8px; }
.dm-stage-agent__quick-chip { margin: 0; padding: 5px 12px; border: 1px solid #e8c98a61; border-radius: 999px; background: rgba(232,201,138,.1); color: #e8c98a; font-size: 12px; line-height: 1.3; cursor: pointer; white-space: nowrap; }
.dm-stage-agent__quick-chip:hover:not(:disabled) { background: rgba(232,201,138,.22); color: #f4e4c4; }
.dm-stage-agent__quick-chip:disabled { opacity: .45; cursor: not-allowed; }
.dm-agent-bar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding-bottom: 8px; }
.dm-web-search { display: inline-flex; align-items: center; height: 28px; margin: 0; padding: 0 10px; border: 0; border-radius: 999px; background: rgba(255,255,255,.06); color: var(--el-text-color-primary); font-size: 12px; cursor: pointer; }
.dm-web-search.is-on { background: var(--dm-menu); color: var(--dm-on-menu); }
.dsh-chip { height: 28px; }
.dsh-chip--model { display: inline-flex; align-items: center; height: 28px; padding: 0 10px; border: 1px solid var(--el-border-color); border-radius: 8px; background: var(--el-fill-color-light); color: var(--el-text-color-primary); font-size: 12px; cursor: pointer; max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-chip--model.is-on { border-color: rgba(232,201,138,.5); color: #e8c98a; }
.dm-model-pop__row { display: flex; align-items: center; gap: 6px; margin-bottom: 8px; flex-wrap: wrap; }
.dm-model-pop__label { font-size: 12px; color: var(--dm-gold); white-space: nowrap; }
.dm-model-pop__status { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 11px; }
.dm-kw-btn { border: 0; background: transparent; color: var(--dm-muted); font-size: 11px; cursor: pointer; padding: 0 3px; }
.dm-kw-btn.is-on, .dm-kw-btn:hover { color: var(--dm-gold); }
.dm-agent-input__ta { display: block; width: 100%; box-sizing: border-box; padding: 8px 10px; border: 1px solid var(--el-border-color); border-radius: 10px; background: var(--el-fill-color-blank); color: var(--el-text-color-primary); font: inherit; font-size: 13px; line-height: 1.5; resize: vertical; outline: none; }
.dm-agent-input__ta:focus { border-color: var(--dm-gold); }
.dm-agent-input__foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 6px; font-size: 11px; }
.dm-agent-input__send { height: 30px; padding: 0 16px; border: 0; border-radius: 8px; background: var(--dm-menu); color: var(--dm-on-menu); font-size: 12px; font-weight: 650; cursor: pointer; }
.dm-agent-input__send:disabled { opacity: .5; cursor: default; }
.dm-agent-input__send--stop { background: rgba(232,201,138,.14); color: #e8c98a; border: 1px solid rgba(232,201,138,.45); }

/* Per-turn metadata + live waiting indicator (aligned with original StageAgentPanel dsh-turns/dsh-live-turn) */
.dsh-turn__meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 6px; font-size: 11px; color: #ffffff8c; font-variant-numeric: tabular-nums; }
.dsh-turn__meta--user { justify-content: flex-end; margin: 0 0 4px; }
.dsh-turn__badge { padding: 1px 6px; border-radius: 4px; font-size: 10px; font-weight: 650; background: rgba(232,201,138,.16); color: #e8c98a; }
.dsh-turn__badge.is-done { background: rgba(80,200,120,.16); color: #7ddca0; }
.dsh-turn__badge.is-fail { background: rgba(240,110,90,.16); color: #f39c6b; }
.dsh-turn__badge.is-stop { background: rgba(255,255,255,.1); color: #ffffffa6; }
.dsh-turn__time { margin-left: auto; }
.dsh-turn__asset { padding: 1px 6px; border-radius: 4px; background: rgba(232,201,138,.12); color: #e8c98a; font-weight: 600; }
.dsh-turn__episode { padding: 1px 6px; border-radius: 4px; background: rgba(232,201,138,.14); color: #f4e4c4; font-weight: 600; }
.dsh-turn__tag { padding: 1px 6px; border-radius: 4px; border: 1px solid rgba(232,201,138,.35); color: #e8c98a; }
.dsh-user-wrap.is-flash .dsh-user { outline: 2px solid #e8c98a; outline-offset: 2px; }
.dsh-turn__assets { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
.dsh-turn__asset-chip { display: inline-flex; align-items: center; gap: 6px; padding: 3px 8px 3px 4px; border: 1px solid rgba(232,201,138,.25); border-radius: 7px; background: rgba(255,255,255,.04); color: var(--el-text-color-primary, #e8e8e8); font-size: 11px; cursor: pointer; }
.dsh-turn__asset-chip:hover { border-color: rgba(232,201,138,.6); background: rgba(232,201,138,.1); }
.dsh-turn__asset-chip__img { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 5px; overflow: hidden; background: rgba(255,255,255,.08); color: #e8c98a; font-size: 13px; }
.dsh-turn__asset-chip__img img { width: 100%; height: 100%; object-fit: cover; }
.dsh-turn__asset-chip__name { font-weight: 600; }
.dsh-turn__asset-chip em { font-style: normal; color: #ffffff8c; }
.dm-payload-targets { margin-bottom: 12px; padding: 10px 12px; border-radius: 8px; background: rgba(232,201,138,.07); border: 1px solid rgba(232,201,138,.2); }
.dm-payload-targets__title { margin-bottom: 8px; font-size: 12px; font-weight: 650; color: #e8c98a; }
.dm-payload-targets__row { padding: 6px 0; border-top: 1px solid rgba(255,255,255,.08); font-size: 12px; }
.dm-payload-targets__row b { margin-right: 8px; }
.dm-payload-targets__text { margin-top: 4px; color: var(--el-text-color-regular, #b8b8b8); font-size: 11px; line-height: 1.5; white-space: pre-wrap; word-break: break-word; }
.dm-asset-preview { display: flex; gap: 16px; align-items: flex-start; }
.dm-asset-preview__img { width: 200px; max-height: 300px; object-fit: contain; border-radius: 8px; background: rgba(255,255,255,.05); }
.dm-asset-preview__empty { display: flex; align-items: center; justify-content: center; width: 200px; height: 160px; border: 1px dashed rgba(255,255,255,.18); border-radius: 8px; color: var(--el-text-color-secondary, #999); font-size: 12px; text-align: center; padding: 12px; }
.dm-asset-preview__body { flex: 1; min-width: 0; }
.dm-asset-preview__sec { margin-bottom: 12px; }
.dm-asset-preview__label { margin-bottom: 4px; font-size: 12px; font-weight: 650; color: #e8c98a; }
.dm-asset-preview__text { max-height: 220px; overflow: auto; padding: 8px 10px; border-radius: 6px; background: rgba(255,255,255,.05); font-size: 12px; line-height: 1.6; white-space: pre-wrap; word-break: break-word; }
.dm-asset-preview__meta { display: flex; gap: 14px; font-size: 11px; color: var(--el-text-color-secondary, #999); }
.dsh-turn__warning { margin-bottom: 6px; padding: 6px 8px; border-radius: 6px; background: rgba(240,110,90,.12); color: #f39c6b; font-size: 11px; line-height: 1.45; }
.dsh-turn__actions { display: flex; gap: 8px; margin-top: 8px; }
.dsh-turn__actions button { border: 0; background: transparent; color: #ffffff73; font-size: 11px; cursor: pointer; padding: 0; }
.dsh-turn__actions button:hover { color: var(--dm-gold, #e8c98a); }
.dsh-user__text { white-space: pre-wrap; }
.dsh-live-turn { padding: 12px 14px; border-radius: 12px; background: #202024; border: 1px solid rgba(232,201,138,.35); }
.dsh-live-turn__head { display: flex; align-items: center; gap: 8px; font-size: 12px; }
.dsh-live-turn__head strong { color: #e8c98a; font-size: 13px; font-weight: 650; }
.dsh-live-turn__spin { width: 14px; height: 14px; border-radius: 50%; border: 2px solid rgba(232,201,138,.25); border-top-color: #e8c98a; animation: dsh-spin .8s linear infinite; }
.dsh-live-turn__timer { margin-left: auto; color: #ffffff8c; font-variant-numeric: tabular-nums; }
.dsh-live-turn__stop { border: 1px solid rgba(232,201,138,.4); border-radius: 6px; background: transparent; color: #e8c98a; font-size: 11px; padding: 2px 8px; cursor: pointer; }
.dsh-live-turn__stop:hover { background: rgba(232,201,138,.16); }
.dsh-live-turn__label { margin-top: 6px; font-size: 11px; color: #ffffff8c; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-live-turn__bar { height: 4px; margin-top: 9px; border-radius: 4px; background: rgba(255,255,255,.1); overflow: hidden; }
.dsh-live-turn__fill { width: 35%; height: 100%; border-radius: 4px; background: linear-gradient(90deg, #c6a36a, #f4e4c4); animation: dsh-slide 1.3s ease-in-out infinite; }
@keyframes dsh-spin { to { transform: rotate(360deg); } }
@keyframes dsh-slide { 0% { transform: translateX(-110%); } 100% { transform: translateX(320%); } }
</style>
