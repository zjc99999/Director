# 开发文档

> 适用版本：Director Web Studio 0.1。  
> 相关文档：[README](../README.md) · [设计文档](DESIGN.md) · [功能说明](FEATURES.md) · [使用操作指南](USER_GUIDE.md)

## 1. 环境准备

| 组件 | 要求 | 说明 |
| --- | --- | --- |
| Node.js | **≥ 22.5**（实测 v26.15.0） | 后端依赖内置 `node:sqlite`（`DatabaseSync`），不需要 `better-sqlite3` |
| npm | ≥ 10（实测 11.21.3） | 安装依赖与运行脚本 |
| ffmpeg | 可选 | 成片导出；路径在设置页或 `config.json` 的 `ffmpeg.path` 配置 |
| ComfyUI | 可选 | 图片/音频/视频工作流出图；默认地址 `http://127.0.0.1:8189` |
| Tela | 可选 | 本机视频模型服务，按服务商配置自动/手动启动 |
| LLM / H3 API | 可选 | OpenAI 兼容 LLM 与 H3 视频直连 API 的 Base URL、API Key、Model |
| SQLite 工作区 | **必需** | 需由原桌面端初始化的 `studio.sqlite`（含 `dm_*` 表）；本项目不建表 |

> 前端构建依赖 Vite 6 / Vue 3.5；如果只运行已构建产物，生产模式需要 `web/dist` 存在（仓库不跟踪构建产物，克隆后需先 `npm run build`）。

## 2. 获取代码与安装

```powershell
git clone https://github.com/zjc99999/Director.git
cd Director/web-director
npm run install:all
```

`npm run install:all` 等价于：

```powershell
npm --prefix server install
npm --prefix web install
```

配置初始化（任选其一）：

- 启动后在「系统设置 → 通用设置 / Agent 设置 / 图片 / 音频 / 音乐 / 视频服务」中填写并保存；
- 或复制示例后手工编辑 `web-director/config.json`：

```powershell
Copy-Item config.example.json config.json
```

## 3. 运行与调试

### 3.1 生产模式（单端口）

```powershell
cd web-director
npm run build     # 构建 web/dist
npm start         # node server/src/index.js
```

- 默认地址：<http://127.0.0.1:3000>；健康检查：<http://127.0.0.1:3000/api/health>。
- 若修改了前端源码或后端路由，生产运行需重启服务；后端可用 `node --watch` 调试。
- Windows 后台运行：仓库根目录 `director-service.bat start|stop|restart|status`，或 `web-director/start-server.ps1 [-Port 3000] [-Stop]`。

### 3.2 开发模式（前后端分离）

```powershell
# 终端 A
cd web-director
npm run dev:server        # node --watch server/src/index.js，监听 3000

# 终端 B
cd web-director
npm run dev:web           # vite --port 5173，/api 代理到 127.0.0.1:3000
```

访问 <http://127.0.0.1:5173>。Vite 配置见 `web-director/web/vite.config.js`。

### 3.3 常用环境变量

| 变量 | 默认值 | 作用 |
| --- | --- | --- |
| `DIRECTOR_WORKSPACE` | Win `D:\Projects\Director\director`；其他 `~/Director/workspace` | `studio.sqlite` 与媒体工作区 |
| `DIRECTOR_WEB_PORT` | `3000` | 监听端口 |
| `DIRECTOR_BIND` | `127.0.0.1` | 监听地址 |
| `DIRECTOR_CONFIG_PATH` | `web-director/config.json` | 本机引擎配置文件路径；测试与多实例部署可指向独立文件 |
| `DIRECTOR_LLM_BASE_URL` / `DIRECTOR_LLM_API_KEY` / `DIRECTOR_LLM_MODEL` | 空 / 空 / `gpt-4o-mini` | LLM 默认配置（会被 `config.json` 覆盖） |
| `DIRECTOR_COMFYUI_URL` | `http://127.0.0.1:8189` | ComfyUI 默认地址 |
| `DIRECTOR_H3_BASE_URL` / `DIRECTOR_H3_API_KEY` / `DIRECTOR_H3_MODEL` | 空 / 空 / `MiniMax-Hailuo-02` | H3 直连视频默认配置 |
| `DIRECTOR_FFMPEG` | `ffmpeg` | ffmpeg 路径 |
| `DIRECTOR_PLATFORM_SETTINGS_DB` | `%APPDATA%\director_master\data\prompt_master.db` | 原平台设置库 |
| `DIRECTOR_COMFY_WORKFLOWS_DIR` / `DIRECTOR_AUDIO_WORKFLOWS_DIR` / `DIRECTOR_MUSIC_WORKFLOWS_DIR` / `DIRECTOR_VIDEO_WORKFLOWS_DIR` | 原平台配置目录下 | 各类工作流 JSON 目录 |

> **优先级**：`server/src/config.js` 的 `DEFAULTS` 先取环境变量，再用 `config.json` 磁盘值覆盖；因此 `config.json` 里写死的字段优先于环境变量。若希望纯环境变量部署，请删除对应磁盘字段或不在设置页保存密钥。

## 4. 代码结构与模块职责

### 4.1 后端 `web-director/server/src/`

