import { all, get, run, parseJson, now, uid, pickFields, updateRow, insertRow, safeMediaPath } from './db.js';
import { normalizeTopic, normalizeOutline, saveOutline, markStageDraft, updateProject, reconcileEpisodeCount, enrichProject } from './project-manager.js';
import { mediaUrl, normalizeAudioPrompt } from './audio-normalize.js';
import { getProjectContinuityConfig } from './continuity.js';

export function listProjects() {
  return all('SELECT * FROM dm_projects ORDER BY updated_at DESC').map(p => {
    const counts = {
      episodes: get('SELECT COUNT(*) c FROM dm_episodes WHERE project_id=?', [p.id])?.c ?? 0,
      assets: get('SELECT COUNT(*) c FROM dm_assets WHERE project_id=?', [p.id])?.c ?? 0,
      shots: get('SELECT COUNT(*) c FROM dm_shots WHERE episode_id IN (SELECT id FROM dm_episodes WHERE project_id=?)', [p.id])?.c ?? 0,
      tasks: get('SELECT COUNT(*) c FROM dm_tasks WHERE project_id=?', [p.id])?.c ?? 0,
      proposals: get('SELECT COUNT(*) c FROM dm_agent_proposals WHERE project_id=? AND status=?', [p.id, 'pending'])?.c ?? 0,
    };
    return { ...p, extra: parseJson(p.extra), counts };
  });
}

export function createProject(input = {}) {
  const t = now();
  const id = uid('prj');
  const row = {
    id,
    name: input.name || '未命名项目',
    logline: input.logline || '',
    aspect: input.aspect || '9:16',
    width: Number(input.width) || 480,
    height: Number(input.height) || 864,
    fps: Number(input.fps) || 24,
    style_lock: input.style_lock || '',
    dialogue_lang: input.dialogue_lang || 'zh',
    episode_duration_sec: Number(input.episode_duration_sec) || 60,
    default_shot_mode: input.default_shot_mode || 'r2v',
    cover: input.cover || '',
    episode_mode: input.episode_mode || 'single',
    kind: input.kind || 'short_drama',
    extra: JSON.stringify(input.extra || {}),
    created_at: t,
    updated_at: t,
  };
  const keys = Object.keys(row);
  run(`INSERT INTO dm_projects (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`, keys.map(k => row[k]));
  for (const table of ['dm_project_topic', 'dm_project_outline', 'dm_project_meta']) {
    run(`INSERT OR IGNORE INTO ${table} (project_id, data, updated_at) VALUES (?, '{}', ?)`, [id, t]);
  }
  return get('SELECT * FROM dm_projects WHERE id=?', [id]);
}

export function loadStudio(projectId) {
  const project = get('SELECT * FROM dm_projects WHERE id=?', [projectId]);
  if (!project) return null;
  const episodes = all('SELECT * FROM dm_episodes WHERE project_id=? ORDER BY number', [projectId]);
  const epIds = episodes.map(e => e.id);
  const ph = epIds.length ? epIds.map(() => '?').join(',') : "''";
  const scenes = all(`SELECT * FROM dm_scenes WHERE episode_id IN (${ph}) ORDER BY number`, epIds);
  const shots = all(`SELECT * FROM dm_shots WHERE episode_id IN (${ph}) ORDER BY episode_id, number`, epIds);
  backfillShotVideoPaths(projectId, shots);
  const shotIds = shots.map(s => s.id);
  const sph = shotIds.length ? shotIds.map(() => '?').join(',') : "''";
  const shotPrompts = all(`SELECT * FROM dm_shot_prompt WHERE shot_id IN (${sph})`, shotIds);
  const promptMap = Object.fromEntries(shotPrompts.map(p => [p.shot_id, p]));
  const shotSetups = all(`SELECT shot_id, data FROM dm_shot_setup WHERE shot_id IN (${sph})`, shotIds);
  const setupMap = Object.fromEntries(shotSetups.map(r => [r.shot_id, parseJson(r.data, {})]));
  const topic = get('SELECT * FROM dm_project_topic WHERE project_id=?', [projectId]);
  const outline = get('SELECT * FROM dm_project_outline WHERE project_id=?', [projectId]);
  const outlineEpisodes = all('SELECT * FROM dm_project_outline_episodes WHERE project_id=? ORDER BY episode_number', [projectId]);
  const meta = get('SELECT * FROM dm_project_meta WHERE project_id=?', [projectId]);
  const assets = all('SELECT * FROM dm_assets WHERE project_id=? ORDER BY type, slot, name', [projectId]);
  const assetAttrs = all('SELECT * FROM dm_asset_attrs WHERE asset_id IN (SELECT id FROM dm_assets WHERE project_id=?)', [projectId]);
  const attrMap = Object.fromEntries(assetAttrs.map(a => [a.asset_id, parseJson(a.data)]));
  const tasks = all('SELECT * FROM dm_tasks WHERE project_id=? ORDER BY created_at DESC LIMIT 200', [projectId]);
  const agentSessions = all('SELECT * FROM dm_agent_sessions WHERE project_id=? ORDER BY updated_at DESC', [projectId]);
  const proposals = all('SELECT * FROM dm_agent_proposals WHERE project_id=? ORDER BY created_at DESC', [projectId]);
  const videoCalls = all('SELECT * FROM dm_video_calls WHERE project_id=? ORDER BY created_at DESC LIMIT 100', [projectId]);
  return {
    project: enrichProject(project),
    topic: topic ? { ...topic, data: parseJson(topic.data) } : null,
    outline: outline ? { ...outline, data: parseJson(outline.data) } : null,
    outlineEpisodes: outlineEpisodes.map(e => ({ ...e, data: parseJson(e.data) })),
    meta: meta ? { ...meta, data: parseJson(meta.data) } : null,
    episodes, scenes,
    shots: shots.map(s => {
      const extra = parseJson(s.extra);
      // dm_shot_setup 是本原版独立表；loadStudio 原先未回填，导致视频队列/边界关键帧读取 shot.setup.linkPrev 等字段始终为空。
      // 合并 extra.setup 兜底，并让数据库中的独立 setup 表优先。
      const setup = { ...(extra.setup && typeof extra.setup === 'object' ? extra.setup : {}), ...(setupMap[s.id] || {}) };
      return {
        ...s,
        character_ids: parseJson(s.character_ids, []),
        prop_ids: parseJson(s.prop_ids, []),
        extra,
        setup,
        prompt_detail: promptMap[s.id] || null,
      };
    }),
    assets: assets.map(a => {
      const extra = parseJson(a.extra);
      const attrs = attrMap[a.id] || {};
      const voicePath = attrs.voicePath || extra.voicePath || '';
      return normalizeAudioPrompt({
        ...a, extra, attrs,
        media_url: a.image_path ? mediaUrl(a.image_path) : '',
        voice_url: voicePath ? mediaUrl(voicePath) : '',
      });
    }),
    tasks, agentSessions,
    proposals: proposals.map(p => ({ ...p, payload: parseJson(p.payload), detached_payload: getProposalPayload(p.id) })),
    videoCalls: videoCalls.map(v => ({ ...v, file_refs: parseJson(v.file_refs, []), request_json: parseJson(v.request_json), usage_json: parseJson(v.usage_json) })),
  };
}

