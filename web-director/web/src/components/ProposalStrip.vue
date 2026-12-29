<template>
  <div class="dm-agent-strip">
    <div class="dm-agent-strip__row">
      <el-tag size="small" effect="plain" type="warning">Agent</el-tag>
      <b class="dm-gold">{{ title }}</b>
      <el-tag size="small" effect="plain">{{ skill }}</el-tag>
      <div style="flex:1"></div>
      <el-input v-model="instruction" size="small" :placeholder="placeholder" style="max-width:320px" @keyup.enter="generate" />
      <el-button size="small" type="primary" plain :loading="busy" @click="generate">生成提案</el-button>
      <el-button v-if="latest" size="small" link @click="showPayload = true">查看 Payload</el-button>
    </div>
    <div v-if="latest" class="dm-agent-strip__proposal">
      <div class="dm-agent-strip__meta">
        <span class="dm-gold">{{ latest.title || latest.skill_key }}</span>
        <span class="dm-muted">{{ latest.summary || '—' }}</span>
        <el-tag size="small" :type="latest.status==='pending'?'warning':(latest.status==='applied'||latest.status==='accepted')?'success':'info'" effect="plain">
          {{ statusLabel(latest.status) }}
        </el-tag>
        <span class="dm-muted">{{ fmt(latest.created_at) }}</span>
      </div>
      <div v-if="latest.status==='pending'" style="display:flex;gap:8px;margin-top:6px">
        <el-button size="small" type="success" @click="adopt">采用并落库</el-button>
        <el-button size="small" @click="reject">拒绝</el-button>
        <span class="dm-muted" style="font-size:11px">采用后写入本阶段草稿；确认完成才会置绿并进入下一阶段</span>
      </div>
      <div v-else class="dm-muted" style="font-size:11px;margin-top:4px">
        {{ (latest.status==='applied'||latest.status==='accepted') ? '已从 Agent 更新 · 可继续编辑或再次生成' : '已拒绝' }}
      </div>
    </div>
    <div v-else class="dm-muted" style="font-size:11px;margin-top:6px">暂无提案 · 可填写补充指令后生成，审批采用即同步到项目数据</div>

    <el-dialog v-model="showPayload" :title="`提案 Payload · ${latest?.title || ''}`" width="720px">
      <pre class="dm-diff-pre">{{ JSON.stringify(latest?.payload || {}, null, 2) }}</pre>
      <template #footer>
        <el-button @click="showPayload=false">关闭</el-button>
        <template v-if="latest?.status==='pending'">
          <el-button @click="reject(); showPayload=false">拒绝</el-button>
          <el-button type="primary" @click="adopt(); showPayload=false">采用并落库</el-button>
        </template>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, computed } from 'vue';
import { ElMessage } from 'element-plus';
import { useStudio } from '../store/studio';

const props = defineProps({
  skill: { type: String, required: true },
  kinds: { type: Array, default: () => [] },
  title: { type: String, default: '生成提案' },
  placeholder: { type: String, default: '补充创作指令（可选）' },
});
const emit = defineEmits(['applied', 'generated']);
const store = useStudio();
const instruction = ref('');
const busy = ref(false);
const showPayload = ref(false);
const fmt = ts => ts ? new Date(ts).toLocaleString('zh-CN') : '—';
const statusLabel = s => ({ pending: '待审批', applied: '已落库', accepted: '已采用', rejected: '已拒绝' }[s] || s);
const latest = computed(() => (store.proposals || []).find(p =>
  (props.kinds.length ? props.kinds.includes(p.kind) : p.skill_key === props.skill)
) || null);

async function generate() {
  busy.value = true;
  try {
    const r = await store.generate(props.skill, instruction.value.trim());
    if (r?.warning) ElMessage.warning(r.warning);
    else if (r?.proposal) ElMessage.success(`已生成「${r.proposal.title}」，点击采用并落库`);
    else ElMessage.success('已执行');
    instruction.value = '';
    emit('generated', r);
  } catch (e) { ElMessage.error(e.message || '生成失败'); }
  finally { busy.value = false; }
}
async function adopt() {
  if (!latest.value) return;
  try {
    const res = await store.decideProposal(latest.value.id, 'applied');
    ElMessage.success(`已采用并落库${res?.applied?.stages?.length ? '（阶段：' + res.applied.stages.join('、') + '）' : ''}`);
    emit('applied', res);
  } catch (e) { ElMessage.error(e.message || '采用失败'); }
}
async function reject() {
  if (!latest.value) return;
  await store.decideProposal(latest.value.id, 'rejected');
  ElMessage.info('已拒绝提案');
}
</script>

<style scoped>
.dm-agent-strip { background: linear-gradient(90deg, rgba(232,201,138,.08), rgba(232,201,138,.02)); border: 1px solid rgba(232,201,138,.24); border-radius: 8px; padding: 10px 12px; margin-bottom: 12px; }
.dm-agent-strip__row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.dm-agent-strip__proposal { margin-top: 8px; padding-top: 8px; border-top: 1px dashed rgba(232,201,138,.2); }
.dm-agent-strip__meta { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; font-size: 12px; }
.dm-diff-pre { max-height: 460px; overflow: auto; margin: 0; font-size: 12px; line-height: 1.5; white-space: pre-wrap; word-break: break-all; }
</style>
