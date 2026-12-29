<template>
  <!-- Compact floating pill when the dialog was closed while a batch is still running -->
  <button v-if="b.current && b.current.status === 'running' && !b.open" class="dm-batch-pill" @click="b.open = true">
    <span class="dm-batch-pill__spin"></span>
    {{ b.current.title }} · {{ b.current.done }}/{{ b.current.total }} · {{ elapsedText }}
  </button>

  <div v-if="b.open && b.current" class="dm-batch-mask" @click.self="onClose">
    <div class="dm-batch-dialog" role="dialog" aria-modal="true">
      <div class="dm-batch-dialog__head">
        <div class="dm-batch-dialog__title">
          <span v-if="b.current.status === 'running'" class="dm-batch-dialog__spin"></span>
          <span class="dm-batch-dialog__icon">{{ statusIcon }}</span>
          <div>
            <strong>{{ b.current.title }}</strong>
            <small>{{ statusLine }}</small>
          </div>
        </div>
        <button class="dm-batch-dialog__x" title="关闭提示框（后台继续运行）" @click="onClose">×</button>
      </div>

      <div class="dm-batch-dialog__bar">
        <div class="dm-batch-dialog__fill" :style="fillStyle"></div>
      </div>

      <div class="dm-batch-dialog__list">
        <div v-for="(it, idx) in b.current.items" :key="it.id || idx" class="dm-batch-item" :class="'is-' + it.status">
          <span class="dm-batch-item__badge">{{ itemIcon(it) }}</span>
          <img v-if="it.image_path" class="dm-batch-item__thumb" :src="mediaUrl(it.image_path)" alt="" />
          <div class="dm-batch-item__body">
            <div class="dm-batch-item__name">
              <span class="dm-batch-item__idx">{{ idx + 1 }}.</span> {{ it.name || '未命名' }}
              <em v-if="it.status === 'running'">处理中…</em>
            </div>
            <div v-if="it.summary" class="dm-batch-item__summary">{{ it.summary }}</div>
            <audio v-if="it.audio_path" class="dm-batch-item__audio" controls preload="none" :src="mediaUrl(it.audio_path)"></audio>
          </div>
        </div>
        <div v-if="!b.current.items.length" class="dm-batch-dialog__empty">正在准备逐项任务…</div>
      </div>

      <div class="dm-batch-dialog__foot">
        <span class="dm-batch-dialog__hint">逐项处理，已完成项即时写入，不影响已生成结果</span>
        <div class="dm-batch-dialog__actions">
          <button v-if="b.current.status === 'running'" class="dm-batch-btn dm-batch-btn--danger" :disabled="cancelling" @click="onCancel">
            {{ cancelling ? '正在取消…' : '取消剩余项' }}
          </button>
          <button class="dm-batch-btn" @click="onClose">{{ b.current.status === 'running' ? '后台继续' : '关闭' }}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { useBatchProgress, closeBatchProgress } from '../common/progress';

const b = useBatchProgress();
const cancelling = ref(false);
watch(() => b.current?.status, s => { if (s && s !== 'running') cancelling.value = false; });

