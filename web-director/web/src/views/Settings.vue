<template>
  <div class="dm-page">
    <h1 class="dm-page-title">设置</h1>
    <div class="dm-sub">
      与原版「设置」对齐 · 通用设置 / 工作空间 / Agent 设置 / 图片 / 音频 / 音乐 / 视频服务（共享 <code>prompt_master.db</code>）
    </div>

    <el-alert v-if="!platform?.available" type="warning" :closable="false" show-icon
              style="margin-bottom:14px" :title="platform?.error || '原平台配置库不可用'" />

    <el-tabs v-model="tab" class="dm-settings-tabs">
      <!-- 通用设置 -->
      <el-tab-pane label="通用设置" name="general">
        <el-row :gutter="16">
          <el-col :span="12">
            <div class="dm-card">
              <h3 class="dm-gold" style="margin:0 0 12px">通用</h3>
              <el-form label-width="160px" size="small">
                <el-form-item label="外观">
                  <el-radio-group v-model="general.appearance">
                    <el-radio value="light">浅色</el-radio>
                    <el-radio value="dark">深色</el-radio>
                  </el-radio-group>
                </el-form-item>
                <el-form-item label="开机自动启动">
                  <el-switch v-model="general.auto_launch" active-text="开启" inactive-text="关闭" />
                  <span class="dm-muted" style="font-size:12px;margin-left:8px">桌面端生效</span>
                </el-form-item>
                <el-form-item label="读取分镜超时（秒）">
                  <el-input-number v-model="general.dm_swap_read_timeout_sec" :min="5" :max="300" />
                  <span class="dm-muted" style="font-size:12px;margin-left:8px">打开分镜页时等待分镜数据的秒数（原版 dm_swap_read_timeout_sec）</span>
                </el-form-item>
                <el-form-item label="ComfyUI 服务地址">
                  <el-input v-model="general.dm_comfy_url" placeholder="http://127.0.0.1:8188" />
                </el-form-item>
                <el-form-item label="ComfyUI API Key">
                  <el-input v-model="general.dm_comfy_api_key" type="password" show-password placeholder="可选" />
                </el-form-item>
                <el-form-item label="空闲自动关机（分钟）">
                  <el-input-number v-model="general.dm_idle_shutdown_min" :min="3" :max="120" />
                  <span class="dm-muted" style="font-size:12px;margin-left:8px">无人操作后自动释放云端算力，范围 3–120</span>
                </el-form-item>
                <el-form-item>
                  <el-button type="primary" @click="saveGeneral" :loading="saving">保存通用设置</el-button>
                  <el-button @click="load">刷新</el-button>
                </el-form-item>
              </el-form>
            </div>
            <div class="dm-card" style="margin-top:16px">
              <h3 class="dm-gold" style="margin:0 0 10px">WebGUI 独立引擎（可选覆盖）</h3>
              <el-form :model="cfg" label-width="120px" size="small">
                <el-form-item label="当前引擎">
                  <el-tag :type="cfg.engine==='openai-compatible'?'success':'warning'">{{ cfg.engine }}</el-tag>
                  <el-button style="margin-left:10px" size="small" @click="testProvider" :loading="testing">测试连接</el-button>
                </el-form-item>
                <el-form-item label="常用第三方">
                  <el-select v-model="cfgPresetChoice" placeholder="选择后自动填入 Base URL" size="small" clearable filterable
                             style="width:100%" @change="pickCfgPreset">
                    <el-option v-for="p in presetsForSection('llm')" :key="p.id" :label="`${p.name} · ${p.baseUrl}`" :value="p.id" />
                  </el-select>
                </el-form-item>
                <el-form-item label="Base URL"><el-input v-model="cfg.llm.baseUrl" placeholder="http://127.0.0.1:3425/v1" /></el-form-item>
                <el-form-item label="API Key"><el-input v-model="cfg.llm.apiKey" type="password" show-password placeholder="仅保存在服务端 config.json" /></el-form-item>
                <el-form-item label="Model">
                  <el-input v-model="cfg.llm.model" list="dm-model-list" />
                  <datalist id="dm-model-list"><option v-for="m in models" :key="m" :value="m" /></datalist>
                </el-form-item>
                <el-form-item label="ffmpeg 路径"><el-input v-model="cfg.ffmpeg.path" placeholder="ffmpeg" /></el-form-item>
                <el-form-item>
                  <el-button type="primary" @click="save" :loading="saving">保存 WebGUI 配置</el-button>
                </el-form-item>
              </el-form>
            </div>
          </el-col>
          <el-col :span="12">
            <div class="dm-card">
              <h3 class="dm-gold" style="margin:0 0 10px">云端镜像与代理（原版保留项）</h3>
              <el-form label-width="140px" size="small">
                <el-form-item label="云端镜像接口">
                  <el-input v-model="general.pm_xflow_base_url" placeholder="https://api.xflow.cc/v1" />
                </el-form-item>
                <el-form-item label="云端镜像模型">
                  <el-input v-model="general.pm_xflow_model" placeholder="gemini-3-flash-preview-nothinking" />
                </el-form-item>
                <el-form-item label="仙宫云 Token">
                  <el-input v-model="general.xflow_app_key" type="password" show-password placeholder="云端镜像 Token" />
                </el-form-item>
                <el-form-item label="百度翻译 APP ID">
                  <el-input v-model="general.pm_baidu_app_id" />
                </el-form-item>
                <el-form-item label="百度翻译 Secret">
                  <el-input v-model="general.pm_baidu_secret" type="password" show-password />
                </el-form-item>
                <el-form-item label="Git 代理开关">
                  <el-switch v-model="general.git_proxy_switch" />
                </el-form-item>
                <el-form-item>
                  <el-button type="primary" @click="saveGeneral" :loading="saving">保存</el-button>
                </el-form-item>
              </el-form>
              <div class="dm-muted" style="font-size:12px;line-height:1.7">
                与原版 <code>settings</code> 表同步；保存前自动备份 <code>prompt_master.db</code>。
              </div>
            </div>
          </el-col>
        </el-row>
      </el-tab-pane>

      <!-- 工作空间 -->
      <el-tab-pane label="工作空间" name="workspace">
        <div class="dm-card">
          <h3 class="dm-gold" style="margin:0 0 12px">工作空间目录</h3>
          <el-form label-width="140px" size="small">
            <el-form-item label="当前目录">
              <div style="display:flex;gap:8px;width:100%">
                <el-input v-model="workspaceDir" readonly />
                <el-button type="primary" @click="changeWorkspace">浏览…</el-button>
              </div>
            </el-form-item>
          </el-form>
          <el-alert type="info" :closable="false" show-icon
                    title="此处为平台配置记录；新建项目时可用「浏览…」为每个项目单独选择资产目录，生成的图片/音频/视频会保存在该项目目录的 media\ 下。全局存储根由服务启动时的 DIRECTOR_WORKSPACE 环境变量决定，切换后需重启服务且不会自动迁移已有文件。" />
        </div>
      </el-tab-pane>

      <!-- Agent 设置 -->
      <el-tab-pane label="Agent 设置" name="agent">
        <el-row :gutter="16">
          <el-col :span="10">
            <div class="dm-card">
              <h3 class="dm-gold" style="margin:0 0 12px">Agent 运行参数</h3>
              <el-form label-width="106px" size="small">
                <el-form-item label="历史窗口">
                  <el-input-number v-model="agentForm.historyWindow" :min="8" :max="200" />
                  <div class="dm-muted" style="font-size:12px;line-height:1.5">每次发给模型的最近消息条数，默认 40（范围 8–200）</div>
                </el-form-item>
                <el-form-item label="执行步数">
                  <el-input-number v-model="agentForm.recursionLimit" :min="4" :max="100" />
                  <div class="dm-muted" style="font-size:12px;line-height:1.5">一轮里模型和工具来回的次数上限，默认 16（范围 4–100）。复杂任务写不完可调高</div>
                </el-form-item>
                <el-form-item label="并发数">
                  <el-input-number v-model="agentForm.concurrency" :min="1" :max="20" />
                  <div class="dm-muted" style="font-size:12px;line-height:1.5">补全信息、写提示词、智能分析同时对话上限，多出的排队。默认 1（范围 1–20）</div>
                </el-form-item>
                <el-form-item label="摘要记忆">
                  <el-switch v-model="agentForm.summaryMemory" />
                  <div class="dm-muted" style="font-size:12px;line-height:1.5">对话过长时自动归纳更早内容并记入本会话，方便后续继续创作</div>
                </el-form-item>
                <el-form-item label="创作约定">
                  <el-switch v-model="agentForm.stageCards" />
                  <div class="dm-muted" style="font-size:12px;line-height:1.5">按选题/大纲等阶段保存必须遵守的创作约定，本阶段 Agent 会优先执行</div>
                </el-form-item>
                <el-form-item label="窗口显示">
                  <el-radio-group v-model="panelLayout" @change="savePanelLayout">
                    <el-radio value="dock">右侧并排</el-radio>
                    <el-radio value="overlay">浮层覆盖</el-radio>
                  </el-radio-group>
                  <div class="dm-muted" style="font-size:12px;line-height:1.5">和 Agent 右上角同步。右侧并排时对话停在整页右边，浮层时盖在正文上</div>
                </el-form-item>
                <el-form-item>
                  <el-button type="primary" @click="saveAgentSettings" :loading="saving">保存 Agent 设置</el-button>
                  <el-button @click="load">刷新</el-button>
                </el-form-item>
              </el-form>
            </div>
          </el-col>
          <el-col :span="14">
            <div class="dm-card">
              <h3 class="dm-gold" style="margin:0 0 12px">模型服务与供应商</h3>
              <el-form label-width="130px" size="small">
                <el-form-item label="默认服务商">
                  <el-select v-model="agentForm.defaultProvider" placeholder="选择默认模型服务商" style="width:100%">
                    <el-option v-for="p in providerOptions" :key="p.value" :label="p.label" :value="p.value" />
                  </el-select>
                </el-form-item>
                <el-form-item label="回复超时（分钟）">
                  <el-input-number v-model="replyTimeoutMin" :min="1" :max="100000" />
                  <span class="dm-muted" style="font-size:12px;margin-left:8px">默认 30 分钟（dm_llm_timeout_sec 秒）</span>
                </el-form-item>
                <el-form-item label="最大输出 Token">
                  <el-input-number v-model="agentForm.maxTokens" :min="1" :max="1000000" />
                  <span class="dm-muted" style="font-size:12px;margin-left:8px">默认 32768</span>
                </el-form-item>
                <el-form-item>
                  <el-button type="primary" @click="saveAgentSettings" :loading="saving">保存并设为默认</el-button>
                  <el-button @click="testLlm" :loading="testing">测试连接</el-button>
                  <el-button @click="pullLlmModels" :loading="pullingModels">拉取模型</el-button>
                  <el-tag v-if="llmStatus.ok" type="success" size="small" style="margin-left:8px">{{ llmStatus.model }}</el-tag>
                  <el-tag v-else-if="llmStatus.error" type="danger" size="small" style="margin-left:8px">{{ llmStatus.error.slice(0, 60) }}</el-tag>
                </el-form-item>
                <el-form-item v-if="pulledModels.length" label="可用模型">
                  <el-select v-model="pickedModel" filterable allow-create placeholder="选择或输入模型名" style="width:100%" @change="setPickedModel">
                    <el-option v-for="m in pulledModels" :key="m" :label="m" :value="m" />
                  </el-select>
                </el-form-item>
              </el-form>

              <div class="dm-card" style="margin-top:8px;background:#161b22">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
                  <span class="dm-gold">自定义 API 服务商（{{ llmProviders.length }}）</span>
                  <div>
                    <el-select v-model="presetChoice" placeholder="从预设添加服务商" size="small" clearable style="width:190px;margin-right:8px" @change="addFromPreset">
                      <el-option v-for="p in presetsForSection('llm')" :key="p.id" :label="p.name" :value="p.id" />
                    </el-select>
                    <el-button size="small" type="primary" @click="openProvider('llm')">+ 添加自定义服务商</el-button>
                  </div>
                </div>
                <el-table :data="llmProviders" size="small" border>
                  <el-table-column prop="name" label="名称" min-width="110" />
                  <el-table-column prop="baseUrl" label="API 地址" show-overflow-tooltip />
                  <el-table-column prop="api" label="协议" width="150" />
                  <el-table-column label="模型" width="80">
                    <template #default="{ row }">{{ (row.models || []).length || (row.expandModel || row.reverseModel || '—') }}</template>
                  </el-table-column>
                  <el-table-column label="操作" width="240">
                    <template #default="{ row }">
                      <el-button link size="small" type="primary" @click="openProvider('llm', row)">编辑</el-button>
                      <el-button link size="small" @click="test(row)">测试</el-button>
                      <el-button link size="small" @click="refreshProviderModels(row)">刷新模型</el-button>
                      <el-button link size="small" type="danger" @click="removeProvider('llm', row)">删除</el-button>
                    </template>
                  </el-table-column>
                </el-table>
                <div class="dm-muted" style="font-size:12px;line-height:1.6;margin-top:8px">
                  关系说明：上方「第三方预设」只是只读模板（填入 API 地址/协议/示例模型），选中后<strong>保存落地为自定义服务商</strong>并补 API Key 与模型；
                  「默认服务商」只能从已保存的自定义服务商、内置智谱/Ollama 或 config.json 兜底中选择，Agent 实际调用按该记录的 baseUrl / apiKey / model 执行；
                  Agent 浮层可临时切换服务商与模型，不会改写这里的默认设置。
                </div>
              </div>

              <el-collapse style="margin-top:12px">
                <el-collapse-item title="内置服务商配置（智谱 / Ollama，对齐 pm_zhipu_* / pm_ollama_*）">
                  <el-row :gutter="12">
                    <el-col :span="12" v-for="key in ['zhipu','ollama']" :key="key">
                      <div class="dm-card" style="background:#161b22">
                        <div class="dm-gold" style="margin-bottom:8px">{{ key === 'zhipu' ? '智谱 GLM' : 'Ollama 本地' }}</div>
                        <el-form label-width="96px" size="small">
                          <el-form-item label="启用"><el-switch v-model="agentBuiltin[key].enabled" /></el-form-item>
                          <el-form-item label="隐藏"><el-switch v-model="agentBuiltin[key].hidden" /></el-form-item>
                          <el-form-item label="API 地址"><el-input v-model="agentBuiltin[key].baseUrl" /></el-form-item>
                          <el-form-item label="API Key"><el-input v-model="agentBuiltin[key].apiKey" type="password" show-password /></el-form-item>
                          <el-form-item label="扩写模型"><el-input v-model="agentBuiltin[key].expandModel" /></el-form-item>
                          <el-form-item label="反转模型"><el-input v-model="agentBuiltin[key].reverseModel" /></el-form-item>
                          <el-form-item label="模型列表"><el-input :model-value="(agentBuiltin[key].models||[]).join(', ')" @input="v => agentBuiltin[key].models = String(v).split(',').map(s=>s.trim()).filter(Boolean)" /></el-form-item>
                        </el-form>
                      </div>
                    </el-col>
                  </el-row>
                  <el-button size="small" type="primary" @click="saveBuiltinProviders">保存内置服务商</el-button>
                </el-collapse-item>
              </el-collapse>
            </div>
          </el-col>
        </el-row>
      </el-tab-pane>

      <!-- 图片服务 -->
      <el-tab-pane label="图片服务" name="image">
        <ServiceSection section="image" title="图片生成服务" :settings="platform?.sections?.image"
                        :workflow-label="'ComfyUI 出图工作流 (dm_comfy_workflows)'"
                        @refresh="load" @test="test" @refresh-models="refreshSectionModels" @add-provider="openProvider('image')" @edit-provider="openProvider"
                        @del-provider="removeProvider" @set-default="setDefault"
                        @add-workflow="openWorkflow" @edit-workflow="openWorkflowEditor" @del-workflow="removeWorkflow" />
      </el-tab-pane>

      <!-- 音频服务 -->
      <el-tab-pane label="音频服务" name="audio">
        <div class="dm-card" style="margin-bottom:16px">
          <h3 class="dm-gold" style="margin:0 0 6px">音色使用配置（资产设计 / 视频对白克隆）</h3>
          <div class="dm-sub" style="margin-bottom:12px;line-height:1.7">
            资产页生成角色音色使用「音色设计」工作流；分镜生视频时先用该角色的音色作参考克隆出本镜对白，
            再将克隆对白作为 H3 的 <code>@音频1</code> 参考送入视频生成，最后替换（或混入）视频模型自带音轨。
          </div>
          <el-form :model="voiceUsage" label-width="170px" size="small">
            <el-form-item label="资产设计音色工作流">
              <el-select v-model="voiceUsage.designChoiceId" clearable placeholder="自动（默认音色设计工作流）" style="width:100%">
                <el-option v-for="w in audioWorkflows" :key="w.id" :label="`${w.name}${w.isVoiceClone ? '（克隆）' : ''}`" :value="w.id" />
              </el-select>
            </el-form-item>
            <el-form-item label="视频对白克隆工作流">
              <el-select v-model="voiceUsage.cloneChoiceId" clearable placeholder="自动（匹配音色克隆工作流）" style="width:100%">
                <el-option v-for="w in audioWorkflows" :key="w.id" :label="`${w.name}${w.isVoiceClone ? '（克隆）' : ''}`" :value="w.id" />
              </el-select>
            </el-form-item>
            <el-form-item label="分镜对白音色模式">
              <el-radio-group v-model="voiceUsage.dialogueMode">
                <el-radio-button value="clone">克隆资产音色（推荐）</el-radio-button>
                <el-radio-button value="design">按音色说明重新设计</el-radio-button>
                <el-radio-button value="off">关闭（由视频模型自行发音）</el-radio-button>
              </el-radio-group>
            </el-form-item>
            <el-form-item label="克隆对白送入 H3 参考">
              <el-switch v-model="voiceUsage.h3AudioRef" />
              <span class="dm-muted" style="margin-left:8px;font-size:12px">开启后注入 H3 媒体架 @音频1，视频模型跟随克隆音色与节奏</span>
            </el-form-item>
            <el-form-item label="视频原声处理">
              <el-radio-group v-model="voiceUsage.bgMixMode">
                <el-radio-button value="replace">替换原声（避免乱语）</el-radio-button>
                <el-radio-button value="mix">低音量混入原声</el-radio-button>
                <el-radio-button value="off">不混音</el-radio-button>
              </el-radio-group>
            </el-form-item>
            <el-form-item label="对白音量"><el-input-number v-model="voiceUsage.voiceVolume" :min="0.2" :max="3" :step="0.05" /></el-form-item>
            <el-form-item>
              <el-button type="primary" @click="saveVoiceUsage" :loading="saving">保存音色配置</el-button>
            </el-form-item>
          </el-form>
        </div>
        <ServiceSection section="audio" title="音频生成服务" :settings="platform?.sections?.audio"
                        :workflow-label="'ComfyUI 音频工作流 (dm_audio_workflows)'"
                        @refresh="load" @test="test" @refresh-models="refreshSectionModels" @add-provider="openProvider('audio')" @edit-provider="openProvider"
                        @del-provider="removeProvider" @set-default="setDefault"
                        @add-workflow="openWorkflow" @edit-workflow="openWorkflowEditor" @del-workflow="removeWorkflow" />
      </el-tab-pane>

      <!-- 音乐服务 -->
      <el-tab-pane label="音乐服务" name="music">
        <ServiceSection section="music" title="音乐生成服务" :settings="platform?.sections?.music"
                        :workflow-label="'ComfyUI 音乐工作流 (dm_music_workflows)'"
                        @refresh="load" @test="test" @refresh-models="refreshSectionModels" @add-provider="openProvider('music')" @edit-provider="openProvider"
                        @del-provider="removeProvider" @set-default="setDefault"
                        @add-workflow="openWorkflow" @edit-workflow="openWorkflowEditor" @del-workflow="removeWorkflow" />
      </el-tab-pane>

      <!-- 视频服务 -->
      <el-tab-pane label="视频服务" name="video">
        <div class="dm-card" style="margin-bottom:16px">
          <h3 class="dm-gold" style="margin:0 0 10px">H3 视频 API（WebGUI 单镜生视频直连）</h3>
          <el-form :model="cfg.h3" label-width="140px" size="small">
            <el-form-item label="Base URL">
              <el-input v-model="cfg.h3.baseUrl" placeholder="如 https://api.minimax.chat/v1（拼接 /video_generation）" />
            </el-form-item>
            <el-form-item label="API Key">
              <el-input v-model="cfg.h3.apiKey" type="password" show-password placeholder="仅保存在服务端 config.json" />
            </el-form-item>
            <el-form-item label="Model">
              <el-input v-model="cfg.h3.model" placeholder="如 MiniMax-Hailuo-02" />
            </el-form-item>
            <el-form-item>
              <el-button type="primary" @click="saveH3" :loading="saving">保存 H3 配置</el-button>
              <el-button @click="testH3" :loading="testingH3">测试 H3 连接</el-button>
              <el-tag v-if="cap?.h3?.configured" size="small" type="success" style="margin-left:8px">已配置</el-tag>
              <el-tag v-else size="small" type="warning" style="margin-left:8px">未配置</el-tag>
            </el-form-item>
          </el-form>
          <div class="dm-muted" style="font-size:12px;line-height:1.7">
            保存后即可在「分镜」页点击「生视频」提交 H3 任务；下方为原平台视频服务商（含本机 Tela），两者独立生效。
          </div>
        </div>
        <ServiceSection section="video" title="视频生成服务" :settings="platform?.sections?.video"
                        :workflow-label="'ComfyUI 视频工作流 (dm_video_workflows)'"
                        @refresh="load" @test="test" @refresh-models="refreshSectionModels"
                        @add-provider="(sec, k) => openProvider(sec, null, k)" @edit-provider="openProvider"
                        @del-provider="removeProvider" @set-default="setDefault"
                        @add-workflow="openWorkflow" @edit-workflow="openWorkflowEditor" @del-workflow="removeWorkflow" />
      </el-tab-pane>

      <!-- 运行状态 -->
      <el-tab-pane label="运行状态" name="status">
        <el-row :gutter="16">
          <el-col :span="12">
            <div class="dm-card">
              <h3 class="dm-gold" style="margin:0 0 12px">工作区</h3>
              <el-descriptions :column="1" border size="small">
                <el-descriptions-item label="工作区路径">{{ health?.workspace }}</el-descriptions-item>
                <el-descriptions-item label="SQLite 文件">{{ health?.db }}</el-descriptions-item>
                <el-descriptions-item label="原平台配置库">{{ platform?.dbPath }}</el-descriptions-item>
                <el-descriptions-item label="数据表数量">{{ health?.tables }}</el-descriptions-item>
              </el-descriptions>
            </div>
          </el-col>
          <el-col :span="12">
            <div class="dm-card">
              <h3 class="dm-gold" style="margin:0 0 12px">媒体能力探测</h3>
              <el-descriptions :column="1" border size="small" v-if="cap">
                <el-descriptions-item label="ComfyUI">
                  <el-tag size="small" :type="cap.comfyui.online?'success':'info'">{{ cap.comfyui.online?'在线':(cap.comfyui.configured?'离线':'未配置') }}</el-tag>
                  <span class="dm-muted" style="margin-left:6px;font-size:12px">{{ cap.comfyui.baseUrl }}</span>
                </el-descriptions-item>
                <el-descriptions-item label="当前图片工作流">{{ cap.active?.image?.workflow || cap.active?.image?.provider || '未配置' }}</el-descriptions-item>
                <el-descriptions-item label="当前视频服务">{{ cap.active?.video?.provider || '未配置' }}</el-descriptions-item>
                <el-descriptions-item label="H3 视频 API">
                  <el-tag size="small" :type="cap.h3.configured?'success':'warning'">{{ cap.h3.configured?'已配置':'未配置' }}</el-tag>
                </el-descriptions-item>
                <el-descriptions-item label="ffmpeg">
                  <el-tag size="small" :type="cap.ffmpeg.available?'success':'warning'">{{ cap.ffmpeg.available?'可用':'未安装（降级离线播放器）' }}</el-tag>
                  <span v-if="cap.ffmpeg.version" class="dm-muted" style="margin-left:6px;font-size:12px">{{ cap.ffmpeg.version.split(',')[0] }}</span>
                </el-descriptions-item>
              </el-descriptions>
              <el-button size="small" style="margin-top:10px" @click="probeMedia">重新探测</el-button>
            </div>
          </el-col>
        </el-row>
        <div class="dm-card" style="margin-top:16px">
          <h3 class="dm-gold" style="margin:0 0 12px">表行数</h3>
          <el-table :data="rows" size="small" max-height="360" border>
            <el-table-column prop="name" label="表" />
            <el-table-column prop="count" label="行数" width="90" />
          </el-table>
        </div>
      </el-tab-pane>
    </el-tabs>

    <!-- 服务商编辑弹窗（视频服务按 API / ComfyUI / 本机 Tela 分开显示） -->
    <el-dialog v-model="providerDialog" :title="providerDialogTitle" :width="isVideoTela ? '900px' : '760px'" top="4vh" class="dm-provider-dialog">
      <el-alert v-if="providerHint" type="info" :closable="false" show-icon :title="providerHint" style="margin-bottom:12px" />
      <el-form :model="providerForm" label-width="120px" size="small">
        <!-- 视频：第三方 API 服务商选择 -->
        <el-form-item v-if="isVideoApi" label="服务商">
          <el-select v-model="videoVendorChoice" style="width:100%" @change="applyVideoVendor">
            <el-option v-for="v in videoVendorOptions" :key="v.value" :label="v.label" :value="v.value" />
          </el-select>
        </el-form-item>
        <!-- 其他区：第三方预设 -->
        <el-form-item v-else-if="!isVideoProvider" label="第三方预设">
          <el-select v-model="dialogPresetChoice" placeholder="选择第三方后自动映射 API 地址" size="small" clearable filterable
                     style="width:100%" @change="pickDialogPreset">
            <el-option v-for="p in dialogPresets" :key="p.id" :label="`${p.name} · ${p.baseUrl}`" :value="p.id" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="providerOriginal" label="ID">
          <el-input :model-value="providerForm.id" disabled />
        </el-form-item>
        <el-form-item label="名称"><el-input v-model="providerForm.name" :placeholder="isVideoTela ? '如 本机 Tela' : (isVideoComfy ? '如 本机 Comfy / 仙宫实例' : '如 AI泡泡-H3创作')" /></el-form-item>
        <el-form-item v-if="!isVideoProvider" label="类型 (kind)">
          <el-select v-model="providerForm.kind" style="width:100%" filterable allow-create default-first-option>
            <el-option v-for="k in kindOptions" :key="k.value" :label="k.label" :value="k.value" />
          </el-select>
        </el-form-item>

        <!-- 视频：本机 Tela（不导入工作流，只配置引擎路径与采样参数） -->
        <TelaProviderFields v-if="isVideoTela" :form="providerForm" />

        <!-- 其余类型：API 地址 / Key 等 -->
        <template v-else>
          <el-form-item label="API 地址">
            <el-input v-model="providerForm.baseUrl" :placeholder="videoUrlPlaceholder">
              <template v-if="canFetchDialogModels" #append>
                <el-button :loading="dialogTesting" @click="refreshDialogModels">加载模型</el-button>
              </template>
            </el-input>
            <div v-if="isVideoApi && videoUrlHint" class="dm-muted" style="font-size:12px;line-height:1.6;margin-top:4px">{{ videoUrlHint }}</div>
          </el-form-item>
          <el-form-item label="API Key">
            <el-input v-model="providerForm.apiKey" type="password" show-password placeholder="填入后点右侧「测试并加载模型」">
              <template #append>
                <el-button :loading="dialogTesting" @click="testDialogProvider">测试并加载模型</el-button>
              </template>
            </el-input>
            <a v-if="isVideoApi && videoKeyUrl" :href="videoKeyUrl" target="_blank" rel="noopener" class="dm-muted" style="font-size:12px;margin-top:4px;display:inline-block">获取 API Key</a>
          </el-form-item>
          <el-form-item label="模型">
            <el-input v-model="providerForm.model" :placeholder="isVideoApi ? '选择视频模型' : ''" />
          </el-form-item>
          <el-form-item label="协议 api / apiMode">
            <el-select v-model="providerForm.api" filterable allow-create default-first-option clearable placeholder="openai-completions / images / videos / audio / music">
              <el-option v-for="m in ['openai-completions','anthropic-messages','images','videos','audio','music']" :key="m" :label="m" :value="m" />
            </el-select>
          </el-form-item>
          <el-form-item v-if="isVideoComfy" label="工作流">
            <div class="dm-muted" style="font-size:12px;line-height:1.6">
              需使用安装了 MiniMaxH3Director 的 ComfyUI（本机或远程）；与其他服务一样先加一行，点编辑后再导入工作流并勾选要暴露的参数；本机 Tela 不导入工作流。
            </div>
          </el-form-item>
          <el-form-item v-if="!isVideoProvider || canFetchDialogModels" label="模型列表">
            <el-input :model-value="listFieldText(providerForm, isVideoApi ? 'listedModels' : 'models')"
                      :placeholder="isVideoApi ? '逗号分隔（当前 Key 可用视频模型）' : '逗号分隔（openai-completions 用）'"
                      @input="v => setListField(providerForm, isVideoApi ? 'listedModels' : 'models', v)" />
          </el-form-item>
          <el-form-item v-if="dialogModels.length" label="在线模型">
            <el-input v-model="dialogModelKeyword" size="small" clearable
                      placeholder="输入关键字筛选模型（如 free / glm / qwen / claude）" style="margin-bottom:8px" />
            <div style="display:flex;align-items:center;gap:6px;margin-bottom:8px;flex-wrap:wrap">
              <span class="dm-muted" style="font-size:12px">匹配 {{ filteredDialogModels.length }} / {{ dialogModels.length }}：</span>
              <el-button v-for="kw in ['free','glm','qwen','claude','gpt']" :key="kw" link size="small"
                         :type="dialogModelKeyword === kw ? 'primary' : 'info'"
                         @click="dialogModelKeyword = dialogModelKeyword === kw ? '' : kw">{{ kw }}</el-button>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;max-height:150px;overflow:auto">
              <el-tag v-for="m in filteredDialogModels" :key="m" size="small" effect="plain" style="cursor:pointer"
                      :type="providerForm.model === m ? 'warning' : 'info'" @click="providerForm.model = m">{{ m }}</el-tag>
            </div>
            <div v-if="!filteredDialogModels.length" class="dm-muted" style="font-size:12px">没有匹配「{{ dialogModelKeyword }}」的模型，可换关键字或清空筛选。</div>
          </el-form-item>
        </template>
        <el-form-item v-if="dialogTestResult" label="连接结果">
          <el-alert :type="dialogTestResult.ok ? 'success' : 'error'" :closable="false" show-icon
                    :title="dialogTestResult.ok ? `连接成功 (HTTP ${dialogTestResult.status || 200}) · ${dialogModels.length} 个模型` : (dialogTestResult.error || '连接失败')" />
        </el-form-item>
        <el-form-item v-if="isVideoProvider && !providerOriginal && !isVideoComfy" label="设为默认">
          <el-switch v-model="providerForm.asDefault" />
        </el-form-item>
        <el-collapse>
          <el-collapse-item title="高级：完整服务商 JSON（可修改全部字段，如 Tela 采样参数）">
            <el-input v-model="providerJson" type="textarea" :rows="10" class="dm-code-input" />
            <div class="dm-muted" style="font-size:12px;margin-top:6px;line-height:1.6">
              修改此 JSON 后保存将以上方 JSON 为准；未修改则保留原有全部字段并仅覆盖上方表单项。保存前自动备份 <code>prompt_master.db</code>。
            </div>
          </el-collapse-item>
        </el-collapse>
      </el-form>
      <template #footer>
        <el-button @click="providerDialog=false">取消</el-button>
        <el-button @click="testDialogProvider" :loading="dialogTesting">测试连接</el-button>
        <el-button v-if="!isVideoTela" @click="refreshDialogModels" :loading="dialogTesting">刷新模型</el-button>
        <el-button type="primary" @click="saveProvider">保存</el-button>
      </template>
    </el-dialog>

    <!-- 工作流参数编辑弹窗 -->
    <WorkflowEditor v-if="workflowEdit" :section="workflowEditSection" :workflow="workflowEdit"
                    :providers="platform?.sections?.[workflowEditSection]?.providers || []"
                    @close="workflowEdit=null" @saved="workflowSaved" />

    <!-- 工作流导入弹窗 -->
    <el-dialog v-model="workflowDialog" :title="`导入 ${workflowSectionTitle} ComfyUI 工作流`" width="760px" top="4vh" class="dm-provider-dialog">
      <div class="dm-sub" style="margin-bottom:10px">{{ workflowImportHint }}</div>
      <div v-if="workflowSection === 'audio'" class="dm-sub" style="margin-bottom:10px;display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <span>Qwen3-TTS 的音色克隆分支（Qwen3VoiceClone + Base 模型）已内置，可直接导入，与「音色设计」并存。</span>
        <el-button size="small" type="success" plain @click="importVoiceClone">导入内置音色克隆工作流</el-button>
      </div>
      <el-form label-width="100px" size="small">
        <el-form-item label="名称"><el-input v-model="workflowName" placeholder="如：QwenImage2.1T2I-API" /></el-form-item>
        <el-form-item label="所属服务商">
          <el-select v-model="workflowProviderId" clearable filterable style="width:100%">
            <el-option v-for="p in workflowProviders" :key="p.id" :label="`${p.name} (${p.id})`" :value="p.id" />
          </el-select>
          <div v-if="!workflowProviders.length" class="dm-muted" style="font-size:12px;margin-top:4px">
            当前分类下暂无 ComfyUI 服务商，可先添加一台 ComfyUI，或直接导入工作流再绑定。
          </div>
        </el-form-item>
        <el-form-item label="工作流文件">
          <div class="wf-drop" :class="{ 'wf-drop-active': workflowDragging }"
               @dragover.prevent="workflowDragging = true" @dragleave.prevent="workflowDragging = false"
               @drop.prevent="onWorkflowDrop">
            <input ref="workflowFileInput" type="file" accept=".json,application/json" style="display:none"
                   @change="onWorkflowFileChange" />
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
              <el-button type="primary" plain size="small" @click="$refs.workflowFileInput?.click()">选择工作流 JSON 文件</el-button>
              <span class="dm-muted" style="font-size:12px">或把 .json 文件拖到这里</span>
            </div>
            <div v-if="workflowFileMeta" style="margin-top:8px;display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <el-tag size="small" type="success">{{ workflowFileMeta.name }}</el-tag>
              <span class="dm-muted" style="font-size:12px">
                {{ workflowFileMeta.size }} · {{ workflowFileMeta.nodes }} 个节点 · {{ workflowFileMeta.params }} 个可填参数
              </span>
            </div>
            <div v-else-if="workflowFileError" style="margin-top:8px;font-size:12px;color:#f56c6c">{{ workflowFileError }}</div>
          </div>
        </el-form-item>
        <el-collapse>
          <el-collapse-item title="高级：手动粘贴工作流 JSON">
            <el-input v-model="workflowJson" type="textarea" :rows="8" class="dm-code-input"
                      placeholder='粘贴 {"nodeId":{"class_type":"...","inputs":{...}}}' />
          </el-collapse-item>
        </el-collapse>
      </el-form>
      <template #footer>
        <el-button @click="workflowDialog=false">取消</el-button>
        <el-button type="primary" :disabled="!workflowFileMeta && !workflowJson.trim()" @click="saveWorkflow">导入并注册</el-button>
      </template>
    </el-dialog>
    <FolderPickerDialog v-model="workspacePickerOpen" title="选择平台工作空间目录"
                        :initial-path="workspaceDir" @confirm="saveWorkspace" />
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../api/client';
import ServiceSection from '../components/ServiceSection.vue';
import TelaProviderFields from '../components/TelaProviderFields.vue';
import WorkflowEditor from '../components/WorkflowEditor.vue';
import FolderPickerDialog from '../components/FolderPickerDialog.vue';
import { useRoute } from 'vue-router';
import { LLM_PRESETS, presetsForSection, findPreset, applyPresetToForm } from '../common/providerPresets';