/** Repair shots whose video generation succeeded but dm_shots.extra.video_path was never synced. */
function backfillShotVideoPaths(projectId, shots) {
  const calls = all(
    "SELECT shot_id, video_path, file_refs FROM dm_video_calls WHERE project_id=? AND status='completed' AND video_path!='' ORDER BY created_at DESC, rowid DESC",
    [projectId],
  );
  const byShot = new Map();
  for (const c of calls) if (c.shot_id && !byShot.has(c.shot_id)) byShot.set(c.shot_id, c.video_path);
  for (const s of shots) {
    const extra = parseJson(s.extra, {});
    if (extra.video_path) continue;
    const raw = String(byShot.get(s.id) || '').replace(/\\/g, '/');
    if (!raw || !(safeMediaPath('media/' + raw, projectId) || safeMediaPath(raw, projectId))) continue;
    extra.video_path = raw;
    updateRow('dm_shots', s.id, { extra: JSON.stringify(extra) });
    s.extra = JSON.stringify(extra);
  }
}

export function upsertAsset(input) {
  const t = now();
  const fields = pickFields('dm_assets', input);
  const extraKeys = ['identityLock', 'styleNotes', 'voiceNotes', 'negativePrompt', 'voicePrompt', 'voicePath', 'voice_id', 'voice_provider'];
  const extra = { ...(input.extra || {}) };
  if (input.identity_lock !== undefined) extra.identityLock = input.identity_lock;
  for (const k of extraKeys) if (input[k] !== undefined) extra[k] = input[k];
  if (Object.keys(extra).length) fields.extra = JSON.stringify(extra);
  if (input.id && get('SELECT id FROM dm_assets WHERE id=?', [input.id])) {
    const cur = get('SELECT extra FROM dm_assets WHERE id=?', [input.id]);
    if (Object.keys(extra).length) fields.extra = JSON.stringify({ ...parseJson(cur?.extra), ...extra });
    return updateRow('dm_assets', input.id, fields, { updated_at: t });
  }
  const row = {
    id: input.id || uid('ast'),
    project_id: input.project_id,
    type: input.type || 'character',
    name: input.name || '未命名资产',
    description: '', image_prompt: '', image_path: '', locked: 0, slot: null,
    extra: '{}', created_at: t, updated_at: t, image_rev: 0,
    ...fields,
  };
  const saved = insertRow('dm_assets', row);
  if (Object.keys(extra).length) {
    run('INSERT INTO dm_asset_attrs (asset_id, type, data, updated_at) VALUES (?,?,?,?)', [saved.id, row.type, JSON.stringify(extra), t]);
  }
  return saved;
}

