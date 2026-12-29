import fs from 'node:fs';
import path from 'node:path';
import { all, get, run, parseJson, now, uid, TABLES, columnsOf, pickFields, updateRow, insertRow } from './db.js';

const SUMMARY_TABLES = ['dm_project_topic', 'dm_project_outline', 'dm_project_meta'];

/** Aspect → default resolution. Keep in sync with web/src/common/specs.js. */
export const ASPECT_PRESETS = {
  '9:16': { width: 480, height: 854 },
  '16:9': { width: 1280, height: 720 },
  '1:1': { width: 720, height: 720 },
  '4:3': { width: 960, height: 720 },
  '3:4': { width: 720, height: 960 },
};

export const SHOT_MODES = ['r2v', 'fl2v', 't2v', 'i2v', 'ref2v'];

export function dimensionsForAspect(aspect) {
  const dim = ASPECT_PRESETS[aspect] || ASPECT_PRESETS['9:16'];
  return { ...dim };
}

export function validateWorkspaceDir(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^[A-Za-z]:[\\/]?$/.test(s)) {
    throw Object.assign(new Error('工作空间路径不能只包含盘符，请选择具体文件夹'), { status: 400 });
  }
  if (/[<>:"|?*\x00-\x1f]/.test(s.replace(/^[A-Za-z]:/, ''))) {
    throw Object.assign(new Error('工作空间路径包含非法字符（<>:"|?*）'), { status: 400 });
  }
  if (/(^|[\\/])\.\.([\\/]|$)/.test(s)) {
    throw Object.assign(new Error('工作空间路径不能包含 ..'), { status: 400 });
  }
  if (s.length > 500) throw Object.assign(new Error('工作空间路径过长'), { status: 400 });
  return s.replace(/[\\/]+$/, '');
}

/** Normalize Agent JSON into the original Topic.vue visual-editor schema. */
export function normalizeTopic(topic = {}, existing = {}) {
  const t = topic && typeof topic === 'object' ? topic : {};
  const str = v => v == null ? '' : String(v).trim();
  const genres = Array.isArray(t.genres) ? t.genres.map(str).filter(Boolean)
    : (Array.isArray(t.genre) ? t.genre.map(str).filter(Boolean) : (str(t.genre) ? str(t.genre).split(/[+＋、,/，|]/).map(str).filter(Boolean) : []));
  const episodeCount = Number(t.episodeCount ?? t.totalEpisodes ?? t.episodes ?? existing.episodeCount) || 1;
  const durationMinutes = t.durationMinutes === undefined || t.durationMinutes === null || t.durationMinutes === ''
    ? (existing.durationMinutes ?? null)
    : Math.max(0, Number(t.durationMinutes) || 0);
  const supplements = Array.isArray(t.supplements)
    ? t.supplements.map((s, i) => {
        if (typeof s === 'string' || typeof s === 'number') {
          const text = str(s);
          const m = text.match(/^([^：:。]{2,24})[：:](.*)$/s);
          return { id: `sup_${Date.now()}_${i}`, title: m ? m[1].trim() : `补充设定 ${i + 1}`, body: m ? m[2].trim() : text };
        }
        const o = s && typeof s === 'object' ? s : {};
        return {
          id: str(o.id) || `sup_${Date.now()}_${i}`,
          title: str(o.title),
          body: str(o.body || o.text || o.content),
        };
      }).filter(s => s.title || s.body)
    : (Array.isArray(existing.supplements) ? existing.supplements : []);
  const language = /^en|english/i.test(str(t.language)) ? 'English' : (/^zh|中文/i.test(str(t.language)) ? 'zh-CN' : (str(t.language) || existing.language || 'zh-CN'));
  return {
    title: str(t.title) || str(existing.title) || '',
    direction: str(t.direction || t.logline) || str(existing.direction) || '',
    genre: str(t.genre) || (genres[0] || ''),
    genres,
    audience: str(t.audience) || str(existing.audience) || '',
    audienceGender: str(t.audienceGender) || str(existing.audienceGender) || '',
    audienceAge: str(t.audienceAge) || str(existing.audienceAge) || '',
    style: str(t.style) || str(existing.style) || '',
    tone: str(t.tone) || str(existing.tone) || '',
    ending: str(t.ending) || str(existing.ending) || '',
    language,
    episodeCount: Math.max(1, Math.min(200, episodeCount)),
    episodeMode: str(t.episodeMode) || (episodeCount > 1 ? 'multi' : 'single'),
    durationMinutes,
    supplements,
    notes: str(t.notes) || str(existing.notes) || '',
    clearEpisodeDuration: t.clearEpisodeDuration !== undefined ? Boolean(t.clearEpisodeDuration) : (durationMinutes === 0),
    generatedBy: str(t.generatedBy || existing.generatedBy),
    generatedAt: str(t.generatedAt || existing.generatedAt),
  };
}

/** Original Director pipeline: 7 stages, manual confirmation turns a stage green. */
export const PIPELINE_STAGES = [
  { key: 'topic', label: '选题', route: 'topic', skillKey: 'drama-topic', next: 'outline' },
  { key: 'outline', label: '大纲', route: 'outline', skillKey: 'drama-01-outline', next: 'script' },
  { key: 'script', label: '剧本', route: 'script', skillKey: 'drama-04-script', next: 'assets' },
  { key: 'assets', label: '资产', route: 'assets', skillKey: 'drama-02-character', next: 'board', alias: 'character' },
  { key: 'board', label: '分镜', route: 'board', skillKey: 'drama-05-board', next: 'pack' },
  { key: 'pack', label: '导演包', route: 'pack', skillKey: '', next: 'cut' },
  { key: 'cut', label: '成片', route: 'cut', skillKey: '', next: '' },
];

function stageKeyOf(key) {
  const k = String(key || '');
  if (k === 'character') return 'assets';
  return PIPELINE_STAGES.some(s => s.key === k) ? k : '';
}

