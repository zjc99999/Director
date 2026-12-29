import { db, all, get, run, parseJson, now, uid, pickFields, updateRow } from './db.js';
import { upsertAsset } from './actions.js';
import { markStageDraft } from './project-manager.js';
import { mediaUrl, normalizeAudioPrompt } from './audio-normalize.js';

const ASSET_TYPES = ['character', 'scene', 'prop', 'standing', 'video', 'audio', 'reference'];

function historyRow(table, assetId, payload) {
  const id = uid('hist');
  run(`INSERT INTO ${table} (id, asset_id, payload, created_at) VALUES (?,?,?,?)`,
    [id, assetId, JSON.stringify(payload), now()]);
  return id;
}

export function hydrateAsset(row) {
  if (!row) return null;
  const attr = get('SELECT data FROM dm_asset_attrs WHERE asset_id=?', [row.id]);
  const imgCount = get('SELECT COUNT(*) c FROM dm_asset_image_history WHERE asset_id=?', [row.id])?.c || 0;
  const profCount = get('SELECT COUNT(*) c FROM dm_asset_profile_history WHERE asset_id=?', [row.id])?.c || 0;
  const extra = parseJson(row.extra);
  const attrs = attr ? parseJson(attr.data) : {};
  const voicePath = attrs.voicePath || extra.voicePath || '';
  return normalizeAudioPrompt({
    ...row,
    extra,
    attrs,
    image_history_count: imgCount,
    profile_history_count: profCount,
    media_url: row.image_path ? mediaUrl(row.image_path) : '',
    voice_url: voicePath ? mediaUrl(voicePath) : '',
  });
}

export { mediaUrl };

export function listAssets(projectId, type = '') {
  const rows = type
    ? all('SELECT * FROM dm_assets WHERE project_id=? AND type=? ORDER BY slot, name', [projectId, type])
    : all('SELECT * FROM dm_assets WHERE project_id=? ORDER BY type, slot, name', [projectId]);
  return rows.map(hydrateAsset);
}

export function getAsset(id) {
  return hydrateAsset(get('SELECT * FROM dm_assets WHERE id=?', [id]));
}

export function saveAsset(input) {
  const t = now();
  const id = input.id || uid('ast');
  const prev = get('SELECT * FROM dm_assets WHERE id=?', [id]);
  const prevAttr = get('SELECT data FROM dm_asset_attrs WHERE asset_id=?', [id]);
  const prevAttrs = prevAttr ? parseJson(prevAttr.data) : {};

  const fields = pickFields('dm_assets', input);
  if (input.extra && typeof input.extra === 'object') fields.extra = JSON.stringify(input.extra);
  if (!prev) {
    const row = {
      id, project_id: input.project_id, type: input.type || 'character', name: input.name || '未命名资产',
      description: '', image_prompt: '', image_path: '', locked: 0, slot: null,
      extra: '{}', created_at: t, updated_at: t, image_rev: 0, ...fields,
    };
    upsertAsset(row);
  } else {
    delete fields.project_id;
    delete fields.id;
    if (fields.image_path && fields.image_path !== prev.image_path) fields.image_rev = (prev.image_rev || 0) + 1;
    updateRow('dm_assets', id, fields, { updated_at: t });
  }

  if (input.attrs && typeof input.attrs === 'object' && Object.keys(input.attrs).length) {
    const merged = { ...prevAttrs, ...input.attrs };
    for (const k of Object.keys(input.attrs)) if (input.attrs[k] === null) delete merged[k];
    const cur = get('SELECT asset_id FROM dm_asset_attrs WHERE asset_id=?', [id]);
    if (cur) run('UPDATE dm_asset_attrs SET type=?, data=?, updated_at=? WHERE asset_id=?',
      [input.type || prev?.type || 'character', JSON.stringify(merged), t, id]);
    else run('INSERT INTO dm_asset_attrs (asset_id, type, data, updated_at) VALUES (?,?,?,?)',
      [id, input.type || prev?.type || 'character', JSON.stringify(merged), t]);
  }

  const cur = get('SELECT * FROM dm_assets WHERE id=?', [id]);
  if (cur.image_path && (!prev || prev.image_path !== cur.image_path)) {
    historyRow('dm_asset_image_history', id, {
      image_path: cur.image_path, image_prompt: cur.image_prompt,
      image_rev: cur.image_rev, provider: input.providerName || input.imageProviderName || '',
      prompt: cur.image_prompt,
    });
  }
  const attrsNow = get('SELECT data FROM dm_asset_attrs WHERE asset_id=?', [id]);
  const payload = attrsNow ? parseJson(attrsNow.data) : {};
  if (!prev || JSON.stringify(payload) !== JSON.stringify(prevAttrs)) {
    historyRow('dm_asset_profile_history', id, { ...payload, name: cur.name, description: cur.description });
  }
  if (cur.project_id) markStageDraft(cur.project_id, 'assets');
  return getAsset(id);
}