| 文件 | 职责 |
| --- | --- |
| `index.js` | Fastify 入口：CORS、静态资源/媒体、全部 `/api/*` 路由、SSE、启动监听；启动时调用 `recoverTasks()` |
| `db.js` | 工作区解析（`resolveWorkspace`）、`studio.sqlite` 打开与 WAL、`TABLES` 动态收集、`all/get/run`、行更新/插入辅助、`resolveMediaRoot`、`safeMediaPath` |
| `config.js` | `config.json` 加载/合并/保存、默认可选引擎判定、`publicConfig` 脱敏 |
| `project-manager.js` | 阶段定义与状态、选题/大纲规范化与保存、分集 reconcile/级联删除、项目创建/克隆/导入导出、封面历史、工作区校验 |
| `actions.js` | `loadStudio` 聚合接口数据、资产/镜头/场次 upsert、提案写入与应用（`applyProposal`）、`createTask`、Agent 消息读写、`writeShotPrompt`、`applyAssetUpdate` |
| `asset-manager.js` | 资产列表/读取/保存/删除、锁定/解锁、复制、图片与设定历史、恢复 |
| `board-manager.js` | 镜头列表/保存/删除、集内重编号、合并镜头、设定/提示词历史与恢复 |
| `agent.js` | `SKILLS` 技能目录、`listSkills/getSkill`、Agent 会话/消息、`runAgent`、`listProposals` |
| `providers.js` | LLM 配置解析、多服务商选项、`llmChat`/模型列表/连通性测试、JSON 抽取、`contextSummary`、`llmGenerate`、`localGenerate` |
| `queue.js` | 串行任务队列；任务类型 `storyboard`、`asset_image`、`asset_audio`、`shot_video`、`episode_export`、`keyframe_generate`、`continuity_optimize`；对白/资产音频按参考素材与 `voiceUsage` 可视化配置自动选用克隆或音色设计工作流、台词清洗（去引号/舞台提示、跳过无对白/字幕）、TTS 缓存（按 workspace/media 绝对路径解析 `gen.abs`，修复外部工作区下克隆产物被静默丢弃）与混音；`shot_video` 内按需生成边界关键帧、按兼容性自动选 `strict`/`chain`/`free` 模式（strict 双端锚定，首镜仅有出镜边界时只锚尾帧，+ 22 帧尾帧 guide，chain 只接上一镜成片最后一帧，free 不注入首尾帧）、按模式生成过渡提示词、把克隆对白作为 `audioRef` 上传 H3 `@音频1`（`rack_data.slots.audios[0]`）并选择替换/混入原声、生成后首/尾帧抽取与 `extra.continuity` / `extra.frame_input` / `extra.voiceAudio` 记录；平滑校验循环（边界相似度 + 镜头内跳变/拼图检测、种子递增重试、失败逐级降级、保留最佳候选）并写入 `extra.continuity_check`；`episode_export` 透传 `use_transitions` / `transition_duration`；取消与恢复 |
| `batch-runner.js` | 批量类型 `asset_prompt`、`shot_prompt`、`asset_image`、`asset_audio`、`shot_video`；SSE 事件、取消、防重复运行、逐项产出 |
| `h3-prompt.js` | MiniMax H3 分镜提示词纯逻辑：`h3AlignmentLine`（T2VA/I2VA/FL2VA/L2VA 首行对齐指令）、`parseH3Prompt`/`composeH3Prompt`（三字段结构重组）、`buildH3TransitionGuidance`（按 `duration_sec` 构造 1/4、1/2、3/4 中间变化与末段收敛，禁止末帧硬切/分屏跳变）、`inferH3Mode`、`buildH3ShotContext`/`buildH3NodeRules`（给「生成分镜提示词」节点与本地模板注入逐镜剧情/时长/锚帧上下文）、`buildLocalH3ShotPrompt` |
| `media.js` | 离线 SVG 渲染与播放器、ComfyUI 图片/音频/视频（图片按 `size/aspectRatio` 覆写工作流 `ResolutionSelector.aspect_ratio`；音频 `comfyGenerateAudio` 支持音色克隆：上传参考音频到 `LoadAudio.audio`、`ref_text` 单独绑定且不与朗读文本 `text` 冲突、缺逐字稿时明确拒绝，返回值含 `abs` 绝对路径；普通工作流首/尾帧上传并注入暴露参数；BanZhang H3 `CSGlideDeskCS`/`CSGlideCastCS` 自动写入文本、帧长、`chain.name/shot` 并切 `fl2va` 写首帧槽位；`opts.audioRef` 上传克隆对白并写入 `rack_data.slots.audios[0]`/`h3_data.slots.audios[0]`（@音频1）与 `ref_audio_seconds`；检测到原生 `MiniMaxH3AddGuide` 时用 `injectH3TailGuideClip` 插入 `LoadImage → RepeatImageBatch(22 帧) → MiniMaxH3AddGuide(frame_idx:-22)` 作为片尾 guide clip，否则回退 `slots.last`）、Tela 视频、H3 直连视频（首/尾帧 data URL）、媒体能力探测、栅格化、`extractVideoFrame`（含 `preTail` 片尾前 0.6s）/ `frameAsDataUrl` / `probeImageDimensions`、`compareImageSimilarity`（降采样 RGB24 像素 MAE × 宽高比惩罚）、`parseTransition` / `transitionPlan`、ffmpeg 合成与混音（`replaceBg` 直接替换视频原声） |
| `keyframes.js` | 共用边界关键帧与一致性：`DEFAULT_CONSISTENCY_THRESHOLD=0.72` / `DEFAULT_CONSISTENCY_RETRIES=2` / `MAX_CONSISTENCY_ATTEMPTS=5`、`normalizeThreshold/normalizeRetries`、`beatTexts`/`openingBeatText`/`finalBeatText`（边界支持时间戳与 `首态/中段/尾态` 分拍，只取上一镜开场构图锚点 + 最后一拍收尾状态，标签式首态不混入）、`buildBoundaryKeyframePrompt`（风格锁只管画风、光线以本镜收尾为准）、`identityLocks`（过滤四格定妆卡文案）、`validateBoundaryFrameSize`（拒绝竖版/多格长图）、`listBoundaries`（按集分组排序）、`boundaryStatus` / `summarizeBoundaries`、`resolveShotKeyframeTargets`、`ensureBoundaryKeyframe`、`setManualBoundaryKeyframe`（从已有成片抽首帧/尾帧/指定秒数并校验 16:9 后写共享手工边界）、`evaluateShotContinuity`（head/tail/tail_pre 三目标）、`compareImageSimilarity`（宽高比惩罚）、`recheckShotContinuity`、`acceptShotContinuity` |
| `continuity.js` | 平滑过渡策略与校验：`CONTINUITY_PRESETS`（smooth/strict/chain/free/custom）、`normalizeContinuityConfig`、`getProjectContinuityConfig`/`saveProjectContinuityConfig`、`assessBoundaryCompatibility`（首尾边界宽高比与亮度/色彩/边缘构图兼容度）、`decideSeamMode`（入镜/出镜任一边界兼容→strict，首镜仅有出镜边界时锚尾帧，22 帧 guide；不兼容→chain；缺边界→free）、`buildContinuityPrompt`（按模式生成首尾帧过渡与禁止跳变提示）、`analyzeShotSmoothness`（抽 8 帧检测相邻帧突变与上下/左右拼图伪影）、`combineContinuityCheck`（边界+平滑联合判定）、`detectSplitFrame`、`findUnsmoothShots` |
| `platform-settings.js` | 原平台设置库读写与自动备份、服务商增删改/默认项、工作流导入与图编辑（内置 `qwen3-tts-voice-clone.api.json` 一键导入、`isVoiceCloneAudio`、`getBundledWorkflow`、`importVoiceCloneWorkflow` 幂等；audio 参数识别 `ref_text` 与 `LoadAudio.audio`）、`pickAudioChoiceId`/`resolveAudioChoiceId`（按显式选择/参考素材自动选克隆或音色设计）、`DEFAULT_VOICE_USAGE`/`normalizeVoiceUsage`/`getVoiceUsage`/`setVoiceUsage`（`dm_audio_voice_usage` 可视化配置持久化，通过 `POST /api/platform/settings/voice-usage` 保存并暴露在 `getPlatformSettings().sections.audio.voiceUsage`）、Tela 自动启动、连接测试、模型拉取、音色列表同步（`isVoiceClone` 标记） |
| `audio-normalize.js` | 媒体 URL 规整与音频提示词规范化 |
| `system.js` | 驱动器列表、目录浏览、新建目录、在资源管理器打开 |
| `script-text.js` | 从上传文件（txt/md/docx 等）抽取剧本文本并统计 |
| `events.js` | `progressBus` 与 `emitProgress`，供 SSE 推送任务/成片/导演包进度 |
| `pack-manager.js` | 导演包列表/查找/预览/删除/导出 |
| `server.py`（`web-director/` 根） | 阶段 1 的零依赖 Python 原型（仅作历史参考，功能远少于 Node 服务） |