/** Normalize legacy array or object pipeline into original {stages:{[id]:{status,manual}}} shape. */
export function normalizePipeline(extra = {}, meta = {}) {
  const raw = (extra.pipeline && typeof extra.pipeline === 'object' && !Array.isArray(extra.pipeline))
    ? extra.pipeline
    : (meta.pipeline && typeof meta.pipeline === 'object' ? meta.pipeline : {});
  const src = raw.stages && typeof raw.stages === 'object' && !Array.isArray(raw.stages)
    ? raw.stages
    : (Array.isArray(raw.stages) ? Object.fromEntries(raw.stages.map(s => [stageKeyOf(s.key) || s.key, s])) : {});
  const stages = {};
  for (const def of PIPELINE_STAGES) {
    const entry = src[def.key] || (def.alias ? src[def.alias] : null) || {};
    const status = entry.status === 'confirmed' ? 'confirmed' : (entry.status === 'draft' ? 'draft' : 'idle');
    const manual = Boolean(entry.manual);
    stages[def.key] = {
      status, manual,
      done: manual && status === 'confirmed',
      skillKey: entry.skillKey || def.skillKey,
      updatedAt: entry.updatedAt || null,
      ...(def.key === 'board' ? { episodes: entry.episodes && typeof entry.episodes === 'object' ? entry.episodes : {} } : {}),
    };
  }
  return { kind: raw.kind || extra.kind || 'short_drama', stylePreset: raw.stylePreset || '', stages };
}

export function stageDone(project, stageId, episodeId = '') {
  const key = stageKeyOf(stageId);
  if (!key) return false;
  const p = normalizePipeline(parseJson(project?.extra), parseJson(project?.meta));
  const st = p.stages[key];
  if (key === 'board' && episodeId) return Boolean(st.episodes?.[episodeId]?.status === 'confirmed');
  return st.done;
}

/** Set stage confirmation status; only manual confirmation marks a stage green. */
export function setStageStatus(projectId, stageId, { status = 'confirmed', manual = true, episodeId = '' } = {}) {
  const key = stageKeyOf(stageId);
  if (!key) throw Object.assign(new Error(`未知阶段：${stageId}`), { status: 400 });
  const row = get('SELECT * FROM dm_projects WHERE id=?', [projectId]);
  if (!row) return null;
  const extra = parseJson(row.extra);
  const metaRow = get('SELECT data FROM dm_project_meta WHERE project_id=?', [projectId]);
  const meta = parseJson(metaRow?.data);
  const pipeline = normalizePipeline(extra, meta);
  const t = now();
  const st = pipeline.stages[key];
  if (key === 'board' && episodeId) {
    st.episodes = { ...(st.episodes || {}), [episodeId]: { status: status === 'confirmed' ? 'confirmed' : 'idle', updatedAt: t } };
    if (Object.values(st.episodes).some(e => e.status === 'confirmed')) {
      st.status = 'confirmed'; st.manual = true;
    } else {
      st.status = 'idle'; st.manual = false;
    }
  } else {
    st.status = status === 'confirmed' ? 'confirmed' : (status === 'draft' ? 'draft' : 'idle');
    st.manual = Boolean(manual);
  }
  st.updatedAt = t;
  extra.pipeline = pipeline;
  meta.pipeline = pipeline;
  run('UPDATE dm_projects SET extra=?, updated_at=? WHERE id=?', [JSON.stringify(extra), t, projectId]);
  if (metaRow) run('UPDATE dm_project_meta SET data=?, updated_at=? WHERE project_id=?', [JSON.stringify(meta), t, projectId]);
  else run('INSERT INTO dm_project_meta (project_id, data, updated_at) VALUES (?,?,?)', [projectId, JSON.stringify(meta), t]);
  return enrichProject(get('SELECT * FROM dm_projects WHERE id=?', [projectId]));
}

/** Agent writes data only; the stage stays draft until the user clicks confirm. */
export function markStageDraft(projectId, key) {
  const k = stageKeyOf(key);
  if (!k) return null;
  const row = get('SELECT * FROM dm_projects WHERE id=?', [projectId]);
  if (!row) return null;
  const pipeline = normalizePipeline(parseJson(row.extra), parseJson(get('SELECT data FROM dm_project_meta WHERE project_id=?', [projectId])?.data));
  if (pipeline.stages[k].done) return null;
  return setStageStatus(projectId, k, { status: 'draft', manual: false });
}

export function markStageDone(projectId, key) {
  return setStageStatus(projectId, key, { status: 'confirmed', manual: true });
}

/** Save the visual Topic editor JSON to dm_project_topic + project.extra.topic + synced columns. */
export function saveTopic(projectId, input = {}) {
  const existingProject = get('SELECT * FROM dm_projects WHERE id=?', [projectId]);
  if (!existingProject) return null;
  const existingExtra = parseJson(existingProject.extra);
  const topicRow = get('SELECT data FROM dm_project_topic WHERE project_id=?', [projectId]);
  const existingTopic = normalizeTopic(parseJson(topicRow?.data), existingExtra.topic || {});
  const topic = normalizeTopic(input, existingTopic);
  const t = now();
  if (get('SELECT project_id FROM dm_project_topic WHERE project_id=?', [projectId])) {
    run('UPDATE dm_project_topic SET data=?, updated_at=? WHERE project_id=?', [JSON.stringify(topic), t, projectId]);
  } else {
    run('INSERT INTO dm_project_topic (project_id, data, updated_at) VALUES (?,?,?)', [projectId, JSON.stringify(topic), t]);
  }
  const patch = {
    extra: { ...existingExtra, topic },
    name: topic.title || existingProject.name,
    logline: topic.direction || existingProject.logline,
    style_lock: topic.style || existingProject.style_lock,
    dialogue_lang: /English/i.test(topic.language) ? 'en' : 'zh',
    episode_duration_sec: topic.durationMinutes > 0 ? Math.round(topic.durationMinutes * 60) : 0,
    episode_mode: topic.episodeCount > 1 ? 'multi' : 'single',
  };
  updateProject(projectId, patch);
  reconcileEpisodeCount(projectId, topic.episodeCount);
  return enrichProject(get('SELECT * FROM dm_projects WHERE id=?', [projectId]));
}