export function upsertShot(input) {
  const t = now();
  const fields = pickFields('dm_shots', input);
  for (const k of ['character_ids', 'prop_ids', 'extra']) {
    if (input[k] && typeof input[k] === 'object') fields[k] = JSON.stringify(input[k]);
  }
  const shotId = input.id || uid('sht');
  if (input.id && get('SELECT id FROM dm_shots WHERE id=?', [input.id])) {
    const updated = updateRow('dm_shots', input.id, fields, { updated_at: t });
    if (input.setup && typeof input.setup === 'object') {
      const prevSetup = parseJson(get('SELECT data FROM dm_shot_setup WHERE shot_id=?', [input.id])?.data, {});
      const mergedSetup = { ...prevSetup, ...input.setup };
      if (get('SELECT shot_id FROM dm_shot_setup WHERE shot_id=?', [input.id])) {
        run('UPDATE dm_shot_setup SET data=?, updated_at=? WHERE shot_id=?', [JSON.stringify(mergedSetup), t, input.id]);
      } else {
        run('INSERT INTO dm_shot_setup (shot_id, data, updated_at) VALUES (?,?,?)', [input.id, JSON.stringify(mergedSetup), t]);
      }
    }
    if (input.prompt !== undefined || input.h3 !== undefined || input.frame_prompt !== undefined || input.setup?.framePrompt) {
      const existing = get('SELECT * FROM dm_shot_prompt WHERE shot_id=?', [input.id]);
      const patch = {
        prompt: input.prompt ?? existing?.prompt ?? '',
        h3: input.h3 ?? existing?.h3 ?? '',
        frame_prompt: input.frame_prompt ?? input.setup?.framePrompt ?? existing?.frame_prompt ?? '',
        negative_prompt: input.negative_prompt ?? existing?.negative_prompt ?? '',
        updated_at: t,
      };
      const pkeys = Object.keys(patch);
      if (existing) {
        run(`UPDATE dm_shot_prompt SET ${pkeys.map(k => `${k}=?`).join(', ')} WHERE shot_id=?`,
          [...pkeys.map(k => patch[k]), input.id]);
      } else {
        run(`INSERT INTO dm_shot_prompt (shot_id, ${pkeys.join(', ')}) VALUES (?, ${pkeys.map(() => '?').join(', ')})`,
          [input.id, ...pkeys.map(k => patch[k])]);
      }
    }
    return updated;
  }
  const row = {
    id: shotId,
    episode_id: input.episode_id,
    scene_id: input.scene_id || '',
    number: Number(input.number) || 1,
    duration_sec: Number(input.duration_sec) || 5,
    mode: input.mode || 'r2v',
    visual: '', dialogue: '', transition: '', prompt: '', negative_prompt: '',
    prompt_status: 'empty', selected: 1, character_ids: '[]', scene_asset_id: '',
    prop_ids: '[]', start_image: '', end_image: '', extra: '{}',
    created_at: t, updated_at: t,
    ...fields,
  };
  const inserted = insertRow('dm_shots', row);
  if (input.setup && typeof input.setup === 'object') {
    run('INSERT INTO dm_shot_setup (shot_id, data, updated_at) VALUES (?,?,?)', [shotId, JSON.stringify(input.setup), t]);
  }
  if (input.prompt || input.h3 || input.frame_prompt || input.setup?.framePrompt) {
    run('INSERT INTO dm_shot_prompt (shot_id, prompt, negative_prompt, h3, frame_prompt, updated_at) VALUES (?,?,?,?,?,?)',
      [shotId, input.prompt || '', input.negative_prompt || '', typeof input.h3 === 'object' ? JSON.stringify(input.h3) : (input.h3 || ''),
        input.frame_prompt || input.setup?.framePrompt || '', t]);
  }
  return inserted;
}

export function upsertScene(input) {
  const t = now();
  const fields = pickFields('dm_scenes', input);
  if (input.dialogues && typeof input.dialogues === 'object') fields.dialogues = JSON.stringify(input.dialogues);
  if (input.id && get('SELECT id FROM dm_scenes WHERE id=?', [input.id])) {
    return updateRow('dm_scenes', input.id, fields, { updated_at: t });
  }
  const row = {
    id: input.id || uid('scn'), episode_id: input.episode_id, number: Number(input.number) || 1,
    heading: '', action: '', dialogue: '', emotion: '', dialogues: '[]', duration_sec: null,
    created_at: t, updated_at: t, ...fields,
  };
  return insertRow('dm_scenes', row);
}

export function upsertJsonDoc(table, projectId, data, extra = {}) {
  const t = now();
  const existing = get(`SELECT * FROM ${table} WHERE project_id=?`, [projectId]);
  const payload = JSON.stringify(data || {});
  if (existing) {
    run(`UPDATE ${table} SET data=?, updated_at=? WHERE project_id=?`, [payload, t, projectId]);
    return get(`SELECT * FROM ${table} WHERE project_id=?`, [projectId]);
  }
  run(`INSERT INTO ${table} (project_id, data, updated_at) VALUES (?,?,?)`, [projectId, payload, t]);
  return get(`SELECT * FROM ${table} WHERE project_id=?`, [projectId]);
}

export function getProposalPayload(proposalId) {
  const row = get('SELECT payload FROM dm_agent_proposal_payloads WHERE proposal_id=?', [proposalId]);
  return row ? parseJson(row.payload) : null;
}