### 4.2 前端 `web-director/web/src/`

| 路径 | 职责 |
| --- | --- |
| `App.vue` / `main.js` | 顶栏（项目、系统设置、任务流连接状态、工作区）、全局进度横幅与批量弹窗；应用初始化与批量恢复 |
| `router/index.js` | 路由表：工作台、项目布局与各阶段子页、阶段会话、任务、项目设置、系统设置 |
| `api/client.js` | axios 封装与所有 REST 端点方法 |
| `store/studio.js` | Pinia：项目、当前 studio 聚合、健康状态、选中集/镜头、提案审批、Agent 会话、任务入队/取消、SSE 连接 |
| `common/stages.js` | 七阶段、任务类型、快捷指令、资产快捷指令与阶段提示（与服务端阶段定义同步） |
| `common/providerPresets.js` | 第三方服务商预设（LLM/图片/音频/音乐/视频） |
| `common/batchClient.js` | 批量提交、SSE 订阅、运行中批量恢复 |
| `common/progress.js` | 进度条全局状态与显示 |
| `views/Home.vue` | 项目工作台：统计、检索/筛选/排序、置顶、新建（从选题/从剧本/自由）、导入导出、复制、删除、封面 |
| `views/ProjectLayout.vue` | 项目壳：阶段侧栏/进度、顶栏、阶段确认/取消、提供 `directorStage` 上下文与 Agent 打开入口 |
| `views/Topic.vue` / `Outline.vue` / `Script.vue` | 选题编辑、大纲编辑（分集）、剧本场次编辑与确认 |
| `views/Assets.vue` | 资产分类标签、卡片/详情/JSON 属性、提示词与图片生成、锁定、上传、音色与音频库、批量操作 |
| `views/Board.vue` | 分镜编辑、设定/提示词预览与历史、加镜/删除/合并、批量提示词/视频、接上一镜与衔接状态、边界关键帧状态/预生成/卡片预览与逐张「仅重生成」及「从视频抽帧设边界」、入镜/出镜关键帧预览卡、平滑过渡模式下拉（按项目服务端配置）、一致性阈值与自动重试次数、自动优化不平滑镜头、镜头卡片的一致性标签/重新校验/接受本次成片、单镜转场下拉（可选硬切/切/叠化/黑场等）与转场秒、首/尾帧预览与抽取成片首/尾帧、导出导演包 |
| `views/Pack.vue` / `Cut.vue` | 导演包列表/导出/预览/下载；成片预览、时间轴、导出（启用转场与默认转场时长、逐镜转场/自定义转场秒标注与预计时长）与导出记录 |
| `views/Stages.vue` | 阶段会话/Agent 对话记录页 |
| `views/Tasks.vue` | 任务中心列表 |
| `views/ProjectSettings.vue` / `Settings.vue` | 项目参数/工作区/封面等；系统设置（通用、工作空间、Agent、图片/音频/音乐/视频服务、运行状态） |
| `components/StageAgentDock.vue` | Agent 侧栏：会话、快捷指令、消息流、提案与进度交互 |
| `components/ProposalStrip.vue` | 提案展示与采用/拒绝 |
| `components/BatchProgressDialog.vue` / `TaskProgressBanner.vue` | 批量与任务进度展示/取消 |
| `components/ServiceSection.vue` / `WorkflowEditor.vue` / `TelaProviderFields.vue` | 服务商配置、ComfyUI 工作流参数图编辑、Tela 字段 |
| 其他 | `StageCompleteMark`、`StageProgressBar`、`FolderPickerDialog`、`VoiceLibraryDialog`、`AudioGenDialog`、`EpisodeNav`、`OutlineField`、`EditableText` |