/** Normalize the original Director 10-chapter outline document. */
export function normalizeOutline(input = {}, existing = {}) {
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const arr = (v) => (Array.isArray(v) ? v : []);
  const s = (v) => String(v ?? '').trim();
  const act = (a, b) => ({ ...obj(a), ...obj(b) });
  const merged = {
    setting: { ...obj(existing.setting), ...obj(input.setting) },
    characters: arr(input.characters ?? existing.characters).map((c, i) => ({
      id: s(c.id) || `char_${i + 1}`,
      name: s(c.name) || `未命名角色${i + 1}`,
      desc: s(c.desc ?? c.description ?? c.profile ?? ''),
    })),
    logline: s(input.logline ?? existing.logline),
    coreConflict: s(input.coreConflict ?? existing.coreConflict),
    synopsis: s(input.synopsis ?? existing.synopsis),
    want: s(input.want ?? existing.want),
    need: s(input.need ?? existing.need),
    flaw: s(input.flaw ?? existing.flaw),
    acts: {
      act1: act(existing.acts?.act1, input.acts?.act1),
      act2: act(existing.acts?.act2, input.acts?.act2),
      act3: act(existing.acts?.act3, input.acts?.act3),
    },
    rhythm: { ...obj(existing.rhythm), ...obj(input.rhythm) },
    satisfaction: s(input.satisfaction ?? existing.satisfaction),
    endingDesign: { ...obj(existing.endingDesign), ...obj(input.endingDesign) },
    emotionAnchor: s(input.emotionAnchor ?? existing.emotionAnchor ?? obj(existing.endingDesign).payoffs ?? ''),
    paywalls: arr(input.paywalls ?? existing.paywalls).map(p => ({ ...obj(p) })),
    extras: arr(input.extras ?? existing.extras).map(e => ({ ...obj(e) })),
    episodes: arr(input.episodes ?? existing.episodes).map((ep, i) => ({
      ...obj(ep),
      number: Number(ep.number ?? ep.episode_number ?? ep.episode) || i + 1,
      title: s(ep.title ?? ep.episodeName ?? ''),
      logline: s(ep.logline ?? ep.hook ?? ''),
      synopsis: s(ep.synopsis ?? ep.summary ?? ''),
    })),
    generatedBy: s(input.generatedBy ?? existing.generatedBy),
    generatedAt: s(input.generatedAt ?? existing.generatedAt),
  };
  return merged;
}

/** Expand the original Director flat outline LLM output into the complete 10-chapter outline.
 *  Original service__director_agent asks the LLM only for compact flat fields
 *  (logline, coreConflict, synopsis, want, need, flaw, setting, characters, episodeCount,
 *   episodeSample, paywallCount, satisfaction, location, rules, act1, act2, act3) and
 *  derives rhythm / endingDesign / paywalls / extras / episodes deterministically.
 *  This guarantees chapters 02–06 are never left empty by a single-shot LLM response. */