export function setProposalPayload(proposalId, payload) {
  const text = JSON.stringify(payload || {});
  if (get('SELECT proposal_id FROM dm_agent_proposal_payloads WHERE proposal_id=?', [proposalId])) {
    run('UPDATE dm_agent_proposal_payloads SET payload=? WHERE proposal_id=?', [text, proposalId]);
  } else {
    run('INSERT INTO dm_agent_proposal_payloads (proposal_id, payload) VALUES (?,?)', [proposalId, text]);
  }
  run('UPDATE dm_agent_proposals SET payload=? WHERE id=?', [text, proposalId]);
}

function normalizeShot(s, index = 0, pid = '') {
  const out = { ...s };
  const map = {
    durationSec: 'duration_sec', framePrompt: 'frame_prompt', promptStatus: 'prompt_status',
    characterIds: 'character_ids', propIds: 'prop_ids', sceneId: 'scene_id', sceneAssetId: 'scene_asset_id',
    sceneNumber: 'scene_number', linkPrev: 'link_prev', startImage: 'start_image', endImage: 'end_image',
    voiceNames: 'voice_names', soundscape: 'soundscape', beats: 'beats', title: 'title',
    size: 'size', camera: 'camera', continuity: 'continuity', hook: 'hook', h3: 'h3',
  };
  for (const [from, to] of Object.entries(map)) {
    if (out[from] !== undefined && out[to] === undefined) out[to] = out[from];
  }
  if (out.visual === undefined && out.visuals !== undefined) out.visual = out.visuals;
  if (!out.number) out.number = Number(String(out.id || '').replace(/\D/g, '')) || index + 1;
  if (!out.prompt && out.prompt_detail && typeof out.prompt_detail === 'string') out.prompt = out.prompt_detail;
  // Agent 分镜提案可能直接携带 H3 视频提示词正文但未带 promptStatus，采纳时同步状态避免卡片误显示「未生成」
  if (out.prompt_status === undefined && typeof out.prompt === 'string' && out.prompt.trim()) out.prompt_status = 'ready';
  if (pid) out.episode_id = resolveEpisodeId(pid, out);
  const validAsset = (id, type) => {
    if (!id || typeof id !== 'string') return false;
    const row = get('SELECT id FROM dm_assets WHERE id=? AND project_id=?' + (type ? ' AND type=?' : ''),
      type ? [id, pid, type] : [id, pid]);
    return Boolean(row);
  };
  const resolveAsset = (val, type) => {
    if (!val) return '';
    const v = String(val).trim();
    if (validAsset(v, type)) return v;
    const byName = get('SELECT id FROM dm_assets WHERE project_id=? AND type=? AND name=? ORDER BY created_at DESC LIMIT 1', [pid, type, v]);
    return byName?.id || '';
  };
  const arr = (v) => Array.isArray(v) ? v.filter(Boolean).map(String) : [];
  out.character_ids = arr(out.character_ids).map(id => resolveAsset(id, 'character')).filter(Boolean);
  out.prop_ids = arr(out.prop_ids).map(id => resolveAsset(id, 'prop')).filter(Boolean);
  out.scene_asset_id = resolveAsset(out.scene_asset_id, 'scene');
  if (out.scene_id && !get('SELECT id FROM dm_scenes WHERE id=?', [out.scene_id])) out.scene_id = '';

  const extra = (out.extra && typeof out.extra === 'object' && !Array.isArray(out.extra)) ? { ...out.extra } : {};
  let beats = arr(out.beats).filter(b => b && typeof b === 'object');
  if (!beats.length && out.visual) {
    beats = String(out.visual).split(/\n+/).map(t => t.trim()).filter(Boolean).map((text, i, a) => {
      const m = String(text).match(/^(\d+(?:\.\d+)?)\s*[–\-~到]\s*(\d+(?:\.\d+)?)\s*秒[:：]?\s*(.*)$/);
      return m ? { start: Number(m[1]), end: Number(m[2]), text: m[3].trim() }
        : { start: Math.round(i * (Number(out.duration_sec) || 5) / a.length), end: Math.round((i + 1) * (Number(out.duration_sec) || 5) / a.length), text };
    });
  }
  const voiceNames = arr(out.voice_names);
  const audioIds = arr(extra.audio_ids || out.audio_ids).filter(id => validAsset(id, 'audio'));
  for (const name of voiceNames) {
    if (!name) continue;
    const a = get('SELECT id FROM dm_assets WHERE project_id=? AND type=? AND (name=? OR name=?) ORDER BY created_at DESC LIMIT 1',
      [pid, 'audio', `${name}的音色`, name]);
    if (a && !audioIds.includes(a.id)) audioIds.push(a.id);
  }
  if (audioIds.length) extra.audio_ids = audioIds;
  if (voiceNames.length) extra.voiceNames = voiceNames;
  if (beats.length) extra.beats = beats;
  if (out.unmatchedScene) extra.unmatchedScene = out.unmatchedScene;
  const setup = {
    ...(extra.setup || {}),
    title: out.title || extra.title || `镜头 ${out.number}`,
    size: out.size || extra.size || 'medium',
    camera: out.camera || extra.camera || 'Static Shot',
    linkPrev: Boolean(out.linkPrev ?? extra.linkPrev),
    continuity: out.continuity ?? extra.continuity ?? '',
    hook: out.hook ?? extra.hook ?? '',
    soundscape: out.soundscape ?? extra.soundscape ?? '',
    framePrompt: out.frame_prompt || extra.framePrompt || '',
    beats,
    sceneNumber: Number(out.scene_number || extra.sceneNumber) || 1,
    voiceNames,
    videoGen: extra.videoGen || { slotPaths: { image: [], video: [], audio: [] }, workflowValues: {} },
  };
  extra.setup = setup;
  out.setup = setup;
  out.extra = JSON.stringify(extra);
  out.character_ids = JSON.stringify(out.character_ids);
  out.prop_ids = JSON.stringify(out.prop_ids);
  if (out.frame_prompt && !out.prompt) out.prompt_status = out.prompt_status || 'empty';
  return out;
}