## 5. API 约定

- 统一前缀 `/api`；请求/响应为 JSON（上传与下载、媒体流除外）；错误体由 Fastify 返回，业务错误多带 `message` 与 `status`（如 400/404）。
- 资源 ID 由服务端生成（前缀如 `prj_`、`pr`、`sh_` 等）；时间戳为毫秒或 ISO 字符串（按表字段原样）。
- 静态与媒体：`GET /api/media/*`、`GET /api/media/file?path=<相对路径>&project_id=<可选>`，仅允许注册根目录内的文件；视频支持 Range。
- API Key 仅在服务端使用；`GET/PUT /api/config` 不返回明文。

### 5.1 路由分组（节选，完整以 `index.js` 为准）

| 分组 | 端点 |
| --- | --- |
| 系统/配置 | `GET /api/health`；`GET /api/config`、`PUT /api/config`、`POST /api/config/test`、`POST /api/config/test-h3`、`GET /api/config/models`；`GET /api/llm/providers`、`POST /api/llm/test`、`GET /api/llm/models`、`POST /api/llm/select`；`GET/PUT /api/agent/settings`；`GET /api/media/capabilities`；`GET /api/system/browse`、`POST /api/system/mkdir|open-dir`；`GET /api/tables/:table` |
| 原平台设置 | `GET/PUT /api/platform/settings`；`POST /api/platform/settings/providers`、`DELETE /api/platform/settings/providers/:section/:id`、`POST /api/platform/settings/default`；`POST /api/platform/settings/workflows/import`、`POST/PUT/DELETE /api/platform/settings/workflows/:section/:id(/graph)`；`GET /api/platform/workflows/:file`；`GET /api/platform/audio-choices`、`POST /api/platform/audio-choices/sync`；`POST /api/platform/settings/test|models`；`GET /api/provider-presets`、`PUT /api/provider-presets`；`POST /api/platform/settings/workflows/:section/:id` |
| 项目 | `GET/POST /api/projects`、`GET/PATCH/DELETE /api/projects/:id`、`POST /api/projects/import`、`POST /api/projects/:id/workspace`、`POST /api/projects/:id/duplicate`、`GET /api/projects/:id/export`、`GET/POST/DELETE` 成品/导演包/封面历史相关：`/api/projects/:id/films`、`/packs`、`/cover/generate`、`/cut/export`、`/cut/confirm`、`/pack/confirm`、`/cover-history[/:hid/restore]` |
| 阶段/文档 | `PUT /api/projects/:id/topic|outline`、`PUT /api/projects/:id/meta`、`PUT /api/projects/:id/outline-episodes`、`PUT/DELETE /api/outline-episodes/:projectId(/:number)`、`PUT /api/topic/:projectId`、`PUT /api/outline/:projectId`、`PUT /api/meta/:projectId`、`PUT /api/outline-episodes/:projectId`（兼容路由）、`PUT /api/projects/:id/episodes/reconcile`、`POST /api/projects/:id/script/confirm`、`POST /api/projects/:id/stage-status`、`GET/PUT/DELETE` `/api/episodes`、`GET /api/scenes` 不存在；场景读取走 `GET /api/projects/:id/scenes`，写操作为 `POST /api/scenes`、`PUT/DELETE /api/scenes/:id`。契约读取为 `GET /api/stage-contracts/:projectId`，写入为 `PUT /api/stage-contracts/:projectId/:stage` |
| 资产 | `GET /api/projects/:id/assets`、`GET/PUT/POST/DELETE /api/assets(/:id)`、`POST /api/projects/:id/assets/lock|unlock`、`POST /api/projects/:id/assets/generate-all-images`、`POST /api/assets/:id/duplicate|generate-image|bind-voice|generate-audio|image-history/:hid/restore`、`GET /api/assets/:id/image-history|profile-history` |
| 分镜 | `GET /api/projects/:id/shots`、`GET /api/projects/:id/episodes/:eid/shots`、`POST /api/shots`、`PUT/DELETE /api/shots/:id`、`GET /api/shots/:id/setup`、`POST /api/shots/:id/extract-frame`（body `{which:"first"|"last"}`，从本镜成片重新抽取首/尾帧并写回 `extra.head_frame` / `extra.tail_frame`）、`POST /api/shots/merge`、`POST /api/shots/:id/history/:kind/:hid/restore`、`POST /api/projects/:id/board/confirm`、`POST /api/projects/:id/shots/generate` |
| 边界关键帧与一致性（P2） | `GET /api/projects/:id/keyframes?episode_id=`（当前集边界摘要、计数、平滑过渡配置与默认阈值/重试次数）、`POST /api/projects/:id/keyframes/generate`（body `{episode_id?, force?, prev_shot_id?, next_shot_id?, boundary_ids?}`；可按一对镜头或 `boundary_ids` 仅重生成指定边界，已就绪跳过并返回 `queued/skipped/task_ids`，`force=true` 强制重生成）、`POST /api/projects/:id/keyframes/manual`（body `{prev_shot_id, next_shot_id, source_shot_id?, which?: 'first'|'last'|'at', at_seconds?}`；从已有成片抽帧校验 16:9 后设为共享手工边界，失败保留原边界）、`PUT /api/projects/:id/continuity-config`（body `{preset?, threshold?, retries?, seamMode?, strictCompatibility?, smoothnessCheck?, autoDowngrade?}`）、`POST /api/projects/:id/continuity/optimize`（body `{episode_id?, threshold?}`；扫描并重跑不平滑镜头，返回 `{task_ids, scanned, reason?}`）、`POST /api/shots/:id/continuity/recheck`（按当前成片重抽首/尾帧并重新校验）、`POST /api/shots/:id/continuity/accept`（人工接受当前成片） |
| Agent | `GET /api/agents/skills`、`GET/POST /api/agents/sessions`、`POST /api/agents/sessions/:id/rename`、`DELETE /api/agents/sessions/:id`、`GET /api/agents/sessions/:id/messages`、`POST /api/agents/:sessionId/chat`、`POST /api/agents/generate`、`GET /api/agents/records` |
| 提案 | `GET /api/proposals`、`GET /api/proposals/:id`、`POST /api/proposals/:id/apply`、`POST /api/proposals/:id/reject` |
| 任务 | `GET/POST /api/tasks`、`GET /api/tasks/stats`、`POST /api/tasks/:id/cancel`、`GET /api/tasks/stream`（SSE） |
| 批量 | `POST/GET /api/batches`、`GET /api/batches/:id`、`POST /api/batches/:id/cancel`、`GET /api/batches/:id/events`（SSE） |
| 媒体/上传/兼容 | `GET /api/media/file`、`GET /api/media/*`、`POST /api/media/upload`、`POST /api/scripts/upload`、`POST /api/projects/:id/cover/generate`、`GET /api/actions`、`POST /api/actions/:name`（兼容桥，仅实现部分动作，其余返回 501） |