export function expandFlatOutline(raw = {}, studio = {}, existing = {}, source = '') {
  const o = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const a = (v) => (Array.isArray(v) ? v : []);
  const s = (v) => String(v ?? '').trim();
  const flat = o(raw);
  const topic = o(studio?.project?.extra?.topic || studio?.topic?.data || {});
  const p = o(studio?.project);
  const base = normalizeOutline(existing, {});
  const name = s(p.name || topic.title || '本项目');
  const epCount = Math.max(1, Number(flat.episodeCount || topic.episodeCount || topic.totalEpisodes || base.episodes.length) || 4);
  const loc = s(flat.location || o(flat.setting).location || o(base.setting).location) || s(topic.location) || name;
  const rules = s(flat.rules || o(flat.setting).worldRules || o(base.setting).worldRules) || s(topic.worldRules) || '主线冲突必须在每一集推进一层，且结尾留下新的悬念。';
  const logline = s(flat.logline || base.logline) || s(topic.logline || topic.direction) || `围绕「${name}」展开的一段有代价的选择与关系转折。`;
  const coreConflict = s(flat.coreConflict || base.coreConflict) || `主角必须在守护与坦白之间作出取舍，每次推进都会改变他人的命运。`;
  const synopsis = s(flat.synopsis || base.synopsis) || `以「${logline}」为主轴，从${loc}出发，逐步揭开隐藏规则；每集推进一个悬念，并在结尾留下新的钩子。`;
  const want = s(flat.want || base.want) || '把未说出口的话送抵该到达的人';
  const need = s(flat.need || base.need) || '学会面对失去并重新建立信任';
  const flaw = s(flat.flaw || base.flaw) || '习惯用沉默代替表达，把保护误认为隐瞒';
  const chars = a(flat.characters).length ? a(flat.characters)
    : (base.characters.length ? base.characters : (a(topic.characters).length ? a(topic.characters) : []));
  const characters = chars.map((c, i) => (typeof c === 'string'
    ? { id: `char_${i + 1}`, name: s(c), desc: '' }
    : { id: s(c.id) || `char_${i + 1}`, name: s(c.name || c.role || `角色${i + 1}`), desc: s(c.desc ?? c.description ?? c.profile ?? '') }))
    .filter(c => c.name);
  const a1 = Math.max(1, Math.floor(epCount * 0.15));
  const a2 = Math.max(a1 + 1, Math.floor(epCount * 0.8));
  const act1 = o(flat.act1 || base.acts?.act1);
  const act2 = o(flat.act2 || base.acts?.act2);
  const act3 = o(flat.act3 || base.acts?.act3);
  const satisfaction = s(flat.satisfaction || base.satisfaction) || '悬念 / 反转 / 情感回收 —— 每集至少一个爽点与一处集尾钩子';
  const episodeSample = a(flat.episodeSample);
  const sample = episodeSample.length ? episodeSample : base.episodes;
  const episodes = Array.from({ length: epCount }, (_, i) => {
    const n = i + 1;
    const src = sample[i] || sample[sample.length - 1] || {};
    return {
      number: n,
      title: s(src.title) || `第${n}集`,
      logline: s(src.logline || src.hook) || `第${n}集围绕「${coreConflict}」推进，并留下新的悬念。`,
      synopsis: s(src.synopsis || src.summary) || (n === 1
        ? `建立${loc}的规则、主要人物与第一个钩子。`
        : n === epCount
          ? '冲突总爆发，兑现情绪承诺并收束主线。'
          : `承接前情，把${want}与${need}的矛盾推进一层，结尾埋下新钩子。`),
    };
  });
  const concrete = (v) => (/如何|占位|波形备注|前段快速立住规则|中段用关系转折与代价|高潮前最大危机|收尾兑现情绪承诺/.test(s(v)) ? '' : s(v));
  const paywallCount = Math.max(0, Math.min(epCount - 1, Number(flat.paywallCount || base.paywalls.length) || 0));
  const paywalls = a(flat.paywalls).length ? a(flat.paywalls)
    : Array.from({ length: paywallCount }, (_, i) => {
      const ep = Math.min(epCount, Math.max(1, Math.round((i + 1) * epCount / (paywallCount + 1))));
      return { episode: ep, type: '悬念卡点', suspense: episodes[ep - 1]?.logline || `第${ep}集结尾的身份/真相反转` };
    });
  return normalizeOutline({
    setting: {
      era: s(o(flat.setting).era || o(base.setting).era) || s(topic.era) || '现代',
      location: loc,
      society: s(o(flat.setting).society || o(base.setting).society) || s(topic.society) || `以${loc}为舞台，旧日约定与人情往来构成影响人物选择的潜规则`,
      classRelation: s(o(flat.setting).classRelation || o(base.setting).classRelation) || '主角与关键人物因各自背负的秘密形成不对等的依赖与制衡',
      worldRules: rules,
    },
    characters,
    logline, coreConflict, synopsis, want, need, flaw,
    acts: {
      act1: { range: `1–${a1} 集`, events: s(act1.events) || '开场钩子、人物亮相、冲突埋设', relations: s(act1.relations) || '主要关系如何建立' },
      act2: { range: `${a1 + 1}–${a2} 集`, events: s(act2.events) || '升级对抗、爽点铺排、关系纠葛', turning: s(act2.turning) || '局势/认知如何翻转' },
      act3: { range: `${a2 + 1}–${epCount} 集`, events: s(act3.events) || '决战、真相、高潮戏', ending: s(act3.ending) || '主线如何收束' },
    },
    rhythm: {
      rising: concrete(base.rhythm?.rising) || s(act1.events)?.slice(0, 120) || `开场以「${logline.slice(0, 60)}」立住规则与第一个钩子`,
      climbing: concrete(base.rhythm?.climbing) || s(act2.events)?.slice(0, 120) || `围绕「${coreConflict.slice(0, 60)}」加压，关系与代价同步升级`,
      storm: concrete(base.rhythm?.storm) || s(act2.turning)?.slice(0, 120) || `在「${want.slice(0, 60)}」与「${need.slice(0, 60)}」的冲突中完成最大危机`,
      finale: concrete(base.rhythm?.finale) || s(act3.ending)?.slice(0, 120) || `以「${need.slice(0, 60)}」兑现情绪承诺并留出余韵`,
      waveform: concrete(base.rhythm?.waveform) || `共 ${epCount} 集，每集 1 个爽点 + 1 个集尾悬念`,
    },
    satisfaction,
    endingDesign: {
      type: s(base.endingDesign?.type) || s(topic.ending) || 'HE / 开放式',
      main: concrete(base.endingDesign?.main) || s(act3.ending)?.slice(0, 160) || `${want}达成，${coreConflict}得到落定`,
      romance: s(base.endingDesign?.romance) || '',
      payoffs: s(base.endingDesign?.payoffs || base.emotionAnchor) || need,
    },
    emotionAnchor: s(base.emotionAnchor) || need,
    paywalls,
    extras: a(base.extras),
    episodes,
    generatedBy: s(flat.generatedBy || source || base.generatedBy),
    generatedAt: s(flat.generatedAt || base.generatedAt),
  }, base);
}

/** Save the visual Outline editor JSON to dm_project_outline, sync characters/episodes and mark outline draft. */
export function saveOutline(projectId, input = {}) {
  const proj = get('SELECT * FROM dm_projects WHERE id=?', [projectId]);
  if (!proj) return null;
  const prev = parseJson(get('SELECT data FROM dm_project_outline WHERE project_id=?', [projectId])?.data);
  const outline = normalizeOutline(input, prev);
  const t = now();
  if (get('SELECT project_id FROM dm_project_outline WHERE project_id=?', [projectId])) {
    run('UPDATE dm_project_outline SET data=?, updated_at=? WHERE project_id=?', [JSON.stringify(outline), t, projectId]);
  } else {
    run('INSERT INTO dm_project_outline (project_id, data, updated_at) VALUES (?,?,?)', [projectId, JSON.stringify(outline), t]);
  }
  const extra = parseJson(proj.extra);
  updateProject(projectId, { extra: { ...extra, outline } });
  // Sync characters to the shared asset library (type=character) + their voice assets (type=audio),
  // matching the original Director: each dialogue character gets a "<角色名>的音色" reference voice.
  for (const c of outline.characters) {
    if (!c.name) continue;
    let row = get("SELECT id, extra FROM dm_assets WHERE project_id=? AND type='character' AND name=?", [projectId, c.name]);
    if (row) {
      if (c.desc) run('UPDATE dm_assets SET description=?, updated_at=? WHERE id=?', [c.desc, t, row.id]);
    } else {
      const charId = uid('ast');
      run('INSERT INTO dm_assets (id, project_id, type, name, description, extra, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)',
        [charId, projectId, 'character', c.name, c.desc || '', '{}', t, t]);
      row = { id: charId, extra: '{}' };
    }
    // Original Director binds voice via character extra.voicePath; expose a matching
    // "<角色名>的音色" audio asset so the dialogue/audio tab has a voice slot immediately.
    const voicePath = `projects/${projectId}/assets/voices/${row.id}.flac`;
    let charExtra = parseJson(row.extra);
    if (!charExtra.voicePath) {
      charExtra = { ...charExtra, voicePath, voiceNotes: '' };
      run('UPDATE dm_assets SET extra=?, updated_at=? WHERE id=?', [JSON.stringify(charExtra), t, row.id]);
    }
    const voiceName = `${c.name}的音色`;
    const voice = get("SELECT id FROM dm_assets WHERE project_id=? AND type='audio' AND name=?", [projectId, voiceName]);
    if (!voice) {
      const voiceId = uid('ast');
      run('INSERT INTO dm_assets (id, project_id, type, name, description, image_path, extra, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
        [voiceId, projectId, 'audio', voiceName, `${c.name}的参考音色`, voicePath,
          JSON.stringify({ voicePath, characterId: row.id }), t, t]);
    }
  }
  // Sync episode catalog to dm_episodes and dm_project_outline_episodes
  for (const ep of outline.episodes) {
    if (!ep.number) continue;
    const row = get('SELECT id FROM dm_episodes WHERE project_id=? AND number=?', [projectId, ep.number]);
    if (row) {
      run('UPDATE dm_episodes SET title=?, logline=?, synopsis=?, updated_at=? WHERE id=?',
        [ep.title || '', ep.logline || '', ep.synopsis || '', t, row.id]);
    } else {
      run('INSERT INTO dm_episodes (id, project_id, number, title, logline, synopsis, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)',
        [uid('ep'), projectId, ep.number, ep.title || '', ep.logline || '', ep.synopsis || '', t, t]);
    }
    const oe = get('SELECT episode_number FROM dm_project_outline_episodes WHERE project_id=? AND episode_number=?', [projectId, ep.number]);
    if (oe) {
      run('UPDATE dm_project_outline_episodes SET title=?, logline=?, synopsis=?, data=?, updated_at=? WHERE project_id=? AND episode_number=?',
        [ep.title || '', ep.logline || '', ep.synopsis || '', JSON.stringify(ep), t, projectId, ep.number]);
    } else {
      run('INSERT INTO dm_project_outline_episodes (project_id, episode_number, title, logline, synopsis, data, updated_at) VALUES (?,?,?,?,?,?,?)',
        [projectId, ep.number, ep.title || '', ep.logline || '', ep.synopsis || '', JSON.stringify(ep), t]);
    }
  }
  markStageDraft(projectId, 'outline');
  return enrichProject(get('SELECT * FROM dm_projects WHERE id=?', [projectId]));
}

