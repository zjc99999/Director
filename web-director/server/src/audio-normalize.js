export function mediaUrl(p) {
  if (!p) return '';
  const s = String(p).replace(/\\/g, '/');
  if (/^https?:\/\//.test(s) || s.startsWith('blob:')) return s;
  return '/api/media/' + s.replace(/^\/?(api\/media\/|media\/)/, '');
}

// 原版/早期 Agent 把完整的「音色/TTS 生成提示词」塞进 voicePrompt，
// 而原版 Qwen3-TTS 工作流要求 text=朗读文本、instruct=音色设计说明。
// 读取时兼容拆分：长 voicePrompt 归入 voiceNotes，并从「参考台词」摘一句作为朗读文本。
export function normalizeAudioPrompt(a) {
  if (!a || a.type !== 'audio') return a;
  const attrs = { ...(a.attrs || {}) };
  const extra = { ...(a.extra || {}) };
  const vp = String(attrs.voicePrompt || extra.voicePrompt || '');
  const vn = String(attrs.voiceNotes || extra.voiceNotes || '');
  if (vp.length > 200 && !vn) {
    const refIdx = vp.indexOf('参考台词');
    const seg = refIdx >= 0 ? vp.slice(refIdx) : vp;
    const m = seg.match(/[「“"]([^」”"\n]{2,80})[」”"]/);
    const short = (m ? m[1] : `${a.name || '角色'}：试听音色`).slice(0, 120);
    attrs.voiceNotes = vp; extra.voiceNotes = vp;
    attrs.voicePrompt = short; extra.voicePrompt = short;
  }
  return { ...a, attrs, extra };
}