### 5.3 成片导出与分镜衔接约定

- `POST /api/projects/:id/cut/export` 创建 `episode_export` 任务，请求体可带 `episode_id`、`shot_ids`、`use_transitions`（默认 `true`，传 `false` 全部硬切）与 `transition_duration`（默认 `0.4` 秒）；前端仅允许勾选已有视频的镜头，`queue.js` 按 `shot_ids` 过滤镜头并传入 `ffmpegAssemble`。导出结果保存 `transitions`（每段 `{kind,duration}`）与 `duration_sec`。
- 转场解析：`media.parseTransition(text)` 返回 `{kind, fallback?, ...}`；空值/硬切为 `cut`，未知非空文本回退 `fade`。`media.transitionPlan(shots,{useTransitions,transitionDuration})` 第一镜固定 `cut`；每镜优先采用 `shot.setup.transitionSec` / `shot.transition_sec`，否则用默认时长，并限制在 `min(前后镜时长/2, 1.5)` 内。前端弹窗估算使用同一规则。
- 镜头衔接状态写入 `shot.extra.continuity`：`enabled`、`status`（`linked` / `fallback_manual` / `off`）、`reason`（`no_previous_shot` / `previous_video_missing` / `extract_failed`）、`prev_shot_id`、`prev_shot_number`、`frame_path`、`first_frame_path`、`last_frame_path`、`frame_input` 等；上一镜自动抽取的尾帧同时写回它的 `extra.tail_frame` / `extra.tail_frame_video` / `extra.tail_frame_at`。`frame_input` 记录请求引擎的首/尾帧是否实际注入（如 `{firstRequested,firstApplied,lastRequested,lastApplied}`）；H3 guide 生效时另有 `tailGuide:{applied:true,frames:22,node:'<id>'}`，此时 `lastApplied:true` 表示已送入 guide 而非 `slots.last`。
- P2 边界关键帧写入上一镜 `extra.keyframe_tail` 与下一镜 `extra.keyframe_head`，二者是同一对象（`boundary_id/status/path/prompt_hash/prompt/backend/created_at/role/prev_shot_id/next_shot_id/...`）；`linkInfo.source==='boundary_keyframe'` 表示本次首帧来自边界关键帧。`backend:'manual'` 表示由 `POST /api/projects/:id/keyframes/manual` 从现有成片抽帧设定，对象额外带 `source:'manual_video_frame'` 与来源镜头/时间信息；`which:'at'` 借助 `extractVideoFrame` 的 `-ss` 定位，抽帧文件带 `-<ts>-<rand>` 后缀避免覆盖常规首/尾帧预览。`shot_video` 入队参数除旧字段外支持 `consistency_threshold`（默认 0.72，clamp 0–1）与 `max_retries`（默认 2，clamp 0–4，最多尝试 5 次）；批量视频任务 `POST /api/batches`（kind=`shot_video`）同样可透传这两个字段，前端来源为分镜页顶部的「相似度阈值」「自动重试」设置。
- 一致性结果写入 `shot.extra.continuity_check`：`status`（`pass` / `fail` / `error` / `skipped` / `accepted`）、`passed`、`score`（各目标相似度最小值，0–1）、`threshold`、`targets[]`（`role:head|tail|tail_pre`、`boundary_id`、`keyframe`、`extracted`、`similarity`、`passed`、`aspect_penalty`、可选 `error`）、`reason`、`attempts`、`max_attempts`、`auto_retried`、`attempt_log[]`（`attempt`、`video_path`、`status`、`score`）、`updated_at`。只有 `fail` 会触发自动重试且每次用新种子；`error` 不重试；任务始终保留最高分候选成片并标记结果。`POST /api/shots/:id/continuity/recheck` 返回 `{continuity_check, extra}` 并保留旧的 `attempts/max_attempts/auto_retried/attempt_log`，清空 `manual_decision`；`POST /api/shots/:id/continuity/accept` 仅在存在未跳过校验且已有成片时可用，写 `status='accepted'`, `passed=false`, `manual_decision='accepted'`，不改动视频文件。
- 相似度算法：`media.compareImageSimilarity(fileA, fileB)` 用 ffmpeg 把两图按 area 缩放到 32×18 RGB24 后计算逐字节平均绝对误差，像素相似度 `pixelSimilarity = clamp(1 - MAE/255, 0, 1)`；宽高比 A/B 的 `aspectRatio = min/max`，≥0.98 不罚，否则 `aspectPenalty = max(0.1, (aspectRatio)^2)`，最终 `similarity = pixelSimilarity × aspectPenalty`（4 位小数）。因此竖版/多格长图（如 768×1376）会被重罚，不容易被 32×18 的缩小比较误判高分。`tail_pre` 取片尾前 0.6 秒帧并与出镜尾帧目标比较，用于识别最后一帧才切换的硬切。它是轻量像素级代理，不是人物身份/语义识别，阈值需按项目画风与视频模型实测调整。
- 新引擎若需首/尾帧：在 `queue.js` 中按其接口约定转换帧（本地绝对路径 / data URL / 上传后文件名），在 `media.js` 中实现并在返回结果中带 `frameInput`，旧调用保持不带该字段的兼容性。
- **BanZhang H3 三采工作流（1224）**：当 `comfyGenerateVideo` 在提交图中发现 `CSGlideDeskCS`（`desk_data`）与 `CSGlideCastCS`（`h3_data`）时，除写入分镜提示词与按 `fps` 计算的 `length` 外，还会以 `Director-<projectId|standalone>` 生成稳定的 `chain.name`、以规范化后的 `shotId` 生成 `chain.shot`；`desk_data` 保留时间段 `clip_0001` 并写入 `segs[clip]`，`h3_data.chain.clip` 提交时清空，让 ComfyUI 首次按 `shot` 自登记新分段、之后按 `shot` 复用（不能携带导入模板里旧工程的 `clip_xxxx`，否则触发 `_SegBindingLost`）。仅当工作流模型 `slots_config` 含 `fl2va` 权重（如 1224 模板的 `hybrid_fl2va_ref2va`）且提供了首/尾帧时，才把 `h3_data.mode` 切为 `fl2va` 并写首帧到 `slots.first`（`/upload/image` 返回的临时名）。`CSGlideCastCS` 本身只把尾帧钉在最后一帧，因此提交前查询 `/object_info/MiniMaxH3AddGuide`，支持时把尾帧经 `RepeatImageBatch(22)` 复制为 guide clip，用 `MiniMaxH3AddGuide(frame_idx:-22)` 覆盖片尾约 0.9 秒并改接 KSampler positive，同时清空 `slots.last`；不支持时回退旧 `slots.last`。无 fl2va 权重时保持原模式并记录 `frameInput.skipped`；真实工作流接入仍需满足 ComfyUI 侧 `ComfyUI-Banzhang-All` 的续拍归档约定（`chain.name` 非空、`clip`/`shot` 至少一个非空、导演台与文案台 `chain.name` 一致）。参考 API 模板：`web-director/workflows/minimax-h3-trisample-1224.api.json`。
- **H3 分镜提示词编排（`h3-prompt.js`）**：`providers.js` 的「生成分镜提示词」节点与本地模板、`queue.js` 组装 H3 提交文本均走 `composeH3Prompt`。按镜头时长与锚帧模式输出 H3 规范首行对齐指令和三字段正文（`integrated_multimodal_description` / `overall_soundscape` / `non_diegetic_music`）；描述中给出约 1/4、1/2、3/4 时点的可观察中间变化与末段差异收敛，要求单一连续镜头、尾帧由最后一段动作自然到达，禁止为凑首尾帧插入硬切/突然对齐/定格/分屏多格。角色身份以 `<Subject N>` 纯文字清单附于 `fullPrompt`，与 H3 首尾帧 `<Picture N>` 编号隔离。