function tableCols(table) {
  return columnsOf(table);
}

function projectCounts(id) {
  const scalar = (sql, params = []) => get(sql, params)?.c ?? 0;
  return {
    episodes: scalar('SELECT COUNT(*) c FROM dm_episodes WHERE project_id=?', [id]),
    scenes: scalar('SELECT COUNT(*) c FROM dm_scenes WHERE episode_id IN (SELECT id FROM dm_episodes WHERE project_id=?)', [id]),
    assets: scalar('SELECT COUNT(*) c FROM dm_assets WHERE project_id=?', [id]),
    shots: scalar('SELECT COUNT(*) c FROM dm_shots WHERE episode_id IN (SELECT id FROM dm_episodes WHERE project_id=?)', [id]),
    tasks: scalar('SELECT COUNT(*) c FROM dm_tasks WHERE project_id=?', [id]),
    proposals: scalar("SELECT COUNT(*) c FROM dm_agent_proposals WHERE project_id=? AND status='pending'", [id]),
  };
}

export function enrichProject(p) {
  const extra = parseJson(p.extra);
  const metaRow = get('SELECT data FROM dm_project_meta WHERE project_id=?', [p.id]);
  const meta = parseJson(metaRow?.data);
  const pipeline = normalizePipeline(extra, meta);
  const stages = PIPELINE_STAGES.map(def => ({ ...def, ...pipeline.stages[def.key] }));
  return {
    ...p,
    // Original Director stores from-script origin in dm_project_meta.data.mode === 'script'
    // and exposes it as project.extra.mode; Web Studio also writes extra.mode directly.
    extra: { ...(meta.mode ? { mode: meta.mode } : {}), ...extra, pipeline },
    meta,
    pinned: Boolean(extra.pinned),
    coverUrl: p.cover ? `/api/media/${encodeURIComponent(String(p.cover).replace(/\\/g, '/').replace(/^\/+/, ''))}` : '',
    pipeline,
    stages,
    stageDone: stages.filter(s => s.done).length,
    counts: projectCounts(p.id),
  };
}

export function listProjects() {
  return all('SELECT * FROM dm_projects ORDER BY updated_at DESC').map(enrichProject);
}