function resolveEpisodeId(pid, item, fallback = '') {
  if (item.episode_id && get('SELECT id FROM dm_episodes WHERE id=?', [item.episode_id])) return item.episode_id;
  const num = Number(item.episode ?? item.episode_number ?? item.ep);
  if (num) {
    const row = get('SELECT id FROM dm_episodes WHERE project_id=? AND number=?', [pid, num]);
    if (row) return row.id;
  }
  const first = get('SELECT id FROM dm_episodes WHERE project_id=? ORDER BY number LIMIT 1', [pid]);
  return (fallback && get('SELECT id FROM dm_episodes WHERE id=?', [fallback]) ? fallback : (first?.id || ''));
}

function normalizeScene(s, index = 0, pid = '') {
  const out = { ...s };
  if (!out.action && Array.isArray(out.lines)) {
    out.action = out.lines.filter(l => l.type === 'action').map(l => l.text).join('\n');
  }
  if (!out.dialogue && Array.isArray(out.lines)) {
    out.dialogue = out.lines.filter(l => l.type !== 'action').map(l => l.text).join('\n');
  }
  if (!out.emotion && Array.isArray(out.lines)) {
    out.emotion = out.lines.find(l => l.emotion)?.emotion || '';
  }
  if (out.durationSec !== undefined && out.duration_sec === undefined) out.duration_sec = out.durationSec;
  if (out.dialogues && typeof out.dialogues === 'object') out.dialogues = JSON.stringify(out.dialogues);
  if (out.heading === undefined && out.title !== undefined) out.heading = out.title;
  if (out.visual === undefined && out.visuals !== undefined) out.visual = out.visuals;
  if (!out.number) out.number = Number(String(out.id || '').replace(/\D/g, '')) || index + 1;
  if (pid) out.episode_id = resolveEpisodeId(pid, out);
  return out;
}