const llmPresets = LLM_PRESETS;
const route = useRoute();

const tab = ref(['general', 'workspace', 'agent', 'image', 'audio', 'music', 'video', 'status'].includes(route.query.tab) ? route.query.tab : 'agent');
const platform = ref(null);
const voiceUsage = reactive({ designChoiceId: '', cloneChoiceId: '', dialogueMode: 'clone', h3AudioRef: true, bgMixMode: 'replace', voiceVolume: 1.25 });
const audioWorkflows = computed(() => platform.value?.sections?.audio?.workflows || []);
const health = ref(null);
const cfg = ref({});
const models = ref([]);
const cap = ref(null);
const saving = ref(false);
const testing = ref(false);
const testingH3 = ref(false);
const pullingModels = ref(false);
const workspaceDir = ref('');
const workspacePickerOpen = ref(false);
const panelLayout = ref(localStorage.getItem('dm_agent_panel_layout') || 'dock');
const general = reactive({
  appearance: 'dark', auto_launch: false, dm_swap_read_timeout_sec: 30,
  dm_comfy_url: 'http://127.0.0.1:8188', dm_comfy_api_key: '', dm_idle_shutdown_min: 10,
  git_proxy_switch: false, xflow_app_key: '',
  pm_xflow_base_url: 'https://api.xflow.cc/v1', pm_xflow_model: 'gemini-3-flash-preview-nothinking',
  pm_baidu_app_id: '', pm_baidu_secret: '',
});
const agentForm = reactive({ historyWindow: 40, recursionLimit: 16, concurrency: 1, summaryMemory: false, stageCards: false, timeoutSec: 1800, maxTokens: 32768, defaultProvider: '' });
const agentBuiltin = reactive({ zhipu: {}, ollama: {} });
const llmStatus = reactive({ ok: false, error: '' });
const pulledModels = ref([]);
const pickedModel = ref('');
const presetChoice = ref('');
const dialogPresetChoice = ref('');
const cfgPresetChoice = ref('');