export function createProject(input = {}) {
  const mode = ['topic', 'script', 'free'].includes(input.mode) ? input.mode : 'free';
  const novelFilePath = String(input.novel_file_path || input.novelFilePath || '').trim();
  let name = String(input.name || '').trim();
  if (!name && mode === 'script') name = String(input.scriptFileName || '').replace(/\.[^.]+$/, '').trim() || '未命名项目';
  if (!name && mode !== 'free') name = '未命名项目';
  if (!name) throw Object.assign(new Error('请填写项目名称'), { status: 400 });
  const workspaceDir = validateWorkspaceDir(input.workspace_dir);
  const aspect = ASPECT_PRESETS[input.aspect] ? input.aspect : '9:16';
  const dim = dimensionsForAspect(aspect);
  const width = Number(input.width) > 0 ? Math.round(Number(input.width)) : dim.width;
  const height = Number(input.height) > 0 ? Math.round(Number(input.height)) : dim.height;
  const fps = Math.max(12, Math.min(60, Math.round(Number(input.fps) || 24)));
  const episodeDurationSec = input.episode_duration_sec === undefined || input.episode_duration_sec === null || input.episode_duration_sec === ''
    ? 60 : Math.max(0, Math.min(3600, Math.round(Number(input.episode_duration_sec) || 0)));
  const defaultShotMode = SHOT_MODES.includes(input.default_shot_mode) ? input.default_shot_mode : 'r2v';
  const dialogueLang = /^en|english/i.test(String(input.dialogue_lang || '')) ? 'en' : 'zh';
  const t = now();
  const id = uid('prj');
  const episodeCount = Math.max(1, Math.min(200, Math.round(Number(input.episode_count) || 1)));
  const initialTopic = normalizeTopic({
    title: name,
    direction: input.logline || '',
    genre: input.genre || '',
    style: input.style_lock || '',
    language: dialogueLang === 'en' ? 'English' : 'zh-CN',
    episodeCount,
    durationMinutes: episodeDurationSec > 0 ? Math.round(episodeDurationSec / 60) : 0,
    notes: input.notes || '',
  });
  const extra = {
    ...(input.extra || {}),
    ...(workspaceDir ? { workspace_dir: workspaceDir } : {}),
    mode,
    ...(novelFilePath ? { novel_file_path: novelFilePath, novelFilePath } : {}),
    ...(input.episode_plan || input.episodePlan ? { episode_plan: input.episode_plan || input.episodePlan } : {}),
    topic: initialTopic,
    pipeline: normalizePipeline({ ...(input.extra || {}), kind: input.kind || 'short_drama' }),
  };
  const row = {
    id,
    name,
    logline: input.logline || '',
    aspect,
    width,
    height,
    fps,
    style_lock: input.style_lock || '',
    dialogue_lang: dialogueLang,
    episode_duration_sec: episodeDurationSec,
    default_shot_mode: defaultShotMode,
    cover: input.cover || '',
    episode_mode: episodeCount > 1 ? 'multi' : 'single',
    kind: input.kind || 'short_drama',
    extra: JSON.stringify(extra),
    created_at: t,
    updated_at: t,
  };
  const keys = Object.keys(row);
  run(`INSERT INTO dm_projects (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`, keys.map(k => row[k]));
  if (workspaceDir) {
    ensureWorkspaceDirs(workspaceDir);
  }
  for (const table of SUMMARY_TABLES) {
    run(`INSERT OR IGNORE INTO ${table} (project_id, data, updated_at) VALUES (?, ?, ?)`, [id, table === 'dm_project_topic' ? JSON.stringify(initialTopic) : '{}', t]);
  }
  for (let n = 1; n <= episodeCount; n++) {
    insertRow('dm_episodes', {
      id: uid('ep'), project_id: id, number: n,
      title: n === 1 ? '第 1 集' : `第 ${n} 集`,
      logline: '', synopsis: '', script_confirmed: 0,
      created_at: t, updated_at: t, script_source: '',
    });
  }
  return enrichProject(get('SELECT * FROM dm_projects WHERE id=?', [id]));
}

export function updateProject(id, input = {}) {
  const existing = get('SELECT * FROM dm_projects WHERE id=?', [id]);
  if (!existing) return null;
  const t = now();
  const body = { ...input };
  const mergedExtra = typeof body.extra === 'object' && body.extra !== null
    ? { ...parseJson(existing.extra), ...body.extra }
    : null;
  if (mergedExtra) body.extra = JSON.stringify(mergedExtra);
  const fields = pickFields('dm_projects', body);
  if (body.cover && body.cover !== existing.cover) {
    insertRow('dm_project_cover_history', {
      id: uid('cvh'), project_id: id,
      payload: JSON.stringify({ cover: existing.cover, providerName: body.coverProviderName || '', prompt: body.coverPrompt || '', rev: (parseJson(existing.extra).coverRev || 0) }),
      created_at: t,
    });
  }
  updateRow('dm_projects', id, fields, { updated_at: t });
  return enrichProject(get('SELECT * FROM dm_projects WHERE id=?', [id]));
}

export function listCoverHistory(projectId) {
  return all('SELECT * FROM dm_project_cover_history WHERE project_id=? ORDER BY created_at DESC LIMIT 50', [projectId])
    .map(r => ({ ...r, payload: parseJson(r.payload) }));
}

export function restoreCover(projectId, historyId) {
  const row = get('SELECT * FROM dm_project_cover_history WHERE id=? AND project_id=?', [historyId, projectId]);
  if (!row) return null;
  const payload = parseJson(row.payload);
  return updateProject(projectId, { cover: payload.cover || '', coverProviderName: payload.providerName, coverPrompt: payload.prompt });
}