export function deleteAsset(id) {
  const a = get('SELECT * FROM dm_assets WHERE id=?', [id]);
  if (!a) return false;
  run('DELETE FROM dm_asset_attrs WHERE asset_id=?', [id]);
  run('DELETE FROM dm_asset_image_history WHERE asset_id=?', [id]);
  run('DELETE FROM dm_asset_profile_history WHERE asset_id=?', [id]);
  run('DELETE FROM dm_assets WHERE id=?', [id]);
  markStageDraft(a.project_id, 'assets');
  return true;
}

export function setLock(projectId, { ids = [], type = '', locked }) {
  let where = 'project_id=?';
  const args = [projectId];
  if (ids.length) { where += ` AND id IN (${ids.map(() => '?').join(',')})`; args.push(...ids); }
  else if (type) { where += ' AND type=?'; args.push(type); }
  const before = all(`SELECT id FROM dm_assets WHERE ${where}`, args).map(r => r.id);
  if (!before.length) return { updated: 0, ids: [] };
  run(`UPDATE dm_assets SET locked=?, updated_at=? WHERE ${where}`, [locked ? 1 : 0, now(), ...args]);
  markStageDraft(projectId, 'assets');
  return { updated: before.length, ids: before };
}

export function duplicateAsset(id) {
  const a = getAsset(id);
  if (!a) return null;
  const copy = saveAsset({
    project_id: a.project_id, type: a.type, name: `${a.name} 副本`,
    description: a.description, image_prompt: a.image_prompt, image_path: a.image_path,
    slot: a.slot, extra: a.extra, attrs: a.attrs,
  });
  return copy;
}

export function imageHistory(assetId) {
  return all('SELECT * FROM dm_asset_image_history WHERE asset_id=? ORDER BY created_at DESC', [assetId])
    .map(r => ({ ...r, payload: parseJson(r.payload) }));
}

export function profileHistory(assetId) {
  return all('SELECT * FROM dm_asset_profile_history WHERE asset_id=? ORDER BY created_at DESC', [assetId])
    .map(r => ({ ...r, payload: parseJson(r.payload) }));
}

export function restoreImageHistory(assetId, historyId) {
  const h = get('SELECT * FROM dm_asset_image_history WHERE id=? AND asset_id=?', [historyId, assetId]);
  if (!h) return null;
  const p = parseJson(h.payload);
  return saveAsset({ id: assetId, image_path: p.image_path || '', image_prompt: p.image_prompt || '' });
}

export const ASSET_TYPE_HINTS = {
  character: '定妆 · 人设卡', scene: '空景 · 地标', prop: '关键道具',
  standing: '人物站位 · 调度图', video: '本项目用到的视频',
  audio: '本项目用到的音频', reference: '本项目用到的参考图',
};

export { ASSET_TYPES };
