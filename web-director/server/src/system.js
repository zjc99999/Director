import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { WORKSPACE } from './db.js';

const ILLEGAL = /[<>:"|?*\x00-\x1f]/;
const SKIP_DIRS = new Set(['$RECYCLE.BIN', 'System Volume Information', '.git', 'node_modules']);

export function listDrives() {
  if (process.platform !== 'win32') return ['/'];
  const out = [];
  for (let c = 65; c <= 90; c++) {
    const letter = String.fromCharCode(c);
    if (fs.existsSync(`${letter}:\\`)) out.push(`${letter}:\\`);
  }
  return out;
}

function sanitizeDir(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (ILLEGAL.test(s.replace(/^[A-Za-z]:/, ''))) {
    throw Object.assign(new Error('目录路径包含非法字符（<>:"|?*）'), { status: 400 });
  }
  if (/(^|[\\/])\.\.([\\/]|$)/.test(s)) {
    throw Object.assign(new Error('目录路径不能包含 ..'), { status: 400 });
  }
  if (!path.isAbsolute(s)) throw Object.assign(new Error('请输入绝对路径'), { status: 400 });
  return path.resolve(s);
}

function breadcrumbOf(dir) {
  const parsed = path.parse(dir);
  const root = parsed.root;
  const parts = dir.slice(root.length).split(path.sep).filter(Boolean);
  const out = [];
  let acc = root;
  out.push({ name: root, path: root });
  for (const part of parts) {
    acc = path.join(acc, part);
    out.push({ name: part, path: acc });
  }
  return out;
}

/** Browse real directories for the visual folder picker (never returns files). */
export function browseDirectories(rawPath = '') {
  const drives = listDrives();
  const requested = rawPath ? sanitizeDir(rawPath) : path.resolve(WORKSPACE);
  let dir = requested;
  let exists = fs.existsSync(dir) && fs.statSync(dir).isDirectory();
  while (!exists) {
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
    exists = fs.existsSync(dir) && fs.statSync(dir).isDirectory();
  }
  const children = [];
  if (exists) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(ent.name) || ent.name.startsWith('.')) continue;
      try {
        const full = path.join(dir, ent.name);
        const st = fs.statSync(full);
        if (!st.isDirectory() || st.isSymbolicLink()) continue;
        let hasChildren = false;
        try {
          hasChildren = fs.readdirSync(full, { withFileTypes: true })
            .some(e => e.isDirectory() && !e.isSymbolicLink() && !SKIP_DIRS.has(e.name) && !e.name.startsWith('.'));
        } catch {}
        children.push({ name: ent.name, path: full, hasChildren });
      } catch {}
    }
  }
  children.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  const parent = path.dirname(dir);
  return {
    path: dir,
    requested,
    exists: requested === dir && exists,
    drives,
    parent: parent === dir ? '' : parent,
    breadcrumb: breadcrumbOf(dir),
    children,
  };
}

/** Create a subfolder from the folder picker. */
export function createDirectory(parentRaw, nameRaw) {
  const parent = sanitizeDir(parentRaw);
  const name = String(nameRaw || '').trim();
  if (!name || ILLEGAL.test(name) || /[\\/]/.test(name) || name === '.' || name === '..' || name.length > 120) {
    throw Object.assign(new Error('文件夹名称不合法'), { status: 400 });
  }
  if (!parent || !fs.existsSync(parent) || !fs.statSync(parent).isDirectory()) {
    throw Object.assign(new Error('上级目录不存在'), { status: 400 });
  }
  const full = path.join(parent, name);
  if (fs.existsSync(full)) throw Object.assign(new Error('文件夹已存在'), { status: 400 });
  fs.mkdirSync(full);
  return full;
}

/** Open an existing directory in the OS file manager (best effort). */
export function openInExplorer(rawPath) {
  const dir = sanitizeDir(rawPath);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    throw Object.assign(new Error('目录不存在'), { status: 404 });
  }
  if (process.platform === 'win32') {
    const child = spawn('explorer', [dir], { detached: true, stdio: 'ignore' });
    child.unref();
  }
  return dir;
}