/** Clone a project and all its rows into a brand new project (IDs remapped). */
export function cloneProjectData(sourceProjectId, { nameSuffix = '（副本）' } = {}) {
  const src = get('SELECT * FROM dm_projects WHERE id=?', [sourceProjectId]);
  if (!src) return null;
  const t = now();
  const newProjectId = uid('prj');
  const extra = parseJson(src.extra);
  delete extra.pinned;
  const projRow = {
    ...src, id: newProjectId, name: (src.name || '未命名项目') + nameSuffix,
    extra: JSON.stringify(extra), created_at: t, updated_at: t,
  };
  const idMap = new Map([[sourceProjectId, newProjectId]]);
  const primaryKeys = {
    dm_episodes: 'id', dm_scenes: 'id', dm_assets: 'id', dm_shots: 'id',
    dm_shot_prompt: 'shot_id', dm_shot_setup: 'shot_id', dm_shot_prompt_history: 'id',
    dm_shot_setup_history: 'id', dm_project_cover_history: 'id',
  };
  const parentLink = {
    project_id: 'project', episode_id: 'episode', asset_id: 'asset', shot_id: 'shot',
    scene_asset_id: 'asset', start_image: 'none', end_image: 'none',
  };
  const collectIds = (table, pk, col) => all(`SELECT ${col} FROM ${table} WHERE ${col} IS NOT NULL AND ${col} != ''`, [table])
    .map(r => r[col]);

  // Build ID maps for every entity table belonging to this project
  for (const [table, pk] of Object.entries(primaryKeys)) {
    const cols = tableCols(table);
    let rows = [];
    if (cols.includes('project_id')) rows = all(`SELECT ${pk} FROM ${table} WHERE project_id=?`, [sourceProjectId]);
    else if (cols.includes('episode_id')) rows = all(`SELECT ${pk} FROM ${table} WHERE episode_id IN (SELECT id FROM dm_episodes WHERE project_id=?)`, [sourceProjectId]);
    else if (cols.includes('asset_id')) rows = all(`SELECT ${pk} FROM ${table} WHERE asset_id IN (SELECT id FROM dm_assets WHERE project_id=?)`, [sourceProjectId]);
    else if (cols.includes('shot_id')) rows = all(`SELECT ${pk} FROM ${table} WHERE shot_id IN (SELECT id FROM dm_shots WHERE episode_id IN (SELECT id FROM dm_episodes WHERE project_id=?))`, [sourceProjectId]);
    for (const r of rows) if (r[pk]) idMap.set(r[pk], uid(r[pk] === 'id' ? table.replace(/^dm_/, '').slice(0, 3) : 'ref'));
  }
  const remap = (col, val) => {
    if (val == null || val === '') return val;
    const kind = parentLink[col];
    if (kind === 'none') return val;
    return idMap.get(val) || val;
  };

  for (const table of TABLES) {
    if (table === 'dm_projects') continue;
    const cols = tableCols(table);
    let rows = [];
    if (cols.includes('project_id')) rows = all(`SELECT * FROM ${table} WHERE project_id=?`, [sourceProjectId]);
    else if (cols.includes('episode_id')) rows = all(`SELECT * FROM ${table} WHERE episode_id IN (SELECT id FROM dm_episodes WHERE project_id=?)`, [sourceProjectId]);
    else if (cols.includes('asset_id')) rows = all(`SELECT * FROM ${table} WHERE asset_id IN (SELECT id FROM dm_assets WHERE project_id=?)`, [sourceProjectId]);
    else if (cols.includes('shot_id')) rows = all(`SELECT * FROM ${table} WHERE shot_id IN (SELECT id FROM dm_shots WHERE episode_id IN (SELECT id FROM dm_episodes WHERE project_id=?))`, [sourceProjectId]);
    if (!rows.length) continue;
    const pk = primaryKeys[table];
    for (const row of rows) {
      const copy = {};
      for (const c of cols) {
        let v = c === pk ? (idMap.get(row[c]) || uid('row')) : remap(c, row[c]);
        if (c === 'created_at' || c === 'updated_at') v = t;
        copy[c] = v;
      }
      // Repair character_ids/prop_ids arrays that hold asset IDs
      if (table === 'dm_shots') {
        for (const arrCol of ['character_ids', 'prop_ids']) {
          const arr = parseJson(copy[arrCol], []);
          if (Array.isArray(arr)) copy[arrCol] = JSON.stringify(arr.map(x => idMap.get(x) || x));
        }
      }
      try { insertRow(table, copy); } catch { /* skip incompatible legacy row */ }
    }
  }
  insertRow('dm_projects', projRow);
  return enrichProject(get('SELECT * FROM dm_projects WHERE id=?', [newProjectId]));
}

export function exportProjectPackage(projectId) {
  const src = get('SELECT * FROM dm_projects WHERE id=?', [projectId]);
  if (!src) return null;
  const data = { dm_projects: [src] };
  for (const table of TABLES) {
    if (table === 'dm_projects') continue;
    const cols = tableCols(table);
    let rows = [];
    if (cols.includes('project_id')) rows = all(`SELECT * FROM ${table} WHERE project_id=?`, [projectId]);
    else if (cols.includes('episode_id')) rows = all(`SELECT * FROM ${table} WHERE episode_id IN (SELECT id FROM dm_episodes WHERE project_id=?)`, [projectId]);
    else if (cols.includes('asset_id')) rows = all(`SELECT * FROM ${table} WHERE asset_id IN (SELECT id FROM dm_assets WHERE project_id=?)`, [projectId]);
    else if (cols.includes('shot_id')) rows = all(`SELECT * FROM ${table} WHERE shot_id IN (SELECT id FROM dm_shots WHERE episode_id IN (SELECT id FROM dm_episodes WHERE project_id=?))`, [projectId]);
    if (rows.length) data[table] = rows;
  }
  return {
    manifest: {
      format: 'dmproj-web', formatVersion: 1, schemaVersion: 1,
      projectId, projectName: src.name, exportedAt: now(),
    },
    data,
  };
}

export function importProjectPackage(pkg) {
  if (!pkg || !pkg.manifest || !pkg.data || !Array.isArray(pkg.data.dm_projects) || !pkg.data.dm_projects.length) {
    throw Object.assign(new Error('项目包格式无效：缺少 manifest 或 dm_projects'), { status: 400 });
  }
  const t = now();
  const idMap = new Map();
  const srcProject = pkg.data.dm_projects[0];
  const newProjectId = uid('prj');
  idMap.set(srcProject.id, newProjectId);
  const primaryKeys = {
    dm_episodes: 'id', dm_scenes: 'id', dm_assets: 'id', dm_shots: 'id',
    dm_shot_prompt: 'shot_id', dm_shot_setup: 'shot_id', dm_shot_prompt_history: 'id',
    dm_shot_setup_history: 'id', dm_project_cover_history: 'id',
  };
  for (const [table, rows] of Object.entries(pkg.data)) {
    if (table === 'dm_projects' || !TABLES.has(table) || !Array.isArray(rows)) continue;
    const pk = primaryKeys[table];
    for (const r of rows) if (pk && r[pk]) idMap.set(r[pk], uid('imp'));
  }
  const remap = (col, val) => (val == null || val === '' ? val : idMap.get(val) || val);
  const linkCols = new Set(['project_id', 'episode_id', 'asset_id', 'shot_id', 'scene_asset_id']);

  for (const [table, rows] of Object.entries(pkg.data)) {
    if (!TABLES.has(table) || !Array.isArray(rows)) continue;
    const cols = tableCols(table);
    for (const row of rows) {
      const copy = {};
      for (const c of cols) {
        const pk = primaryKeys[table];
        let v = c === pk ? (idMap.get(row[c]) || uid('imp')) : (linkCols.has(c) ? remap(c, row[c]) : row[c]);
        if (table === 'dm_projects' && c === 'id') v = newProjectId;
        if (table === 'dm_projects' && c === 'name') v = `${row[c] || '导入项目'}（导入）`;
        if (table === 'dm_projects' && c === 'extra') {
          const ex = parseJson(row[c]); delete ex.pinned; v = JSON.stringify(ex);
        }
        if (c === 'created_at' || c === 'updated_at') v = t;
        copy[c] = v;
      }
      if (table === 'dm_shots') {
        for (const arrCol of ['character_ids', 'prop_ids']) {
          const arr = parseJson(copy[arrCol], []);
          if (Array.isArray(arr)) copy[arrCol] = JSON.stringify(arr.map(x => idMap.get(x) || x));
        }
      }
      try { insertRow(table, copy); } catch { /* skip incompatible column */ }
    }
  }
  return enrichProject(get('SELECT * FROM dm_projects WHERE id=?', [newProjectId]));
}

