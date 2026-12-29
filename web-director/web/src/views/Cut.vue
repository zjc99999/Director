<template>
  <div class="dm-cut">
    <div class="dm-cut__head">
      <div>
        <h2>成片</h2>
        <p class="dm-muted">逐镜预览、按时间轴定位，勾选已有视频的分镜合成导出成片；完成后确认整个流程</p>
      </div>
      <div class="dm-cut__actions">
        <el-button size="small" type="warning" plain @click="exportOpen = true">导出成片</el-button>
        <el-button size="small" class="dm-agent-entry" @click="openAgent">💡 智能 Agent</el-button>
        <StageCompleteMark v-if="currentStage" :status="currentStage.status" :done="currentStage.done"
          @confirm="confirmStage" @unconfirm="unconfirmStage" />
      </div>
    </div>

    <EpisodeNav :episodes="episodes" :active="episodeId" @change="episodeId = $event" />

    <div v-if="exporting" class="dm-cut__progress">
      <div class="dm-cut__progress-head">
        <span>{{ store.filmProgress?.label || '正在导出成片' }}</span>
        <span>{{ store.filmProgress?.percent || 0 }}%</span>
        <el-button size="small" link type="danger" :disabled="aborting" @click="abortExport">
          {{ aborting ? '正在中止…' : '中止' }}
        </el-button>
      </div>
      <el-progress :percentage="store.filmProgress?.percent || 0" :stroke-width="6" :show-text="false" />
    </div>

    <template v-if="episodeId">
      <div class="dm-cut__body">
        <div class="dm-cut__preview">
          <div class="dm-cut__now">
            <strong>{{ current ? `镜 ${current.number} · ${current.setup?.title || '未命名分镜'}` : '还没有分镜' }}</strong>
            <span>{{ fmtClock(playheadSec) }} / {{ fmtClock(totalSec) }}</span>
          </div>
          <video ref="player" :src="currentUrl" controls preload="metadata"
            @loadedmetadata="onMeta" @timeupdate="onTime" @ended="onEnded" @error="playerError = '这一镜暂时无法播放'" />
          <div v-if="playerError" class="dm-muted">{{ playerError }}</div>
          <div v-else-if="current && !currentUrl" class="dm-muted">这一镜还没有成片视频，可在分镜页生成后回来预览</div>

          <div class="dm-cut__transport">
            <el-button size="small" :disabled="!canStep(-1)" title="上一镜" @click="stepShot(-1)">◀ 上一镜</el-button>
            <el-button size="small" type="primary" :disabled="!readyCount" @click="togglePlay">{{ playing ? '暂停' : '播放' }}</el-button>
            <el-button size="small" :disabled="!canStep(1)" title="下一镜" @click="stepShot(1)">下一镜 ▶</el-button>
            <div style="flex:1"></div>
            <el-select v-model="speed" size="small" style="width:86px" title="播放速度">
              <el-option v-for="r in [0.5, 1, 1.5, 2]" :key="r" :label="`${r}x`" :value="r" />
            </el-select>
            <el-checkbox v-model="loop" size="small" label="循环" />
            <span class="dm-muted">{{ readyCount }} / {{ clips.length }} 镜已有成片</span>
          </div>
        </div>

        <div class="dm-cut__tl">
          <div class="dm-tl__toolbar">
            <span>时间轴</span>
            <el-button size="small" link :disabled="!canStep(-1)" @click="stepShot(-1)">↑ 上一镜</el-button>
            <el-button size="small" link :disabled="!canStep(1)" @click="stepShot(1)">↓ 下一镜</el-button>
            <div style="flex:1"></div>
            <el-button size="small" link :disabled="!canFrame(-1)" title="上一帧（←）" @click="stepFrame(-1)">◀| 上一帧</el-button>
            <el-input-number v-model="frameDraft" :min="1" :max="frameCount || 1" size="small" controls-position="right"
              style="width:100px" @change="commitFrame" />
            <span class="dm-muted">/ {{ frameCount || '—' }} 帧</span>
            <el-button size="small" link :disabled="!canFrame(1)" title="下一帧（→）" @click="stepFrame(1)">下一帧 |▶</el-button>
            <el-button size="small" link title="跳到开头（Home）" @click="placeAt(0)">|◀ 开头</el-button>
            <el-button size="small" link title="跳到结尾（End）" @click="placeAt(totalSec)">结尾 ▶|</el-button>
            <el-button size="small" link @click="zoom = Math.max(0.5, +(zoom - 0.3).toFixed(1))">−</el-button>
            <el-input-number v-model="zoom" :min="0.5" :max="6" :step="0.2" size="small" controls-position="right" style="width:90px" />
            <el-button size="small" link @click="zoom = Math.min(6, +(zoom + 0.3).toFixed(1))">+</el-button>
          </div>
          <div ref="sheet" class="dm-tl__sheet" @scroll="rulerScroll = $event.target.scrollLeft">
            <div class="dm-tl__canvas" :style="{ width: trackWidth + 'px' }"
              @pointerdown="beginScrub" @pointermove="moveScrub" @pointerup="endScrub" @pointercancel="endScrub">
              <div class="dm-tl__ruler">
                <span v-for="t in ticks" :key="t" class="dm-tl__tick" :style="{ left: t * pxPerSec + 'px' }">{{ fmtClock(t) }}</span>
              </div>
              <div class="dm-tl__track">
                <i v-if="clips.length" class="dm-tl__head" :style="{ left: playheadSec * pxPerSec + 'px' }" />
                <button v-for="c in clips" :key="c.id" class="dm-tl__seg"
                  :class="{ 'is-on': current && current.id === c.id, 'is-empty': !c.video_url }"
                  :style="segStyle(c)" :title="`${c.code || '镜 ' + c.number} · ${c.setup?.title || ''} · ${c.duration_sec}s`"
                  @pointerdown.stop="selectClip(c)">
                  <b>{{ c.code || '镜 ' + c.number }}</b>
                </button>
              </div>
              <div v-if="current" class="dm-tl__frames">
                <div class="dm-tl__frame" :title="`首帧（${frameCaption(current, 'first')}）· ${current.code || '镜 ' + current.number}`">
                  <img v-if="frameSrc(current, 'first')" :src="frameSrc(current, 'first')" alt="首帧" />
                  <span v-else>首帧</span>
                </div>
                <div class="dm-tl__frame" :title="`尾帧（${frameCaption(current, 'last')}）· ${current.code || '镜 ' + current.number}`">
                  <img v-if="frameSrc(current, 'last')" :src="frameSrc(current, 'last')" alt="尾帧" />
                  <span v-else>尾帧</span>
                </div>
                <span class="dm-muted" style="font-size:11px;align-self:center;margin-left:8px">
                  {{ current.setup?.title || '未命名分镜' }} · {{ current.duration_sec }}s · 首帧：{{ frameCaption(current, 'first') }} · 尾帧：{{ frameCaption(current, 'last') }}<br />
                  提示：空格播放/暂停，←/→ 逐帧；时间轴按分镜原时长排布，导出时再按「转场」合成
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="dm-cut__films" v-if="films.length">
        <b>导出记录</b>
        <div v-for="f in films.slice(0, 6)" :key="f.id" class="dm-cut__film">
          <span class="dm-muted">{{ fmt(f.created_at) }}</span>
          <el-tag size="small" :type="f.status === 'completed' ? 'success' : f.status === 'failed' ? 'danger' : 'info'" effect="plain">{{ f.status }}</el-tag>
          <el-tag v-if="f.status === 'completed' && !f.file_exists" size="small" type="warning" effect="plain">文件已不存在</el-tag>
          <span>{{ f.detail }}</span>
          <a v-if="f.url" class="dm-link-btn" :href="f.url" :download="f.file_name || '成片.mp4'">下载成片</a>
          <a v-if="f.url" class="dm-link-btn" :href="f.url" target="_blank" rel="noopener">打开展示</a>
          <el-button size="small" link type="danger" @click="removeFilm(f)">删除</el-button>
        </div>
        <div v-if="films.length > 6" class="dm-muted">仅显示最近 6 条，共 {{ films.length }} 条导出记录</div>
      </div>
    </template>
    <div v-else class="dm-empty">请先在大纲阶段建立分集</div>

    <el-dialog v-model="exportOpen" title="导出成片" width="620px">
      <p class="dm-muted">勾选要导出的分镜。已有视频的分镜默认勾选，没有视频的不能勾选。</p>
      <div class="dm-cut-export__options">
        <label class="dm-cut-export__opt">
          <input type="checkbox" v-model="useTransitions" />
          <span>启用分镜转场</span>
        </label>
        <span class="dm-muted">平滑优先模式下，未指定转场的相邻镜头会自动补 0.4 秒短淡化以柔化衔接。按各镜「转场」字段合成：硬切 / 切 = 无转场，叠化、黑场、白场、左/右/上/下划像、滑动、圆形展开/收拢、像素化、径向；其余非空文本按淡化处理。分镜里填写了「转场秒」的镜头优先使用该时长</span>
      </div>
      <div class="dm-cut-export__options">
        <span class="dm-muted">默认转场时长</span>
        <el-input-number v-model="transitionDuration" :min="0.1" :max="1.5" :step="0.1" :precision="1"
          :disabled="!useTransitions" size="small" style="width:110px" />
        <span class="dm-muted">秒。仅用于未填写「转场秒」或自动补短淡化的镜头；每个转场自动限制在前/后镜时长的一半以内，且不超过 1.5 秒；转场会缩短成片总时长；关闭后全部硬切</span>
      </div>
      <div class="dm-cut-export__tools">
        <el-button size="small" @click="pickReady">勾选已有视频</el-button>
        <el-button size="small" @click="picked = []">清空</el-button>
        <span class="dm-muted">已选 {{ picked.length }} 镜 · {{ fmtClock(pickedSec) }}</span>
        <span v-if="useTransitions" class="dm-muted">· 转场后约 {{ fmtClock(exportSec) }}</span>
      </div>
      <div class="dm-cut-export__list">
        <label v-for="c in clips" :key="c.id" :class="{ 'is-off': !c.video_url, 'is-on': picked.includes(c.id) }">
          <input type="checkbox" :checked="picked.includes(c.id)" :disabled="!c.video_url" @change="e => togglePick(c.id, e.target.checked)" />
          <b>{{ c.code || '镜 ' + c.number }}</b>
          <span>{{ c.setup?.title || '未命名分镜' }}</span>
          <span class="dm-cut-export__tr">转场：{{ transitionSummary(c) }}</span>
          <em>{{ c.video_url ? '已有视频' : '还没有视频' }}</em>
        </label>
      </div>
      <template #footer>
        <el-button @click="exportOpen = false">取消</el-button>
        <el-button type="primary" :disabled="!picked.length || exporting" :loading="exporting" @click="confirmExport">开始导出</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted, watch, inject } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { useStudio } from '../store/studio';
