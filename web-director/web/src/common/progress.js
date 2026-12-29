import { reactive } from 'vue';

/** Global long-running task progress (Agent turns, batch prompts/images/videos). */
const state = reactive({ active: null });
const batchState = reactive({ current: null, open: false });
let tick = null;

function stopTick() {
  if (tick) { clearInterval(tick); tick = null; }
}

function startTick() {
  stopTick();
  tick = setInterval(() => {
    if (state.active) state.active.elapsed = Math.floor((Date.now() - state.active.startedAt) / 1000);
    else if (batchState.current?.status === 'running') batchState.current.elapsed = Math.floor((Date.now() - batchState.current.startedAt) / 1000);
    else stopTick();
  }, 250);
}

export function useProgress() {
  return state;
}
export function useBatchProgress() {
  return batchState;
}
export function startBatchProgress(opts = {}) {
  // Guard against duplicate clicks / restored page replacing an in-flight batch.
  if (batchState.current?.status === 'running' && (!opts.id || opts.id !== batchState.current.id)) {
    batchState.open = true;
    return batchState.current;
  }
  const startedAt = opts.startedAt || Date.now();
  batchState.current = {
    id: opts.id || '', kind: opts.kind || 'asset_prompt', title: opts.title || '批量处理',
    status: 'running', total: Number(opts.total) || 0, done: 0, failed: 0,
    elapsed: Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
    startedAt, items: [], onCancel: typeof opts.onCancel === 'function' ? opts.onCancel : null,
  };
  batchState.open = true;
  startTick();
  return batchState.current;
}
export function updateBatchProgress(patch = {}) {
  if (!batchState.current) return;
  Object.assign(batchState.current, patch);
}
export function patchBatchItem(index, patch) {
  const cur = batchState.current;
  if (!cur || index < 0) return;
  while (cur.items.length < index) cur.items.push({ status: 'queued', name: '', summary: '' });
  cur.items[index] = { ...(cur.items[index] || {}), ...patch };
  cur.done = cur.items.filter(x => ['completed', 'failed', 'cancelled'].includes(x.status)).length;
  cur.failed = cur.items.filter(x => x.status === 'failed').length;
}
export function finishBatchProgress(status = 'completed') {
  if (batchState.current) {
    batchState.current.status = status;
    batchState.current.elapsed = Math.floor((Date.now() - batchState.current.startedAt) / 1000);
  }
  if (!state.active) stopTick();
}
export function closeBatchProgress() { batchState.open = false; }

/**
 * @param {{label:string, phase?:string, total?:number, done?:number, onCancel?:Function}} opts
 */
export function startProgress(opts = {}) {
  const now = Date.now();
  state.active = {
    id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
    label: opts.label || '正在执行…',
    phase: opts.phase || '正在连接模型…',
    total: Number(opts.total) || 0,
    done: Number(opts.done) || 0,
    startedAt: now,
    elapsed: 0,
    onCancel: typeof opts.onCancel === 'function' ? opts.onCancel : null,
  };
  startTick();
  return state.active;
}

export function updateProgress(patch = {}) {
  if (!state.active) return;
  Object.assign(state.active, patch);
}

export function finishProgress() {
  stopTick();
  state.active = null;
}

/** Phase label progression by elapsed seconds — mirrors original "正在连接模型… → 正在思考… → 正在生成…". */
export function phaseByElapsed(sec, skillName = '') {
  if (sec < 1) return '正在连接模型…';
  if (sec < 3) return '正在思考…';
  if (skillName) return `正在生成「${skillName}」…`;
  return '正在回复…';
}