const llmProviders = computed(() => platform.value?.sections?.agent?.llmProviders || platform.value?.sections?.basic?.llmProviders || []);
const replyTimeoutMin = computed({
  get: () => Math.max(1, Math.round((Number(agentForm.timeoutSec) || 1800) / 60)),
  set: v => { agentForm.timeoutSec = Math.max(60, Math.round((Number(v) || 1) * 60)); },
});
// 与原版 configuredRows 一致：默认服务商只能从已配置的自定义服务商 / 内置服务商 / WebGUI 兜底中选；
// 第三方预设只是添加模板，需先落地为自定义服务商（填 API Key）后才能成为 Agent 默认服务商。
const providerOptions = computed(() => [
  ...llmProviders.value.map(p => ({ value: `custom:${p.id}`, label: `${p.name} (${p.id})` })),
  { value: 'builtin:zhipu', label: '内置 · 智谱 GLM (zhipu)' },
  { value: 'builtin:ollama', label: '内置 · Ollama (ollama)' },
  { value: 'config', label: 'config.json（WebGUI 独立兜底）' },
]);
const rows = computed(() => Object.entries(health.value?.stats || {}).map(([name, count]) => ({ name, count })));

const kindOptions = [
  { label: 'OpenAI 兼容 LLM', value: 'openai-completions' },
  { label: 'Anthropic Messages', value: 'anthropic-messages' },
  { label: 'ComfyUI', value: 'comfyui' },
  { label: '本机 Tela', value: 'tela' },
  { label: 'MiniMax 官方 / H3', value: 'minimax' },
  { label: 'AI泡泡 H3 / Muse', value: 'aipopo' },
  { label: 'HTTP 接口 (YuE2 等)', value: 'http' },
  { label: '智谱', value: 'zhipu' },
  { label: 'Ollama 本地', value: 'ollama' },
  { label: '自定义', value: 'custom' },
];