export function reconcileEpisodeCount(projectId, count) {
  const n = Math.max(1, Math.min(200, Number(count) || 1));
  const rows = all('SELECT * FROM dm_episodes WHERE project_id=? ORDER BY number', [projectId]);
  const t = now();
  for (let i = rows.length; i < n; i++) {
    insertRow('dm_episodes', {
      id: uid('ep'), project_id: projectId, number: i + 1,
      title: `第 ${i + 1} 集`, logline: '', synopsis: '', script_confirmed: 0,
      created_at: t, updated_at: t, script_source: '',
    });
  }
  for (let i = n; i < rows.length; i++) {
    const ep = rows[i];
    // 有场次/镜头/剧本内容的分集禁止静默删除，避免调整集数时丢失创作数据。
    const hasContent = (get('SELECT COUNT(*) c FROM dm_scenes WHERE episode_id=?', [ep.id])?.c || 0)
      + (get('SELECT COUNT(*) c FROM dm_shots WHERE episode_id=?', [ep.id])?.c || 0)
      + String(ep.script_source || '').trim().length
      + Number(ep.script_confirmed || 0);
    if (hasContent) continue;
    run('DELETE FROM dm_episodes WHERE id=?', [ep.id]);
  }
  const remaining = all('SELECT COUNT(*) c FROM dm_episodes WHERE project_id=?', [projectId])[0]?.c || 0;
  run('UPDATE dm_projects SET episode_mode=?, updated_at=? WHERE id=?', [remaining > 1 ? 'multi' : 'single', t, projectId]);
  return all('SELECT * FROM dm_episodes WHERE project_id=? ORDER BY number', [projectId]);
}

export function deleteEpisodeCascade(id) {
  const ep = get('SELECT * FROM dm_episodes WHERE id=?', [id]);
  if (!ep) return null;
  run('DELETE FROM dm_shots WHERE episode_id=?', [id]);
  run('DELETE FROM dm_scenes WHERE episode_id=?', [id]);
  run('DELETE FROM dm_episodes WHERE id=?', [id]);
  reconcileEpisodeCount(ep.project_id, Math.max(1, all('SELECT COUNT(*) c FROM dm_episodes WHERE project_id=?', [ep.project_id])[0].c));
  return { deleted: id };
}

export function deleteSceneCascade(id) {
  run('DELETE FROM dm_shots WHERE scene_id=?', [id]);
  run('DELETE FROM dm_scenes WHERE id=?', [id]);
  return { deleted: id };
}

export function deleteShotCascade(id) {
  for (const t of ['dm_shot_prompt', 'dm_shot_setup', 'dm_shot_prompt_history', 'dm_shot_setup_history']) {
    const col = t.includes('prompt') && t === 'dm_shot_prompt' ? 'shot_id' : t.endsWith('_history') ? 'shot_id' : 'shot_id';
    if (columnsOf(t).includes(col)) run(`DELETE FROM ${t} WHERE ${col}=?`, [id]);
  }
  run('DELETE FROM dm_shots WHERE id=?', [id]);
  return { deleted: id };
}

/** 确认分集剧本为正式稿，并从场次标题/动作行补充场景与道具资产（对齐原版剧本确认行为）。 */
export function confirmScript(projectId) {
  if (!get('SELECT id FROM dm_projects WHERE id=?', [projectId])) return null;
  const t = now();
  const eps = all('SELECT * FROM dm_episodes WHERE project_id=? ORDER BY number', [projectId]);
  const scenes = all(`SELECT s.* FROM dm_scenes s JOIN dm_episodes e ON e.id=s.episode_id WHERE e.project_id=? ORDER BY e.number, s.number`, [projectId]);
  for (const ep of eps) {
    if (scenes.some(s => s.episode_id === ep.id) || String(ep.script_source || '').trim()) {
      run('UPDATE dm_episodes SET script_confirmed=1, updated_at=? WHERE id=?', [t, ep.id]);
    }
  }
  const existing = new Set(all('SELECT type, name FROM dm_assets WHERE project_id=?', [projectId]).map(a => `${a.type}|${a.name}`));
  let scenesAdded = 0, propsAdded = 0;
  const upsertAssetByName = (type, name, description) => {
    const clean = String(name || '').trim().slice(0, 80);
    if (!clean || existing.has(`${type}|${clean}`)) return;
    existing.add(`${type}|${clean}`);
    run(`INSERT INTO dm_assets (id,project_id,type,name,description,image_prompt,image_path,locked,extra,created_at,updated_at,image_rev)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [uid('ast'), projectId, type, clean, description || '', '', '', 0, '{}', t, t, 0]);
    if (type === 'scene') scenesAdded++; else propsAdded++;
  };
  for (const sc of scenes) {
    const heading = String(sc.heading || '');
    const place = heading.split(/[·・、,，\s]/)[0].trim();
    if (place && place !== '场' && !/^\d+$/.test(place)) upsertAssetByName('scene', place, heading);
    const lines = parseJson(sc.dialogues, []);
    for (const l of (Array.isArray(lines) ? lines : [])) {
      const text = String(l?.text || '');
      for (const m of text.matchAll(/道具[：:]\s*([^。；;\n]+)/g)) {
        for (const part of m[1].split(/[、,，]/)) upsertAssetByName('prop', part);
      }
    }
  }
  return { ...enrichProject(get('SELECT * FROM dm_projects WHERE id=?', [projectId])), scenesAdded, propsAdded };
}
export function ensureWorkspaceDirs(workspaceDir) {
  if (!workspaceDir) return;
  for (const folder of ['generated', 'assets', 'covers', 'audio', 'video', 'storyboard', 'exports']) {
    fs.mkdirSync(path.join(workspaceDir, 'media', folder), { recursive: true });
  }
}