export function applyProposal(proposalId, decision = 'applied') {
  const proposal = get('SELECT * FROM dm_agent_proposals WHERE id=?', [proposalId]);
  if (!proposal) return { error: 'proposal not found', status: 404 };
  const t = now();
  const applied = { topic: 0, outline: 0, episodes: 0, scenes: 0, shots: 0, updates: 0, assets: 0, assetUpdates: 0, shotUpdates: 0, issues: 0, stages: [] };
  if (decision === 'applied') {
    const payload = getProposalPayload(proposalId) || parseJson(proposal.payload);
    if (payload && typeof payload === 'object') {
      const pid = proposal.project_id;
      const kind = proposal.kind || '';
      const allow = (section) => !kind || kind === 'misc' ||
        (kind === 'outline' && ['outline', 'data', 'issues'].includes(section)) ||
        (kind === 'add_episodes' && ['episodes', 'outline', 'data'].includes(section)) ||
        (kind === 'outline_check' && ['outline', 'issues', 'data'].includes(section)) ||
        (kind === 'script' && ['scenes', 'data', 'issues'].includes(section)) ||
        (kind === 'script_check' && ['scenes', 'issues', 'data'].includes(section)) ||
        (kind === 'board' && ['shots', 'boards', 'updates', 'shot_updates'].includes(section)) ||
        (kind === 'asset' && ['assets', 'asset_updates'].includes(section)) ||
        (kind === 'asset_prompt' && ['assets', 'asset_updates'].includes(section)) ||
        (kind === 'asset_image' && ['assets', 'asset_updates'].includes(section)) ||
        (kind === 'video_prompt' && ['updates', 'shot_updates'].includes(section)) ||
        (kind === 'pack' && ['updates', 'shot_updates', 'packs', 'issues'].includes(section)) ||
        (kind === 'cut' && ['data', 'issues', 'cut'].includes(section)) ||
        (kind === 'topic' && ['topic'].includes(section));
      const topic = allow('topic') ? (payload.topic || (payload.data && kind.includes('topic') ? payload.data : null)) : null;
      if (topic && typeof topic === 'object' && pid) {
        const proj = get('SELECT * FROM dm_projects WHERE id=?', [pid]);
        const prev = parseJson(get('SELECT data FROM dm_project_topic WHERE project_id=?', [pid])?.data);
        const merged = normalizeTopic(topic, prev?.title ? prev : parseJson(proj?.extra)?.topic || {});
        const epCount = all('SELECT COUNT(*) c FROM dm_episodes WHERE project_id=?', [pid])[0]?.c || 0;
        const safeCount = Math.max(merged.episodeCount, epCount);
        upsertJsonDoc('dm_project_topic', pid, merged);
        updateProject(pid, {
          extra: { ...parseJson(proj?.extra), topic: merged },
          name: merged.title || proj?.name,
          logline: merged.direction || proj?.logline,
          style_lock: merged.style || proj?.style_lock,
          dialogue_lang: /English/i.test(merged.language) ? 'en' : 'zh',
          episode_duration_sec: merged.durationMinutes > 0 ? Math.round(merged.durationMinutes * 60) : 0,
          episode_mode: safeCount > 1 ? 'multi' : 'single',
        });
        // 采用选题提案不得静默裁掉已有分集：只补足，不删除。
        reconcileEpisodeCount(pid, safeCount);
        markStageDraft(pid, 'topic');
        applied.stages.push('topic');
        applied.topic = 1;
      }
      const outline = allow('outline') ? (payload.outline || (payload.data && kind.includes('outline') ? payload.data : null)) : null;
      if (outline && typeof outline === 'object') {
        const prev = parseJson(get('SELECT data FROM dm_project_outline WHERE project_id=?', [pid])?.data);
        const normalized = normalizeOutline(outline, prev);
        if (pid) {
          saveOutline(pid, normalized);
          applied.stages.push('outline');
        } else {
          upsertJsonDoc('dm_project_outline', proposal.project_id, normalized);
        }
        applied.outline = 1;
      }
      if (allow('episodes') && Array.isArray(payload.episodes) && payload.episodes.length && pid) {
        const prevOutline = parseJson(get('SELECT data FROM dm_project_outline WHERE project_id=?', [pid])?.data);
        const prevEps = Array.isArray(prevOutline?.episodes) ? prevOutline.episodes : [];
        const epRows = all('SELECT * FROM dm_episodes WHERE project_id=? ORDER BY number', [pid]);
        const start = Number(payload.startNumber) || (epRows.reduce((m, e) => Math.max(m, Number(e.number) || 0), 0) + 1);
        const adding = payload.episodes.map((e, i) => ({
          number: Number(e.number) || start + i,
          title: String(e.title || `第${Number(e.number) || start + i}集`),
          synopsis: String(e.synopsis || ''),
          logline: String(e.logline || ''),
        }));
        const mergedEps = [...prevEps.filter(x => !adding.some(a => Number(a.number) === Number(x.number))), ...adding]
          .sort((a, b) => (Number(a.number) || 0) - (Number(b.number) || 0));
        saveOutline(pid, { ...(prevOutline || {}), episodes: mergedEps });
        reconcileEpisodeCount(pid, Math.max(mergedEps.length, epRows.length));
        applied.episodes = adding.length;
        applied.stages.push('outline');
      }
      if (payload.data && (kind.includes('meta') || kind === 'misc')) upsertJsonDoc('dm_project_meta', proposal.project_id, payload.data);
      if (allow('scenes') && Array.isArray(payload.scenes)) {
        payload.scenes.forEach((s, i) => {
          const norm = normalizeScene(s, i, pid);
          norm.episode_id = resolveEpisodeId(pid, s, proposal.episode_id);
          const dup = get('SELECT id FROM dm_scenes WHERE episode_id=? AND number=?', [norm.episode_id, norm.number]);
          if (dup) norm.id = dup.id;
          upsertScene(norm);
          applied.scenes++;
        });
        if (applied.scenes && pid) { markStageDraft(pid, 'script'); applied.stages.push('script'); }
      }
      const rawShotItems = allow('shots') ? (Array.isArray(payload.shots) ? payload.shots
        : (Array.isArray(payload.boards) ? payload.boards : [])) : [];
      // 追加模式（本集已有镜头时点「生成分镜」）：重排编号到现有末镜之后，绝不静默覆盖已有镜头。
      const appendBoard = payload.mode === 'append' || payload.append_mode === true;
      const boardEp = pid && rawShotItems.length ? resolveEpisodeId(pid, rawShotItems[0], proposal.episode_id) : '';
      const boardMax = boardEp ? (get('SELECT MAX(number) m FROM dm_shots WHERE episode_id=?', [boardEp])?.m || 0) : 0;
      const shotItems = appendBoard && boardMax > 0
        ? rawShotItems.map((s, i) => ({ ...s, id: '', number: boardMax + 1 + i }))
        : rawShotItems;
      if (shotItems.length) {
        // 原版分镜提案携带 places/props/tips：同名场景/道具保持不动，尚未有的按 imagePrompt 新建资产，
        // 并把 tips 存回提案 payload 供前端提示「共用同一张场景图/道具图」。
        if (pid) {
          for (const place of Array.isArray(payload.places) ? payload.places : []) {
            const name = String(place?.name || '').trim();
            if (!name) continue;
            if (get('SELECT id FROM dm_assets WHERE project_id=? AND type=? AND name=?', [pid, 'scene', name])) continue;
            upsertAsset({ project_id: pid, type: 'scene', name, description: place.description || '',
              image_prompt: place.imagePrompt || place.image_prompt || '', extra: { lighting: place.lighting || '', landmarks: place.landmarks || '', styleNotes: place.styleNotes || '' } });
            applied.assets++;
          }
          for (const prop of Array.isArray(payload.props) ? payload.props : []) {
            const name = String(prop?.name || '').trim();
            if (!name) continue;
            if (get('SELECT id FROM dm_assets WHERE project_id=? AND type=? AND name=?', [pid, 'prop', name])) continue;
            upsertAsset({ project_id: pid, type: 'prop', name, description: prop.description || '',
              image_prompt: prop.imagePrompt || prop.image_prompt || '', extra: { material: prop.material || '', sizeNote: prop.sizeNote || '', styleNotes: prop.styleNotes || '' } });
            applied.assets++;
          }
          if (Array.isArray(payload.tips) && payload.tips.length) {
            setProposalPayload(proposalId, { ...payload, tips: payload.tips });
          }
        }
        shotItems.forEach((s, i) => {
          const norm = normalizeShot(s, i, pid);
          // Agent 生成分镜时，按项目「平滑过渡」预设为同集第 2 镜起默认开启「接上一镜」；
          // 显式指定 linkPrev（含 false）或自由创作模式时尊重原值。
          const autoLinkPrev = pid && norm.number > 1 && getProjectContinuityConfig(pid).autoLinkPrev !== false
            && s.linkPrev === undefined && s.setup?.linkPrev === undefined && s.extra?.linkPrev === undefined;
          if (autoLinkPrev) {
            norm.linkPrev = true;
            norm.setup = { ...(norm.setup || {}), linkPrev: true };
          }
          norm.episode_id = resolveEpisodeId(pid, s, proposal.episode_id);
          if (!appendBoard) {
            const dup = get('SELECT id FROM dm_shots WHERE episode_id=? AND number=?', [norm.episode_id, norm.number]);
            if (dup) norm.id = dup.id;
          }
          upsertShot(norm);
          applied.shots++;
        });
        if (applied.shots && pid) { markStageDraft(pid, 'board'); applied.stages.push('board'); }
      }
      if (allow('updates') && Array.isArray(payload.updates)) {
        for (const u of payload.updates) {
          if (!u.id) continue;
          writeShotPrompt(u.id, {
            prompt: u.prompt !== undefined ? String(u.prompt) : '',
            framePrompt: u.frame_prompt !== undefined ? String(u.frame_prompt) : '',
            h3: u,
          });
          applied.updates++;
        }
        if (applied.updates && pid) {
          const target = ['video_prompt', 'pack'].includes(kind) ? 'pack' : 'board';
          markStageDraft(pid, target);
          applied.stages.push(target);
        }
      }
      if (allow('assets') && Array.isArray(payload.assets)) {
        for (const a of payload.assets) {
          const dup = get('SELECT id FROM dm_assets WHERE project_id=? AND type=? AND name=?', [proposal.project_id, a.type || 'character', a.name || '未命名资产']);
          upsertAsset({ ...a, ...(dup ? { id: dup.id } : {}), project_id: proposal.project_id });
          applied.assets++;
        }
        if (applied.assets && pid) { markStageDraft(pid, 'assets'); applied.stages.push('assets'); }
      }
      if (allow('asset_updates') && Array.isArray(payload.asset_updates)) {
        const isPromptOrImage = ['asset_prompt', 'asset_image'].includes(kind);
        for (const u of payload.asset_updates) {
          if (applyAssetUpdate(u, { lockedSkip: isPromptOrImage })) applied.assetUpdates++;
        }
        if (applied.assetUpdates && pid) { markStageDraft(pid, 'assets'); applied.stages.push('assets'); }
      }
      if (allow('shot_updates') && Array.isArray(payload.shot_updates)) {
        for (const u of payload.shot_updates) {
          if (!u?.id) continue;
          const cur = get('SELECT * FROM dm_shots WHERE id=?', [u.id]);
          if (!cur) continue;
          const extra = parseJson(cur.extra, {});
          const setup = u.setup ? { ...(extra.setup || {}), ...u.setup } : extra.setup;
          const nextExtra = { ...extra, ...(u.extra || {}), ...(setup ? { setup } : {}) };
          run('UPDATE dm_shots SET visual=?, dialogue=?, duration_sec=?, extra=?, updated_at=? WHERE id=?', [
            u.visual !== undefined ? String(u.visual) : cur.visual,
            u.dialogue !== undefined ? String(u.dialogue) : cur.dialogue,
            u.duration_sec !== undefined ? Number(u.duration_sec) : cur.duration_sec,
            JSON.stringify(nextExtra), t, u.id,
          ]);
          applied.shotUpdates++;
        }
        if (applied.shotUpdates && pid) { markStageDraft(pid, 'board'); applied.stages.push('board'); }
      }
      if (allow('issues') && Array.isArray(payload.issues)) {
        applied.issues = payload.issues.length;
        if (pid) {
          const ex = parseJson(get('SELECT extra FROM dm_projects WHERE id=?', [pid])?.extra);
          run('UPDATE dm_projects SET extra=? WHERE id=?', [JSON.stringify({ ...ex, agent_issues: payload.issues }), pid]);
        }
      }
    }
  }
  run('UPDATE dm_agent_proposals SET status=?, updated_at=? WHERE id=?', [decision, now(), proposalId]);
  return { ...get('SELECT * FROM dm_agent_proposals WHERE id=?', [proposalId]), applied };
}