const providerDialog = ref(false);
const providerSection = ref('image');
const providerForm = ref({});
const providerOriginal = ref(null);
const dialogPresets = computed(() => presetsForSection(providerSection.value));
const providerJson = ref('');
let providerJsonInitial = '';
const dialogModels = ref([]);
const dialogModelKeyword = ref('');
const filteredDialogModels = computed(() => {
  const kw = String(dialogModelKeyword.value || '').trim().toLowerCase();
  const list = kw ? dialogModels.value.filter(m => String(m).toLowerCase().includes(kw)) : dialogModels.value;
  return list.slice(0, 120);
});
const dialogTestResult = ref(null);
const dialogTesting = ref(false);
const sectionLabel = computed(() => ({ llm: '模型', image: '图片', audio: '音频', video: '视频', music: '音乐' }[providerSection.value] || ''));

// 视频服务的三类添加入口：API 服务商 / 本机 Tela / ComfyUI（与原版一致，分开配置）
const videoVendorOptions = [
  { value: 'minimax', label: 'MiniMax 官方' },
  { value: 'aipopo', label: 'AI泡泡-H3创作' },
  { value: 'muse', label: 'AI泡泡-Muse' },
  { value: 'custom', label: '自定义 / OpenAI 兼容 API' },
];
const videoVendorChoice = ref('minimax');
const isVideoProvider = computed(() => providerSection.value === 'video');
const isVideoTela = computed(() => isVideoProvider.value && providerForm.value.kind === 'tela');
const isVideoComfy = computed(() => isVideoProvider.value && providerForm.value.kind === 'comfyui');
const isVideoApi = computed(() => isVideoProvider.value && !isVideoTela.value && !isVideoComfy.value);
const canFetchDialogModels = computed(() => {
  if (!isVideoProvider.value) return true;
  return ['aipopo', 'muse', 'custom'].includes(providerForm.value.kind);
});
const providerDialogTitle = computed(() => {
  if (isVideoProvider.value) {
    if (providerOriginal.value) return '编辑视频服务商';
    if (isVideoTela.value) return '添加本机 Tela';
    if (isVideoComfy.value) return '添加 ComfyUI';
    return '添加 API 服务商';
  }
  return `${sectionLabel.value} · ${providerOriginal.value ? '编辑' : '添加'}服务商`;
});
const videoUrlHint = computed(() => {
  const k = providerForm.value.kind;
  if (k === 'comfyui') return 'http://127.0.0.1:8189';
  if (k === 'minimax') return 'MiniMax 官方根地址，填 https://api.minimax.cn 。';
  if (k === 'aipopo') return 'AI泡泡根地址，填 https://direct-api.aipopo.top/v1 。Key 用泡泡 H3 创作分组。模型列表以当前 Key 拉取结果为准。';
  if (k === 'muse') return 'AI泡泡根地址，填 https://direct-api.aipopo.top/v1 。Key 用「Muse 视频」分组。模型固定为 muse-video-2.0。';
  return '填写 API 根地址（推荐带 /v1，需符合 OpenAI 兼容协议）。';
});
const videoUrlPlaceholder = computed(() => {
  const k = providerForm.value.kind;
  if (k === 'comfyui') return 'http://127.0.0.1:8189';
  if (k === 'minimax') return 'https://api.minimax.cn';
  if (k === 'aipopo' || k === 'muse') return 'https://direct-api.aipopo.top/v1';
  return 'https://example.com/v1';
});
const videoKeyUrl = computed(() => {
  const k = providerForm.value.kind;
  if (k === 'minimax') return 'https://platform.minimax.cn/user-center/basic-information/interface-key';
  if (k === 'aipopo' || k === 'muse') return 'https://direct-api.aipopo.top/keys';
  return '';
});
function listFieldText(form, key) {
  const v = form?.[key];
  return Array.isArray(v) ? v.join(', ') : (v ? String(v) : '');
}
function setListField(form, key, val) {
  form[key] = String(val || '').split(',').map(s => s.trim()).filter(Boolean);
}
function applyVideoVendor(kind) {
  const k = String(kind || 'minimax');
  const presets = {
    minimax: { kind: 'minimax', name: 'Minimax官方', baseUrl: 'https://api.minimax.cn', model: 'MiniMax-H3', api: 'videos' },
    aipopo: { kind: 'aipopo', name: 'AI泡泡-H3创作', baseUrl: 'https://direct-api.aipopo.top/v1', model: 'paopao-h3-creative-fast', api: 'videos' },
    muse: { kind: 'muse', name: 'AI泡泡-Muse', baseUrl: 'https://direct-api.aipopo.top/v1', model: 'muse-video-2.0', api: 'videos' },
    custom: { kind: 'custom', name: '自定义视频 API', baseUrl: '', model: '', api: 'videos' },
  };
  const preset = presets[k] || presets.minimax;
  Object.assign(providerForm.value, preset, { listedModels: [] });
  videoVendorChoice.value = k;
  dialogModels.value = [];
  dialogModelKeyword.value = '';
  dialogTestResult.value = null;
  presetHint.value = '';
}

