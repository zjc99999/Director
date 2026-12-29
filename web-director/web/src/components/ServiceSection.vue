<template>
  <el-row :gutter="16">
    <el-col :span="14">
      <div class="dm-card">
        <h3 class="dm-gold" style="margin:0 0 10px">{{ title }} · 服务商</h3>
        <el-table :data="settings?.providers || []" size="small" border>
          <el-table-column prop="name" label="名称" width="150" />
          <el-table-column label="类型" width="120">
            <template #default="{ row }">{{ kindLabel(row.kind) }}</template>
          </el-table-column>
          <el-table-column prop="baseUrl" label="地址" show-overflow-tooltip />
          <el-table-column label="默认" width="70">
            <template #default="{ row }">
              <el-tag v-if="settings?.defaultId===row.id" size="small" type="success">默认</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="330">
            <template #default="{ row }">
              <el-button link size="small" type="primary" @click="$emit('edit-provider', section, row)">编辑</el-button>
              <el-button link size="small" @click="$emit('test', row)">测试连接</el-button>
              <el-button link size="small" @click="$emit('refresh-models', section, row)">刷新模型</el-button>
              <el-button v-if="row.kind==='comfyui'" link size="small" type="warning"
                         @click="$emit('add-workflow', section, row.id)">导入工作流</el-button>
              <el-button link size="small" @click="$emit('set-default', section, row.id)">设为默认</el-button>
              <el-button link size="small" type="danger" @click="$emit('del-provider', section, row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
        <div v-if="section==='video'" class="dm-video-adds">
          <el-button size="small" type="primary" plain @click="$emit('add-provider', section, 'minimax')">+ 添加 API 服务商</el-button>
          <el-button size="small" @click="$emit('add-provider', section, 'tela')">+ 添加本机 Tela</el-button>
          <el-button size="small" @click="$emit('add-provider', section, 'comfyui')">+ 添加 ComfyUI</el-button>
        </div>
        <el-button v-else-if="section==='music'" size="small" style="margin-top:10px"
                   @click="$emit('add-provider', section, 'comfyui')">+ 添加一台 ComfyUI</el-button>
        <el-button v-else size="small" style="margin-top:10px" @click="$emit('add-provider', section)">+ 添加自定义服务商</el-button>
      </div>
    </el-col>
    <el-col :span="10">
      <div class="dm-card" v-if="workflowLabel">
        <h3 class="dm-gold" style="margin:0 0 10px">{{ workflowLabel }}</h3>
        <el-table :data="settings?.workflows || []" size="small" border>
          <el-table-column prop="name" label="工作流" show-overflow-tooltip />
          <el-table-column label="参数" width="70">
            <template #default="{ row }">{{ (row.parameters||[]).length }}</template>
          </el-table-column>
          <el-table-column label="操作" width="210">
            <template #default="{ row }">
              <el-button link size="small" type="primary" @click="$emit('edit-workflow', section, row)">编辑参数</el-button>
              <el-button link size="small" @click="$emit('set-default', section, 'comfywf:'+row.id)">设为默认</el-button>
              <el-button link size="small" type="danger" @click="$emit('del-workflow', section, row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
        <el-button size="small" style="margin-top:10px" @click="$emit('add-workflow', section)">+ 导入工作流</el-button>
        <div class="dm-muted" style="font-size:12px;margin-top:8px;line-height:1.6">
          当前默认：<code>{{ settings?.defaultId || '未设置' }}</code>
          <div v-if="section==='music'" style="margin-top:6px">
            导入「Save (API Format)」导出的音乐工作流，风格、歌词和时长会自动标好。
          </div>
          <div v-else-if="section==='video'" style="margin-top:6px">
            视频 ComfyUI 用「Save (API Format)」导出 JSON，导入后勾选要暴露的参数；本机 Tela 与 API 服务商不导入工作流。
          </div>
        </div>
      </div>
      <div class="dm-card" v-else>
        <h3 class="dm-gold" style="margin:0 0 10px">默认服务</h3>
        <el-descriptions :column="1" border size="small">
          <el-descriptions-item label="默认 ID">{{ settings?.defaultId || '未设置' }}</el-descriptions-item>
        </el-descriptions>
        <div v-if="section==='video'" class="dm-muted" style="font-size:12px;margin-top:8px;line-height:1.7">
          添加 API 服务商时选择 MiniMax 官方、AI泡泡-H3创作或 AI泡泡-Muse；ComfyUI 导入工作流后勾选要暴露的参数；
          本机 Tela 选择引擎和模型目录，不导入工作流。视频生成队列将读取此处默认服务商与参数。
        </div>
        <div v-else class="dm-muted" style="font-size:12px;margin-top:8px;line-height:1.7">
            支持 MiniMax 官方、AI泡泡-H3创作/Muse、ComfyUI MiniMaxH3Director、本机 Tela 等类型。
          </div>
      </div>
    </el-col>
  </el-row>
</template>

<script setup>
defineProps({
  section: { type: String, required: true },
  title: { type: String, required: true },
  settings: { type: Object, default: null },
  workflowLabel: { type: String, default: '' },
});
defineEmits(['refresh', 'test', 'add-provider', 'edit-provider', 'del-provider', 'set-default', 'add-workflow', 'edit-workflow', 'del-workflow']);

const KIND_LABELS = {
  comfyui: 'ComfyUI',
  tela: '本机 Tela',
  minimax: 'MiniMax 官方',
  aipopo: 'AI泡泡-H3创作',
  muse: 'AI泡泡-Muse',
  http: 'HTTP 接口',
  'openai-completions': 'OpenAI 兼容',
  'anthropic-messages': 'Anthropic',
  zhipu: '智谱',
  ollama: 'Ollama',
};
function kindLabel(k) { return KIND_LABELS[k] || k || 'API 服务商'; }
</script>

<style scoped>
.dm-video-adds { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
</style>