export function createTask(input = {}) {
  const t = now();
  const row = {
    id: uid('tsk'), project_id: '', episode_id: '', asset_id: '', shot_id: '',
    kind: input.kind || 'manual', action: input.action || '', action_name: input.action_name || '手动任务',
    status: 'queued', detail: input.detail || '', error: '', snapshot_name: '',
    abort_key: '', abort_channel: '', job_id: '', params_json: JSON.stringify(input.params || {}),
    hidden_running: 0, created_at: t, finished_at: 0, ...pickFields('dm_tasks', input),
  };
  if (input.params && typeof input.params === 'object') row.params_json = JSON.stringify(input.params);
  return insertRow('dm_tasks', row);
}

export function listAgentMessages(sessionId) {
  return all('SELECT * FROM dm_agent_messages WHERE session_id=? ORDER BY created_at', [sessionId]);
}

/** Write one shot video/frame prompt (shared by applyProposal and incremental shot prompt batches). */
export function writeShotPrompt(shotId, u = {}) {
  if (!shotId) return false;
  const t = now();
  const framePrompt = u.frame_prompt !== undefined ? String(u.frame_prompt || '') : '';
  const promptText = u.prompt !== undefined ? String(u.prompt || '') : '';
  const cur = get('SELECT * FROM dm_shot_prompt WHERE shot_id=?', [shotId]);
  run('UPDATE dm_shots SET prompt=?, prompt_status=?, updated_at=? WHERE id=?', [
    promptText || cur?.prompt || '',
    promptText || framePrompt ? 'ready' : 'empty',
    t, shotId,
  ]);
  const h3 = JSON.stringify(u.h3 || u);
  if (cur) {
    run('UPDATE dm_shot_prompt SET prompt=?, h3=?, frame_prompt=?, updated_at=? WHERE shot_id=?',
      [promptText || cur.prompt, h3, framePrompt || cur.frame_prompt, t, shotId]);
  } else {
    run('INSERT INTO dm_shot_prompt (shot_id, prompt, negative_prompt, h3, frame_prompt, updated_at) VALUES (?,?,?,?,?,?)',
      [shotId, promptText, '', h3, framePrompt, t]);
  }
  return true;
}

