// Agent 分镜生成与项目复制的平滑衔接默认约束测试：使用临时工作区与 schema fixture，不接触真实库。
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA = fs.readFileSync(path.join(__dirname, 'fixtures', 'schema.sql'), 'utf8');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'director-continuity-agent-'));
process.env.DIRECTOR_WORKSPACE = tmp;

const { DatabaseSync } = await import('node:sqlite');
const newDb = new DatabaseSync(path.join(tmp, 'studio.sqlite'));
newDb.exec(SCHEMA);
newDb.close();

const db = await import('../src/db.js');
const actions = await import('../src/actions.js');
const pm = await import('../src/project-manager.js');
const boardManager = await import('../src/board-manager.js');
const continuity = await import('../src/continuity.js');
const providers = await import('../src/providers.js');

let projectId = '';
let episodeId = '';

function insertEpisode(pid) {
  const id = db.uid('ep');
  const t = db.now();
  db.insertRow('dm_episodes', { id, project_id: pid, number: 1, title: '第一集', logline: '', synopsis: '', script_confirmed: 0, created_at: t, updated_at: t, script_source: '' });
  return id;
}

function insertScene(epId, number, heading, action) {
  const t = db.now();
  db.insertRow('dm_scenes', { id: db.uid('sc'), episode_id: epId, number, heading, action, dialogue: '', emotion: '', dialogues: '[]', duration_sec: null, created_at: t, updated_at: t });
}

before(() => {
  projectId = actions.createProject({ name: '平滑衔接 Agent 测试' }).id;
  episodeId = insertEpisode(projectId);
  insertScene(episodeId, 1, '雨夜木屋', '狼撑伞走来');
  insertScene(episodeId, 2, '木屋檐下', '橘猫捧着热饮');
  insertScene(episodeId, 3, '屋内灯光', '两人对视');
});

after(() => {
  try { db.db.close(); } catch {}
  fs.rmSync(tmp, { recursive: true, force: true });
});

function makeBoardProposal(pid, epId, shots) {
  const id = db.uid('prop');
  const t = db.now();
  db.insertRow('dm_agent_proposals', {
    id, session_id: '', project_id: pid, episode_id: epId, kind: 'board', status: 'pending',
    title: '分镜提案', summary: '', skill_key: 'drama-05-board', payload: '{}', created_at: t, updated_at: t,
  });
  actions.setProposalPayload(id, { shots });
  return id;
}

function shotsOf(pid) {
  return boardManager.listShots(pid);
}

test('预设携带 autoLinkPrev，且自定义配置可覆盖', () => {
  assert.equal(continuity.normalizeContinuityConfig({ preset: 'smooth' }).autoLinkPrev, true);
  assert.equal(continuity.normalizeContinuityConfig({ preset: 'strict' }).autoLinkPrev, true);
  assert.equal(continuity.normalizeContinuityConfig({ preset: 'free' }).autoLinkPrev, false);
  assert.equal(continuity.normalizeContinuityConfig({ preset: 'smooth', autoLinkPrev: false }).autoLinkPrev, false);
});

test('复制项目继承项目级平滑过渡配置', () => {
  continuity.setProjectContinuityConfig(projectId, { preset: 'smooth', threshold: 0.81, autoLinkPrev: true });
  const copy = pm.cloneProjectData(projectId, { nameSuffix: '副本' });
  assert.equal(continuity.getProjectContinuityConfig(copy.id).threshold, 0.81);
  assert.equal(continuity.getProjectContinuityConfig(copy.id).autoLinkPrev, true);
});

test('Agent 本地模板回退生成的分镜默认开启接上一镜与衔接描述', () => {
  const studio = actions.loadStudio(projectId);
  const result = providers.localGenerate('drama-05-board', studio, '', { episode_id: episodeId, nodeAction: 'board' });
  assert.ok(result.payload?.shots?.length >= 3, '应生成至少 3 个分镜');
  assert.equal(result.payload.shots[0].linkPrev, false);
  assert.equal(result.payload.shots[1].linkPrev, true);
  assert.equal(result.payload.shots[2].linkPrev, true);
  assert.match(result.payload.shots[1].continuity, /承接上一镜/);
});

test('应用 Agent 分镜提案时默认开启接上一镜；显式 false 与自由创作模式被尊重', () => {
  const shots = [
    { number: 1, visual: '开场' },
    { number: 2, visual: '承接' },
    { number: 3, visual: '显式关闭', linkPrev: false },
  ];
  const pid = actions.createProject({ name: '自动衔接应用测试' }).id;
  const epId = insertEpisode(pid);
  const applied1 = actions.applyProposal(makeBoardProposal(pid, epId, shots), 'applied');
  assert.equal(applied1.error, undefined, JSON.stringify(applied1));
  assert.equal(applied1.applied?.shots, 3, JSON.stringify(applied1));
  const persisted = shotsOf(pid);
  const byNumber = new Map(persisted.map(s => [Number(s.number), s]));
  assert.deepEqual([...byNumber.keys()].sort((a, b) => a - b), [1, 2, 3], JSON.stringify(persisted.map(s => ({ id: s.id, n: s.number, setup: s.setup }))));
  assert.equal(byNumber.get(1).setup?.linkPrev, false);
  assert.equal(byNumber.get(2).setup?.linkPrev, true);
  assert.equal(byNumber.get(3).setup?.linkPrev, false);

  const freePid = actions.createProject({ name: '自由创作应用测试' }).id;
  const freeEp = insertEpisode(freePid);
  continuity.setProjectContinuityConfig(freePid, { preset: 'free' });
  actions.applyProposal(makeBoardProposal(freePid, freeEp, shots), 'applied');
  assert.ok(shotsOf(freePid).every(s => !s.setup?.linkPrev), '自由创作模式不应自动接上一镜');
});

test('采纳带 H3 提示词的分镜提案时同步 prompt_status=ready，显式状态受尊重', () => {
  const pid = actions.createProject({ name: '提示词状态同步测试' }).id;
  const epId = insertEpisode(pid);
  actions.applyProposal(makeBoardProposal(pid, epId, [
    { number: 1, visual: '开场', prompt: '【subject_definitions】<Subject 1>＝<Picture 1> 木屋' },
    { number: 2, visual: '承接', prompt: '【subject_definitions】<Subject 1>＝<Picture 1> 木屋', promptStatus: 'empty' },
    { number: 3, visual: '仅画面' },
  ]), 'applied');
  const byNumber = new Map(shotsOf(pid).map(s => [Number(s.number), s]));
  assert.equal(byNumber.get(1).prompt_status, 'ready');
  assert.equal(byNumber.get(2).prompt_status, 'empty');
  assert.equal(byNumber.get(3).prompt_status, 'empty');
});