### 5.2 SSE 事件

- `GET /api/tasks/stream`：
  - 任务签名变化时推送 `event: tasks`，数据为最近 100 条任务的 JSON 数组（即最新快照，前端据此更新列表）；
  - 转发 `progressBus` 的进度通道（如成片导出 `film_progress`、导演包导出 `pack_progress`）。
- `GET /api/batches/:id/events`：批量快照（snapshot）、逐项进度（item）、取消/结束（cancel/done）等事件；断线重连后可用 `GET /api/batches/:id` 恢复状态。

## 6. 数据兼容与开发约束

1. **不要随意改动桌面端 schema**：服务端动态读取 `dm_*` 表与列；新增/删除字段需与桌面端行为一致，避免破坏桌面端。写操作通过 `pickFields`/`updateRow` 限定到真实列。
2. **不写明文密钥到日志/返回值**：`publicConfig()` 只输出 `hasApiKey`/提示；新增配置项遵循同样脱敏约定。
3. **工作区与项目目录安全**：新增媒体读写必须走 `mediaRoots`/`safeMediaPath`；不要直接拼接用户输入路径。新增本地系统能力（browse/open-dir）需评估风险。
4. **平台库写前备份**：新增对 `prompt_master.db` 的写入需保留 `backup()` 调用与事务性写入。
5. **阶段/技能同步**：`web/src/common/stages.js` 的 `PIPELINE_STAGES`、`STAGE_QUICK_PROMPTS`、`STAGE_SKILL` 与后端 `project-manager.js`/`agent.js` 的键保持一致；新增技能需同时补齐服务端 `SKILLS`、前端快捷指令（如需）与回调/节点动作处理。
6. **队列/批量属于进程内状态**：修改执行逻辑时保持 `dm_tasks` 状态流转与 `recoverTasks` 语义；批量取消需终止未执行子任务。
7. **降级行为可观测**：外部调用失败时保留降级结果（如 SVG/HTML）或返回明确错误，并把原因写入任务详情/消息元数据，前端才能提示。

## 7. 常见二次开发

### 7.1 新增一个 Agent 技能

1. `server/src/agent.js` 的 `SKILLS` 增加 `S(key, name, stage, kind, nodeAction, desc, expectedKeys)`。
2. 如有对应快捷入口：在 `web/src/common/stages.js` 的 `STAGE_QUICK_PROMPTS` / `assetQuickPrompts` 中增加条目（`skillKey`、`text`、可选 `nodeAction`/`when`）。
3. 在 `server/src/actions.js` 的提案合并逻辑中处理其 `expectedKeys` 对应 payload 的落库（参考 topic/outline/script/assets/shots/updates/asset_updates 的现有分支）。
4. 在 `server/src/providers.js` 的 `localGenerate(skillKey, …)` 中增加本地模板草稿（若需要离线可用）。
5. 在 Web 端 `StageAgentDock.vue` 的节点动作/结果处理中补充展示或回写逻辑（如新增 `nodeAction`）。
6. 用真实项目或克隆项目验证：发起会话 → 生成提案 → 预览 → 采用 → 检查落库结果。

