import fs from 'node:fs';
import zlib from 'node:zlib';

/** Extract readable text from txt/md/docx/pdf (best effort, no external deps). */
export function extractScriptText(buf, ext = '') {
  const type = String(ext || '').toLowerCase();
  if (type === '.txt' || type === '.md' || type === '.markdown' || !type) {
    return decodeText(buf);
  }
  if (type === '.docx') {
    try {
      const xml = findZipEntry(buf, 'word/document.xml');
      if (xml) {
        const text = xml.toString('utf8')
          .replace(/<w:p[^>]*>/g, '\n')
          .replace(/<w:tab[^>]*>/g, '\t')
          .replace(/<[^>]+>/g, '')
          .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"').replace(/&#39;/g, "'");
        return text.replace(/\n{3,}/g, '\n\n').trim();
      }
    } catch { /* fallback below */ }
    return '';
  }
  if (type === '.pdf') {
    // Lightweight text extraction from PDF content streams (FlateDecode / plain).
    const chunks = [];
    const raw = buf.toString('latin1');
    const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let m;
    while ((m = re.exec(raw)) !== null) {
      let s = m[1];
      if (/FlateDecode/.test(raw.slice(Math.max(0, m.index - 400), m.index))) {
        try { s = zlib.inflateSync(Buffer.from(s, 'latin1')).toString('latin1'); } catch { continue; }
      }
      const parts = [];
      const tre = /\((?:\\.|[^\\)])*\)/g;
      let t;
      while ((t = tre.exec(s)) !== null) {
        const val = t[0].slice(1, -1).replace(/\\([()\\])/g, '$1').replace(/\\n/g, '\n');
        if (/[\u4e00-\u9fa5A-Za-z0-9，。！？；：、]/.test(val)) parts.push(val);
      }
      if (parts.length) chunks.push(parts.join(''));
    }
    return chunks.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  return '';
}

function decodeText(buf) {
  let s = buf.toString('utf8');
  if (s.includes('\uFFFD')) s = buf.toString('gb18030');
  return s.replace(/^\uFEFF/, '').trim();
}

/** Locate and inflate one ZIP member by name (DOCX uses deflate method 8 or store 0). */
function findZipEntry(buf, name) {
  const eocd = buf.lastIndexOf(Buffer.from('PK\x05\x06', 'binary'));
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const entryName = buf.toString('utf8', off + 46, off + 46 + nameLen);
    if (entryName === name && localOff + 30 <= buf.length) {
      const lNameLen = buf.readUInt16LE(localOff + 26);
      const lExtraLen = buf.readUInt16LE(localOff + 28);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      const data = buf.subarray(dataStart, dataStart + compSize);
      return method === 8 ? zlib.inflateRawSync(data) : data;
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

export function scriptStats(text, fileName = '') {
  const clean = String(text || '');
  const charCount = clean.replace(/\s/g, '').length;
  return {
    charCount,
    preview: clean.slice(0, 3000),
    overCharLimit: charCount > 50000,
    projectName: String(fileName || '').replace(/\.[^.]+$/, ''),
  };
}