const workflowDialog = ref(false);
const workflowSection = ref('image');
const workflowName = ref('');
const workflowProviderId = ref('');
const workflowJson = ref('');
const workflowEdit = ref(null);
const workflowEditSection = ref('image');
const workflowFileInput = ref(null);
const workflowFileContent = ref('');
const workflowFileMeta = ref(null);
const workflowFileError = ref('');
const workflowDragging = ref(false);

const workflowSectionTitle = computed(() => ({ image: '图片', audio: '音频', music: '音乐', video: '视频' }[workflowSection.value] || '图片'));
const workflowProviders = computed(() => (platform.value?.sections?.[workflowSection.value]?.providers || []).filter(p => p.kind === 'comfyui'));
const workflowImportHint = computed(() => {
  if (workflowSection.value === 'music') return '音乐 ComfyUI 请用「Save (API Format)」导出 JSON，导入后自动标出「风格 / 歌词 / 时长」；含子图需先在 ComfyUI 中展开为 API 格式。';
  if (workflowSection.value === 'video') return '视频 ComfyUI 请用「Save (API Format)」导出 JSON（{"nodeId":{"class_type":"…","inputs":{…}}}），导入后勾选要暴露的参数；本机 Tela 与第三方 API 不导入工作流。';
  if (workflowSection.value === 'audio') return '音频 ComfyUI 请用「Save (API Format)」导出 JSON，导入后标出正向提示词与角色音色参数；含子图需先展开。';
  return '支持 ComfyUI「Save (API Format)」导出的 JSON（{"nodeId":{"class_type":"…","inputs":{…}}}）；含子图需先展开，导入后自动解析可填写参数。';
});

const presetHint = ref('');
const providerHint = computed(() => {
  const k = providerForm.value.kind;
  if (presetHint.value) return presetHint.value;
  if (providerSection.value === 'video') {
    if (k === 'comfyui') return '需使用安装了 MiniMaxH3Director 的 ComfyUI（本机或远程）；与其他服务一样先加一行，点编辑后再导入工作流并勾选要暴露的参数；ComfyUI 不可设为视频默认服务。';
    if (k === 'tela') return '本机 Tela：选择引擎和模型目录，配置采样与显存/缓存参数，不导入工作流；这里的参数会写入下一次出片。';
    return '添加 API 服务商时选择 MiniMax 官方、AI泡泡-H3创作或 AI泡泡-Muse，填写 Base URL / API Key / 模型后保存。';
  }
  if (providerSection.value === 'llm') return '在这里填写 Base URL / API Key / 模型后点「保存」，即新增一条自定义服务商，保存后出现在「Agent 设置 → 自定义 API 服务商」列表中；也可先选第三方预设自动填入地址再修改。';
  if (providerSection.value === 'music' && k === 'comfyui') return '添加一台 ComfyUI，导入「Save (API Format)」导出的音乐工作流；风格、歌词和时长会自动标好。';
  if (k === 'comfyui') return providerSection.value === 'audio'
    ? 'ComfyUI 音频服务：添加服务商后导入音频工作流，并勾选/标出正向提示词参数；角色音色和音频页都会使用这里的配置。工作流请用 ComfyUI「Save (API Format)」导出（节点映射 JSON），含子图需先展开。'
    : 'ComfyUI 图片服务：添加服务商后导入工作流并勾选要暴露的参数；工作流请用 ComfyUI「Save (API Format)」导出（节点映射 JSON），含子图需先展开。导入后可在「编辑参数 → 工作流图 JSON」直接修改图并同步参数。';
  if (k === 'http') return 'HTTP 音乐接口：生成时 POST JSON {style, lyrics, durationSec}；返回音频二进制，或 JSON 中的 url / audioUrl / audio_url。测试连接不会发起生成。';
  if (k === 'tela') return '本机 Tela：选择引擎与模型目录，配置采样与显存/缓存参数，不导入工作流；这里的参数会写入下一次出片。';
  if (k === 'minimax') return 'MiniMax 官方：API 地址填 https://api.minimax.cn；H3/Highspeed/Lite 时长 4–15 秒，Max 5–15 秒；本机参考图/视频/音频会先上传。';
  if (k === 'aipopo') return 'AI泡泡：Muse 视频分组的 Key 用于 Muse（1–60 秒，720p）；H3 创作分组的 Key 用于 AI泡泡-H3 创作；模型列表随中转站变化。';
  return '';
});

