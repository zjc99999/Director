import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { all, get, run, now, uid, updateRow, insertRow, parseJson, safeMediaPath, resolveMediaRoot } from './db.js';
import { loadStudio, createTask } from './actions.js';
import { saveAsset } from './asset-manager.js';
import { generateStoryboard, generateAssetCard, comfyGenerateImage, comfyGenerateAudio, comfyGenerateVideo, h3GenerateVideo, telaGenerateVideo, ffmpegAssemble, mixAudioIntoVideo, probeMediaCapabilities, extractVideoFrame, frameAsDataUrl, isH3ComfyWorkflow } from './media.js';
import { resolveActive, getPlatformSettings, listAudioChoices, resolveAudioChoiceId, getVoiceUsage } from './platform-settings.js';
import { ensureBoundaryKeyframe, resolveShotKeyframeTargets, evaluateShotContinuity, normalizeThreshold, normalizeRetries } from './keyframes.js';
import * as continuity from './continuity.js';
import * as h3Prompt from './h3-prompt.js';

const pending = [];
const cancelled = new Set();
let active = false;

/** Reset interrupted tasks on startup so the queue never appears permanently stuck. */
export function recoverTasks() {
  run(`UPDATE dm_tasks SET status='failed', error='服务重启中断', finished_at=? WHERE status='running'`, [now()]);
}

export function queueStats() {
  const rows = all('SELECT status, COUNT(*) AS n FROM dm_tasks GROUP BY status');
  return Object.fromEntries(rows.map(r => [r.status, r.n]));
}

function setTask(id, fields) { return updateRow('dm_tasks', id, fields); }
function isCancelled(id) { return cancelled.has(id); }
function relUnderMedia(abs, projectId = '') {
  if (!abs) return '';
  const root = path.resolve(resolveMediaRoot(projectId), 'media');
  const rel = path.relative(root, path.resolve(abs)).replace(/\\/g, '/');
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : '';
}