### 7.2 新增一种媒体任务（`kind`）

1. `server/src/queue.js`：在 `enqueueTask` 的 `labels` 中加标签；在 `execute(task, params)` 中实现分支；必要时更新 `params` 结构与任务记录。
2. 如批量执行：在 `batch-runner.js` 的 `startBatch` 校验与 `run*Batch` 中接入；前端 `common/batchClient.js`/`BatchProgressDialog.vue` 增加对应 UI 入口。
3. 在 `web/src/api/client.js` 或 store 中提供提交方法；用 SSE 进度（`events.js`）反馈。
4. 注意失败与降级路径，并确保任务状态在取消/重启时正确收尾。
5. 更新 [功能说明](FEATURES.md) 的任务表格。

### 7.3 接入新的服务商/工作流

- 优先复用 `platform-settings.js` 的 provider 结构（`kind`: `comfyui`/`tela` 或 LLM 兼容类型），在 `providerPresets.js` 增加预设，在后端测试/模型列表分支中支持其鉴权与探测方式。
- ComfyUI 工作流通过「系统设置 → 对应服务 → 导入工作流」导入 API 格式 JSON，并在 `WorkflowEditor.vue` 中暴露 prompt/negative/seed/cfg/width/height 等参数；`parseWorkflowApiJson` 负责识别暴露参数。
- 导入 BanZhang H3「minimax h3-三采-1224」类工作流时，直接导入 API 格式 JSON（模板在 `web-director/workflows/minimax-h3-trisample-1224.api.json`），不需要把 `first_frame`/`last_frame` 单独暴露成参数：`comfyGenerateVideo` 会自动识别 `CSGlideCastCS` 并按 `frameInput.h3` 记录是否切到 `fl2va`。导入后可调用 `POST /api/platform/settings/default`（body `{section:"video", value:"comfywf:<工作流ID>"}`）设为默认视频服务；ComfyUI 服务商地址指向实际实例（例如 `http://127.0.0.1:8189`）。若 ComfyUI 报 `Ticket 认段失败` / `h3_data.chain.name 为空`，优先核对本仓库 `media.js` 的 chain 注入与工作流版本，而不是启用 `BZ_TICKET_FALLBACK`。
- Tela 服务商表单字段与默认值见 `TelaProviderFields.vue` 与 `platform-settings.js` 的 `ensureTelaRunning`/`testProvider`。

## 8. 验证与测试

仓库已有四组后端自动化测试（共 19 项）：媒体核心（`web-director/server/test/media.test.mjs`）、关键帧单元（`web-director/server/test/keyframes.unit.test.mjs`）、真实 API 集成（`web-director/server/test/api.integration.test.mjs`）与 P2 连续性集成（`web-director/server/test/p2.integration.test.mjs`），并由 GitHub Actions（`.github/workflows/ci.yml`）在 push/PR 时执行测试与前端构建；尚无前端组件测试。本地验收按下述清单执行（`web-director/tools/` 为开发期本地诊断脚本与截图，已被 `.gitignore` 排除，不随仓库发布）：

```powershell
# 1. 前端构建必须通过（当前实测 Vite 构建成功）
cd web-director
npm run build

# 2. 后端语法检查
node --check server/src/index.js
node --check server/src/queue.js
# …或逐个检查 server/src/*.js

# 3. 自动化测试（在 web-director 目录执行；等价于 npm --prefix server test）
npm test
# 直接运行单文件：
#   cd server && node --test test/media.test.mjs
#   cd server && node --test test/keyframes.unit.test.mjs
#   cd server && node --test test/api.integration.test.mjs
#   cd server && node --test test/p2.integration.test.mjs
# 媒体测试使用临时工作区与本地 mock HTTP 服务；API 集成测试另在随机空闲端口启动真实 Fastify 服务，
# 用 test/fixtures/schema.sql 在临时目录建表，并用 DIRECTOR_CONFIG_PATH 隔离 config.json，不会修改真实工作区与真实配置；
# P2 集成测试同样使用临时 SQLite + 真实 Fastify，并通过 mock 视频/ffmpeg 验证边界关键帧、自动重试、重新校验与人工确认；
# ffmpeg（含 libx264/AAC）需在 PATH 中或由 DIRECTOR_FFMPEG_BIN 指定（API 集成测试的 ffmpeg 读取该变量）

# 4. 冒烟测试（建议使用数据库副本/临时工作区，避免改动真实项目数据）
$env:DIRECTOR_WORKSPACE = '<已有 studio.sqlite schema 的工作区或副本>'
$env:DIRECTOR_WEB_PORT = '3105'
$env:DIRECTOR_PLATFORM_SETTINGS_DB = '<临时不存在的 db 路径>'
npm start
# 另开终端：
Invoke-RestMethod http://127.0.0.1:3105/api/health
Invoke-RestMethod http://127.0.0.1:3105/api/projects
Invoke-RestMethod http://127.0.0.1:3105/api/agents/skills
Invoke-RestMethod http://127.0.0.1:3105/api/config      # 确认无明文密钥
Invoke-WebRequest http://127.0.0.1:3105/ -UseBasicParsing # 确认返回 SPA 首页
```

手工回归重点：