/** Write one asset_updates item (shared by applyProposal and incremental streaming batches). */
export function applyAssetUpdate(u, opts = {}) {
  if (!u?.id) return false;
  const t = now();
  const cur = get('SELECT * FROM dm_assets WHERE id=?', [u.id]);
  if (!cur) return false;
  if (cur.locked && !u.force && opts.lockedSkip) return false;
  const extraKeys = ['identityLock', 'styleNotes', 'voiceNotes', 'negativePrompt', 'voicePrompt', 'voicePath', 'voice_id', 'voice_provider'];
  const extraPatch = { ...(u.extra || {}) };
  if (u.identity_lock !== undefined) extraPatch.identityLock = u.identity_lock;
  for (const k of extraKeys) if (u[k] !== undefined) extraPatch[k] = u[k];
  const next = { ...parseJson(cur.extra), ...(u.attrs || {}), ...extraPatch };
  run('UPDATE dm_assets SET description=?, image_prompt=?, extra=?, updated_at=? WHERE id=?', [
    u.description !== undefined ? String(u.description) : cur.description,
    u.image_prompt !== undefined ? String(u.image_prompt) : cur.image_prompt,
    JSON.stringify(next), t, u.id,
  ]);
  const attrRow = get('SELECT data FROM dm_asset_attrs WHERE asset_id=?', [u.id]);
  const prevAttrs = attrRow ? parseJson(attrRow.data, {}) : {};
  const attrPatch = { ...(u.attrs || {}) };
  for (const k of extraKeys) if (u[k] !== undefined) attrPatch[k] = u[k];
  if (u.identity_lock !== undefined) attrPatch.identityLock = u.identity_lock;
  if (Object.keys(attrPatch).length) {
    const mergedAttrs = { ...prevAttrs, ...attrPatch };
    if (attrRow) run('UPDATE dm_asset_attrs SET data=?, updated_at=? WHERE asset_id=?', [JSON.stringify(mergedAttrs), t, u.id]);
    else run('INSERT INTO dm_asset_attrs (asset_id, type, data, updated_at) VALUES (?,?,?,?)', [u.id, cur.type, JSON.stringify(mergedAttrs), t]);
    if (JSON.stringify(prevAttrs) !== JSON.stringify(mergedAttrs)) {
      run('INSERT INTO dm_asset_profile_history (id, asset_id, payload, created_at) VALUES (?,?,?,?)',
        [uid('hist'), u.id, JSON.stringify({ ...mergedAttrs, name: cur.name, description: u.description ?? cur.description }), t]);
    }
  }
  if (opts.markDraft !== false && cur.project_id) markStageDraft(cur.project_id, 'assets');
  return true;
}
