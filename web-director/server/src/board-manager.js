import { all, get, run, now, uid, updateRow, insertRow, parseJson, safeMediaPath } from './db.js';
import { markStageDraft } from './project-manager.js';

const MODES = [
  { key: 't2v', label: '文生视频' },
  { key: 'i2v', label: '图生视频' },
  { key: 'fl2v', label: '首尾帧' },
  { key: 'r2v', label: '参考生视频' },
];

function mediaUrl(p) {
  if (!p) return '';
  const s = String(p).replace(/\\/g, '/');
  if (/^https?:\/\//.test(s) || s.startsWith('blob:')) return s;
  return '/api/media/' + s.replace(/^\/?(api\/media\/|media\/)/, '');
}

function absoluteMediaUrl(p, projectId = '') {
  if (!p) return '';
  const s = String(p).replace(/\\/g, '/');
  if (/^https?:\/\//.test(s) || s.startsWith('blob:')) return s;
  if (/^[A-Za-z]:/.test(s) || s.startsWith('/')) {
    return '/api/media/file?path=' + encodeURIComponent(s)
      + (projectId ? '&project_id=' + encodeURIComponent(projectId) : '');
  }
  return mediaUrl(s);
}

function hist(kind, id) {
  return all(`SELECT * FROM dm_shot_${kind}_history WHERE shot_id=? ORDER BY created_at DESC`, [id])
    .map(r => ({ ...r, payload: parseJson(r.payload) }));
}

/** Resolve every asset/media reference an agent attached to a shot, for preview on the board. */
function referenceMediaFor(setup, extra, projectId) {
  const list = [];
  const seen = new Set();
  const arr = (v) => Array.isArray(v) ? v.filter(Boolean).map(String) : (v ? [String(v)] : []);
  const add = (kind, raw, source = '', nameOverride = '') => {
    if (!raw) return;
    let name = '', assetId = '', path = String(raw);
    const row = /^[A-Za-z0-9_-]{4,}$/.test(path)
      ? get('SELECT * FROM dm_assets WHERE id=?', [path]) : null;
    if (row) {
      assetId = row.id;
      name = row.name || '';
      const attr = get('SELECT data FROM dm_asset_attrs WHERE asset_id=?', [row.id]);
      const attrs = attr ? parseJson(attr.data, {}) : {};
      const ex = parseJson(row.extra, {});
      path = attrs.voicePath || ex.voicePath || row.image_path || '';
      const low = String(path).toLowerCase();
      kind = row.type === 'audio' || /\.(mp3|wav|flac|m4a|ogg)$/.test(low) ? 'audio'
        : row.type === 'video' || /\.(mp4|mov|webm)$/.test(low) ? 'video' : 'image';
    } else {
      const low = path.toLowerCase();
      if (/\.(mp3|wav|flac|m4a|ogg)$/.test(low)) kind = 'audio';
      else if (/\.(mp4|mov|webm)$/.test(low)) kind = 'video';
      else kind = 'image';
      name = path.split(/[\\/]/).pop() || '';
    }
    if (nameOverride) name = nameOverride;
    const url = absoluteMediaUrl(path, projectId);
    if (!url) return;
    const key = `${kind}|${url}`;
    if (seen.has(key)) return;
    seen.add(key);
    list.push({ kind, name, url, assetId, source });
  };
  const slots = setup?.videoGen?.slotPaths || {};
  for (const kind of ['image', 'video', 'audio']) {
    for (const p of arr(slots[kind])) add(kind, p, '视频槽位');
  }
  for (const p of arr(setup?.referenceImages || extra?.referenceImages)) add('image', p, '参考图');
  for (const p of arr(setup?.imageRefs || extra?.imageRefs)) add('image', p, '参考图');
  for (const p of arr(setup?.audioPath || extra?.audioPath)) add('audio', p, '参考音频');
  for (const id of arr(setup?.refAudioIds || extra?.refAudioIds)) add('audio', id, '参考音频');
  for (const id of arr(setup?.refVideoIds || extra?.refVideoIds)) add('video', id, '参考视频');
  // Agent 生成的分镜常把说话人写在 setup.voiceNames，而 extra.audio_ids 未同步；
  // 按音色名 / 角色绑定音色补出音频预览，避免分镜页看不到声音资产。
  const voiceNames = arr(setup?.voiceNames || extra?.voiceNames || []);
  for (const vn of voiceNames) {
    const a = get('SELECT * FROM dm_assets WHERE project_id=? AND type=? AND (name=? OR name=?) ORDER BY created_at DESC LIMIT 1',
      [projectId, 'audio', `${vn}的音色`, vn]);
    if (a) add('audio', a.id, '角色音色', `${vn}的音色`);
  }
  for (const cid of arr(setup?.voiceCharacterIds || [])) {
    const a = get('SELECT * FROM dm_assets WHERE id=?', [cid]);
    if (!a) continue;
    const attr = get('SELECT data FROM dm_asset_attrs WHERE asset_id=?', [a.id]);
    const vp = parseJson(attr?.data, {})?.voicePath || parseJson(a.extra, {})?.voicePath || '';
    if (vp && !list.some(x => x.kind === 'audio' && x.name === `${a.name}的音色`)) {
      add('audio', vp, '角色音色', `${a.name}的音色`);
    }
  }
  return list;
}

export function hydrateShot(row) {
  if (!row) return null;
  const setup = get('SELECT data FROM dm_shot_setup WHERE shot_id=?', [row.id]);
  const prompt = get('SELECT * FROM dm_shot_prompt WHERE shot_id=?', [row.id]);
  const extra = parseJson(row.extra, {});
  const episode = row.episode_id ? get('SELECT project_id FROM dm_episodes WHERE id=?', [row.episode_id]) : null;
  const setupData = setup ? parseJson(setup.data, {}) : {};
  const projectId = episode?.project_id || '';
  const videoPath = resolveShotVideo(row, extra, projectId);
  if (videoPath) extra.video_path = videoPath;
  return {
    ...row,
    extra,
    video_url: mediaUrl(videoPath),
    character_ids: parseJson(row.character_ids, []),
    prop_ids: parseJson(row.prop_ids, []),
    setup: setupData,
    reference_media: referenceMediaFor(setupData, extra, projectId),
    prompt: prompt ? { prompt: prompt.prompt, negative_prompt: prompt.negative_prompt, h3: prompt.h3, frame_prompt: prompt.frame_prompt } : {},
    prompt_history: hist('prompt', row.id),
    setup_history: hist('setup', row.id),
  };
}

/** Fall back to the newest completed video generation record when dm_shots.extra.video_path was not synced. */
function resolveShotVideo(row, extra, projectId) {
  const candidates = [extra?.video_path, row.video_path];
  const call = get(
    "SELECT video_path, file_refs FROM dm_video_calls WHERE shot_id=? AND status='completed' ORDER BY created_at DESC, rowid DESC LIMIT 1",
    [row.id],
  );
  if (call) {
    const refs = parseJson(call.file_refs, []);
    candidates.push(call.video_path, Array.isArray(refs) ? refs[0] : '');
  }
  for (const c of candidates) {
    const raw = String(c || '').replace(/\\/g, '/').replace(/^\/?api\/media\//, '');
    if (!raw || /^https?:\/\//.test(raw)) continue;
    if (safeMediaPath('media/' + raw, projectId) || safeMediaPath(raw, projectId)) return raw;
  }
  return '';
}

export function listShots(projectId, episodeId = '') {
  const rows = episodeId
    ? all('SELECT * FROM dm_shots WHERE episode_id=? ORDER BY number', [episodeId])
    : all('SELECT * FROM dm_shots WHERE episode_id IN (SELECT id FROM dm_episodes WHERE project_id=?) ORDER BY episode_id, number', [projectId]);
  return rows.map(hydrateShot);
}

export function saveShot(input) {
  const t = now();
  const id = input.id || uid('sh');
  const prev = get('SELECT * FROM dm_shots WHERE id=?', [id]);
  const prevSetup = get('SELECT data FROM dm_shot_setup WHERE shot_id=?', [id]);
  const prevPrompt = get('SELECT * FROM dm_shot_prompt WHERE shot_id=?', [id]);
  const prevSetupData = prevSetup ? parseJson(prevSetup.data, {}) : {};
  const extra = input.extra && typeof input.extra === 'object'
    ? { ...parseJson(prev?.extra, {}), ...input.extra } : undefined;
  const data = {
    id,
    episode_id: input.episode_id,
    scene_id: input.scene_id || '',
    number: Number(input.number) || 1,
    duration_sec: Number(input.duration_sec) || 5,
    mode: input.mode || 'r2v',
    visual: input.visual || '',
    dialogue: input.dialogue || '',
    transition: input.transition || '',
    prompt: input.prompt || '',
    negative_prompt: input.negative_prompt || '',
    prompt_status: input.prompt_status || 'empty',
    selected: input.selected === undefined ? 1 : (input.selected ? 1 : 0),
    character_ids: Array.isArray(input.character_ids) ? JSON.stringify(input.character_ids) : (input.character_ids || '[]'),
    scene_asset_id: input.scene_asset_id || '',
    prop_ids: Array.isArray(input.prop_ids) ? JSON.stringify(input.prop_ids) : (input.prop_ids || '[]'),
    start_image: input.start_image || '',
    end_image: input.end_image || '',
    extra: extra ? JSON.stringify(extra) : JSON.stringify(parseJson(prev?.extra, {})),
    created_at: prev?.created_at || t,
    updated_at: t,
  };
  if (!prev) {
    const row = { ...data, extra: data.extra || '{}' };
    insertRow('dm_shots', row);
  } else {
    const fields = { ...data };
    delete fields.id; delete fields.created_at; delete fields.episode_id;
    updateRow('dm_shots', id, fields);
  }

  if (input.setup && typeof input.setup === 'object') {
    const merged = { ...prevSetupData, ...input.setup };
    if (prevSetup) run('UPDATE dm_shot_setup SET data=?, updated_at=? WHERE shot_id=?', [JSON.stringify(merged), t, id]);
    else run('INSERT INTO dm_shot_setup (shot_id,data,updated_at) VALUES (?,?,?)', [id, JSON.stringify(merged), t]);
    if (prev && JSON.stringify(merged) !== JSON.stringify(prevSetupData)) {
      insertRow('dm_shot_setup_history', { id: uid('sh'), shot_id: id, payload: JSON.stringify({ ...prevSetupData }), created_at: t });
    }
  }

  const asText = (v) => v == null ? '' : (typeof v === 'string' ? v : JSON.stringify(v));
  const p = {
    prompt: input.prompt ?? prevPrompt?.prompt ?? data.prompt ?? '',
    negative_prompt: input.negative_prompt ?? prevPrompt?.negative_prompt ?? data.negative_prompt ?? '',
    h3: input.h3 !== undefined ? asText(input.h3) : (prevPrompt?.h3 || ''),
    frame_prompt: input.frame_prompt !== undefined ? asText(input.frame_prompt) : (prevPrompt?.frame_prompt || ''),
    updated_at: t,
  };
  if (prevPrompt) run('UPDATE dm_shot_prompt SET prompt=?, negative_prompt=?, h3=?, frame_prompt=?, updated_at=? WHERE shot_id=?',
    [p.prompt, p.negative_prompt, p.h3, p.frame_prompt, t, id]);
  else run('INSERT INTO dm_shot_prompt (shot_id,prompt,negative_prompt,h3,frame_prompt,updated_at) VALUES (?,?,?,?,?,?)',
    [id, p.prompt, p.negative_prompt, p.h3, p.frame_prompt, t]);
  if (prevPrompt && (p.prompt !== prevPrompt.prompt || p.h3 !== prevPrompt.h3 || p.frame_prompt !== prevPrompt.frame_prompt)) {
    insertRow('dm_shot_prompt_history', { id: uid('sph'), shot_id: id, payload: JSON.stringify({
      prompt: prevPrompt.prompt, negative_prompt: prevPrompt.negative_prompt, h3: prevPrompt.h3, frame_prompt: prevPrompt.frame_prompt,
    }), created_at: t });
  }

  const ep = get('SELECT project_id FROM dm_episodes WHERE id=?', [data.episode_id]);
  if (ep?.project_id) markStageDraft(ep.project_id, 'board');
  return hydrateShot(get('SELECT * FROM dm_shots WHERE id=?', [id]));
}

export function deleteShot(id) {
  const s = get('SELECT * FROM dm_shots WHERE id=?', [id]);
  if (!s) return false;
  for (const tbl of ['dm_shot_setup', 'dm_shot_prompt', 'dm_shot_setup_history', 'dm_shot_prompt_history']) {
    run(`DELETE FROM ${tbl} WHERE shot_id=?`, [id]);
  }
  run('DELETE FROM dm_shots WHERE id=?', [id]);
  const ep = get('SELECT project_id FROM dm_episodes WHERE id=?', [s.episode_id]);
  if (ep?.project_id) markStageDraft(ep.project_id, 'board');
  return true;
}

export function renumberEpisode(episodeId) {
  const rows = all('SELECT id FROM dm_shots WHERE episode_id=? ORDER BY number, created_at', [episodeId]);
  rows.forEach((r, i) => run('UPDATE dm_shots SET number=? WHERE id=?', [i + 1, r.id]));
}

export function mergeShots(ids) {
  const shots = ids.map(id => hydrateShot(get('SELECT * FROM dm_shots WHERE id=?', [id]))).filter(Boolean)
    .sort((a, b) => a.number - b.number);
  if (shots.length < 2) return null;
  const first = shots[0];
  const extra = { ...first.extra };
  const characterIds = [...new Set(shots.flatMap(s => s.character_ids || []))];
  const propIds = [...new Set(shots.flatMap(s => s.prop_ids || []))];
  const setup = {
    ...first.setup,
    beats: [
      ...(first.setup?.beats || [{ start: 0, end: first.duration_sec, text: first.visual }]),
      ...shots.slice(1).map(s => ({ start: first.duration_sec, end: first.duration_sec + s.duration_sec, text: s.visual })),
    ],
  };
  const merged = saveShot({
    id: first.id, episode_id: first.episode_id, scene_id: first.scene_id, number: first.number,
    duration_sec: shots.reduce((n, s) => n + (Number(s.duration_sec) || 5), 0),
    mode: first.mode, visual: shots.map(s => s.visual).filter(Boolean).join('\n'),
    dialogue: shots.map(s => s.dialogue).filter(Boolean).join('\n'),
    transition: first.transition, prompt: '', prompt_status: 'empty',
    character_ids: characterIds, prop_ids: propIds, scene_asset_id: first.scene_asset_id,
    start_image: first.start_image, end_image: shots[shots.length - 1].end_image,
    extra, setup, h3: '',
  });
  for (const s of shots.slice(1)) deleteShot(s.id);
  renumberEpisode(first.episode_id);
  return merged;
}

export function restoreHistory(shotId, kind, historyId) {
  const table = kind === 'prompt' ? 'dm_shot_prompt_history' : 'dm_shot_setup_history';
  const h = get(`SELECT * FROM ${table} WHERE id=? AND shot_id=?`, [historyId, shotId]);
  if (!h) return null;
  const payload = parseJson(h.payload, {});
  return kind === 'prompt'
    ? saveShot({ id: shotId, prompt: payload.prompt || '', negative_prompt: payload.negative_prompt || '', h3: payload.h3 || '', frame_prompt: payload.frame_prompt || '' })
    : saveShot({ id: shotId, setup: payload });
}

export { MODES };