- 工作台：新建三种模式、导入导出 `.dmproj`、复制、删除、封面/置顶。
- 阶段：逐阶段保存 → 确认 → 下一阶段 → 取消确认；从剧本模式下的检查/自动修改快捷指令。
- Agent：本地模板（无密钥）与 LLM 两种引擎；提案采用/拒绝；断网或错误 Key 时回退与告警。
- 资产：出图（ComfyUI 在线/离线降级）、锁定后跳过、图片/设定历史恢复、角色音色绑定与音频生成。
- 分镜：提示词历史、加镜/合并/删除、批量提示词与视频（含取消）；开启「接上一镜」后上一镜有视频/无视频/抽帧失败三种情况下的 `continuity.status`、回退手动首帧与任务详情 `frame_input`；ComfyUI 暴露/未暴露首尾帧参数两种情况的告警；成片首/尾帧预览与手动抽取。
- P2 连续性：点「生成边界关键帧」后当前集边界状态从待生成变为就绪（再次点击跳过已就绪项）；改画面提示词后边界状态变为 stale 并可强制重生成；生成本镜视频时入镜/出镜关键帧注入与 `linkInfo.source='boundary_keyframe'`；调低/调高阈值制造未达标，观察 `continuity_check.status='fail'`、自动重试次数/不同种子、最终保留最高分候选；无边界关键帧时 `skipped`；「按当前成片校验一致性」与「接受本次成片」后的状态变化；分镜页一致性阈值/自动重试次数刷新后保持。
- 成片：无 ffmpeg 的离线播放器、ffmpeg 可用时的 MP4 导出与导出记录；启用/关闭转场、默认转场时长、逐镜转场文本与成片时长变化；导出记录中的转场信息。
- 重启：运行任务重启后应标记 `failed: 服务重启中断`，队列不永久卡死。

## 9. 日志与排障

| 现象 | 排查 |
| --- | --- |
| 启动报 `Cannot find module` 或端口占用 | 重新 `npm run install:all`；确认 3000/3105 端口未占用（`director-service.bat status` / `Get-NetTCPConnection`） |
| `GET /api/projects` 报 `no such table` | 工作区未指向已初始化 `studio.sqlite`；设置 `DIRECTOR_WORKSPACE`（当前版本不建表） |
| `Cannot find module 'node:sqlite'` | Node 版本过低，升级到 ≥ 22.5 |
| Agent 测试连接成功但对话失败 | 检查 Base URL（是否缺少 `/v1`）、模型名、超时；查看服务端日志与消息轮次告警；LLM 失败会自动回退本地模板 |
| 出图变成 SVG 资产卡 | ComfyUI 未启动/无默认图片服务商/工作流执行失败；任务详情会记录原因 |
| 生视频报 H3 Provider 未配置 | 设置 H3 API 或配置 Tela / ComfyUI 视频服务商；检查默认服务商与 `choiceId` |
| 成片导出为 HTML 播放器 | ffmpeg 不可用或未配置正确路径；安装 ffmpeg 并在设置中填写 `ffmpeg.path` |
| 批量任务无进度 | SSE 被代理缓冲/断开；确认 `GET /api/batches/:id` 状态与浏览器网络面板 |
| 密钥进入待提交变更 | 立即确认 `git diff --cached`，`config.json` 已在 `.gitignore`；若已提交需轮换密钥并从历史移除 |

日志位置：服务直接运行时输出到终端；`start-server.ps1` 写 `web-director/server.log` / `server.err.log`；`director-service.bat` 写 `web-director/service-<PORT>.log` / `.err.log`。

## 10. Git 工作流与贡献规范

- 默认分支：`main`；远程：`origin` → <https://github.com/zjc99999/Director>（Windows 本机通过 SSH key 访问）。
- 提交前检查：

  ```powershell
  git status --short
  git diff --cached --stat
  git grep -nE "sk-[A-Za-z0-9]{16,}|apiKey\"\s*:\s*\"[^\"]+" -- . ':!docs/archive/**'   # 确认无密钥泄漏
  ```

- 提交信息采用 Conventional Commits 风格，例如：
  - `feat(agent): 支持新的分镜提示词技能`
  - `fix(queue): 取消任务后正确释放子任务`
  - `docs: 补充系统设置与批量任务说明`
  - `chore: 更新依赖与忽略规则`
- 一次提交只解决一个主题；前端改动附构建/页面验证结果，后端改动附冒烟接口结果与数据库副本验证说明。
- 不提交 `web-director/config.json`、`node_modules/`、`web/dist/`、日志、工作区数据、`tools/` 与逆向分析产物。
- 测试现状与演进：已使用 Node 内置 `node:test`（共 52 项）覆盖 `media.js` 的转场解析/合成、ComfyUI 图片画幅覆写、普通 ComfyUI/H3 直连首尾帧负载、BanZhang H3 `fl2va`/`chain` 注入、22 帧尾帧 guide clip、相似度宽高比惩罚与 ref2va-only 跳过逻辑（本地 mock、临时目录），`keyframes.js` 单元逻辑（分集边界排序、提示词只取上一镜开场锚点+最后一拍、边界横图尺寸校验、片尾前预检、哈希、阈值/重试规范化、边界状态与评估分支），`continuity.js` 单元逻辑（预设与配置归一化、衔接模式决策与自动降级、镜头内跳变/分屏伪影检测、联合校验与过渡提示词）、`h3-prompt.unit.test.mjs`（H3 对齐指令、三字段重组、按时长编排中间变化与禁止末帧跳变、逐镜上下文推断）、`continuity-agent.test.mjs`（项目复制继承平滑配置、Agent 分镜默认接上一镜、提案应用约束与提示词状态同步）、`manual-boundary.unit.test.mjs`（手工抽帧设共享边界的来源/秒数/失败保留原状）以及两套真实 Fastify 集成测试（`api.integration.test.mjs`：健康检查、项目、分镜保存、抽帧、成片导出接口与配置隔离；`p2.integration.test.mjs`：边界关键帧、自动重试/最佳候选、重新校验、人工确认与批量参数透传）；GitHub Actions（`.github/workflows/ci.yml`）在 Ubuntu + Node 22 上安装 ffmpeg 后执行 `npm test` 与 `npm run build`。后续建议补充前端 Vitest + Vue Test Utils 组件测试，并为 `asset-manager`/`agent` 等模块继续扩充集成用例。
