import { defineStore } from 'pinia';
import { api } from '../api/client';

export const useStudio = defineStore('studio', {
  state: () => ({
    health: null,
    projects: [],
    studio: null,
    tasks: [],
    proposals: [],
    loading: false,
    sseConnected: false,
    eventSource: null,
    packProgress: null,
    filmProgress: null,
    selectedSession: null,
    messages: [],
    activeEpisodeId: '',
    activeShotId: '',
    stageContracts: {},
    agentLlm: (() => {
      try { return JSON.parse(localStorage.getItem('dm_agent_llm_choice') || '{}'); } catch { return {}; }
    })(),
  }),
  getters: {
    activeProject: s => s.studio?.project || null,
    pendingProposals: s => s.proposals.filter(p => p.status === 'pending'),
    /** Mirrors original scriptOrigin-2817de64.js: i(project) = project.extra.mode === 'script'. */
    scriptOrigin: s => s.studio?.project?.extra?.mode === 'script',
    /** Mirrors original scriptOrigin-2817de64.js: a(stage, project) -> from-script stage skill. */
    scriptSkillFor: s => stage => (s.studio?.project?.extra?.mode === 'script'
      ? ({ topic: 'drama-topic-from-script', outline: 'drama-01-outline-from-script', script: 'drama-04-script-from-script' }[stage] || '')
      : ''),
  },
  actions: {
    async init() {
      this.health = await api.health();
      await this.refreshProjects();
      this.connectSSE();
    },
    async refreshProjects() {
      this.projects = await api.listProjects();
    },
    async openProject(id) {
      this.loading = true;
      try {
        if (this.studio?.project?.id !== id) this.activeEpisodeId = '';
        this.studio = await api.loadStudio(id);
        this.proposals = this.studio.proposals || [];
        this.tasks = await api.listTasks(id);
        const sessions = this.studio.agentSessions || [];
        if (!this.selectedSession || this.selectedSession.project_id !== id || !sessions.some(s => s.id === this.selectedSession.id)) {
          this.selectedSession = sessions[0] || null;
          this.messages = sessions.length ? await api.listMessages(sessions[0].id) : [];
        }
        try { this.stageContracts = (await api.getStageContracts(id))?.contracts || {}; } catch { this.stageContracts = {}; }
      } finally { this.loading = false; }
    },
    connectSSE() {
      if (this.eventSource) return;
      const es = new EventSource('/api/tasks/stream');
      this.eventSource = es;
      es.addEventListener('hello', () => { this.sseConnected = true; });
      es.addEventListener('tasks', (ev) => {
        try {
          const data = JSON.parse(ev.data);
          this.tasks = data.tasks || [];
          if (this.studio?.project) {
            const pid = this.studio.project.id;
            this.tasks = this.tasks.filter(t => !t.project_id || t.project_id === pid);
          }
        } catch {}
      });
      es.addEventListener('pack_progress', (ev) => {
        try { this.packProgress = JSON.parse(ev.data); } catch {}
      });
      es.addEventListener('film_progress', (ev) => {
        try { this.filmProgress = JSON.parse(ev.data); } catch {}
      });
      es.onerror = () => { this.sseConnected = false; };
    },
    async decideProposal(id, decision) {
      const res = await api.applyProposal(id, decision);
      if (this.studio) await this.openProject(this.studio.project.id);
      return res;
    },
    async selectSession(session) {
      this.selectedSession = session;
      this.messages = await api.listMessages(session.id);
    },
    async createSession(opts = {}) {
      const res = await api.createSession({
        project_id: this.studio?.project?.id || '',
        ...opts,
      });
      this.selectedSession = res;
      this.messages = [];
      return res;
    },
    async renameSession(id, title) {
      const res = await api.renameSession(id, title);
      if (this.selectedSession?.id === id) this.selectedSession = res;
      if (this.studio) this.studio.agentSessions = (this.studio.agentSessions || []).map(s => s.id === id ? res : s);
      return res;
    },
    async removeSession(id) {
      await api.deleteSession(id);
      if (this.studio) this.studio.agentSessions = (this.studio.agentSessions || []).filter(s => s.id !== id);
      if (this.selectedSession?.id === id) {
        const next = (this.studio?.agentSessions || [])[0] || null;
        this.selectedSession = next;
        this.messages = next ? await api.listMessages(next.id) : [];
      }
    },
    async saveStageContract(stage, text) {
      const pid = this.studio?.project?.id || '';
      if (!pid) return;
      const res = await api.saveStageContract(pid, stage, text);
      this.stageContracts = { ...this.stageContracts, [stage]: res.text };
      return res;
    },
    async sendChat(text, skillKey) {
      if (!this.selectedSession) return null;
      const res = await api.chatAgent(this.selectedSession.id, text, {
        project_id: this.studio?.project?.id || '',
        skill_key: skillKey || undefined,
        ...(this.agentLlm?.provider ? { provider: this.agentLlm.provider, model: this.agentLlm.model || '' } : {}),
      });
      this.selectedSession = res.session;
      this.messages = res.messages;
      if (this.studio) await this.openProject(this.studio.project.id);
      return res;
    },
    async generate(skillKey, instruction, opts = {}, cfg = {}) {
      const pid = this.studio?.project?.id || '';
      const res = await api.generateAgent({
        project_id: pid, skill_key: skillKey, instruction,
        sessionId: this.selectedSession?.id || '',
        task_type: opts.task_type || undefined,
        ...(this.agentLlm?.provider ? { provider: this.agentLlm.provider, model: this.agentLlm.model || '' } : {}),
        ...opts,
      }, cfg);
      this.selectedSession = res.session;
      this.messages = res.messages;
      if (pid) await this.openProject(pid);
      return res;
    },
    async enqueueTask(kind, extra = {}) {
      const pid = this.studio?.project?.id || '';
      const task = await api.createTask({ kind, project_id: pid, ...extra });
      this.tasks = [task, ...this.tasks];
      return task;
    },
    async cancelTask(id) {
      const task = await api.cancelTask(id);
      this.tasks = this.tasks.map(t => t.id === id ? task : t);
      return task;
    },
  },
});