function applyAgentSettings(a = {}) {
  agentForm.historyWindow = Number(a.historyWindow) || 40;
  agentForm.recursionLimit = Number(a.recursionLimit) || 16;
  agentForm.concurrency = Number(a.concurrency) || 1;
  agentForm.summaryMemory = a.summaryMemory === true;
  agentForm.stageCards = a.stageCards === true;
  agentForm.timeoutSec = Number(a.timeoutSec) || 1800;
  agentForm.maxTokens = Number(a.maxTokens) || 32768;
  agentForm.defaultProvider = a.defaultProvider || '';
  const z = a.zhipu || {};
  const o = a.ollama || {};
  agentBuiltin.zhipu = { enabled: z.enabled !== false, hidden: z.hidden !== false, baseUrl: z.baseUrl || 'https://open.bigmodel.cn/api/paas/v4', apiKey: z.apiKey || '', expandModel: z.expandModel || 'glm-4-flash-250414', reverseModel: z.reverseModel || 'glm-4v-flash', models: Array.isArray(z.models) ? z.models : [] };
  agentBuiltin.ollama = { enabled: o.enabled !== false, hidden: !!o.hidden, baseUrl: o.baseUrl || 'http://127.0.0.1:11434/v1', apiKey: o.apiKey || '', expandModel: o.expandModel || 'qwen3.5', reverseModel: o.reverseModel || 'qwen3.5', models: Array.isArray(o.models) ? o.models : [] };
}

function currentProvider() {
  const key = String(agentForm.defaultProvider || '');
  if (key === 'builtin:zhipu' || key === 'zhipu') {
    const b = platform.value?.sections?.agent?.zhipu || {};
    return { id: 'zhipu', model: b.expandModel || b.reverseModel || b.models?.[0] || '', models: b.models || [] };
  }
  if (key === 'builtin:ollama' || key === 'ollama') {
    const b = platform.value?.sections?.agent?.ollama || {};
    return { id: 'ollama', model: b.expandModel || b.reverseModel || b.models?.[0] || '', models: b.models || [] };
  }
  const rawId = key.replace(/^custom:/, '');
  const p = llmProviders.value.find(x => String(x.id) === rawId);
  if (p) {
    const models = Array.isArray(p.models) ? p.models.map(m => typeof m === 'string' ? m : m.name).filter(Boolean) : [];
    return { id: p.id, model: p.model || p.expandModel || p.reverseModel || models[0] || '', models };
  }
  return { id: 'config', model: cfg.value?.llm?.model || '', models: [] };
}
function syncCurrentModel() {
  const p = currentProvider();
  pulledModels.value = p.models || [];
  pickedModel.value = p.model || '';
}

async function load() {
  platform.value = await api.platformSettings().catch(() => ({ available: false }));
  const p = platform.value || {};
  Object.assign(voiceUsage, p.sections?.audio?.voiceUsage || {});
  workspaceDir.value = p.sections?.workspace?.workspace_dir || p.sections?.basic?.workspace_dir || '';
  const g = p.sections?.general || {};
  Object.assign(general, {
    appearance: g.appearance || 'dark',
    auto_launch: g.auto_launch === true || String(g.auto_launch) === '1',
    dm_swap_read_timeout_sec: Number(g.dm_swap_read_timeout_sec) || 30,
    dm_comfy_url: g.dm_comfy_url || 'http://127.0.0.1:8188',
    dm_comfy_api_key: g.dm_comfy_api_key || '',
    dm_idle_shutdown_min: Number(g.dm_idle_shutdown_min) || 10,
    git_proxy_switch: g.git_proxy_switch === true || String(g.git_proxy_switch) === '1',
    xflow_app_key: g.xflow_app_key || '',
    pm_xflow_base_url: g.pm_xflow_base_url || 'https://api.xflow.cc/v1',
    pm_xflow_model: g.pm_xflow_model || 'gemini-3-flash-preview-nothinking',
    pm_baidu_app_id: g.pm_baidu_app_id || '',
    pm_baidu_secret: g.pm_baidu_secret || '',
  });
  applyAgentSettings(p.sections?.agent || {});
  health.value = await api.health().catch(() => null);
  cfg.value = await api.getConfig().catch(() => ({}));
  syncCurrentModel();
  models.value = (await api.listModels().catch(() => ({ models: [] }))).models || [];
  cap.value = await api.mediaCapabilities().catch(() => null);
}
onMounted(load);

