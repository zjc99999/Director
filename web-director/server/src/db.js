import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export function resolveWorkspace() {
  const explicit = process.env.DIRECTOR_WORKSPACE;
  if (explicit) return path.resolve(explicit);
  if (process.platform === 'win32') return path.resolve('D:/Projects/Director/director');
  return path.resolve(path.join(os.homedir(), 'Director/workspace'));
}

export const WORKSPACE = resolveWorkspace();
export const DB_PATH = path.join(WORKSPACE, 'studio.sqlite');

if (!fs.existsSync(DB_PATH)) {
  console.warn(`[db] WARNING: studio.sqlite not found at ${DB_PATH}`);
  fs.mkdirSync(WORKSPACE, { recursive: true });
}

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA busy_timeout = 5000;');
db.exec('PRAGMA foreign_keys = OFF;');

export const TABLES = new Set(
  db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'dm_%'")
    .all().map(r => r.name)
);

export function all(sql, params = []) {
  return db.prepare(sql).all(...params).map(row => ({ ...row }));
}
export function get(sql, params = []) {
  const row = db.prepare(sql).get(...params);
  return row ? { ...row } : null;
}
export function run(sql, params = []) {
  return db.prepare(sql).run(...params);
}
export function parseJson(value, fallback = {}) {
  if (value == null || value === '') return fallback;
  try { return JSON.parse(value); } catch { return fallback; }
}
export function now() { return Date.now(); }
export function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function columnsOf(table) {
  if (!TABLES.has(table)) throw new Error(`Unknown table: ${table}`);
  return db.prepare(`PRAGMA table_info(${table})`).all().map(r => r.name);
}

/** Build a safe UPDATE/INSERT field map restricted to real columns. */
export function pickFields(table, input, allowedOverride = null) {
  const cols = new Set(columnsOf(table));
  const allowed = allowedOverride ? new Set(allowedOverride) : cols;
  const out = {};
  for (const [k, v] of Object.entries(input || {})) {
    if (allowed.has(k) && cols.has(k) && k !== 'id' && v !== undefined) out[k] = v;
  }
  return out;
}

export function updateRow(table, id, fields, extra = {}) {
  const patch = { ...fields, ...extra };
  const keys = Object.keys(patch);
  if (!keys.length) return get(`SELECT * FROM ${table} WHERE id = ?`, [id]);
  const set = keys.map(k => `${k} = ?`).join(', ');
  run(`UPDATE ${table} SET ${set} WHERE id = ?`, [...keys.map(k => patch[k]), id]);
  return get(`SELECT * FROM ${table} WHERE id = ?`, [id]);
}

export function insertRow(table, row) {
  const keys = Object.keys(row);
  const placeholders = keys.map(() => '?').join(',');
  run(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${placeholders})`, keys.map(k => row[k]));
  return get(`SELECT * FROM ${table} WHERE id = ?`, [row.id]);
}

export function tableStats() {
  const stats = {};
  for (const t of TABLES) {
    stats[t] = get(`SELECT COUNT(*) AS c FROM ${t}`).c;
  }
  return stats;
}

/** Absolute per-project workspace directory stored in dm_projects.extra_json.workspace_dir. */
export function getProjectWorkspaceDir(projectId) {
  if (!projectId) return '';
  const row = get('SELECT extra FROM dm_projects WHERE id=?', [projectId]);
  const raw = String(parseJson(row?.extra, {})?.workspace_dir || '').trim();
  if (!raw || !path.isAbsolute(raw)) return '';
  const resolved = path.resolve(raw);
  const base = path.resolve(WORKSPACE);
  if (resolved === base || resolved.startsWith(base + path.sep)) return '';
  return resolved;
}

/** Root used for a project's media files: its own workspace_dir, else the global WORKSPACE. */
export function resolveMediaRoot(projectId = '') {
  return getProjectWorkspaceDir(projectId) || WORKSPACE;
}

/** All registered media roots (global + per-project external workspaces). */
export function mediaRoots() {
  const roots = new Set([path.resolve(WORKSPACE)]);
  for (const r of all('SELECT extra FROM dm_projects')) {
    const raw = String(parseJson(r.extra, {})?.workspace_dir || '').trim();
    if (raw && path.isAbsolute(raw)) roots.add(path.resolve(raw));
  }
  return [...roots];
}

/** Resolve a workspace-relative media path across registered roots without escaping any root. */
export function safeMediaPath(rel, projectId = '') {
  if (!rel || typeof rel !== 'string') return null;
  const normalized = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  const candidates = projectId
    ? [getProjectWorkspaceDir(projectId), ...mediaRoots()]
    : mediaRoots();
  for (const candidate of candidates) {
    if (!candidate) continue;
    const base = path.resolve(candidate);
    const resolved = path.resolve(base, normalized);
    if (resolved === base || !resolved.startsWith(base + path.sep)) continue;
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) return resolved;
  }
  return null;
}