import { api } from '../api/client';
import EpisodeNav from '../components/EpisodeNav.vue';
import StageCompleteMark from '../components/StageCompleteMark.vue';

const store = useStudio();
const directorStage = inject('directorStage', {});
function openAgent() { directorStage.openAgent?.({ phraseSet: 'cut', taskType: 'cut' }); }
const project = computed(() => store.studio?.project || null);
const episodes = computed(() => store.studio?.episodes || []);
const currentStage = computed(() => (project.value?.stages || []).find(s => s.key === 'cut') || null);
const episodeId = ref(store.studio?.episodeId || episodes.value[0]?.id || '');
const clips = ref([]);
const films = ref([]);
const player = ref(null);
const sheet = ref(null);
const playing = ref(false);
const playerError = ref('');
const mediaDurations = ref({});
const playheadSec = ref(0);
const zoom = ref(1.5);
const frameDraft = ref(1);
const scrubbing = ref(false);
const rulerScroll = ref(0);
const exportOpen = ref(false);
const exporting = ref(false);
const aborting = ref(false);
const picked = ref([]);
const speed = ref(1);
const loop = ref(false);
const useTransitions = ref(true);
const transitionDuration = ref(0.6);
let exportController = null;

const fps = computed(() => Number(project.value?.fps) || 24);
const frameCount = computed(() => Math.round(totalSec.value * fps.value));
const totalSec = computed(() => clips.value.reduce((n, c) => n + dur(c), 0));
const readyCount = computed(() => clips.value.filter(c => c.video_url).length);
const pxPerSec = computed(() => 28 * zoom.value);
const trackWidth = computed(() => Math.max(600, totalSec.value * pxPerSec.value + 40));
const ticks = computed(() => {
  const step = zoom.value > 3 ? 2 : zoom.value > 1.5 ? 5 : 10;
  const out = [];
  for (let t = 0; t <= totalSec.value; t += step) out.push(t);
  return out;
});
const clipStarts = computed(() => {
  const m = {}; let t = 0;
  for (const c of clips.value) { m[c.id] = t; t += dur(c); }
  return m;
});
const current = computed(() => clips.value.find(c => currentId.value === c.id) || clips.value[0] || null);
const currentId = ref('');
const currentUrl = computed(() => current.value?.video_url || '');
const pickedSec = computed(() => clips.value.filter(c => picked.value.includes(c.id)).reduce((n, c) => n + dur(c), 0));
// 与后端 media.js 的 transitionPlan / ffmpegAssemble 保持一致，仅用于导出弹窗中的时长预估。
const pickedClips = computed(() => clips.value.filter(c => picked.value.includes(c.id)));
function transitionKind(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return 'cut';
  if (/硬切|直切|跳切|切至|切到|直接切换|无转场|^cut$|^none$|^无$/.test(s)) return 'cut';
  // 规则顺序与 server/src/media.js parseTransition 保持一致，导出弹窗的时长预估才准确。
  const rules = [
    [/黑场|黑屏|渐黑|fadeblack|dip[_\s-]?to[_\s-]?black|dip[_\s-]?black/, 'fadeblack'],
    [/白场|白屏|闪白|fadewhite/, 'fadewhite'],
    [/向右擦除|右擦|wipe[_\s-]?right/, 'wiperight'],
    [/向左擦除|左擦|wipe[_\s-]?left/, 'wipeleft'],
    [/向上擦除|上擦|wipe[_\s-]?up/, 'wipeup'],
    [/向下擦除|下擦|wipe[_\s-]?down/, 'wipedown'],
    [/向左滑动|左滑|slide[_\s-]?left/, 'slideleft'],
    [/向右滑动|右滑|slide[_\s-]?right/, 'slideright'],
    [/向上滑动|上滑|slide[_\s-]?up/, 'slideup'],
    [/向下滑动|下滑|slide[_\s-]?down/, 'slidedown'],
    [/圆形展开|圆开|circle[_\s-]?open/, 'circleopen'],
    [/圆形收起|圆闭|circle[_\s-]?close/, 'circleclose'],
    [/像素化|pixelize/, 'pixelize'],
    [/径向|radial/, 'radial'],
    [/溶解|叠化|叠影|交叉淡化|淡化|淡入淡出|渐变|fade|dissolve/, 'fade'],
  ];
  for (const [re, kind] of rules) if (re.test(s)) return kind;
  return 'fade';
}
function transitionLabel(raw) {
  const k = transitionKind(raw);
  if (k === 'cut') return '硬切';
  return { fade: '淡化', fadeblack: '淡黑', fadewhite: '淡白', wipeleft: '左划像', wiperight: '右划像', wipeup: '上划像', wipedown: '下划像', slideleft: '左滑', slideright: '右滑', slideup: '上滑', slidedown: '下滑', circleopen: '圆形展开', circleclose: '圆形收拢', pixelize: '像素化', radial: '径向' }[k] || '淡化';
}
function planTransitionSec(prev, cur) {
  const k = transitionKind(cur.transition);
  if (k === 'cut') return 0;
  const custom = Number(cur.setup?.transitionSec ?? cur.transition_sec);
  const wanted = Number.isFinite(custom) && custom > 0 ? custom : Number(transitionDuration.value) || 0.4;
  const d = Math.max(0.1, Math.min(1.5, wanted, dur(prev) / 2, dur(cur) / 2));
  return Number(d.toFixed(3));
}
function transitionSummary(c) {
  if (transitionKind(c?.transition) === 'cut') return '硬切';
  const custom = Number(c?.setup?.transitionSec ?? c?.transition_sec);
  return `${transitionLabel(c?.transition)} · ${Number.isFinite(custom) && custom > 0 ? custom.toFixed(1) + ' 秒' : '默认时长'}`;
}
const exportSec = computed(() => {
  const list = pickedClips.value;
  if (!useTransitions.value || list.length < 2) return pickedSec.value;
  let total = 0, prevDur = 0;
  list.forEach((c, i) => {
    let overlap = 0;
    if (i > 0) {
      const p = planTransitionSec(list[i - 1], c);
      if (p > 0 && prevDur > p && dur(c) > p) overlap = p;
    }
    total = total + dur(c) - overlap;
    prevDur = prevDur + dur(c) - overlap;
  });
  return Math.max(0, Number(total.toFixed(2)));
});

