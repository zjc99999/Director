import { http } from '../api/client';
import {
  useBatchProgress, startBatchProgress, updateBatchProgress, patchBatchItem, finishBatchProgress,
} from './progress';

let activeStream = null;

function closeStream() {
  if (!activeStream) return;
  const s = activeStream;
  activeStream = null;
  try { s.es.close(); } catch {}
  if (s.poll) { clearInterval(s.poll); s.poll = null; }
}

/**
 * Attach UI + cancellation to a server-side batch (new or restored after a page refresh).
 * Only one SSE/polling connection and one onDone notification per batch id.
 */
export function attachBatchProgress(batch, onDone = null, onEvent = null) {
  if (!batch?.id) return batch;
  const state = useBatchProgress();
  const sameBatch = state.current?.id === batch.id;
  if (sameBatch && state.current.status === 'running' && state.current.onCancel) return state.current;
  if (sameBatch && state.current.status !== 'running') return state.current;
  closeStream();

  let doneNotified = false;
  let callback = typeof onDone === 'function' ? onDone : null;
  const notify = (b) => {
    if (doneNotified || b.status === 'running') return;
    doneNotified = true;
    closeStream();
    if (callback) callback(b);
  };

  const s = startBatchProgress({
    id: batch.id, kind: batch.kind, title: batch.title, total: batch.total,
    startedAt: batch.startedAt || Date.now(),
  });
  (batch.items || []).forEach((it, i) => patchBatchItem(i, it));
  const event = (type, d) => { try { onEvent?.(type, d); } catch {} };

  const conn = { es: null, poll: null, failures: 0 };
  activeStream = conn;
  const applySnapshot = (b) => {
    if (!b || b.id !== batch.id) return;
    s.done = b.done; s.failed = b.failed; s.total = b.total; s.status = b.status;
    updateBatchProgress({ status: b.status, total: b.total, done: b.done, failed: b.failed });
    (b.items || []).forEach((it, i) => patchBatchItem(i, it));
    if (b.status !== 'running') {
      finishBatchProgress(b.status);
      notify(b);
    }
  };

  conn.es = new EventSource(`/api/batches/${batch.id}/events`);
  conn.es.addEventListener('snapshot', e => applySnapshot(JSON.parse(e.data)));
  conn.es.addEventListener('item', e => {
    const d = JSON.parse(e.data);
    patchBatchItem(d.index, d.item);
    updateBatchProgress({ total: d.total, done: d.done, failed: d.failed });
    event('item', d);
  });
  conn.es.addEventListener('cancel', e => applySnapshot(JSON.parse(e.data)));
  conn.es.addEventListener('done', e => applySnapshot(JSON.parse(e.data)));
  conn.es.onerror = () => {
    // Fallback to polling if SSE is interrupted (e.g. proxy buffering or page wake-up).
    if (conn.poll || s.status !== 'running') return;
    conn.poll = setInterval(async () => {
      try {
        const b = await http.get(`/batches/${batch.id}`).then(r => r.data);
        if (!b) { conn.failures += 1; } else { conn.failures = 0; applySnapshot(b); }
      } catch { conn.failures += 1; }
      if (s.status !== 'running' || conn.failures >= 10) {
        clearInterval(conn.poll); conn.poll = null;
        if (s.status === 'running') applySnapshot({ ...batch, status: 'failed', done: s.done, failed: s.failed, items: s.items });
      }
    }, 1000);
  };

  s.onCancel = async () => {
    try {
      const b = await http.post(`/batches/${batch.id}/cancel`, {}).then(r => r.data);
      applySnapshot(b);
    } catch {
      updateBatchProgress({ status: 'cancelled' });
      finishBatchProgress('cancelled');
      notify({ ...batch, status: 'cancelled' });
    }
  };
  return s;
}

/** Start a server-side incremental batch (idempotent with any currently running batch). */
export async function runBatch(payload, onDone = null, onEvent = null) {
  const state = useBatchProgress();
  const signature = JSON.stringify({
    kind: payload.kind, project_id: payload.project_id, episode_id: payload.episode_id,
    shot_ids: payload.shot_ids, asset_ids: payload.asset_ids, engine: payload.engine,
    choiceId: payload.choiceId, model: payload.model, prompt: payload.prompt,
  });
  if (state.current?.status === 'running' && state.current.signature === signature) {
    const b = await http.get(`/batches/${state.current.id}`).then(r => r.data).catch(() => null);
    if (b?.status === 'running') return attachBatchProgress(b, onDone, onEvent);
  }
  const batch = await http.post('/batches', payload).then(r => r.data);
  const s = attachBatchProgress(batch, onDone, onEvent);
  if (s) s.signature = signature;
  return s;
}

/** Reattach after a page refresh: bring the still-running (or just-finished) batch window back. */
export async function restoreRunningBatch(onDone = null) {
  const list = await http.get('/batches').then(r => r.data).catch(() => []);
  const live = (list || []).find(b => b.status === 'running');
  if (live) return attachBatchProgress(live, onDone);
  const recent = (list || [])[0];
  // Only resurface a just-finished batch if this page opened while it was still running.
  if (recent && recent.finishedAt && Date.now() - recent.finishedAt < 15000 && !useBatchProgress().current) {
    return attachBatchProgress(recent, onDone);
  }
  return null;
}