const elapsedText = computed(() => {
  const s = b.current?.elapsed || 0;
  return s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分 ${s % 60} 秒`;
});
const statusIcon = computed(() => ({
  running: '⟳', completed: '✓', partial: '⚠', cancelled: '⊘', failed: '✗',
}[b.current?.status] || '⟳'));
const statusLine = computed(() => {
  const cur = b.current;
  if (!cur) return '';
  const tail = cur.status === 'running' ? `已等待 ${elapsedText.value}` : '已结束';
  return `已完成 ${cur.done}/${cur.total}${cur.failed ? ` · 失败 ${cur.failed}` : ''} · ${tail}`;
});
const fillStyle = computed(() => {
  const cur = b.current;
  const pct = cur?.total ? Math.min(100, Math.round((cur.done / cur.total) * 100)) : 0;
  return { width: `${pct}%` };
});
function itemIcon(it) {
  return { completed: '✓', failed: '✗', cancelled: '⊘', running: '⟳', queued: '·' }[it.status] || '·';
}
function mediaUrl(p) {
  const s = String(p || '').replace(/^\/?(api\/media\/|media\/)/, '');
  return `/api/media/${s}`;
}
async function onCancel() {
  const fn = b.current?.onCancel;
  if (!fn) return;
  cancelling.value = true;
  try { await fn(); } finally { cancelling.value = false; }
}
function onClose() { closeBatchProgress(); }
</script>

<style scoped>
.dm-batch-mask {
  position: fixed; inset: 0; z-index: 130; display: flex; align-items: center; justify-content: center;
  background: rgba(0, 0, 0, .55); backdrop-filter: blur(2px);
}
.dm-batch-dialog {
  width: 560px; max-width: calc(100vw - 40px); max-height: min(76vh, 680px);
  display: flex; flex-direction: column;
  border: 1px solid rgba(232, 201, 138, .45); border-radius: 14px;
  background: #232329; color: #f4e4c4; box-shadow: 0 24px 64px rgba(0, 0, 0, .6);
}
.dm-batch-dialog__head { display: flex; align-items: flex-start; justify-content: space-between; padding: 16px 18px 10px; }
.dm-batch-dialog__title { display: flex; align-items: center; gap: 10px; }
.dm-batch-dialog__title strong { display: block; font-size: 15px; color: #e8c98a; }
.dm-batch-dialog__title small { display: block; margin-top: 3px; font-size: 11px; color: #ffffff99; }
.dm-batch-dialog__icon { font-size: 18px; color: #e8c98a; }
.dm-batch-dialog__spin, .dm-batch-pill__spin {
  display: inline-block; width: 15px; height: 15px; border-radius: 50%;
  border: 2px solid rgba(232, 201, 138, .25); border-top-color: #e8c98a;
  animation: dm-batch-spin .8s linear infinite;
}
.dm-batch-dialog__x { background: transparent; border: 0; color: #ffffff99; font-size: 20px; line-height: 1; cursor: pointer; }
.dm-batch-dialog__x:hover { color: #fff; }
.dm-batch-dialog__bar { height: 5px; margin: 0 18px; border-radius: 4px; background: rgba(255,255,255,.1); overflow: hidden; }
.dm-batch-dialog__fill { height: 100%; background: linear-gradient(90deg, #c6a36a, #f4e4c4); transition: width .25s ease; }
.dm-batch-dialog__list { flex: 1; overflow-y: auto; padding: 10px 18px; }
.dm-batch-item { display: flex; align-items: flex-start; gap: 9px; padding: 8px 0; border-bottom: 1px solid rgba(255,255,255,.07); }
.dm-batch-item:last-child { border-bottom: 0; }
.dm-batch-item__badge { flex: 0 0 18px; text-align: center; font-weight: 700; color: #ffffff70; }
.dm-batch-item.is-completed .dm-batch-item__badge { color: #7fd18b; }
.dm-batch-item.is-failed .dm-batch-item__badge { color: #f08080; }
.dm-batch-item.is-running .dm-batch-item__badge { color: #e8c98a; }
.dm-batch-item__thumb { flex: 0 0 42px; width: 42px; height: 42px; border-radius: 6px; object-fit: cover; }
.dm-batch-item__body { flex: 1; min-width: 0; }
.dm-batch-item__name { font-size: 13px; font-weight: 600; color: #f4e4c4; }
.dm-batch-item__name .dm-batch-item__idx { color: #e8c98a; }
.dm-batch-item__name em { margin-left: 8px; font-style: normal; font-size: 11px; color: #e8c98a; }
.dm-batch-item__summary {
  margin-top: 3px; font-size: 11px; color: #ffffff99; line-height: 1.45;
  display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
}
.dm-batch-item__audio { display: block; width: 100%; max-width: 340px; height: 30px; margin-top: 6px; }
.dm-batch-dialog__empty { padding: 26px 0; text-align: center; color: #ffffff80; font-size: 12px; }
.dm-batch-dialog__foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 18px; border-top: 1px solid rgba(255,255,255,.08); }
.dm-batch-dialog__hint { font-size: 11px; color: #ffffff80; }
.dm-batch-dialog__actions { display: flex; gap: 8px; }
.dm-batch-btn { height: 30px; padding: 0 14px; border-radius: 7px; border: 1px solid rgba(232, 201, 138, .45); background: transparent; color: #e8c98a; font-size: 12px; cursor: pointer; }
.dm-batch-btn:hover { background: rgba(232, 201, 138, .14); }
.dm-batch-btn--danger { border-color: rgba(240, 128, 128, .55); color: #f4a0a0; }
.dm-batch-btn--danger:hover { background: rgba(240, 128, 128, .14); }
.dm-batch-btn:disabled { opacity: .6; cursor: default; }
.dm-batch-pill {
  position: fixed; right: 20px; bottom: 20px; z-index: 125; display: flex; align-items: center; gap: 8px;
  height: 34px; padding: 0 14px; border-radius: 18px; border: 1px solid rgba(232, 201, 138, .5);
  background: #26262c; color: #e8c98a; font-size: 12px; cursor: pointer; box-shadow: 0 10px 30px rgba(0,0,0,.45);
}
@keyframes dm-batch-spin { to { transform: rotate(360deg); } }
</style>