const dur = (c) => Number(c.duration_sec) || 5;
const mediaUrl = (p) => {
  const s = String(p || '');
  if (!s) return '';
  if (/^(https?:|data:|blob:)/i.test(s)) return s;
  if (/^\/api\/media\//.test(s)) return s;
  if (/^([A-Za-z]:|\/)/.test(s)) return '/api/media/file?path=' + encodeURIComponent(s) + (project.value?.id ? '&project_id=' + encodeURIComponent(project.value.id) : '');
  return '/api/media/' + s.replace(/^\/?api\/media\//, '').replace(/^\/?media\//, '');
};
function frameSrc(c, which) {
  if (!c) return '';
  const e = c.extra || {};
  if (which === 'first') {
    const link = e.continuity;
    if (c.setup?.linkPrev && link?.enabled && link.status === 'linked' && link.first_frame_path) return mediaUrl(link.first_frame_path);
    if (e.head_frame) return mediaUrl(e.head_frame);
    return mediaUrl(c.start_image || '');
  }
  if (e.tail_frame && (!e.tail_frame_video || e.tail_frame_video === (e.video_path || ''))) return mediaUrl(e.tail_frame);
  return mediaUrl(c.end_image || '');
}
function frameCaption(c, which) {
  const e = c?.extra || {};
  if (which === 'first') {
    const link = e.continuity;
    if (c?.setup?.linkPrev && link?.enabled && link.status === 'linked' && link.first_frame_path) {
      return link.source === 'boundary_keyframe'
        ? `边界关键帧（镜${link.prev_shot_number || ''}→本镜）`
        : `上一镜（镜${link.prev_shot_number || ''}）尾帧`;
    }
    if (e.head_frame) return '本镜成片首帧';
    return c?.start_image ? '手动首帧 / 参考图' : '未设置';
  }
  if (e.tail_frame && (!e.tail_frame_video || e.tail_frame_video === (e.video_path || ''))) return '本镜成片尾帧';
  return c?.end_image ? '手动尾帧参考' : '未设置';
}
async function removeFilm(f) {
  try {
    await ElMessageBox.confirm('删除这条成片导出记录？若成片文件仍在导出目录，会一并删除。', '删除导出记录', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' });
  } catch { return; }
  try {
    await api.delete(`/api/projects/${project.value.id}/films/${f.id}`);
    ElMessage.success('已删除导出记录');
    await load();
  } catch (e) { ElMessage.error(e.response?.data?.error || e.message); }
}
const fmtClock = (s) => {
  const n = Math.max(0, Math.floor(Number(s) || 0));
  return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
};
const fmt = (t) => t ? new Date(Number(t)).toLocaleString('zh-CN', { hour12: false }) : '—';
const canStep = (d) => {
  const i = clips.value.findIndex(c => c.id === current.value?.id);
  return i + d >= 0 && i + d < clips.value.length;
};
const segStyle = (c) => ({
  left: (clipStarts.value[c.id] || 0) * pxPerSec.value + 'px',
  width: Math.max(dur(c) * pxPerSec.value - 2, 20) + 'px',
  background: c.video_url ? `hsl(${(clips.value.findIndex(x => x.id === c.id) * 47 + 28) % 360} 32% 28%)` : '',
});
const canFrame = (d) => d < 0 ? Math.floor(playheadSec.value * fps.value) > 0 : Math.floor(playheadSec.value * fps.value) < frameCount.value - 1;

async function load() {
  if (!project.value || !episodeId.value) { clips.value = []; return; }
  const [shots, fl] = await Promise.all([
    api.get(`/api/projects/${project.value.id}/shots`, { episode_id: episodeId.value }),
    api.get(`/api/projects/${project.value.id}/films`),
  ]);
  clips.value = shots;
  films.value = fl;
  if (!clips.value.some(c => c.id === currentId.value)) currentId.value = clips.value[0]?.id || '';
  picked.value = clips.value.filter(c => c.video_url).map(c => c.id);
  playheadSec.value = 0;
  frameDraft.value = 1;
}

function selectClip(c) {
  currentId.value = c.id;
  store.activeShotId = c.id;
  playheadSec.value = clipStarts.value[c.id] || 0;
  frameDraft.value = Math.floor(playheadSec.value * fps.value) + 1;
  playerError.value = '';
}
function stepShot(d) {
  const i = clips.value.findIndex(c => c.id === current.value?.id);
  const next = clips.value[i + d];
  if (next) selectClip(next);
}
function togglePlay() {
  if (!player.value) return;
  if (playing.value) player.value.pause();
  else {
    player.value.playbackRate = speed.value;
    player.value.loop = loop.value;
    player.value.play().catch(() => { playerError.value = '播放失败，可能浏览器不支持该编码'; });
  }
}
function onMeta() {
  if (player.value && current.value) {
    mediaDurations.value = { ...mediaDurations.value, [current.value.id]: player.value.duration };
    player.value.playbackRate = speed.value;
    player.value.loop = loop.value;
  }
}
function onTime() { if (player.value && !scrubbing.value) playheadSec.value = (clipStarts.value[current.value?.id] || 0) + Number(player.value.currentTime || 0); }
function onEnded() { playing.value = false; if (!loop.value && canStep(1)) stepShot(1); }
function placeAt(sec) {
  const t = Math.max(0, Math.min(totalSec.value, Math.round(sec * fps.value) / fps.value));
  let target = clips.value[clips.value.length - 1];
  for (const c of clips.value) { if (t < (clipStarts.value[c.id] || 0) + dur(c)) { target = c; break; } }
  if (!target) return;
  currentId.value = target.id;
  const local = Math.max(0, Math.min(dur(target), t - (clipStarts.value[target.id] || 0)));
  playheadSec.value = (clipStarts.value[target.id] || 0) + local;
  frameDraft.value = Math.floor(playheadSec.value * fps.value) + 1;
  if (player.value && target.video_url) { try { player.value.currentTime = local; } catch {} }
}
function stepFrame(d) { placeAt(playheadSec.value + d / fps.value); }
function commitFrame() {
  const n = Math.max(1, Math.min(frameCount.value || 1, Math.round(Number(frameDraft.value) || 1)));
  placeAt((n - 1) / fps.value);
}
function timeAt(clientX) {
  if (!sheet.value) return;
  const rect = sheet.value.getBoundingClientRect();
  return Math.max(0, Math.min(totalSec.value, (clientX - rect.left + sheet.value.scrollLeft - rulerScroll.value) / pxPerSec.value));
}
function beginScrub(e) { scrubbing.value = true; placeAt(timeAt(e.clientX)); }
function moveScrub(e) { if (scrubbing.value) placeAt(timeAt(e.clientX)); }
function endScrub() { scrubbing.value = false; }

function pickReady() { picked.value = clips.value.filter(c => c.video_url).map(c => c.id); }
function togglePick(id, v) { picked.value = v ? [...new Set([...picked.value, id])] : picked.value.filter(x => x !== id); }
async function confirmExport() {
  exporting.value = true;
  aborting.value = false;
  exportController = new AbortController();
  try {
    const t = await api.post(`/api/projects/${project.value.id}/cut/export`, {
      episode_id: episodeId.value, shot_ids: picked.value,
      use_transitions: useTransitions.value,
      transition_duration: Number(transitionDuration.value) || 0.4,
    }, { signal: exportController.signal });
    ElMessage.success(`已提交成片导出任务 ${t.id}，正在合成 MP4`);
    exportOpen.value = false;
    watchExport(t.id);
  } catch (e) { ElMessage.error(e.response?.data?.error || e.message); }
  finally { exporting.value = false; exportController = null; store.filmProgress = null; }
}
function watchExport(taskId) {
  const stop = watch(() => store.filmProgress, p => {
    if (!p || (p.taskId && p.taskId !== taskId) || p.percent < 100) return;
    stop();
    ElMessage.success('成片已导出');
    setTimeout(() => load(), 600);
  }, { immediate: true });
  setTimeout(() => stop(), 300000);
}
function abortExport() {
  aborting.value = true;
  const task = store.tasks.find(t => t.kind === 'episode_export' && t.status === 'running');
  if (task) api.post(`/api/tasks/${task.id}/cancel`, {}).catch(() => {});
  if (exportController) exportController.abort();
  exporting.value = false;
  store.filmProgress = null;
  ElMessage.warning('已中止成片导出');
}
function onKey(e) {
  if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  else if (e.code === 'ArrowLeft') { e.preventDefault(); stepFrame(-1); }
  else if (e.code === 'ArrowRight') { e.preventDefault(); stepFrame(1); }
  else if (e.code === 'Home') { e.preventDefault(); placeAt(0); }
  else if (e.code === 'End') { e.preventDefault(); placeAt(totalSec.value); }
}
watch(speed, v => { if (player.value) player.value.playbackRate = v; });
watch(loop, v => { if (player.value) player.value.loop = v; });
onMounted(() => window.addEventListener('keydown', onKey));
onUnmounted(() => window.removeEventListener('keydown', onKey));
function confirmStage() { directorStage.confirmStage ? directorStage.confirmStage('cut') : api.post(`/api/projects/${project.value.id}/cut/confirm`, { status: 'confirmed' }).then(() => store.openProject(project.value.id)); }
function unconfirmStage() { directorStage.unconfirmStage ? directorStage.unconfirmStage('cut') : api.post(`/api/projects/${project.value.id}/cut/confirm`, { status: 'draft' }).then(() => store.openProject(project.value.id)); }

watch(() => store.studio?.episodeId, v => { if (v) episodeId.value = v; });
watch(episodeId, load);
onMounted(load);
</script>

<style scoped>
.dm-cut { display: flex; flex-direction: column; gap: 12px; padding: 18px 22px; overflow-y: auto; }
.dm-cut__head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
.dm-cut__head h2 { margin: 0 0 4px; font-size: 20px; }
.dm-cut__head p { margin: 0; font-size: 12px; }
.dm-cut__actions { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.dm-cut__body { display: grid; grid-template-columns: minmax(320px, 460px) 1fr; gap: 14px; }
.dm-cut__preview { border: 1px solid var(--dm-border, #2b2b2b); border-radius: 8px; padding: 12px; background: var(--dm-card, #1b1b1b); }
.dm-cut__now { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; margin-bottom: 8px; }
.dm-cut__now span { color: var(--dm-menu, #e8c98a); font-size: 12px; }
.dm-cut__preview video { width: 100%; aspect-ratio: 16/9; background: #000; border-radius: 6px; }
.dm-cut__transport { display: flex; gap: 6px; align-items: center; margin-top: 10px; }
.dm-cut__tl { border: 1px solid var(--dm-border, #2b2b2b); border-radius: 8px; overflow: hidden; background: var(--dm-card, #1b1b1b); }
.dm-tl__toolbar { display: flex; gap: 6px; align-items: center; padding: 8px 10px; border-bottom: 1px solid var(--dm-border, #2b2b2b); flex-wrap: wrap; font-size: 12px; }
.dm-tl__sheet { overflow-x: auto; overflow-y: hidden; }
.dm-tl__canvas { position: relative; min-height: 120px; }
.dm-tl__ruler { position: relative; height: 28px; border-bottom: 1px solid var(--dm-border, #2b2b2b); }
.dm-tl__tick { position: absolute; top: 5px; font-size: 10px; color: var(--dm-muted, #888); transform: translateX(-50%); }
.dm-tl__track { position: relative; height: 76px; display: flex; align-items: center; }
.dm-tl__head { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--dm-menu, #e8c98a); z-index: 3; pointer-events: none; }
.dm-tl__seg { position: absolute; top: 14px; height: 48px; border: 1px solid #4a4a4a; border-radius: 5px; background: #262626; color: #ddd; cursor: pointer; overflow: hidden; }
.dm-tl__seg.is-empty { border-style: dashed; opacity: .65; }
.dm-tl__seg.is-on { border-color: var(--dm-menu, #e8c98a); background: rgba(232,201,138,.2); color: var(--dm-menu, #e8c98a); }
.dm-tl__frames { display: flex; gap: 8px; align-items: center; padding: 8px 10px; border-top: 1px dashed var(--dm-border, #2b2b2b); }
.dm-tl__frame { width: 96px; height: 54px; border: 1px solid var(--dm-border, #2b2b2b); border-radius: 4px; background: #111; display: flex; align-items: center; justify-content: center; font-size: 11px; color: var(--dm-muted, #888); overflow: hidden; flex-shrink: 0; }
.dm-tl__frame img { width: 100%; height: 100%; object-fit: cover; }
.dm-cut__progress { padding: 10px 14px; border-radius: 8px; background: rgba(232,201,138,.07); border: 1px solid rgba(232,201,138,.2); }
.dm-cut__progress-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; font-size: 12px; margin-bottom: 6px; }
.dm-cut__films { border-top: 1px solid var(--dm-border, #2b2b2b); padding-top: 10px; font-size: 12px; }
.dm-cut__film { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; padding: 6px 0; border-bottom: 1px dashed var(--dm-border, #2b2b2b); }
.dm-cut__film > span:not(.dm-muted) { flex: 1; min-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dm-link-btn { font-size: 12px; font-weight: 500; color: var(--el-color-primary, #409eff); text-decoration: none; cursor: pointer; line-height: 24px; padding: 0 2px; }
.dm-link-btn:hover { opacity: .8; text-decoration: underline; }
.dm-cut-export__tools { display: flex; align-items: center; gap: 8px; margin: 10px 0; }
.dm-cut-export__options { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 8px 0; font-size: 12px; }
.dm-cut-export__opt { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; color: var(--dm-text, #ddd); font-weight: 600; }
.dm-cut-export__tr { color: var(--dm-muted, #999); white-space: nowrap; }
.dm-cut-export__list { max-height: 320px; overflow-y: auto; border: 1px solid var(--dm-border, #2b2b2b); border-radius: 6px; }
.dm-cut-export__list label { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-bottom: 1px solid var(--dm-border, #2b2b2b); font-size: 12px; }
.dm-cut-export__list label.is-off { opacity: .5; }
.dm-cut-export__list label.is-on { background: rgba(232,201,138,.08); }
.dm-cut-export__list em { margin-left: auto; font-style: normal; color: var(--dm-muted, #888); }
.dm-empty { padding: 40px; text-align: center; color: var(--dm-muted, #888); }
@media (max-width: 1000px) { .dm-cut__body { grid-template-columns: 1fr; } }
</style>