async function saveGeneral() {
  saving.value = true;
  try {
    const patch = {
      appearance: general.appearance,
      auto_launch: general.auto_launch ? '1' : '0',
      dm_swap_read_timeout_sec: general.dm_swap_read_timeout_sec,
      dm_comfy_url: general.dm_comfy_url,
      dm_comfy_api_key: general.dm_comfy_api_key,
      dm_idle_shutdown_min: general.dm_idle_shutdown_min,
      git_proxy_switch: general.git_proxy_switch ? '1' : '0',
      xflow_app_key: general.xflow_app_key,
      pm_xflow_base_url: general.pm_xflow_base_url,
      pm_xflow_model: general.pm_xflow_model,
      pm_baidu_app_id: general.pm_baidu_app_id,
      pm_baidu_secret: general.pm_baidu_secret,
    };
    const r = await api.updatePlatformSettings(patch);
    ElMessage.success(`已保存（备份：${r.backup?.split(/[\\/]/).pop()}）`);
    await load();
  } catch (e) { ElMessage.error(e.message || '保存失败'); }
  finally { saving.value = false; }
}
async function changeWorkspace() {
  workspacePickerOpen.value = true;
}
async function saveWorkspace(path) {
  try {
    const r = await api.updatePlatformSettings({ workspace_dir: path });
    ElMessage.success(`已更新工作空间目录（备份：${r.backup?.split(/[\\/]/).pop()}）`);
    await load();
  } catch (e) { ElMessage.error(e.response?.data?.error || e.message || '保存失败'); }
}
async function saveAgentSettings() {
  saving.value = true;
  try {
    const patch = {
      historyWindow: agentForm.historyWindow,
      recursionLimit: agentForm.recursionLimit,
      concurrency: agentForm.concurrency,
      summaryMemory: agentForm.summaryMemory,
      stageCards: agentForm.stageCards,
      timeoutSec: agentForm.timeoutSec,
      maxTokens: agentForm.maxTokens,
      defaultProvider: agentForm.defaultProvider,
    };
    const r = await api.saveAgentSettings(patch);
    const key = String(agentForm.defaultProvider || '');
    if (key && key !== 'config') {
      const pid = key.replace(/^(custom|builtin):/, '');
      if (llmProviders.value.some(p => p.id === pid) || ['zhipu', 'ollama'].includes(pid)) {
        await api.selectLlm({ provider: key, model: pickedModel.value || undefined }).catch(() => {});
      }
    }
    ElMessage.success(`Agent 设置已保存（备份：${r.backup?.split(/[\\/]/).pop()}）`);
    await load();
  } catch (e) { ElMessage.error(e.message || '保存失败'); }
  finally { saving.value = false; }
}
function savePanelLayout(v) {
  localStorage.setItem('dm_agent_panel_layout', v);
  window.dispatchEvent(new CustomEvent('dm-agent-panel-layout', { detail: v }));
}
async function saveBuiltinProviders() {
  saving.value = true;
  try {
    const patch = {};
    for (const [prefix, data] of [['pm_zhipu', agentBuiltin.zhipu], ['pm_ollama', agentBuiltin.ollama]]) {
      patch[`${prefix}_enabled`] = data.enabled ? '1' : '0';
      patch[`${prefix}_hidden`] = data.hidden ? '1' : '0';
      patch[`${prefix}_base_url`] = data.baseUrl || '';
      patch[`${prefix}_api_key`] = data.apiKey || '';
      patch[`${prefix}_expand_model`] = data.expandModel || '';
      patch[`${prefix}_reverse_model`] = data.reverseModel || '';
      patch[`${prefix}_models`] = data.models || [];
    }
    const r = await api.updatePlatformSettings(patch);
    ElMessage.success(`内置服务商已保存（备份：${r.backup?.split(/[\\/]/).pop()}）`);
    await load();
  } catch (e) { ElMessage.error(e.message || '保存失败'); }
  finally { saving.value = false; }
}
function activeLlmOverride() {
  const id = agentForm.defaultProvider || '';
  if (id && id !== 'config') return { providerId: id, model: pickedModel.value || undefined };
  return { baseUrl: cfg.value?.llm?.baseUrl, apiKey: cfg.value?.llm?.apiKey, model: pickedModel.value || undefined };
}
async function testLlm() {
  testing.value = true;
  llmStatus.ok = false; llmStatus.error = '';
  try {
    const r = await api.testLlm(activeLlmOverride());
    if (r.ok) { llmStatus.ok = true; llmStatus.model = r.model; pulledModels.value = r.models?.length ? r.models : pulledModels.value; ElMessage.success(`连接成功：${r.model}`); }
    else { llmStatus.error = r.error || '连接失败'; if (r.models?.length) pulledModels.value = r.models; ElMessage.warning(llmStatus.error); }
  } catch (e) { llmStatus.error = e.message; ElMessage.error(e.message); }
  finally { testing.value = false; }
}
async function pullLlmModels() {
  pullingModels.value = true;
  try {
    const r = await api.listLlmModelsByProvider(activeLlmOverride());
    pulledModels.value = r.models || [];
    if (pulledModels.value.length) ElMessage.success(`拉取到 ${pulledModels.value.length} 个模型`);
    else ElMessage.warning(r.error || '未获取到模型');
  } catch (e) { ElMessage.error(e.message); }
  finally { pullingModels.value = false; }
}
async function test(p) {
  try {
    const r = await api.testPlatformProvider(p);
    if (r.ok) { if (r.models?.length) dialogModels.value = r.models; ElMessage.success(`已连通 ${r.url || p.baseUrl} (HTTP ${r.status || 200}) · ${r.models?.length || 0} 个模型`); }
    else ElMessage.warning(r.error || '连接失败');
  } catch (e) { ElMessage.error(e.message); }
}
async function refreshSectionModels(section, row) {
  try {
    const r = await api.platformProviderModels(row);
    if (!r.ok) { ElMessage.warning(r.error || '未获取到模型'); return; }
    const models = r.models || [];
    if (!models.length) { ElMessage.warning('连接成功但该服务未返回模型列表'); return; }
    await api.upsertProvider(section, { ...row, models });
    ElMessage.success(`已刷新「${row.name}」：${models.length} 个模型`);
    await load();
  } catch (e) { ElMessage.error(e.message); }
}
function refreshProviderModels(row) { return refreshSectionModels('llm', row); }
async function testDialogProvider() {
  const form = dialogFormPayload();
  if (form.kind !== 'tela' && !form.baseUrl) { ElMessage.warning('请先填写 API 地址或选择第三方预设'); return; }
  dialogTesting.value = true;
  dialogTestResult.value = null;
  try {
    const r = await api.testPlatformProvider(form);
    dialogTestResult.value = r;
    if (r.models?.length) {
      dialogModels.value = r.models;
      if (!providerForm.value.model) providerForm.value.model = r.models[0];
      if (isVideoApi.value) providerForm.value.listedModels = [...r.models];
      else providerForm.value.models = [...r.models];
    }
    if (r.ok) ElMessage.success(`连接成功${r.models?.length ? ` · 已加载 ${r.models.length} 个模型` : ''}`);
    else ElMessage.warning(r.error || '连接失败');
  } catch (e) { dialogTestResult.value = { ok: false, error: e.message }; ElMessage.error(e.message); }
  finally { dialogTesting.value = false; }
}
async function refreshDialogModels() {
  const form = dialogFormPayload();
  if (form.kind !== 'tela' && !form.baseUrl) { ElMessage.warning('请先填写 API 地址或选择第三方预设'); return; }
  dialogTesting.value = true;
  dialogTestResult.value = null;
  dialogModelKeyword.value = '';
  try {
    const r = form.kind === 'tela' ? await api.testPlatformProvider(form) : await api.platformProviderModels(form);
    dialogModels.value = r.models || [];
    if (r.ok && dialogModels.value.length) {
      if (!providerForm.value.model) providerForm.value.model = dialogModels.value[0];
      if (isVideoApi.value) providerForm.value.listedModels = [...dialogModels.value];
      else providerForm.value.models = [...dialogModels.value];
      dialogTestResult.value = { ok: true, status: r.status };
      ElMessage.success(`拉取到 ${dialogModels.value.length} 个模型，已填入模型列表`);
    } else {
      dialogTestResult.value = { ok: false, error: r.error || '未获取到模型' };
      ElMessage.warning(r.error || '未获取到模型');
    }
  } catch (e) { dialogTestResult.value = { ok: false, error: e.message }; ElMessage.error(e.message); }
  finally { dialogTesting.value = false; }
}
function dialogFormPayload() {
  const f = { ...providerForm.value };
  if (f.kind === 'tela') f.baseUrl = `http://127.0.0.1:${Number(f.port) || 8765}`;
  return f;
}
function applyBuiltinCredentials(p) {
  if (providerSection.value !== 'llm' || !p) return;
  const b = p.id === 'zhipu' ? platform.value?.sections?.agent?.zhipu : p.id === 'ollama' ? platform.value?.sections?.agent?.ollama : null;
  if (b?.apiKey && !providerForm.value.apiKey) providerForm.value.apiKey = b.apiKey;
  if (b?.expandModel && !providerForm.value.model) providerForm.value.model = b.expandModel;
  dialogModels.value = (p.models || []).map(m => typeof m === 'string' ? m : m.name).filter(Boolean);
  dialogModelKeyword.value = '';
  if (providerForm.value.baseUrl && providerForm.value.apiKey) refreshDialogModels();
}
function setPickedModel(m) { if (m) pickedModel.value = m; }
function pickDialogPreset(id) {
  const p = findPreset(id);
  if (!p) return;
  applyPresetToForm(providerForm.value, p);
  presetHint.value = p.hint || '';
  dialogTestResult.value = null;
  applyBuiltinCredentials(p);
}
function pickCfgPreset(id) {
  const p = findPreset(id);
  if (!p) return;
  cfg.value = { ...cfg.value, llm: { ...(cfg.value?.llm || {}), baseUrl: p.baseUrl } };
  if (p.models?.length && !cfg.value.llm.model) cfg.value.llm.model = p.models[0];
  ElMessage.info(`已映射 ${p.name}：${p.baseUrl}`);
}
function addFromPreset(id) {
  const p = findPreset(id);
  presetChoice.value = '';
  if (!p) return;
  openProvider('llm');
  dialogPresetChoice.value = p.id;
  applyPresetToForm(providerForm.value, p);
  presetHint.value = p.hint || '';
  applyBuiltinCredentials(p);
}
async function save() {
  saving.value = true;
  try { cfg.value = await api.saveConfig(cfg.value); health.value = await api.health(); ElMessage.success('WebGUI 配置已保存'); }
  catch (e) { ElMessage.error(e.message || '保存失败'); }
  finally { saving.value = false; }
}
async function saveH3() {
  saving.value = true;
  try {
    cfg.value = await api.saveConfig({ h3: { ...cfg.value.h3, apiKey: cfg.value.h3.apiKey || '••••••' } });
    cfg.value.h3.apiKey = '';
    cap.value = await api.mediaCapabilities();
    ElMessage.success('H3 视频 API 配置已保存');
  } catch (e) { ElMessage.error(e.message || '保存失败'); }
  finally { saving.value = false; }
}
async function testH3() {
  testingH3.value = true;
  try {
    await api.saveConfig({ h3: cfg.value.h3 });
    const r = await api.testH3Config();
    cap.value = await api.mediaCapabilities();
    if (r.ok) ElMessage.success(`H3 端点可达：${r.url} (HTTP ${r.status})`);
    else ElMessage.warning(r.error || `H3 测试失败 (HTTP ${r.status})`);
  } catch (e) { ElMessage.error(e.message || '测试失败'); }
  finally { testingH3.value = false; }
}
async function probeMedia() {
  try { cap.value = await api.mediaCapabilities(); ElMessage.success('媒体能力已更新'); }
  catch (e) { ElMessage.error(e.message || '探测失败'); }
}
async function testProvider() {
  testing.value = true;
  try {
    const r = await api.testConfig();
    if (r.models?.length) models.value = r.models;
    if (r.ok) ElMessage.success(`连接成功：${r.model}`);
    else ElMessage.warning(r.error || '连接失败');
  } catch (e) { ElMessage.error(e.message || '测试失败'); }
  finally { testing.value = false; }
}
function videoDefaultForm(kind, hasProviders) {
  if (kind === 'tela') return {
    kind: 'tela', name: '本机 Tela', baseUrl: 'http://127.0.0.1:8765', port: 8765,
    binPath: '', modelDir: '', comfyModels: '', vramBudget: 'auto', vramMode: 'resident',
    models: {}, tela: {}, api: 'videos', asDefault: !hasProviders,
  };
  if (kind === 'comfyui') return {
    kind: 'comfyui', name: '本机 ComfyUI / 导演台', baseUrl: 'http://127.0.0.1:8189',
    api: 'images', models: [], asDefault: false,
  };
  const apiPresets = {
    minimax: { kind: 'minimax', name: 'Minimax官方', baseUrl: 'https://api.minimax.cn', model: 'MiniMax-H3' },
    aipopo: { kind: 'aipopo', name: 'AI泡泡-H3创作', baseUrl: 'https://direct-api.aipopo.top/v1', model: 'paopao-h3-creative-fast' },
    muse: { kind: 'muse', name: 'AI泡泡-Muse', baseUrl: 'https://direct-api.aipopo.top/v1', model: 'muse-video-2.0' },
  };
  return { kind: 'minimax', ...(apiPresets[kind] || apiPresets.minimax), api: 'videos', listedModels: [], asDefault: !hasProviders };
}
function openProvider(section, row = null, kind = null) {
  providerSection.value = section;
  providerOriginal.value = row;
  presetHint.value = '';
  dialogModels.value = [];
  dialogModelKeyword.value = '';
  dialogTestResult.value = null;
  if (section === 'video') {
    const hasProviders = (platform.value?.sections?.video?.providers || []).length > 0;
    providerForm.value = row ? { ...row }
      : { name: '', apiKey: '', model: '', ...videoDefaultForm(kind || 'minimax', hasProviders) };
    const k = providerForm.value.kind;
    videoVendorChoice.value = ['minimax', 'aipopo', 'muse', 'custom'].includes(k) ? k : 'minimax';
    dialogPresetChoice.value = '';
  } else {
    dialogPresetChoice.value = row ? (presetsForSection(section).find(p => p.baseUrl === row.baseUrl)?.id || '') : '';
    const defaults = {
      llm: { kind: 'openai-completions', baseUrl: 'http://127.0.0.1:3425/v1', api: 'openai-completions', apiMode: '', models: [] },
      image: { kind: 'comfyui', baseUrl: 'http://127.0.0.1:8189', apiMode: 'images', models: [] },
      audio: { kind: 'comfyui', baseUrl: 'http://127.0.0.1:8189', apiMode: 'audio', models: [] },
      music: { kind: 'comfyui', baseUrl: 'http://127.0.0.1:8188', apiMode: 'music', models: [] },
    }[section] || { kind: 'comfyui', baseUrl: '', apiMode: '', models: [] };
    providerForm.value = row ? { ...row } : { name: '', apiKey: '', model: '', ...defaults };
  }
  providerJsonInitial = row ? JSON.stringify(row, null, 2) : '';
  providerJson.value = providerJsonInitial;
  providerDialog.value = true;
}
async function saveProvider() {
  const section = providerSection.value;
  let payload;
  if (providerJson.value.trim() && providerJson.value !== providerJsonInitial) {
    try { payload = JSON.parse(providerJson.value); }
    catch (e) { ElMessage.error(`完整 JSON 解析失败：${e.message}`); return; }
    if (providerOriginal.value?.id && !payload.id) payload.id = providerOriginal.value.id;
  } else {
    payload = { ...(providerOriginal.value || {}), ...providerForm.value };
  }
  const shouldSetDefault = section === 'video' && !providerOriginal.value && providerForm.value.asDefault === true;
  if (shouldSetDefault && providerForm.value.kind === 'comfyui') {
    ElMessage.warning('请先上传工作流，再设为默认');
    return;
  }
  delete payload.asDefault;
  if (section === 'video') {
    if (!payload.name) { ElMessage.warning('请填写服务商名称'); return; }
    if (payload.kind === 'tela') {
      if (!payload.binPath) { ElMessage.warning('请选择 tela.exe'); return; }
      payload.port = Number(payload.port) || 8765;
      payload.baseUrl = `http://127.0.0.1:${payload.port}`;
      if (!payload.models || typeof payload.models !== 'object' || Array.isArray(payload.models)) payload.models = {};
      if (!payload.tela || typeof payload.tela !== 'object' || Array.isArray(payload.tela)) payload.tela = {};
      payload.api = 'videos';
    } else {
      if (!payload.baseUrl) { ElMessage.warning('请填写 API 地址'); return; }
      if (payload.kind === 'comfyui') payload.api = 'images';
      if (payload.kind === 'aipopo' || payload.kind === 'muse') {
        if (!Array.isArray(payload.listedModels)) payload.listedModels = [];
        if (!payload.model) payload.model = payload.kind === 'aipopo' ? 'paopao-h3-creative-fast' : 'muse-video-2.0';
      }
    }
  } else {
    if (section === 'llm' && payload.model && Array.isArray(payload.models) && !payload.models.includes(payload.model)) {
      payload.models = [...payload.models, payload.model];
    }
    if (!payload.name) { ElMessage.warning('请填写服务商名称'); return; }
    if (!payload.baseUrl) { ElMessage.warning('请填写 API 地址'); return; }
    if (section === 'music' && payload.kind === 'comfyui') payload.api = 'images';
  }
  try {
    const r = await api.upsertProvider(section, payload);
    if (shouldSetDefault) await api.setDefault(section, r.provider.id);
    providerDialog.value = false;
    ElMessage.success(shouldSetDefault ? '已保存并设为默认' : '服务商已保存');
    await load();
  }
  catch (e) { ElMessage.error(e.message || '保存失败'); }
}
async function removeProvider(section, row) {
  try { await ElMessageBox.confirm(`确定删除服务商「${row.name}」？`, '确认'); }
  catch { return; }
  try { await api.deleteProvider(section, row.id); ElMessage.success('已删除'); await load(); }
  catch (e) { ElMessage.error(e.message || '删除失败'); }
}
async function setDefault(section, value) {
  try { await api.setDefault(section, value); ElMessage.success('默认服务已更新'); await load(); }
  catch (e) { ElMessage.error(e.message || '设置失败'); }
}
async function saveVoiceUsage() {
  try {
    const r = await api.saveVoiceUsage({ ...voiceUsage });
    Object.assign(voiceUsage, r?.voiceUsage || {});
    ElMessage.success('音色使用配置已保存');
    await load();
  } catch (e) { ElMessage.error(e.message || '保存音色配置失败'); }
}
function openWorkflow(section, providerId = '') {
  workflowSection.value = section;
  workflowName.value = '';
  const comfyProviders = (platform.value?.sections?.[section]?.providers || []).filter(p => p.kind === 'comfyui');
  workflowProviderId.value = providerId || comfyProviders[0]?.id || '';
  workflowJson.value = '';
  workflowFileContent.value = '';
  workflowFileMeta.value = null;
  workflowFileError.value = '';
  workflowDragging.value = false;
  if (workflowFileInput.value) workflowFileInput.value.value = '';
  workflowDialog.value = true;
}
function inspectWorkflowText(text, fileName) {
  try {
    const doc = JSON.parse(text);
    const entries = Object.entries(doc && typeof doc === 'object' && !Array.isArray(doc) ? doc : {})
      .filter(([, n]) => n && typeof n === 'object' && n.class_type && n.inputs && !Array.isArray(n.inputs));
    if (!entries.length) throw new Error('未检测到 class_type/inputs 节点，请在 ComfyUI 用「Save (API Format)」导出 JSON');
    const params = entries.reduce((sum, [, n]) => sum + Object.values(n.inputs).filter(v => !Array.isArray(v)).length, 0);
    workflowFileMeta.value = {
      name: fileName,
      size: `${(new Blob([text]).size / 1024).toFixed(1)} KB`,
      nodes: entries.length,
      params,
    };
    workflowFileError.value = '';
    if (!workflowName.value) workflowName.value = String(fileName || '').replace(/\.json$/i, '') || '未命名工作流';
    return true;
  } catch (e) {
    workflowFileMeta.value = null;
    workflowFileError.value = e?.message || '这个文件不是 JSON';
    return false;
  }
}
async function loadWorkflowFile(file) {
  if (!file) return;
  const text = await file.text();
  if (!inspectWorkflowText(text, file.name)) return;
  workflowFileContent.value = text;
  workflowJson.value = '';
}
async function onWorkflowFileChange(ev) {
  await loadWorkflowFile(ev.target?.files?.[0]);
}
async function onWorkflowDrop(ev) {
  workflowDragging.value = false;
  await loadWorkflowFile(ev.dataTransfer?.files?.[0]);
}
async function saveWorkflow() {
  try {
    const content = workflowFileContent.value || workflowJson.value;
    if (!content.trim()) { ElMessage.warning('请选择工作流 JSON 文件或粘贴 JSON'); return; }
    const r = await api.importWorkflow(workflowSection.value, { name: workflowName.value, providerId: workflowProviderId.value, fileContent: content });
    workflowDialog.value = false;
    ElMessage.success(r.defaultId ? `已导入工作流并设为默认，解析 ${r.params} 个参数` : `已导入工作流，解析 ${r.params} 个参数`);
    await load();
  } catch (e) { ElMessage.error(e.message || '导入失败'); }
}
async function importVoiceClone() {
  try {
    const r = await api.importVoiceCloneWorkflow();
    ElMessage.success(r.imported ? `已导入「${r.workflow.name}」，可在音频服务中选用` : '内置音色克隆工作流已存在，无需重复导入');
    workflowDialog.value = false;
    await load();
  } catch (e) { ElMessage.error(e.response?.data?.error || e.message || '导入失败'); }
}
function openWorkflowEditor(section, row) {
  workflowEditSection.value = section;
  workflowEdit.value = row;
}
async function workflowSaved() {
  workflowEdit.value = null;
  await load();
}
async function removeWorkflow(section, row) {
  try { await ElMessageBox.confirm(`确定删除工作流「${row.name}」？`, '确认'); }
  catch { return; }
  try { await api.deleteWorkflow(section, row.id); ElMessage.success('已删除'); await load(); }
  catch (e) { ElMessage.error(e.message || '删除失败'); }
}
</script>

<style scoped>
.dm-settings-tabs :deep(.el-tabs__item) { color: #9fb3cc; }
.dm-settings-tabs :deep(.el-tabs__item.is-active) { color: #e8c98a; }
.dm-settings-tabs :deep(.el-tabs__active-bar) { background: #e8c98a; }
.dm-code-input :deep(textarea) { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; }
.wf-drop { border: 1px dashed #465b78; border-radius: 6px; padding: 14px; background: rgba(255,255,255,0.02); transition: border-color .15s, background .15s; }
.wf-drop-active { border-color: #e8c98a; background: rgba(232,201,138,0.06); }
</style>

<style>
/* 服务商弹窗：内容区滚动，底部「保存」按钮始终可见；不改动 el-dialog 的居中定位 */
.dm-provider-dialog .el-dialog__body {
  overflow-y: auto;
  max-height: calc(100vh - 220px);
}
</style>