/** Exact spoken line for a shot, from dialogue or from the H3 overall_soundscape section. */
export function extractSpokenText(shot, prompt) {
  const stripSpeaker = (s) => {
    let t = String(s || '').trim().replace(/^(?:旁白|对白)[：:]\s*/, '');
    const sp = t.match(/^[^：:。！？\n]{1,24}[：:]\s*(.+)$/);
    if (sp) t = sp[1].trim();
    return t.split(/(?:音色|声场|禁止|空间感|语速|【)/)[0]
      .replace(/(?:[…]+|\.{2,})$/g, '')
      .replace(/^[「『"“'‘]+|[」』"”'’]+$/g, '')
      .replace(/(?:[…]+|\.{2,})$/g, '')
      .trim();
  };
  const raw = String(shot.dialogue || '').trim();
  // 「（无对白）音效…」「字幕（…）：…」不是角色念白，不送进 TTS
  if (raw) return /^(?:（无对白）|\(无对白\)|字幕)/.test(raw) ? '' : stripSpeaker(raw);
  const m = String(prompt || '').match(/(?:对白|台词)(?:（[^）]*）|\([^)]*\))?[：:]\s*([^【\n]+)/);
  return m ? stripSpeaker(m[1]) : '';
}

/** Resolve a media-relative path returned by ComfyUI against the project's media root. */
export function resolveMediaFilePath(rel, projectId = '') {
  const clean = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/^media\//, '');
  if (!clean) return '';
  const root = path.resolve(resolveMediaRoot(projectId), 'media');
  const abs = path.resolve(root, clean);
  if (abs.startsWith(root + path.sep) && fs.existsSync(abs) && fs.statSync(abs).isFile()) return abs;
  return safeMediaPath('media/' + clean, projectId) || safeMediaPath(clean, projectId) || '';
}

/** Choose the audio workflow for a shot's dialogue from the visual voice-usage settings. */
export function pickDialogueChoiceId({ refAudio = '', refText = '', voiceUsage = {}, choices = [] } = {}) {
  const clone = choices.find(c => c.isVoiceClone);
  const design = choices.find(c => !c.isVoiceClone);
  const byId = id => choices.find(c => c.id === id)?.id || '';
  if (voiceUsage.dialogueMode === 'design') return byId(voiceUsage.designChoiceId) || design?.id || '';
  if (voiceUsage.dialogueMode === 'clone') {
    return byId(voiceUsage.cloneChoiceId) || (refAudio && refText && clone ? clone.id : '')
      || byId(voiceUsage.designChoiceId) || design?.id || '';
  }
  return '';
}

/** Synthesize the exact shot dialogue with the bound character's voice notes or cloned voice; cached on disk. */
async function synthesizeDialogueAudio(shot, spokenText, voiceNotes, projectId, onProgress, voiceOpts = {}) {
  const text = String(spokenText || '').trim().slice(0, 600);
  const usage = getVoiceUsage();
  const choices = listAudioChoices().choices;
  if (!text || !choices.length || usage.dialogueMode === 'off') return '';
  const refAudio = String(voiceOpts.refAudio || '').trim();
  const refText = String(voiceOpts.refText || '').trim();
  const choiceId = String(voiceOpts.choiceId || '').trim()
    || pickDialogueChoiceId({ refAudio, refText, voiceUsage: usage, choices })
    || resolveAudioChoiceId({ refAudio, refText });
  const isClone = !!choices.find(c => c.id === choiceId)?.isVoiceClone;
  const useRef = isClone && refAudio && refText;
  const key = crypto.createHash('sha1').update(`v2\n${text}\n${voiceNotes || ''}\n${useRef ? refAudio : ''}\n${useRef ? refText : ''}\n${choiceId}`).digest('hex');
  const dir = path.join(resolveMediaRoot(projectId), 'media', 'generated');
  const cached = ['wav', 'flac', 'mp3', 'm4a', 'ogg']
    .map(ext => path.join(dir, `dialogue_${key}.${ext}`)).find(f => fs.existsSync(f));
  if (cached) return cached;
  try {
    onProgress?.(useRef ? '正在用角色克隆音色合成镜头对白（Qwen3-TTS）…' : '正在用角色音色合成镜头对白（Qwen3-TTS）…');
    const gen = await comfyGenerateAudio(text, {
      instruct: voiceNotes || '', projectId,
      refAudio: useRef ? refAudio : '', refText: useRef ? refText : '',
      choiceId: choiceId || undefined,
    });
    const src = gen.abs && fs.existsSync(gen.abs) ? gen.abs : resolveMediaFilePath(gen.path, projectId);
    if (!src || !fs.existsSync(src)) return '';
    const ext = path.extname(src) || '.wav';
    const dst = path.join(dir, `dialogue_${key}${ext}`);
    fs.copyFileSync(src, dst);
    return dst;
  } catch (e) {
    onProgress?.(`对白 TTS 暂不可用（${String(e.message || e).slice(0, 120)}），改用视频模型生成音频`);
    return '';
  }
}

/** Enqueue a media/production task; handler runs asynchronously in order. */
export function enqueueTask(input = {}) {
  const kind = String(input.kind || 'storyboard');
  const labels = {
    storyboard: '生成离线分镜与播放器',
    asset_image: '生成资产参考图',
    asset_audio: '生成资产音频/角色音色',
    shot_video: '生成镜头视频',
    episode_export: '合成成片导出',
    keyframe_generate: '生成边界关键帧',
  };
  let projectId = input.project_id || '';
  if (!projectId && input.episode_id) {
    projectId = get('SELECT project_id FROM dm_episodes WHERE id=?', [input.episode_id])?.project_id || '';
  }
  if (!projectId && input.shot_id) {
    projectId = get('SELECT e.project_id FROM dm_shots s JOIN dm_episodes e ON e.id=s.episode_id WHERE s.id=?', [input.shot_id])?.project_id || '';
  }
  const task = createTask({
    kind,
    action: `media.${kind}`,
    action_name: labels[kind] || kind,
    project_id: projectId,
    episode_id: input.episode_id || '',
    asset_id: input.asset_id || '',
    shot_id: input.shot_id || '',
    params: input.params || {},
    detail: `排队中${pending.length ? `（前面还有 ${pending.length} 个任务）` : ''}`,
  });
  cancelled.delete(task.id);
  pending.push(task.id);
  void drain();
  return task;
}

export function cancelTask(id) {
  const row = get('SELECT * FROM dm_tasks WHERE id=?', [id]);
  if (!row) return null;
  cancelled.add(id);
  if (row.status === 'queued') setTask(id, { status: 'cancelled', detail: '已取消', finished_at: now() });
  return get('SELECT * FROM dm_tasks WHERE id=?', [id]);
}

async function drain() {
  if (active) return;
  active = true;
  try {
    while (pending.length) {
      const id = pending.shift();
      if (isCancelled(id)) continue;
      const task = get('SELECT * FROM dm_tasks WHERE id=?', [id]);
      if (!task || task.status !== 'queued') continue;
      setTask(id, { status: 'running', detail: '执行中…', finished_at: 0 });
      try {
        const params = parseJson(task.params_json, {});
        const result = await execute(task, params);
        if (isCancelled(id)) setTask(id, { status: 'cancelled', detail: '已取消', finished_at: now() });
        else setTask(id, { status: 'completed', detail: result.detail || '完成', finished_at: now() });
      } catch (e) {
        setTask(id, {
          status: isCancelled(id) ? 'cancelled' : 'failed',
          error: String(e.message || e).slice(-800),
          detail: isCancelled(id) ? '已取消' : '执行失败',
          finished_at: now(),
        });
      } finally { cancelled.delete(id); }
    }
  } finally { active = false; }
}

async function execute(task, params) {
  let studio = loadStudio(task.project_id || undefined);
  if (!studio || !studio.project) throw new Error('项目不存在');
  const check = () => { if (isCancelled(task.id)) throw new Error('任务已取消'); };

  switch (task.kind) {
    case 'storyboard': {
      if (!studio.shots.length) throw new Error('项目尚无分镜，请先生成分镜');
      const out = generateStoryboard(studio, { projectId: studio.project.id });
      return { detail: `已生成 ${out.files.length} 张分镜 SVG + 离线时间轴播放器（${out.player}）`, output: out };
    }
    case 'asset_image': {
      const asset = (studio.assets || []).find(a => a.id === task.asset_id);
      if (!asset) throw new Error('资产不存在');
      if (asset.locked && !params.force) throw new Error('资产已锁定，请先解锁再重新生成');
      const prompt = params.prompt || asset.image_prompt || asset.description || `${asset.type} ${asset.name}`;
      let imagePath, backend, warning = '';
      try {
        const cap = await probeMediaCapabilities();
        if (!cap.comfyui.online) throw new Error('ComfyUI 离线');
        const generated = await comfyGenerateImage(prompt, { projectId: studio.project.id, isCancelled: check });
        imagePath = generated.path; backend = 'comfyui';
      } catch (e) {
        imagePath = generateAssetCard(asset); backend = 'offline-svg';
        warning = String(e.message || e).slice(0, 300);
      }
      // 统一走 saveAsset，保证 image_rev / dm_asset_image_history / 历史版本回滚与原版一致
      saveAsset({ id: asset.id, project_id: asset.project_id, image_path: imagePath, image_prompt: params.prompt || asset.image_prompt, providerName: backend });
      return {
        detail: `已生成资产参考图（${backend}）：${imagePath}${warning ? ' · 降级原因：' + warning : ''}`,
        output: { path: imagePath, backend, warning },
      };
    }
    case 'asset_audio': {
      const asset = (studio.assets || []).find(a => a.id === task.asset_id);
      if (!asset) throw new Error('资产不存在');
      const extra = { ...(asset.extra || {}), ...(asset.attrs || {}) };
      // 对齐原版 AudioGenDialog：text = 朗读文本/正向提示词；instruct = 音色设计说明
      const text = String(params.text || params.voicePrompt || extra.voicePrompt || extra.voiceNotes || asset.description || asset.name || '').trim();
      const instruct = String(params.instruct ?? params.workflowValues?.instruct ?? extra.voiceNotes ?? extra.voicePrompt ?? '').trim();
      const refAudio = String(params.refAudio || extra.ref_audio || '').trim();
      const refText = String(params.refText || extra.ref_text || '').trim();
      const generated = await comfyGenerateAudio(text, {
        instruct, workflowValues: params.workflowValues,
        choiceId: String(params.audioProviderId || '').trim()
          || listAudioChoices().choices.find(c => c.id === getVoiceUsage().designChoiceId)?.id
          || (refAudio && refText ? resolveAudioChoiceId({ refAudio, refText }) : ''),
        negativePrompt: params.negativePrompt, seed: params.seed, projectId: studio.project.id, isCancelled: check,
        refAudio, refText,
      });
      const path = generated.path;
      const ownerId = params.characterId || (asset.type === 'character' ? asset.id : '');
      const voiceName = String(params.name || '').trim() || (ownerId && asset.type === 'character' ? `${asset.name}的音色` : asset.name);
      const common = { voicePath: path, voicePrompt: text, voiceNotes: instruct };
      if (refAudio) common.ref_audio = refAudio;
      if (refText) common.ref_text = refText;
      if (asset.type === 'character') {
        saveAsset({ id: asset.id, project_id: asset.project_id,
          attrs: { ...common, voiceName }, extra: { ...(asset.extra || {}), ...common, voiceName },
          providerName: 'comfyui-audio' });
      } else {
        saveAsset({ id: asset.id, project_id: asset.project_id, image_path: path, image_prompt: text,
          attrs: { ...common }, extra: { ...(asset.extra || {}), ...common },
          providerName: 'comfyui-audio' });
      }
      // 对齐原版「已生成音色，并放入音频页」+ bindCharacterVoiceFromAudio：音频库同步一条 type=audio 资产
      const rows = all('SELECT * FROM dm_assets WHERE project_id=? AND type=?', [asset.project_id, 'audio']);
      let voice = ownerId ? rows.find(r => parseJson(r.extra)?.voiceOf === ownerId) : null;
      if (!voice) voice = rows.find(r => r.name === voiceName) || null;
      const voiceId = voice?.id || uid('ast');
      const voiceExtra = { ...(voice ? parseJson(voice.extra) : {}), ...common, voiceOf: ownerId || '', voiceProvider: 'comfyui-audio' };
      saveAsset({ id: voiceId, project_id: asset.project_id,
        type: 'audio', name: voiceName, image_path: path, image_prompt: text,
        attrs: voiceExtra, extra: voiceExtra, providerName: 'comfyui-audio' });
      if (ownerId) {
        // 解除该角色此前绑定的旧音频（原版 applyVoiceResult 的 voiceOf 清理逻辑）
        for (const r of rows) {
          if (r.id !== voiceId) {
            const e = parseJson(r.extra);
            if (e?.voiceOf === ownerId) saveAsset({ id: r.id, extra: { ...e, voiceOf: '' } });
          }
        }
      }
      return { detail: `已生成音频/音色：${generated.path}`, output: { path: generated.path, prompt_id: generated.prompt_id, assetId: voiceId } };
    }
    case 'shot_video': {
      const shot = (studio.shots || []).find(s => s.id === task.shot_id);
      if (!shot) throw new Error('镜头不存在');
      const promptObj = typeof shot.prompt === 'object' && shot.prompt ? shot.prompt : null;
      let h3Prompt = '';
      try { h3Prompt = String((promptObj?.h3?.prompt) || JSON.parse(promptObj?.h3 || '{}').prompt || JSON.parse(shot.prompt_detail?.h3 || '{}').prompt || ''); } catch {}
      const prompt = params.prompt || h3Prompt || promptObj?.prompt || shot.prompt_detail?.prompt
        || (typeof shot.prompt === 'string' ? shot.prompt : '') || shot.visual || '';
      // 按分镜绑定的角色/场景/道具资产收集参考图与音色，确保剧情连贯、人物场景一致且有声
      const assetById = new Map((studio.assets || []).map(a => [a.id, a]));
      const refAssets = [];
      const seenRef = new Set();
      for (const id of [shot.scene_asset_id, ...(shot.character_ids || []), ...(shot.prop_ids || [])]) {
        const a = assetById.get(id);
        if (!a?.image_path || seenRef.has(a.id)) continue;
        seenRef.add(a.id);
        refAssets.push(a);
      }
      const projectId = studio.project?.id || '';
      const absOf = (p) => {
        if (!p) return '';
        const raw = String(p).trim().replace(/^\/?api\/media\//, '');
        if (!raw || /^https?:\/\//i.test(raw)) return '';
        const stripped = raw.replace(/^\/?media\//, '');
        return safeMediaPath(raw, projectId) || safeMediaPath('media/' + stripped, projectId)
          || (path.isAbsolute(raw) && fs.existsSync(raw) ? raw : '') || '';
      };
      const refImages = refAssets.map(a => absOf(a.image_path)).filter(Boolean);
      for (const extra of [shot.start_image, shot.end_image]) {
        const abs = absOf(extra);
        if (abs && !refImages.includes(abs)) refImages.push(abs);
      }
      const setup = { ...(shot.setup || {}), soundscape: shot.setup?.soundscape || shot.soundscape, voiceNames: shot.setup?.voiceNames || shot.voiceNames || shot.voice_names };
      const extra = parseJson(shot.extra, {});
      let audioFile = '';
      for (const aid of (extra.audio_ids || [])) {
        const a = assetById.get(aid);
        const abs = absOf(a?.image_path || a?.extra?.voicePath || '');
        if (abs) { audioFile = abs; break; }
      }
      const refManifest = refAssets.length
        ? '参考图身份锁定：' + refAssets.map((a, i) => `<Picture ${i + 1}> = ${a.type === 'character' ? '角色' : a.type === 'scene' ? '场景' : '道具'}「${a.name}」${a.extra?.identityLock || a.description ? '，' + String(a.extra?.identityLock || a.description).slice(0, 120) : ''}`).join('；') + '。'
        : '';
      // H3 的 <Picture N> 专供首/尾帧（fl2va 下 Picture 1/2 被首/末帧占用），
      // 资产身份改用纯文字 <Subject N> 描述，避免与 H3 参考图编号冲突。
      const subjectManifest = refAssets.length
        ? '主体身份锁定（仅文字描述）：' + refAssets.map((a, i) => `<Subject ${i + 1}> = ${a.type === 'character' ? '角色' : a.type === 'scene' ? '场景' : '道具'}「${a.name}」${a.extra?.identityLock || a.description ? '，' + String(a.extra?.identityLock || a.description).slice(0, 120) : ''}`).join('；') + '。'
        : '';
      const soundscapeLine = [setup.soundscape ? `声景：${setup.soundscape}` : '', shot.dialogue ? `对白：${shot.dialogue}` : ''].filter(Boolean).join('\n');

      // —— 镜头衔接（P2）：连续镜头边界优先共享预生成的“边界关键帧”；
      // 生成失败时自动回退到 P0 的上一镜尾帧 / 手动首帧逻辑，不阻塞出片。 ——
      const wantsLink = Boolean(shot.setup?.linkPrev ?? extra.linkPrev ?? setup.linkPrev);
      const episodeShots = (studio.shots || []).filter(s => s.episode_id === shot.episode_id)
        .sort((a, b) => Number(a.number) - Number(b.number));
      const shotIndex = episodeShots.findIndex(s => s.id === shot.id);
      const prevShot = wantsLink && shotIndex > 0 ? episodeShots[shotIndex - 1] : null;
      const nextShot = shotIndex >= 0 ? episodeShots[shotIndex + 1] || null : null;
      const nextWantsLink = Boolean(nextShot && (nextShot.setup?.linkPrev ?? parseJson(nextShot.extra, {}).linkPrev));
      const keyframeWarnings = [];
      if ((wantsLink && prevShot) || (nextShot && nextWantsLink)) {
        setTask(task.id, { detail: `正在准备镜头 ${shot.number} 的连续边界关键帧…` });
      }
      try {
        if (wantsLink && prevShot) {
          // 本镜是入镜方：提前生成/复用上一镜 → 本镜的共享边界关键帧。
          const kf = await ensureBoundaryKeyframe(studio, prevShot.id, shot.id, { projectId, isCancelled: check });
          if (!kf.ok) keyframeWarnings.push(`入镜边界关键帧：${kf.error || '不可用'}`);
        }
        check();
        if (nextShot && nextWantsLink) {
          // 本镜也是出镜方：为 本镜 → 下一镜 预生成边界关键帧，作为本镜尾帧目标。
          const kf = await ensureBoundaryKeyframe(studio, shot.id, nextShot.id, { projectId, isCancelled: check });
          if (!kf.ok) keyframeWarnings.push(`出镜边界关键帧：${kf.error || '不可用'}`);
        }
        check();
      } catch (e) {
        if (isCancelled(task.id) || String(e?.message || e) === '任务已取消') throw e;
        keyframeWarnings.push(`边界关键帧准备异常：${String(e?.message || e).slice(0, 160)}`);
      }
      if (((wantsLink && prevShot) || (nextShot && nextWantsLink)) && !isCancelled(task.id)) {
        studio = loadStudio(task.project_id) || studio;
      }
      const savedTargets = resolveShotKeyframeTargets(studio, shot.id, projectId);
      const plannedFirstAbs = savedTargets.head ? absOf(savedTargets.head.keyframe) : '';
      const plannedLastAbs = savedTargets.tail ? absOf(savedTargets.tail.keyframe) : '';
      const manualFirstRef = params.firstFrame || shot.start_image || '';
      const manualFirstAbs = absOf(manualFirstRef);
      let linkedFirstAbs = '';
      let linkInfo = { enabled: wantsLink, status: 'off' };
      if (wantsLink) {
        if (!prevShot) linkInfo = { enabled: true, status: 'fallback_manual', reason: 'no_previous_shot' };
        else if (plannedFirstAbs) {
          // P2：优先用预生成的共享边界关键帧作为本镜首帧，不依赖上一镜成片是否已生成。
          linkedFirstAbs = plannedFirstAbs;
          linkInfo = {
            enabled: true, status: 'linked', source: 'boundary_keyframe',
            prev_shot_id: prevShot.id, prev_shot_number: prevShot.number || '',
            frame_path: savedTargets.head.keyframe, boundary_id: savedTargets.head.boundary_id,
          };
          const latestNext = get('SELECT extra FROM dm_shots WHERE id=?', [shot.id]);
          const ne = parseJson(latestNext?.extra, {});
          run('UPDATE dm_shots SET extra=? WHERE id=?', [JSON.stringify({
            ...ne, head_frame: savedTargets.head.keyframe, head_frame_at: Date.now(), head_frame_source: 'boundary_keyframe',
          }), shot.id]);
        }
        else {
          // P0 回退：自动抽取上一镜成片的最后一帧作为本镜首帧。
          const prevExtra = parseJson(prevShot.extra, {});
          const prevVideoRef = prevExtra.video_path || prevExtra.videoGen?.slotPaths?.video || prevShot.video_path || '';
          const prevVideoAbs = absOf(prevVideoRef);
          if (prevVideoAbs) {
            try {
              const frame = await extractVideoFrame(prevVideoAbs, { which: 'last', projectId, shotId: prevShot.id });
              if (frame) {
                linkedFirstAbs = absOf(frame);
                linkInfo = {
                  enabled: true, status: 'linked', source: 'previous_tail_frame',
                  prev_shot_id: prevShot.id, prev_shot_number: prevShot.number || '', frame_path: frame,
                };
                const latestPrev = get('SELECT extra FROM dm_shots WHERE id=?', [prevShot.id]);
                const pe = parseJson(latestPrev?.extra, {});
                run('UPDATE dm_shots SET extra=? WHERE id=?', [JSON.stringify({
                  ...pe, tail_frame: frame, tail_frame_video: prevVideoRef, tail_frame_at: Date.now(),
                }), prevShot.id]);
              } else {
                linkInfo = { enabled: true, status: 'fallback_manual', reason: 'extract_failed', prev_shot_id: prevShot.id };
              }
            } catch (e) {
              linkInfo = { enabled: true, status: 'fallback_manual', reason: String(e.message || e).slice(0, 120), prev_shot_id: prevShot.id };
            }
          } else {
            linkInfo = { enabled: true, status: 'fallback_manual', reason: 'previous_video_missing', prev_shot_id: prevShot.id, prev_shot_number: prevShot.number || '' };
          }
          if (linkedFirstAbs) check();
        }
      }
      if (keyframeWarnings.length) linkInfo = { ...linkInfo, keyframe_warnings: keyframeWarnings };
      const firstFrameAbs = linkedFirstAbs || manualFirstAbs || '';
      const manualLastAbs = absOf(shot.end_image) || '';
      // 上一镜成片尾帧（chain 模式优先使用，避免两张独立关键帧构图冲突导致跳变）
      let prevTailAbs = '';
      const ensurePrevTailFrame = async () => {
        if (prevTailAbs || !prevShot) return prevTailAbs;
        const pe = parseJson(prevShot.extra, {});
        const prevVideoRef = pe.video_path || pe.videoGen?.slotPaths?.video || prevShot.video_path || '';
        const prevVideoAbs = absOf(prevVideoRef);
        if (!prevVideoAbs) return '';
        try {
          const frame = await extractVideoFrame(prevVideoAbs, { which: 'last', projectId, shotId: prevShot.id });
          if (frame) {
            prevTailAbs = absOf(frame);
            const latestPrev = get('SELECT extra FROM dm_shots WHERE id=?', [prevShot.id]);
            const pe2 = parseJson(latestPrev?.extra, {});
            run('UPDATE dm_shots SET extra=? WHERE id=?', [JSON.stringify({
              ...pe2, tail_frame: frame, tail_frame_video: prevVideoRef, tail_frame_at: Date.now(),
            }), prevShot.id]);
          }
        } catch { /* 抽取失败则回退边界关键帧 */ }
        return prevTailAbs;
      };
      /**
       * 按衔接模式解析本次尝试实际注入的首/尾帧与校验目标；
       * strict 双端锚定，chain 只锚定首帧（优先上一镜成片尾帧），free 不注入首尾帧。
       */
      const resolveAttemptFrames = async (mode) => {
        if (mode === 'free') {
          return { firstFrameAbs: manualFirstAbs, lastFrameAbs: manualLastAbs, targets: [], mode, source: 'free' };
        }
        if (mode === 'chain') {
          const tail = await ensurePrevTailFrame();
          const first = tail || linkedFirstAbs || manualFirstAbs;
          return {
            firstFrameAbs: first, lastFrameAbs: manualLastAbs, targets: [], mode,
            source: tail ? 'previous_tail_frame' : (linkedFirstAbs ? linkInfo.source : 'manual'),
          };
        }
        const targets = [];
        if (wantsLink && plannedFirstAbs && linkedFirstAbs === plannedFirstAbs && savedTargets.head) targets.push(savedTargets.head);
        if (plannedLastAbs && lastFrameAbsStrict() === plannedLastAbs && savedTargets.tail) targets.push(savedTargets.tail);
        return {
          firstFrameAbs: firstFrameAbs, lastFrameAbs: lastFrameAbsStrict(), targets, mode,
          source: linkInfo.source,
        };
      };
      const lastFrameAbsStrict = () => manualLastAbs || plannedLastAbs || '';
      const makeGenerationPrompt = (mode, frames) => {
        if (useH3Prompt) {
          const prevState = prevShot ? String(prevShot.setup?.hook || prevShot.setup?.continuity || prevShot.visual || '').slice(0, 120) : '';
          const nextState = nextShot ? String(nextShot.setup?.continuity || nextShot.setup?.hook || nextShot.visual || '').slice(0, 120) : '';
          return h3Prompt.composeH3Prompt({
            basePrompt: prompt,
            mode: h3Prompt.inferH3Mode({ frames, firstFrame: frames.firstFrameAbs, lastFrame: frames.lastFrameAbs }),
            durationSec: Number(params.seconds || shot.duration_sec || 5),
            lastShotNumber: Number(shot.number) || 1,
            prevBeat: prevState, nextBeat: nextState,
            soundscape: soundscapeLine, dialogue: shot.dialogue,
            firstAnchored: !!frames.firstFrameAbs, lastAnchored: !!frames.lastFrameAbs,
          });
        }
        const linkPrompt = continuity.buildContinuityPrompt({
          mode, prevShot, shot, nextShot,
          headSource: linkInfo.source === 'boundary_keyframe' ? '入镜边界关键帧' : '',
          tailSource: savedTargets.tail ? `出镜边界关键帧（镜 ${shot.number}→${nextShot?.number || '?'}）` : '',
        });
        return [linkPrompt, prompt].filter(Boolean).join('\n');
      };
      let active = resolveActive('video');
      // 尊重镜头自身的视频服务选择（原版 dm_shot_setup.videoGen.choiceId）
      const choiceId = String(params.choiceId || '');
      if (choiceId) {
        const sec = getPlatformSettings().sections?.video || {};
        if (choiceId.startsWith('comfywf:')) {
          const wf = (sec.workflows || []).find(w => w.id === choiceId.slice(8));
          if (wf) active = { provider: (sec.providers || []).find(p => p.id === wf.providerId) || active?.provider, workflow: wf, defaultId: choiceId };
        } else {
          const p = (sec.providers || []).find(x => x.id === choiceId);
          if (p) {
            const wf = p.kind === 'comfyui'
              ? ((sec.workflows || []).find(w => w.providerId === p.id) || (sec.workflows || [])[0] || null)
              : null;
            active = { provider: p, workflow: wf, defaultId: choiceId };
          }
        }
      }
      // 显式指定引擎时，回退到该类型的默认 provider（而非沿用另一种引擎的默认项）
      if ((params.engine === 'comfyui' && active?.provider?.kind !== 'comfyui')
          || (params.engine === 'tela' && active?.provider?.kind !== 'tela')) {
        const sec = getPlatformSettings().sections?.video || {};
        const p = (sec.providers || []).find(x => x.kind === params.engine);
        if (p) {
          const wf = p.kind === 'comfyui'
            ? ((sec.workflows || []).find(w => w.providerId === p.id) || (sec.workflows || [])[0] || null)
            : null;
          active = { provider: p, workflow: wf, defaultId: p.id };
        }
      }
      const duration = Number(params.seconds || shot.duration_sec || 5);
      const useTela = params.engine === 'tela' || (!params.engine && active?.provider?.kind === 'tela');
      const useComfy = params.engine === 'comfyui' || (!params.engine && (active?.provider?.kind === 'comfyui' || active?.workflow));
      const useH3Prompt = !useTela && (isH3ComfyWorkflow(active?.workflow) || (!useComfy && active?.provider?.kind === 'h3'));
      // 注意：角色音色样本（voicePrompt 试听句）不能直接作为 --audio 音轨，
      // 否则 Tela 会把试听句当成整段配乐，导致本镜对白缺失/不全。
      // 本镜对白改为用该角色音色合成 TTS，再与原视频环境声混音。
      const spokenText = extractSpokenText(shot, prompt);
      const voiceAsset = (studio.assets || []).find(a => a.type === 'audio'
        && ((setup.voiceNames || []).some(n => a.name.includes(String(n)))
          || (setup.refAudioIds || []).includes(a.id)));
      const voiceNotes = String(voiceAsset?.attrs?.voiceNotes || voiceAsset?.extra?.voiceNotes || '').trim();
      const voiceAttrs = { ...(voiceAsset?.attrs || {}), ...(voiceAsset?.extra || {}) };
      const refAudio = String(voiceAttrs.ref_audio || voiceAttrs.voicePath || voiceAsset?.image_path || '').trim();
      // 试听句里的（动作/气口提示）不是实际念出的字，克隆参考逐字稿要去掉，否则会被照读
      const refText = String(voiceAttrs.ref_text || voiceAttrs.voicePrompt || '')
        .replace(/[（(][^）)]*[）)]/g, '').trim();
      const voiceUsage = getVoiceUsage();
      let dialogueAudio = '';
      if (spokenText && (useTela || useComfy)) {
        dialogueAudio = await synthesizeDialogueAudio(shot, spokenText, voiceNotes, studio.project.id,
          msg => setTask(task.id, { detail: msg }),
          { refAudio: refAudio && voiceAsset ? refAudio : '', refText: refText && voiceAsset ? refText : '' });
        check();
      }
      // —— 通用平滑过渡闭环：按边界兼容性自动选模式，失败时降级重试并检测镜头内跳变。 ——
      const config = continuity.normalizeContinuityConfig({
        ...continuity.getProjectContinuityConfig(projectId),
        threshold: params.consistency_threshold,
        retries: params.max_retries,
      });
      const threshold = config.threshold;
      const maxAttempts = 1 + config.retries;
      // 无出镜边界时只校验入镜锚点自身；首镜无入镜边界但有出镜边界时，允许仅锚尾帧进入 strict。
      const compatibility = plannedFirstAbs
        ? await continuity.assessBoundaryCompatibility(plannedLastAbs || plannedFirstAbs, plannedFirstAbs, { threshold: config.strictCompatibility })
        : plannedLastAbs
          ? { compatibility: 1, compatible: true, reason: 'outgoing_boundary_only' }
          : { compatibility: null, compatible: false, reason: 'boundary_missing' };
      const initialDecision = continuity.decideSeamMode({
        config,
        explicitMode: params.seam_mode || setup.seam_mode || '',
        hasIncomingBoundary: !!plannedFirstAbs, hasOutgoingBoundary: !!plannedLastAbs,
        hasPrevVideo: Boolean(await ensurePrevTailFrame()), compatibility: compatibility.compatibility,
        durationSec: duration,
      });
      const modeForAttempt = (attempt) => {
        if (attempt <= 2 || !config.autoDowngrade) return initialDecision.mode;
        if (initialDecision.mode === 'strict') return attempt === 3 ? 'chain' : 'free';
        if (initialDecision.mode === 'chain') return 'free';
        return initialDecision.mode;
      };
      const baseSeed = Number(params.seed) || 0;
      const runToken = `${Date.now().toString(36)}${Math.floor(Math.random() * 46656).toString(36)}`;
      const attemptLog = [];
      let best = null;
      let attemptCount = 0;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        attemptCount = attempt;
        const attemptSeed = baseSeed ? baseSeed + attempt - 1 : undefined;
        try {
          const mode = modeForAttempt(attempt);
          const frames = await resolveAttemptFrames(mode);
          const generationPrompt = makeGenerationPrompt(mode, frames);
          const fullPrompt = useH3Prompt
            ? [subjectManifest, generationPrompt].filter(Boolean).join('\n')
            : [refManifest, generationPrompt, soundscapeLine].filter(Boolean).join('\n');
          // 有克隆对白并开启 H3 音频参考时，显式告诉视频模型沿用 @音频1 的音色，禁止另造对白。
          const audioRefPromptLine = dialogueAudio && useComfy && voiceUsage.h3AudioRef
            ? 'Audio 1 is the exact cloned voice reference for the spoken dialogue; match its timbre and speaking pace, and do not invent any extra or garbled speech.'
            : '';
          const fullPromptWithAudio = [fullPrompt, audioRefPromptLine].filter(Boolean).join('\n');
          // strict 首次保留完整尾帧 guide；重试时减半，降级模式完全关闭尾帧 guide。
          const guideFrames = mode === 'strict'
            ? Math.max(0, initialDecision.tailGuideFrames - (attempt >= 2 ? 17 : 0))
            : 0;
          const modeTag = `[${mode}${mode !== initialDecision.mode ? '·自动降级' : ''}]`;
          let result, call;
          if (useTela) {
            const provider = active?.provider || {};
            setTask(task.id, { detail: `Tela 引擎渲染镜头 ${shot.number} ${modeTag}（本地模型首次加载需数分钟）…${attempt > 1 ? ` [平滑重试 ${attempt}/${maxAttempts}]` : ''}` });
            result = await telaGenerateVideo(fullPrompt, {
              provider, duration, shotId: shot.id,
              size: params.size, frames: params.frames, projectId: studio.project.id, isCancelled: check,
              // 有对白 TTS 时保留 --audio generate 的环境声，渲染后再混入精确对白
              refImages, audioFile: dialogueAudio ? undefined : (audioFile || undefined),
              firstFrame: frames.firstFrameAbs || undefined, lastFrame: frames.lastFrameAbs || undefined,
              onProgress: msg => setTask(task.id, { detail: msg }),
            });
            call = {
              job_id: '', provider_id: provider.id || 'tela', provider_kind: 'tela',
              provider_name: 'Tela 引擎', model: result.checkpoint, remote_id: '',
              resolution: result.size, ratio: '16:9',
            };
          } else if (useComfy) {
            const provider = active?.provider || {};
            setTask(task.id, { detail: `ComfyUI 视频工作流「${active?.workflow?.name || provider.name || '默认'}」渲染镜头 ${shot.number} ${modeTag}…${attempt > 1 ? ` [平滑重试 ${attempt}/${maxAttempts}]` : ''}` });
            result = await comfyGenerateVideo(fullPromptWithAudio, {
              provider, active, workflowValues: params.workflowValues,
              firstFrame: frames.firstFrameAbs || undefined, lastFrame: frames.lastFrameAbs || undefined,
              duration, shotId: shot.id, seed: attemptSeed,
              h3TailGuideFrames: guideFrames,
              audioRef: dialogueAudio && voiceUsage.h3AudioRef ? dialogueAudio : undefined,
              projectId: studio.project.id, isCancelled: check,
              onProgress: msg => setTask(task.id, { detail: msg }),
            });
            call = {
              job_id: result.prompt_id, provider_id: provider.id || 'comfyui', provider_kind: 'comfyui',
              provider_name: provider.name || active?.workflow?.name || 'ComfyUI', model: active?.workflow?.name || '', remote_id: result.prompt_id,
              resolution: '工作流', ratio: '16:9',
            };
          } else {
            const cap = await probeMediaCapabilities();
            if (!cap.h3.configured) throw new Error(`H3 视频 Provider 未配置（当前平台默认视频服务：${active?.provider?.name || '未设置'}，类型 ${active?.provider?.kind || '-'}；如需 WebGUI 直出视频，可在设置→视频服务切换到本机 Tela，或填写 H3 Base URL 与 API Key）`);
            const remoteFirst = frames.firstFrameAbs ? frameAsDataUrl(frames.firstFrameAbs) : '';
            const remoteLast = frames.lastFrameAbs ? frameAsDataUrl(frames.lastFrameAbs) : '';
            result = await h3GenerateVideo(generationPrompt, {
              duration, firstFrame: remoteFirst || undefined, lastFrame: remoteLast || undefined,
              projectId: studio.project.id, isCancelled: check,
            });
            call = {
              job_id: result.task_id, provider_id: 'h3', provider_kind: 'h3',
              provider_name: 'MiniMax H3', model: '', remote_id: result.task_id,
              resolution: '1080P', ratio: '16:9',
            };
          }
          check(); // 渲染过程中若被取消，不要再把成片写入分镜与调用记录
          const videoAbs = absOf(result.path);
          if (dialogueAudio && videoAbs) {
            if (voiceUsage.bgMixMode !== 'off') {
              setTask(task.id, { detail: `正在混入镜头对白（${spokenText.slice(0, 24)}…）` });
              await mixAudioIntoVideo(videoAbs, dialogueAudio, {
                duration,
                replaceBg: voiceUsage.bgMixMode === 'replace',
                voiceVolume: voiceUsage.voiceVolume,
              });
            }
          }
          // 抽帧文件按“本次运行 + 尝试次数”隔离，避免新一次尝试覆盖旧成片正在引用的预览帧。
          let headTmp = '', tailTmp = '', preTailTmp = '';
          if (videoAbs) {
            const frameShotId = `${shot.id}__${runToken}_a${attempt}`;
            try { tailTmp = await extractVideoFrame(videoAbs, { which: 'last', projectId, shotId: frameShotId }); } catch {}
            if (frames.targets.some(t => t.role === 'tail')) {
              try { preTailTmp = await extractVideoFrame(videoAbs, { which: 'prelast', projectId, shotId: frameShotId }); } catch {}
            }
            try { headTmp = await extractVideoFrame(videoAbs, { which: 'first', projectId, shotId: frameShotId }); } catch {}
          }
          let boundary = { status: 'skipped', passed: true, score: null, threshold, targets: [], reason: mode === 'strict' ? 'no_boundary_keyframe' : `seam_mode_${mode}` };
          if (frames.targets.length) {
            boundary = await evaluateShotContinuity({
              projectId, headFrame: headTmp, tailFrame: tailTmp, preTailFrame: preTailTmp, targets: frames.targets, threshold,
            });
          }
          const smoothness = config.smoothnessCheck && videoAbs
            ? await continuity.analyzeShotSmoothness(videoAbs, { durationSec: duration })
            : null;
          const validation = continuity.combineContinuityCheck({
            boundary, smoothness, seamMode: mode, threshold,
            downgraded: mode !== initialDecision.mode,
          });
          const rank = (validation.status === 'pass' ? 1000 : 0)
            + Number(validation.score ?? 0) + Number(validation.smoothness_score ?? 0);
          attemptLog.push({
            attempt, mode, downgraded: mode !== initialDecision.mode, guideFrames,
            video_path: result.path, status: validation.status, score: validation.score,
            smoothness_score: validation.smoothness_score, reason: validation.reason,
          });
          const candidate = { attempt, result, call, headTmp, tailTmp, preTailTmp, validation, frames, mode, rank };
          if (!best || rank > best.rank) best = candidate;
          if (validation.status !== 'fail') break;
          if (attempt < maxAttempts) {
            const nextMode = modeForAttempt(attempt + 1);
            const modeHint = nextMode !== mode ? `，自动降级为 ${nextMode} 模式` : '';
            setTask(task.id, { detail: `第 ${attempt} 次生成平滑度/边界校验未达标（${validation.reason || '未达标'}，相似度 ${validation.score ?? '-'} / 平滑度 ${validation.smoothness_score ?? '-'}），自动重试（${attempt}/${maxAttempts - 1}）${modeHint}…` });
          }
        } catch (e) {
          if (isCancelled(task.id) || String(e?.message || e) === '任务已取消') throw e;
          attemptLog.push({ attempt, video_path: '', status: 'generation_error', error: String(e?.message || e).slice(0, 200) });
          if (best) break; // 重试请求失败时保留已经生成的最佳候选
          throw e;
        }
      }
      if (!best) throw new Error('镜头视频生成未产生可用结果');
      const chosen = best;
      const result = chosen.result;
      const call = chosen.call;
      const tailFrame = chosen.tailTmp;
      const headFrame = chosen.headTmp;
      const preTailFrame = chosen.preTailTmp;
      let finalCheck = { ...chosen.validation };
      if (finalCheck.status !== 'skipped') {
        finalCheck = {
          ...chosen.validation, attempts: attemptCount, max_attempts: maxAttempts,
          auto_retried: attemptCount > 1, attempt_log: attemptLog,
          compatibility: compatibility.compatibility,
          initial_mode: initialDecision.mode, initial_reason: initialDecision.reason,
          updated_at: Date.now(),
        };
      }
      const videoAbs = chosen.videoAbs ?? absOf(result.path);
      const callId = uid('vc');
      insertRow('dm_video_calls', {
        id: callId, project_id: studio.project.id, episode_id: shot.episode_id, shot_id: shot.id,
        shot_number: shot.number, job_id: call.job_id, provider_id: call.provider_id, provider_kind: call.provider_kind,
        provider_name: call.provider_name, model: call.model, mode: shot.mode || 't2v', seconds: duration,
        resolution: call.resolution, ratio: call.ratio, remote_id: call.remote_id, status: 'completed',
        file_refs: JSON.stringify([result.path]), video_path: result.path, video_url: '', dest_path: '',
        created_at: now(), submitted_at: now(), finished_at: now(),
      });
      const latestShot = get('SELECT extra FROM dm_shots WHERE id=?', [shot.id]);
      const nextExtra = { ...parseJson(latestShot?.extra, parseJson(shot.extra, {})), video_path: result.path };
      if (spokenText || dialogueAudio) {
        nextExtra.voiceAudio = {
          spokenText, dialogueAudio: dialogueAudio || '',
          mode: voiceUsage.dialogueMode, bgMixMode: voiceUsage.bgMixMode,
          h3AudioRef: Boolean(dialogueAudio && voiceUsage.h3AudioRef && result.audioRefInput?.applied),
          audioRefUploaded: result.audioRefInput?.uploaded || '',
          updated_at: now(),
        };
      }
      if (tailFrame) {
        nextExtra.tail_frame = tailFrame;
        nextExtra.tail_frame_video = result.path;
        nextExtra.tail_frame_at = Date.now();
      }
      if (preTailFrame) {
        nextExtra.pre_tail_frame = preTailFrame;
        nextExtra.pre_tail_frame_video = result.path;
        nextExtra.pre_tail_frame_at = Date.now();
      }
      if (headFrame) { nextExtra.head_frame = headFrame; nextExtra.head_frame_at = Date.now(); }
      nextExtra.continuity = {
        ...linkInfo, seam_mode: chosen.mode, head_source: chosen.frames.source, updated_at: Date.now(),
        first_frame_path: chosen.frames.firstFrameAbs ? relUnderMedia(chosen.frames.firstFrameAbs, projectId) : '',
        last_frame_path: chosen.frames.lastFrameAbs ? relUnderMedia(chosen.frames.lastFrameAbs, projectId) : '',
        ...(result.frameInput ? { frame_input: result.frameInput } : {}),
        ...(finalCheck.status !== 'skipped' ? {
          boundary_check: { status: finalCheck.status, score: finalCheck.score, threshold: finalCheck.threshold, attempts: finalCheck.attempts },
        } : {}),
      };
      if (finalCheck.status === 'skipped') delete nextExtra.continuity_check;
      else nextExtra.continuity_check = finalCheck;
      run(`UPDATE dm_shots SET extra=? WHERE id=?`, [JSON.stringify(nextExtra), shot.id]);
      const meta = call.provider_kind === 'tela' ? `（${result.size} · ${result.frames}帧 · ${result.seconds}s）` : '';
      const linkNote = linkInfo.status === 'linked'
        ? (linkInfo.source === 'boundary_keyframe'
          ? `，首帧接边界关键帧（镜 ${prevShot?.number}→本镜）`
          : `，首帧接第 ${prevShot?.number} 镜尾帧`)
        : (wantsLink ? `（衔接首帧回退手动首帧：${linkInfo.reason || 'unavailable'}）` : '');
      const frameWarn = result.frameInput
        && ((result.frameInput.firstRequested && !result.frameInput.firstApplied)
          || (result.frameInput.lastRequested && !result.frameInput.lastApplied))
        ? `；当前 ComfyUI 工作流未能注入首/尾帧${result.frameInput.skipped?.length ? `（${result.frameInput.skipped.join(', ')}）` : ''}，已按工作流默认生成` : '';
      const tailNote = tailFrame ? '，已抽取尾帧' : (videoAbs ? '，尾帧抽取失败' : '');
      const checkNotes = [];
      if (finalCheck.status === 'pass') {
        const sm = finalCheck.smoothness_score != null ? `，过程平滑度 ${finalCheck.smoothness_score}` : '';
        checkNotes.push(`${chosen.mode} 模式衔接校验通过（相似度 ${finalCheck.score ?? '—'} ≥ ${threshold}${sm}）`);
      }
      if (finalCheck.status === 'fail') checkNotes.push(`平滑/边界校验未达标（${finalCheck.reason || '未达标'}，相似度 ${finalCheck.score ?? '-'} / 平滑度 ${finalCheck.smoothness_score ?? '-'}，已尝试 ${attemptCount} 次），成片已保留待人工处理`);
      if (finalCheck.status === 'error') checkNotes.push(`连续性校验异常（${finalCheck.reason || 'compare_failed'}）`);
      if (finalCheck.downgraded) checkNotes.push(`已从 ${initialDecision.mode} 自动降级为 ${chosen.mode} 以避免首尾帧跳变`);
      if (keyframeWarnings.length) checkNotes.push(...keyframeWarnings);
      const continuityNote = checkNotes.length ? `；${checkNotes.join('；')}` : '';
      return {
        detail: `镜头 ${shot.number} 视频生成完成${meta}${linkNote}${tailNote}${frameWarn}${continuityNote}：${result.path}`,
        output: { ...result, continuity: nextExtra.continuity, tail_frame: tailFrame, head_frame: headFrame, continuity_check: finalCheck.status === 'skipped' ? null : finalCheck },
      };
    }
    case 'keyframe_generate': {
      const prevId = String(params.prev_shot_id || '');
      const nextId = String(params.next_shot_id || task.shot_id || '');
      if (!prevId || !nextId) throw new Error('缺少边界关键帧的 prev_shot_id / next_shot_id');
      setTask(task.id, { detail: '正在预生成连续镜头边界关键帧…' });
      const out = await ensureBoundaryKeyframe(studio, prevId, nextId, {
        projectId: studio.project.id, force: Boolean(params.force), isCancelled: check,
      });
      if (!out.ok) throw new Error(`边界关键帧生成失败：${out.error || 'unknown'}`);
      return {
        detail: `已${out.reused ? '复用' : '生成'}镜 ${out.prev_number} → 镜 ${out.next_number} 的边界关键帧：${out.path}`,
        output: out,
      };
    }
    case 'episode_export': {
      const cap = await probeMediaCapabilities();
      if (cap.ffmpeg.available) {
        const ids = Array.isArray(params.shot_ids) ? params.shot_ids.filter(Boolean) : [];
        const wanted = new Set(ids);
        const shots = ids.length
          ? (studio.shots || []).filter(s => wanted.has(s.id))
          : (params.episode_id ? (studio.shots || []).filter(s => s.episode_id === params.episode_id) : (studio.shots || []));
        const scoped = { ...studio, shots };
        const out = await ffmpegAssemble(scoped, {
          name: params.name, projectId: studio.project.id, taskId: task.id,
          useTransitions: params.use_transitions !== false,
          transitionDuration: params.transition_duration,
          autoTransition: params.auto_transitions !== false && continuity.getProjectContinuityConfig(studio.project.id).autoTransition,
          isCancelled: () => isCancelled(task.id),
        });
        const autoNote = out.auto_transitions?.length ? `，自动补 ${out.auto_transitions.length} 处短淡化以平滑接缝` : '';
        return { detail: `ffmpeg 已合成 MP4${autoNote}：${out.path}`, output: out };
      }
      const out = generateStoryboard({ ...studio, shots: (studio.shots || []).filter(s => !params.episode_id || s.episode_id === params.episode_id) }, { projectId: studio.project.id });
      return { detail: `ffmpeg 不可用，已生成离线 HTML 成片播放器（可播放/朗读对白）：${out.player}`, output: { fallback: true, ...out } };
    }
    default:
      throw new Error(`未知任务类型：${task.kind}`);
  }
}
