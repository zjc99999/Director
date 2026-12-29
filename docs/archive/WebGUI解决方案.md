# 导演大师（director_master）Web GUI 复刻方案

> **归档说明**：本文是项目早期的逆向分析、总体方案与阶段演进记录，已作为历史资料归档。当前的设计、功能与操作说明请以 [`docs/README.md`](../README.md) 导航下的正式文档为准；文中提到的路径、阶段进度与临时做法可能已与仓库现状不同。

> 分析对象：`D:\ProgramFiles\Director\director_master`（Windows 桌面版「导演大师」v0.8.11）
> 目标：以浏览器访问的 Web GUI 实现同等创作能力，并兼容既有本地项目数据
> 版本：v1.0（基于安装包静态分析 + 真实工作区数据 + 后端字节码去混淆）

---

## 一、分析结论

### 1.1 软件定位与形态

| 项目 | 结论 |
|---|---|
| 产品 | 「导演大师 — 从选题到出片，导演专用 Agent」，AI 短剧/动画短片制作工具 |
| 技术栈 | Electron + ee-core 5.0.2（Koa + Socket.IO）+ Vue 3.5.34 / Element Plus / Vue Router 4 / Pinia / axios + better-sqlite3 |
| 版本 | v0.8.11，仓库 `comfyit/director-master-app`，Apache-2.0 |
| 安装体积 | 主程序 246MB，`resources/app.asar` 178MB，内置 ffmpeg-static、sharp、better-sqlite3、llama.cpp 推理组件 |
| 数据目录 | `C:\Users\zhan\AppData\Roaming\director_master`（配置/工作流/日志），真实工作区 `D:\Projects\Director\director\studio.sqlite` + `projects/` |
| 运行依赖 | ComfyUI（默认 `http://127.0.0.1:8189`）、本机 Tela/Minimax-H3 视频引擎、OpenAI 兼容 LLM、微信登录与付费墙服务 |

### 1.2 架构拆解（Electron → Web 的映射）

```
[Vue 3 SPA (public/dist/assets/index-f37a449b.js + 各页面 chunk)]
        │  ipcRenderer.invoke(channel, {action, ...params})
        │  preload/bridge.js: contextBridge.exposeInMainWorld("electron", {ipcRenderer})
        ▼  ee-core socket.io：controller.director.doAction（mainServer 7073 / httpServer 7074）
[controller/director.jsc]  ── 约 280 个 doAction 动作分发
        │
        ▼
[service/director*.jsc]  ── 业务编排：Agent、Skills、任务队列、素材、出片
        │
        ├── studio.sqlite (35 张 dm_* 表) + 本地文件/封面/视频/音频
        ├── ComfyUI HTTP API (/prompt, /history/)
        ├── LLM OpenAI-compatible API / llama.cpp (/v1/chat/completions) / 仙宫云
        ├── MiniMax H3 (/v2/video_generation) / Muse2 / Aipopo / Tela 视频适配器
        └── ffmpeg (合成导出)、Qwen3/IndexTTS2 音频
```

**关键发现**：前端已经是标准 Vue 3 SPA（Element Plus + Pinia + axios），后端业务是「动作名 → 处理函数」的 socket.io RPC 模型，数据全部落在 SQLite + 本地文件。因此 **Web 化不需要重写业务逻辑的语言，只需把 `controller.director.doAction` 通道等价替换为 HTTP REST + SSE/WebSocket，并重建后台服务与前端界面（可复用 Vue 组件与视觉规范）**。

已还原的核心资产：
- 完整数据库 schema：`tools/studio_schema.txt`（35 张 `dm_*` 表）
- 真实数据样本：`tools/studio_sample.txt`（项目「月亮邮局的最后一封信」：1 项目、1 集、4 场、10 镜、15 资产、9 Agent 会话、43 任务）
- 去混淆后的 IPC 动作清单：`tools/ipc_actions.txt`（293 个标识符，有效业务动作约 280 个，如 `createProject`、`generateAssetPrompt`、`generateAssetImage`、`generateBoard`、`generateShotH3Prompt`、`generateShotVideo`、`chatAgent`、`applyProposal`、`exportEpisodeFilm`、`swapState` 等）
- 阶段/技能映射：`config/skillFunctionCatalog.json` + 解出的 `config/directorConstants`、`config/config.default`、`config/builtinSkills`
- 后端去混淆源码字符串：`tools/strings/decoded/`（151 个模块）

### 1.3 核心创作流水线与页面结构

**路由**（`index-f37a449b.js`）：`/login`、`/dm/home`、`DmProjects`（ProjectLayout 子页 `topic / outline / source / script / assets / board / pack / cut / chats`），以及 Projects、ProjectSettings、Library、Chats、Usage、Cloud、Compute、SkillPlaza、StageAgentPanel、WmBoard/WmPack、SwapBoard/SwapScript/SwapCast/SwapScene/SwapProp/SwapAudio/SwapPack、MusicCreate。

**阶段导航按项目类型动态变化**（`director-a3bc10a2.js`）：
- `short_drama`：选题 / 大纲 / [原剧本] / 剧本 / 资产 / 分镜 / 导演包 / 成片 / 会话
- `watermark`：分镜 / 导演包
- `cast_swap` / `motion_transfer`：分镜 / (剧本) / 角色 / (场景) / (道具/音频) / 导演包
- `music`：创作 / 翻唱

```
选题 Topic ──▶ 大纲 Outline ──▶ 剧本 Script ──▶ 资产 Assets ──▶ 分镜 Board ──▶ 导演包/成片 Pack
 (drama-topic)   (01-outline)    (04-script)     (02/03 角色/场景/道具)  (05-board)   (05-shot-h3 / 06-h3-prompt)
     │               │               │                  │                  │               │
     └─────────────── Agent 会话 + 提案(Proposal) 审批流 ────────────────────┴───────────────┘
                                    │
                           任务队列 dm_tasks / dm_video_calls
```

- **Agent 提案机制**：每个阶段由一个 Agent 会话（`dm_agent_sessions`）产出候选方案（`dm_agent_proposals`，状态 `pending/accepted/discarded`），用户「采用」后写入正式数据（topic/outline/script/board/shot_prompt）。这是产品最核心的交互范式，Web GUI 必须保留。
- **资产一致性**：角色/场景/道具各有 `image_prompt`、`image_path`、`locked`、`image_rev` 与历史表（`dm_asset_*_history`），镜头提示词以 `<Subject N>` 引用资产，保证人物/场景锁定。
- **镜头数据结构**：`dm_shots` + `dm_shot_setup`（景别、机位、节拍 beats、声景、videoGen）+ `dm_shot_prompt`（prompt / negative_prompt / h3 JSON / frame_prompt）。
- **扩展模块**：Swap（真人素材换角/换脸，10 张 `dm_swap_*` 表）、提示词工坊（Prompt Master）、素材库、技能广场、水印（Watermark）、导出打包（Director Pack / 成片）。

### 1.4 不可 1:1 复刻的部分（需替代方案）

| 原能力 | 处理方式 |
|---|---|
| `director-skills.pack`（DMSK 加密技能包） | 不破解；用开放 Markdown 技能目录重写常用技能（选题/大纲/剧本/分镜/提示词） |
| 微信扫码登录 / 付费墙 / 云同步 | Web 版改为本地账号或自选鉴权，去掉强制付费墙 |
| 本机 Tela 闭源推理引擎 | 保留适配器接口，默认接 ComfyUI / OpenAI 兼容视频 API（可插拔 Tela） |
| `.jsc` V8 字节码业务逻辑 | 不直接运行字节码；按行为等价重写为 TypeScript 服务 |
| Electron 原生文件选择/窗口 | 浏览器文件拖拽 + 上传/下载 + 服务端路径管理 |

---

## 二、Web GUI 总体方案

### 2.1 设计原则

1. **数据兼容优先**：直接复用 `studio.sqlite` 的 35 张表结构与 `projects/` 目录布局，已有桌面项目可被 Web 版直接打开、编辑、回写；桌面版与 Web 版共享同一工作区（建议同一时刻只运行一个写入端）。
2. **动作语义对齐**：把 280 个 IPC 动作按领域收敛为 REST 资源 + 少量 `/api/actions/:name` RPC 兼容端点，前端状态流与后端领域服务一一对应。
3. **长任务异步化**：生成类操作返回 `taskId`，通过 SSE/WebSocket 推送 `dm_tasks` 状态变更，替代 IPC 事件广播；支持取消、重试、断点恢复。
4. **引擎可插拔**：LLM / 图像 / 视频 / 音频 / 导出各自抽象为 Provider 接口，配置存 DB，界面提供连通性测试。

### 2.2 推荐技术栈

| 层 | 选型 | 理由 |
|---|---|---|
| 前端 | Vue 3.5 + TypeScript + Vite + Element Plus + Pinia + Vue Router 4 | 与原 SPA 技术栈完全一致，可直接复用页面结构、组件与暗金主题（`html.dark`，`--dm-menu:#e8c98a`） |
| 后端 | Node.js 22+ / TypeScript + Fastify + better-sqlite3 + WebSocket/SSE | 与 SQLite 原生兼容、节点生态与 ComfyUI/ffmpeg 集成顺畅；也可用 Python FastAPI 替代 |
| 任务队列 | 进程内内存队列 + SQLite 持久化（`dm_tasks` 作为事实来源）+ 可升级 BullMQ | 保持与原表结构一致，单用户本地场景最简 |
| 媒体 | 复用安装包内 `ffmpeg-static` 或系统 ffmpeg；sharp 处理缩略图 | 无需额外安装 |
| 部署 | 本机启动 `web-server` 监听 `127.0.0.1:3000`（或局域网 0.0.0.0），浏览器访问 | 保留本地 GPU/ComfyUI 访问能力；可加 Docker 化 |

### 2.3 目录规划（在 `D:\Projects\dsh\Director` 下）

```
web-director/
├── server/                 # Fastify + SQLite + 领域服务
│   ├── db/                 # schema.sql（兼容 studio.sqlite）、migrations、repository
│   ├── domain/             # project / outline / script / asset / board / shot / agent / swap / task
│   ├── providers/          # llm / comfyui / video / audio / ffmpeg
│   ├── routes/             # REST + SSE + actions 兼容层
│   └── index.ts
├── web/                    # Vue 3 SPA
│   ├── src/views/          # Home / Projects / ProjectLayout / Topic / Outline / Source / Script / Assets / Board / Pack / Cut / Chats / Settings / Library / Swap / Music
│   ├── src/components/     # StageAgentPanel、提案审批卡、资产卡、镜头卡、时间线、任务中心
│   └── src/api/            # axios 封装（替代 ipcRenderer.invoke）
├── data/                   # 默认指向 D:\Projects\Director\director（可配置）
└── tests/
```

### 2.4 核心 API 设计（示例）

```
GET    /api/projects                       # listProjects
POST   /api/projects                       # createProject
GET    /api/projects/:id                   # loadStudio（聚合 topic/outline/episodes/assets/shots/meta/tasks）
PATCH  /api/projects/:id                   # updateProject
GET    /api/projects/:id/assets            # listAssets
PUT    /api/assets/:id                     # upsertAsset
POST   /api/assets/:id/enrich              # enrichCharacterProfile / enrichSceneAsset / enrichPropAsset
POST   /api/assets/:id/generate-prompt     # generateAssetPrompt
POST   /api/assets/:id/generate-image      # 异步 → taskId
GET    /api/projects/:id/episodes/:eid/shots
PUT    /api/shots                          # upsertShots
POST   /api/shots/:id/generate-prompt      # generateShotH3Prompt
POST   /api/shots/:id/generate-video       # 异步 → taskId
GET    /api/agents/sessions                # listAgentSessions
POST   /api/agents/:sessionId/chat         # chatAgent
POST   /api/proposals/:id/apply            # applyProposal
GET    /api/tasks                          # listTasks
GET    /api/tasks/stream                   # SSE 实时推送
GET    /api/media/*                        # 静态媒体（相对 projects/ 目录）
POST   /api/actions/:name                  # 兼容未迁移的 IPC 动作
```

---

## 三、分阶段实施计划

### 阶段 0：逆向与规格（已完成 ✅）
- 解包 asar、还原配置与技能映射、解混淆后端动作清单、梳理 35 张表 schema 与真实样本。
- 产出：`tools/studio_schema.txt`、`tools/studio_sample.txt`、`tools/ipc_actions.txt`、`tools/strings/decoded/`。

### 阶段 1：数据底座 + Web 服务骨架（第 1 周）
**目标**：浏览器能打开真实项目，只读+基础编辑可用，不改变原 SQLite 语义。
- 建立与 `studio.sqlite` 完全兼容的 schema 与 repository（全部 35 表，至少核心 20 表 CRUD）。
- Fastify 服务 + 静态媒体服务 + `GET /api/projects`、`GET /api/projects/:id`（loadStudio）、`PATCH /api/projects/:id`、`PUT /api/assets/:id`、`PUT /api/shots`、`GET /api/tasks`。
- React SPA 骨架：项目列表页、项目工作台（左侧阶段导航 + 主内容区 + 右侧任务栏）、项目设置。
- **验收**：用真实项目「月亮邮局的最后一封信」登录 Web，能看到 4 场 10 镜 15 资产，修改后回写 SQLite 且桌面版可识别；SSE 能看到任务状态。

### 阶段 2：核心创作流水线 UI（第 2–3 周）
**目标**：覆盖选题→大纲→剧本→资产→分镜→镜头 6 阶段交互与提案审批流。
- 选题/大纲/剧本：表单编辑 + 原文导入（`source/novel.md`）+ 差异预览。
- 资产中心：角色/场景/道具/音色分类，提示词编辑、锁定时、图片生成/历史版本恢复、参考图管理。
- 分镜：场次/镜头列表、景别机位、节拍 beats、时长、资产引用绑定、镜头重排。
- Agent 面板：会话列表、消息流、提案卡片（查看/采用/丢弃）、模型选择。
- **验收**：能在 UI 中完成一个完整项目的全部 6 阶段数据编辑与提案采用流程。

### 阶段 3：AI 生成引擎与任务系统（第 3–5 周）
**目标**：接通真实生成能力，做到「一键生成」与任务可追踪。
- Provider 配置页：OpenAI 兼容 LLM、ComfyUI 地址/工作流、视频引擎、音频引擎；连通性测试。
- 任务引擎：复用 `dm_tasks`/`dm_video_calls` 状态机（running/succeeded/failed/cancelled），支持 `abort*`、`retryTask`、SSE 推送、前端轮询兜底。
- 实现：文案类（topic/outline/script/board）、资产提示词与出图、镜头 H3 提示词、音频/音色、视频生成与替换、ffmpeg 成片导出。
- **验收**：在 ComfyUI 8189 与 LLM 可用的环境下，能实际生成一张角色图与一条镜头提示词；失败时给出与原版一致的友好错误提示。

### 阶段 4：高级模块（第 6–8 周）
- Swap 换角/换脸：素材导入、片段切分、人物识别、选角绑定、提示词与合成（10 张表）。
- Prompt Master 提示词工坊、素材库、技能广场（本地 Markdown 技能导入）、Director Pack 导入导出、水印工具、用量统计。
- **验收**：核心模块与桌面端功能对齐度 ≥ 80%，导入导出包互通。

### 阶段 5：产品化与部署（第 9–10 周）
- 用户鉴权（可选）、多工作区切换、SQLite 自动备份与恢复、并发写入保护、日志与错误上报。
- 单元测试 + 端到端测试（以真实项目做回归）、Windows 一键启动脚本 / 后台服务、Docker 镜像。
- **验收**：非技术用户可在浏览器完成从选题到出片的完整流程；桌面版项目无损失迁移。

---

## 四、风险与取舍

| 风险 | 缓解 |
|---|---|
| 后端业务逻辑体量大（service/director 3.1MB jsc，约 280 动作） | 按阶段优先级重写，先覆盖主流程 30–40 个高频动作，其余用 `/api/actions/:name` 逐步补齐 |
| 技能包加密、Tela 闭源 | 用开放技能与可插拔 Provider 替代，不依赖破解 |
| SQLite 双端并发写冲突 | 启动时检测工作区锁文件，Web 独占写入；提供导出/导入包互通 |
| 浏览器无法直接读本地任意路径 | 服务端配置工作区根路径，前端仅通过相对路径访问媒体；上传走 API |
| 网络访问受限（npm/模型下载） | 安装依赖可走本机代理 `http://127.0.0.1:3067`；复用本机已有 ComfyUI/LLM 服务 |

---

## 五、当前进度与下一步

**已完成（阶段 0 + 阶段 1 + 阶段 2/3 生成闭环 Windows 正式实现）**：
- 方案文档：`docs/WebGUI解决方案.md`
- 正式工程：`web-director/`（Vue 3.5 + Element Plus + Vite 前端；Fastify 5 + Node 26 内置 `node:sqlite` 后端，无原生编译依赖），详见 `web-director/README.md`
- 原型保留：`web-director/server.py` 与 `web-director/web/{index.html,style.css,app.js}`
- 已构建并验证：`http://127.0.0.1:3000`；真实项目「月亮邮局的最后一封信」（1 集 / 4 场 / 10 镜 / 15 资产 / 43 任务 / 9 Agent 会话 / 9 提案）全套 REST 读取、资产/镜头/项目编辑、提案审批落库、媒体流（FLAC + PNG 1.49MB，含 Range）、SSE 任务流均通过端到端验证。
- 依赖安装走本机代理 `http://127.0.0.1:3067` 完成。

**阶段 2 / 3 已交付（Agent 生成与提案审批闭环）**：
- 新增 `web-director/server/src/config.js`：`web-director/config.json` 持久化，OpenAI 兼容 LLM 与 ComfyUI 地址；API Key 仅存服务端，`/api/config` 只回传掩码与 `hasApiKey`。
- 新增 `web-director/server/src/providers.js`：OpenAI 兼容 `/chat/completions`（JSON 结构化输出提取）与零依赖本地模板引擎双模式；模板严格对齐原版 `dm_agent_proposal_payloads` 形状（`topic` / `outline` / `assets` / `scenes` / `shots` / `updates`）。
- 新增 `web-director/server/src/agent.js`：9 个对齐原版的技能键（`drama-topic`、`drama-01-outline`、`drama-02-character/03-scene/03-prop`、`drama-04-script`、`drama-05-board`、`drama-05-shot-h3`、`drama-06-frame-prompt`）；会话/消息/提案/任务全链路落库；LLM 失败自动回退本地模板并记录告警。
- 升级 `actions.js`：提案正文从 `dm_agent_proposal_payloads` 读取与写入（原版 `dm_agent_proposals.payload` 恒为 `{}`），`applyProposal` 支持结构化合并 topic/outline/scenes/shots/updates/assets 到正式表；`loadStudio` 附带 `detached_payload`。
- 前端：`ProjectLayout.vue` 增加技能选择、创作指令生成、提案 diff 预览（JSON + 变更摘要）与采用/拒绝；`Settings.vue` 增加 Provider 配置与连接测试；`store/studio.js` 与 `api/client.js` 全链路打通。9 个技能均可离线生成合法提案，构建通过。

**阶段 3 已交付（媒体 Provider 与任务队列执行器）**：
- 新增 `web-director/server/src/media.js`：
  - ComfyUI `/prompt` → `/history/{prompt_id}` → `/view` 出图适配器（可配置工作流、超时、取消）；
  - MiniMax H3 兼容 `/video_generation` 轮询与下载适配器（写入 `dm_video_calls` 与 `dm_shots.extra.video_path`）；
  - ffmpeg concat 合成导出（可配置 `ffmpeg.path`，自动补齐时长占位片段，混入音轨）；
  - **零依赖离线能力**：按镜头生成 1280×720 SVG 分镜帧、资产参考图卡，以及自包含 `player.html` 时间轴播放器（定时切镜、对白朗读、进度条）。
- 新增 `web-director/server/src/queue.js`：串行异步任务队列，`queued → running → completed|failed|cancelled` 落库 `dm_tasks`，支持取消、服务重启中断恢复，SSE 1.5s 自动推送进度；任务类型 `storyboard` / `asset_image` / `shot_video` / `episode_export`。
- 扩展 `config.js`：`h3.baseUrl/apiKey/model`、`ffmpeg.path` 持久化，设置页可探测 ComfyUI/H3/ffmpeg 能力。
- 后端新增 `/api/media/capabilities`、`/api/tasks/stats`、`POST /api/tasks/:id/cancel`；`/api/media/*` 补充 `html/css/js` MIME。
- 前端：项目页与分镜页增加「分镜预览 / 导出成片」、分镜行「生视频」、资产卡「出图」；任务中心支持提交/取消与播放器直达；设置页媒体能力面板。
- 端到端验证（真实项目「月亮邮局的最后一封信」）：`storyboard` 产出 10 张 SVG + 播放器（HTTP 200）；`asset_image` 在 ComfyUI 离线时降级生成 SVG 资产卡并回写 `dm_assets.image_path`；`episode_export` 在 ffmpeg 未安装时降级生成离线 HTML 播放器；`shot_video` 在未配置 H3 时返回明确错误提示。

**下一步**：
1. 扩展 `/api/actions/:name` 覆盖高频动作（Swap 换角、Prompt Master、素材库打包）。
2. 阶段 4：对齐原平台「系统配置」（已完成，见下节）；阶段 5：Ubuntu/systemd 部署脚本与 Tauri 桌面壳。

### 5.4 阶段 4：原平台配置库对齐与真实出图链路

用户反馈（m01874）：「ComfyUI启动了，但系统配置似乎和原平台功能差异较大，有基础配置，也有视频、音频、图像生成的配置」。

**关键发现**：原平台的全局配置并不在 `AppData/Roaming/director_master/config.json`（仅登录态/机器码/付费墙缓存），也不在 `studio.sqlite`，而在独立 SQLite 配置库：
`C:\Users\zhan\AppData\Roaming\director_master\data\prompt_master.db` 的 `settings(id, key, value)` 表（实测 11 个键），配套工作流文件在 `data/comfy-workflows/` 与 `data/audio-workflows/`：

| 分类 | 配置键 | 当前实例值 |
|---|---|---|
| 基础配置 | `workspace_dir`、`pm_custom_llm_providers`、`dm_agent_default_provider` | `D:\Projects\Director`；magpie(11 模型) + localStrata(1 模型)；默认 `custom:localstrata` |
| 图片服务 | `dm_image_providers`、`dm_comfy_workflows`、`dm_image_default_id` | 本机 ComfyUI `http://127.0.0.1:8189`；`QwenImage2.1T2I-API` (21 节点)；默认 `comfywf:cw_my4ge3zla9c4` |
| 音频服务 | `dm_audio_providers`、`dm_audio_workflows`、`dm_audio_default_id` | 本机 ComfyUI `http://127.0.0.1:8189`；`Qwen3-TTS-API` (3 节点)；默认 `comfywf:aw_my4icvgp7936` |
| 视频服务 | `dm_video_providers`、`dm_video_default_id` | 本机 Tela `http://127.0.0.1:8765`，含 `binPath`/`modelDir`/`checkpoint`/5 类模型路径/`tela` 采样参数；默认 `img_my4fc7or_tipgo` |

**实现**：
- 新增 `web-director/server/src/platform-settings.js`（`node:sqlite` DatabaseSync，写前自动备份 `prompt_master.db.bak-web-*`），支持读取/更新全部 11 键、服务商 CRUD、默认服务切换、ComfyUI 工作流 JSON 解析与导入（`parameters`/`candidates` 按 `exposed`/`auto`/`random` 映射）、连接测试。
- 新增 REST：`GET/PUT /api/platform/settings`、`POST/DELETE /api/platform/settings/providers`、`POST /api/platform/settings/default`、`POST /api/platform/settings/workflows/import`、`DELETE /api/platform/settings/workflows/:section/:id`、`GET /api/platform/workflows/:file`、`POST /api/platform/settings/test`。
- `media.js`：`comfyGenerateImage` 改为读取平台默认图片服务商与工作流 JSON，按 `promptRole`/`auto`/`random` 注入提示词与随机种子；`probeMediaCapabilities` 汇报平台默认图片/视频/音频服务及在线状态。
- `Settings.vue` 重建为 6 个标签页：基本设置 / 图片服务 / 视频服务 / 音频服务 / 音乐服务 / 运行状态，支持服务商增删改、测试连接、设为默认、导入 ComfyUI 工作流。
- 端到端验证：直接调用 `comfyGenerateImage` 使用原平台 `QwenImage2.1T2I-API` 工作流成功生成真实人物图 `media/generated/4b1015ff-e0c6-4401-bc6c-508c4b864e67.png`（768×1376，ComfyUI 返回 `QW21-20261226212324_00019_.png`）；`/api/platform/settings` 返回 11 键；`POST /api/platform/settings/test` 对 ComfyUI 返回 HTTP 200。

### 5.5 阶段 4 修复：服务标签空白 / H3 入口 / ffmpeg 安装与真实成片

用户反馈（m02096）：「点击『图片服务』『音频服务』『视频服务』『音乐服务』都是空的，ffmpeg你给安装一下，H3视频API配置没有入口啊，先把这些调通」。

| 问题 | 根因 | 修复 |
|---|---|---|
| 四个服务标签空白 | `Settings.vue` 在 `<script setup>` 里用字符串 `template` 定义 `ServiceSection`，Vite Vue 运行时构建不支持运行时编译模板 | 拆分为真正单文件组件 `web/src/components/ServiceSection.vue`，编译期生成渲染函数 |
| H3 视频 API 无入口 | 只在「基本设置→WebGUI 独立引擎」折叠区域 | 在「视频服务」页顶部新增 H3 配置卡（Base URL / API Key / Model / 保存 H3 配置 / 测试 H3 连接），新增 `POST /api/config/test-h3`，`config.js` 对掩码 `••••••` 保留原 Key；运行状态页显示 H3 状态 |
| ffmpeg 未安装 | 系统 PATH 无 ffmpeg，而原平台安装包自带 `ffmpeg-static` 6.1.1 | 复制 `ffmpeg-static/ffmpeg.exe` 到 `D:\PortableDevTools\ffmpeg\bin\ffmpeg.exe`、加入用户 PATH，并写入 `web-director/config.json` 的 `ffmpeg.path` |
| 合成 MP4 失败 | 原 `ffmpegAssemble` 用 concat demuxer 传 `color=` 伪文件与 SVG 路径，ffmpeg 6.1.1 无 SVG 解码器 | 改为 `rasterizeSvg`（headless Edge 将 SVG 帧缓存为 PNG）+ `filter_complex` 归一化 concat（缩放/补齐 1280×720、24fps、libx264 yuv420p） |
| `/api/media/*` 404 | 路由从 `req.url` 剥离 `/api/media/` 后直接交给 `safeMediaPath`，漏掉 `media/` 前缀；`mediaUrl()` 又重复带前缀 | 路由补 `media/` 前缀，`mediaUrl()` 去掉重复前缀；PNG/MP4/HTML 均 HTTP 200 |

验证：`/api/media/capabilities` → `comfyui.online=True, ffmpeg.available=True (6.1.1), h3.configured=False`；`episode_export` 任务真实产出 `media/exports/ffmpeg-final.mp4`（H.264 1280×720 24fps，81 秒，103568 字节），`/api/media/exports/ffmpeg-final.mp4` → HTTP 200 `video/mp4`；`POST /api/config/test-h3` 未配置时返回明确提示，配置后测试 `/models` 端点。

### 5.6 服务商编辑能力

用户反馈（m02343）：「这几个服务设置中已添加的，应该可以修改」。

- `ServiceSection.vue` 服务商表格增加「编辑」按钮（`edit-provider` 事件），基本设置页的 `pm_custom_llm_providers` 表格同步增加「编辑」。
- `Settings.vue` 弹窗支持新增/编辑两种模式（`providerOriginal` 区分标题）；编辑时以原服务商对象为底保留全部字段（含 Tela 嵌套参数、`models` 等），表单可改名称/类型/地址/Key/模型/协议/模型列表，并提供「高级：完整服务商 JSON」折叠编辑区直接改任意字段；保存走 `POST /api/platform/settings/providers`，后端 `upsertProvider` 按 `id` 合并覆写并自动备份 `prompt_master.db`。
- 验证：`Settings-Ar_1sM1f.js` 构建通过并由 `/` 正确加载；以完整 provider 对象调用 `upsertProvider('image', ...)`，确认 `img_my4ge398_u3m8c` 原位更新、服务商数量保持 1。

### 5.7 本机 Tela 全字段配置表单

用户反馈（m02413）：「视频服务，选择本机tela时，还有很多项目没有配置进去」。原平台 `config.json` 中 Tela provider 含根字段 + `models`（5 项）+ `tela`（26 项），旧表单仅暴露 3 项。

- 新增 `web/src/components/TelaProviderFields.vue`：按「引擎与路径」「模型文件路径」「采样与引擎」三组折叠面板完整编辑（`binPath`/`modelDir`/`comfyModels`/`port`/`vramMode`/`vramBudget`/`checkpoint`、`models` 五项与 `loras` 多行文本、`tela` 采样器/步数/knots/cfg/shift/Spark 五项/预览/三种缓存/内存预算/音频三项/种子模式与种子/CRF/像素格式/续写帧数）；带原平台官方提示 tooltip 与可自由输入的下拉（filterable allow-create），数字字段保持数字类型。
- `Settings.vue` 在 Tela 弹窗内挂载该组件（宽度 900px），仍保留高级完整 JSON 兜底；`upsertProvider` 按 `id` 深合并，未改字段原样保留。
- 验证：`npm run build` 通过；`Settings-B4MQAe9-.js` 含全部新增标签；Tela provider 经 `POST /api/platform/settings/providers` 原样回写后 JSON 完全一致（`telaKeys=26, modelsKeys=5`，无字段丢失）。

### 5.8 图片 / 音频 / 音乐服务配置项补齐

用户反馈（m02475）：「其他几个服务，图片、音频、音乐的配置项也缺失」。原平台中这些服务的真实配置并不全在 provider 对象里：图片/音频的核心配置是 ComfyUI 工作流的 `parameters`（暴露参数）与 `candidates`（候选参数），音乐则使用「HTTP 音乐接口」的 POST 协议。

- `platform-settings.js` 新增 `updateWorkflow(section, id, patch)`（白名单 name/providerId/parameters/candidates/file，写前自动备份 `prompt_master.db`）；`index.js` 新增 `POST /api/platform/settings/workflows/:section/:id`；`api/client.js` 新增 `saveWorkflow`。
- 新增 `web/src/components/WorkflowEditor.vue`：图片/音频工作流表增加「编辑参数」入口，可编辑暴露参数（显示名/字段名、节点、默认值、自动/随机、提示词角色、顺序、多选/换行）与候选参数（勾选暴露、搜索、新增/删除），并保留「高级：完整注册 JSON」兜底与原始工作流 JSON 链接；保存同步至 `dm_comfy_workflows` / `dm_audio_workflows`。
- `Settings.vue` 服务商弹窗补齐按类型上下文提示（ComfyUI 子图导出说明、HTTP 音乐接口 `{style, lyrics, durationSec}` 协议、MiniMax/AI泡泡 官方端点与 Key 分组、Tela 引擎说明），`apiMode` 改为可选择 images/videos/audio/music；修复 `providerForm.models` 在 Tela 对象形态下 `join` 报错（Tela 隐藏模型列表）；新增服务商默认值按模块区分（music→http/music、audio→comfyui/audio、video→tela/videos、llm→openai-completions）。
- `ServiceSection.vue` 音乐页增加 HTTP 音乐接口协议说明。
- 验证：`npm run build` 通过（`Settings-Curhrexl.js` 含全部新增标签）；重启服务后图片/音频工作流原样回写 `/api/platform/settings/workflows/:section/:id`，参数完全一致（image 5 暴露 + 33 候选，audio 3 暴露 + 6 候选）。
- **工作流 API（图 JSON）的添加与修改**（用户 m02944 提问后补齐）：
  - 添加：ComfyUI 菜单「Save (API Format)」导出节点映射 JSON（`{"nodeId":{"class_type":"…","inputs":{…}}}`）→ 设置 → 图片服务/音频服务 → 右侧工作流卡片「+ 导入工作流」→ 填名称、所属服务商、粘贴 JSON →「导入并注册」，自动解析参数（默认暴露 `prompt/text/positive/negative/seed/cfg/steps`），并写入 `%APPDATA%/director_master/data/{comfy-workflows,audio-workflows}/<id>.json` 与 `prompt_master.db`。
  - 修改参数暴露：工作流行「编辑参数」→ 暴露/候选参数两页勾选、改名、改默认值、自动/随机、提示词角色、排序；或「高级：完整注册 JSON」改注册对象。
  - 修改工作流 API 图本体：`WorkflowEditor.vue` 新增「工作流图 JSON（API）」页，点「加载当前工作流 JSON」→ 编辑/粘贴新 API Format JSON →「保存工作流图 JSON」，可勾选「保存后从新图重新解析参数（保留已暴露项）」；后端 `PUT /api/platform/settings/workflows/:section/:id/graph` 校验 `class_type/inputs` 节点、备份 `.bak` 后写回原 JSON 文件。验证：`QwenImage2.1T2I-API` 21 节点原样回写 200，非法结构返回 400 明确提示。
  - 范围说明：图片/音频服务有独立工作流卡片；视频服务（Tela / H3 / MiniMax / AI泡泡 / ComfyUI MiniMaxH3Director）通过「服务商 → 编辑 → 高级：完整服务商 JSON」修改；音乐服务通过 HTTP 音乐接口协议配置。原平台含子图的工作流需先在 ComfyUI 展开子图再导出 API Format。

### 5.9 Tela 测试连接失败排查与按需启动

用户反馈（m02607）：「视频服务，tela测试失败，你排查下原因」。

**实测根因（三层）**：
1. `tela.exe` 未运行，旧 `testProvider` 只做 `GET /health`，从不启动服务 → `fetch failed`；原平台 `service__tela_engine` 有 `spawnedByUs` / `portCache` / `/health` + `/readyz`，是自行 `spawn` 启动 Tela 的。
2. 直接执行 `tela serve --port 8765 --models D:\AIStore\ComfyModels` 会失败：`tela: checkpoint 'Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors' not found`，默认 preset 与实际配置的 `minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors` 不符，需显式传 `--checkpoint`（取 `models.checkpoint`）。
3. 传入 `--checkpoint` 后仍失败：`tela: GPU 0 (RTX 3060) out of memory: 1.9 / 12.0 GiB free (9.9 GiB used) [preflight]`（ComfyUI 8189 与原版 Director 占用显存）；加 `--start-free` 后模型延迟到首次请求加载，`/health`、`/readyz`、`/v1/models` 均返回 200。

**修复**：`platform-settings.js` 新增 `ensureTelaRunning(provider)`，`testProvider` 对 `kind==='tela'` 先探活，未运行则按 `binPath`、`port`、`modelDir`、`comfyModels`、`models.checkpoint` 拼装 `tela serve --port … --models … --checkpoint … --start-free`（env `TELA_MODELS`/`COMFYUI_MODELS`），轮询 `/health` 最多 12 秒，返回详细启动/失败原因；子进程 `unref()` 并在进程退出时清理。`TelaProviderFields.vue` 增加测试连接自动启动与显存提示。

**验证**：冷启动（先杀掉全部 `tela.exe`）调用 `POST /api/platform/settings/test`，约 0.6s 返回 `ok:true`「已自动启动 Tela 服务」，重复调用显示「Tela 服务已运行」；`tela.exe` 进程存在，`/health` 200。前端 `npm run build` 通过（`Settings-ufSzW0LN.js`）。

### 5.10 用本机 Tela 实际生成分镜视频（Web GUI 操作说明）

用户（m02743）：「下来可否实际用tela实现一个分镜的视频呢？怎么操作？」

**已打通**：Web GUI → 任务队列 → `tela render` CLI → `media/generated/*.mp4` → `dm_video_calls` / `dm_shots.extra.video_path` → 分镜页「▶ 查看」。

**操作步骤**：
1. 打开 `http://127.0.0.1:3000` → **设置 → 系统配置 → 视频服务**，确认 Tela 服务商已配置并启用为默认（本工作区已有：`binPath`、`modelDir=D:\AIStore\ComfyModels`、`comfyModels`、`models.checkpoint=…minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors`、`tela.textEncoder=…MiniMax-H3\qwen3vl_32b_minimax_h3_ultra_uncensored_heretic_int8_convrot.safetensors`、`tela.steps=12`、`tela.sampler=euler`），点「测试连接」可按需自动拉起 `tela serve`。
2. 进入项目 → **分镜**页，选一行镜头：
   - 点「**Tela 快渲**」：25 帧 / 672×384 / 约 3–4 分钟，适合快速看画面；
   - 点「**生视频**」：按当前默认视频服务（Tela 时按镜头时长换算帧数，24fps，上限 241 帧）或 H3 云端生成。
3. 在**任务中心**查看 `生成镜头视频` 状态；完成后分镜表「成片」列出现「▶ 查看」，也可直接访问 `/api/media/generated/tela-<shotId>-<时间戳>.mp4`；成片表与 `dm_video_calls` 记录 `provider_kind='tela'`、模型名、分辨率与耗时。

**实测可用的最小 Tela 命令**（可直接排错/复现）：
```
set TELA_MODELS=D:\AIStore\ComfyModels
set COMFYUI_MODELS=D:\AIStore\ComfyModels
set TELA_FFMPEG=D:\PortableDevTools\ffmpeg\bin\ffmpeg.exe
tela render --prompt "...≤7000字..." --frames 25 --size 672x384 --steps 12 --sampler euler --audio none --vram-budget 1gb --ram-budget 16gb --text-encoder "D:\AIStore\ComfyModels\text_encoders\MiniMax-H3\qwen3vl_32b_minimax_h3_ultra_uncensored_heretic_int8_convrot.safetensors" --models "D:\AIStore\ComfyModels" --checkpoint "D:\AIStore\ComfyModels\diffusion_models\MiniMax-H3\minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors" --crf 16 -o "...\media\generated\tela_probe.mp4"
```
**关键约束（均已在 `media.js` 自动处理）**：
- 宽高须为 32 的倍数（如 640×360 会报 `not a positive multiple of 32`）；
- 文本编码器须为 **32B int8 convrot**（hidden dim 5120）；8B 报 `4096 != 5120`，部分 32B 量化版报 `shape [8192, 2560], expected [8192, 5120]`；
- 显存不足时须 `--vram-budget 1gb --ram-budget 16gb` 走 CPU 卸载（RTX 3060 12GB、ComfyUI 8189 与原版 Director 同时运行时空闲仅 ~1.9GiB）；`telaGenerateVideo` 会通过 `nvidia-smi` 自动定预算；
- 必须设置 `TELA_FFMPEG`（否则报 `media: ffmpeg was not found`）；
- 实测 25 帧 672×384 生成 336,977 字节 MP4，耗时 232.8s（模型加载 + `sample_ms=200002.4` + `decode_ms=2196.8`），画面为暗河上的金色灯笼与倒影。

**Web GUI 端到端实拍验证**：向 `POST /api/tasks` 提交真实项目「月亮邮局的最后一封信」镜头 1（中文分镜描述：「林爷爷坐在书桌前，暖黄灯光照在他脸上……窗外是深蓝色的雨夜」）的 `shot_video`（`engine:'tela', frames:25, size:'672x384'`），任务 `tsk_my57cp3aiqmd9y` 238s 后 `completed`：
- 产出 `media/generated/tela-sh_dfa8deca156145199e2468d0c1d17416-1798336890196.mp4`（236,074 字节，`/api/media/...` 200 `video/mp4`）；
- `dm_video_calls` 新增 `provider_kind='tela'`、模型 `minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors`、分辨率 `672x384` 记录，`dm_shots.extra.video_path` 已回写；
- 抽帧 `tools/tela_shot1_frame.png` 目视确认画面与分镜描述一致（戴眼镜的银发老人、绿色台灯下写信、窗外深蓝雨夜），证明中文分镜提示词可直接驱动本机 Tela 生成。
- 顺带修复 `queue.js` 的 `enqueueTask`：未传 `project_id` 时按 `episode_id` / `shot_id` 反查，避免「项目不存在」；`Stages.vue` 提交任务时显式带上 `project_id`。

---

### 5.11 阶段 5：项目管理流程与功能对齐原版

对照原版 `Projects-*.js` / `ProjectSettings-*.js` / `ProjectLayout-*.js`（见 `tools/strings/frontend/`）补齐项目管理闭环：

- **后端** `web-director/server/src/project-manager.js`（新增）：`listProjects` 解析 `extra`、置顶、封面 URL、7 阶段完成度、各表计数；`createProject` 校验目录并初始化三份文档 + 1..N 集 `dm_episodes`；`updateProject` 合并 `extra` 并记录封面历史；`cloneProjectData`（全表深拷贝 + ID 重映射）、`exportProjectPackage`/`importProjectPackage`（`.dmproj.json` 完整项目包）、`reconcileEpisodeCount`、`deleteEpisodeCascade`/`deleteSceneCascade`/`deleteShotCascade`。
- **后端路由** `web-director/server/src/index.js`：新增 置顶/复制/导入/导出/封面历史与恢复/媒体上传/封面生成/分集数对齐/级联删除/资产图片与设定历史/镜头出镜设置 等接口。
- **前端项目工作台** `web-director/web/src/views/Home.vue` 重写：海报货架卡片、搜索/类型筛选/排序/仅看置顶/分页、阶段进度条、置顶/设置/复制/导出/删除、新建弹窗（含画幅/时长/集数/风格锁定）、导入项目包。
- **前端项目设置页** `web-director/web/src/views/ProjectSettings.vue`（新增）：作品标识、画幅与镜头规格、分集计划（集数联动）、项目级 Provider 记忆、电影海报封面（上传/提示词生成/封面历史恢复）。
- **前端项目工作台** `web-director/web/src/views/ProjectLayout.vue`：左侧竖排导航（项目/设置/导出/复制/专注/删除）、阶段完成勾选、提案状态 `accepted`/`applied` 兼容。
- **前端阶段页** `web-director/web/src/views/Stages.vue`：补齐 ④ 资产页（资产网格/上传图/历史版本/身份锁）、剧本场次与原文双模式、场次/分集/镜头 CRUD、按集筛选镜头、出镜设置、分集导出与视频记录。
- **修复**：深拷贝/导入首版二次 remap 主键导致孤儿镜头，已改为主键仅一次映射并清理调试数据；`api.applyProposal` 的 `/applied`→`/apply` 路由错配；分集大纲 `PUT /api/outline-episodes/:projectId` 参数错配；`Stages.vue` 重复 attribute 与 `ProjectSettings.vue` 属性引号问题已修。
- **验证**：前端 `npm run build` 通过；`/api/projects` 返回 `stages`/`counts`；`/api/projects/:id/duplicate` 与 `/api/projects/import` 端到端均得到 `episodes=1 scenes=4 assets=15 shots=10`；静态资源 200。

### 5.12 阶段 6：新建项目参数、选题可视化与 Agent 调用衔接

对照原版 `Topic.vue` / `ProjectSettings.vue` 与 `agent.js` 技能链，把「项目管理 ↔ Agent 生成 ↔ 落库」打通：

- **新建项目参数修复**：`web-director/server/src/project-manager.js` `createProject` 统一 16 列参数（画幅/分辨率/fps/单镜时长/集数/风格锁定/对白语言/默认出镜模式），初始化 `extra.topic` 与 `dm_project_topic`，`9:16` 预设由错误的 `480×864`（5:9）改为 `480×854`（严格 9:16，前端 `web/src/common/specs.js` 同步）。`loadStudio` 改用 `enrichProject(project)`，返回 `stages`/`stageDone`/`counts`，修复 ProjectLayout 阶段条读不到数组的问题。
- **选题可视化编辑（原版对齐）**：`web-director/web/src/views/Topic.vue` 新增——剧名/创作方向双击编辑、题材/受众/画风/调性/结局/语言 chip 与自定义、集数与每集时长预设、补充条目、Agent 约束备注，提供「可视化编辑 / JSON 源码」双模式，自动保存经 `PUT /api/projects/:id/topic` → `pm.saveTopic`；内嵌 `ProposalStrip` 调用 `drama-topic` 生成并采用同步 `extra.topic` 与阶段进度。
- **Agent 与阶段页衔接**：新增 `web-director/web/src/components/ProposalStrip.vue` 并接入 `Topic.vue`（`drama-topic`）、`Stages.vue`（`drama-01-outline`/`drama-04-script`/`drama-05-board`）、`Assets.vue`（`drama-02-character`/`drama-03-scene`/`drama-03-prop`）；用户从对应阶段页直接向 Agent 下指令、预览 JSON 提案并「采用并落库」，阶段自动打勾。
- **后端提案字段对齐**：`web-director/server/src/actions.js` `applyProposal` 新增 `resolveEpisodeId`（兼容 LLM 返回的 `episode:1` 集号而非 `episode_id`）、`normalizeScene`/`normalizeShot` 字段别名（`title→heading`、`visuals→visual`、`durationSec→duration_sec`、自动补 `number`）、按 `proposal.kind` 限定写入范围（避免剧本提案越界写分镜/资产）、按 `episode_id+number` / `type+name` 去重；`web-director/server/src/providers.js` `SYSTEM_PROMPT` 补充 scenes/shots/assets 元素级 schema 与「每集至少 3 镜」要求。
- **端到端验证**（`tools/e2e_agent_alignment.mjs`，LLM 引擎 `openai-compatible`）：`9:16`→`480×854`、`16:9`→`1280×720`、fps/时长/集数/风格/语言全部正确；`drama-topic → drama-01-outline → drama-04-script → drama-05-board → drama-02-character` 逐个生成并采用，stages 5/7、scenes/shots/assets 分别按阶段落库，无越界写入；`DELETE /api/outline-episodes/:id/:number` 通过；`npm run build` 通过。

### 5.13 阶段 7：原版阶段门禁与大纲十章功能对齐

- **顶部流程条与门禁逻辑**（`web/src/views/ProjectLayout.vue`、`web/src/components/StageProgressBar.vue`、`web/src/components/StageCompleteMark.vue`、`web/src/components/StageAgentDock.vue`）：改为两行布局（标题/操作一行 + 整行 7 节点均匀铺开），修复节点太窄显示不全；每步右上角「💡 智能 Agent」打开统一 Agent 浮层，底部「确认完成 · 进入下一项 →」按原版 `manual && confirmed` 语义置绿并推进，支持取消确认回退；Agent 生成只写本阶段草稿、不自动置绿。
- **后端阶段状态机**：`web-director/server/src/project-manager.js` 新增 `pipeline` 规范与 `setStageStatus`，`POST /api/projects/:id/stage-status`；`actions.js` 的 5 处提案写入改为 `markStageDraft`；`agent.js` 修复「【模型生成】undefined」回显。
- **大纲模块按原版十章重写**：解码原版 `Outline-48f1b90a.js` → `tools/strings/frontend/Outline-pretty.js`、`Outline-labels.txt`。`web/src/views/Outline.vue` 实现 01 角色设计（与「资产」页角色库共表）、02 时空背景、03 故事线（Want/Need/flaw）、04 三幕结构（建置/对抗/高潮与结局）、05 节奏曲线、06 爽点矩阵、07 结局设计、08 分集目录（与 `dm_episodes` 同步、级联删除）、09 付费卡点、10 自定义模块；双击编辑、600ms 自动保存、「可视化编辑 / JSON 源码」双模式、内嵌 Agent 入口与阶段确认条；新增 `web/src/components/EditableText.vue`。
- **大纲落库与 Agent 生成**：`project-manager.js` 新增 `normalizeOutline` / `saveOutline`（写 `dm_project_outline.data` + `project.extra.outline`，同步 characters→`dm_assets`、episodes→`dm_episodes` / `dm_project_outline_episodes`，并标 `draft`），`PUT /api/projects/:id/outline`；`actions.js` outline 分支与 `providers.js` `drama-01-outline` 提示词改为完整十章 schema。
- **验证**：`tools/verify_outline_module.mjs` 与 `tools/probe_outline_apply.mjs` 通过——保存十章 JSON 后角色/分集按表同步、重载完整、Agent 生成的 1998 年设定完整落库且阶段保持 `draft`，手动确认→`confirmed/stageDone=1`，回退→`draft/stageDone=0`；`npm run build` 通过，临时项目已清理。

### 5.14 阶段 8：剧本、资产、分镜、导演包、成片逐节点对齐

按「顶部项目名 + 7 节点流程条 + 左侧竖排阶段菜单 + 右侧对应阶段页；每步右上角智能 Agent 参与，确认完成后进度条置绿并进入下一项」的总逻辑，逐一解码原版并补齐后四段：

- **剧本**（`tools/strings/frontend/Script-*.js` → `web/src/views/Script.vue`）：场次卡（场景/时段/内外、人物、对白、动作、时长）+「场次表 / 原文」双模式、场次增删改、分集切换、底部阶段确认条、Agent 入口。
- **资产**（`web/src/views/Assets.vue` + `server/src/asset-manager.js`）：资产网格、类型筛选、上传参考图、图片/设定历史、身份锁、角色/场景/道具 CRUD。
- **分镜**（`server/src/board-manager.js` + `web/src/views/Board.vue` + `web/src/components/EpisodeNav.vue`）：4 种生成方式（t2v/i2v/fl2v/r2v）、景别/运镜/接上一镜/对白/声景/转场/出镜设置、H3 结构化六段与原文双模式、提示词/设定历史恢复、首帧尾帧、勾选合并/删除、逐镜与批量生成视频（Tela / H3）、导出导演包。修复 `dm_shot_setup`/`dm_shot_prompt` 无 `id` 主键导致的更新与历史写入错配。
- **导演包**（`server/src/pack-manager.js` + `web/src/views/Pack.vue`）：与原版 `Pack.vue` 一致，按 `director-packs/<projectId>/` 列出 `director-pack-<时间戳>-epNN.json`（项目/分集/大纲/场次/资产/分镜完整 JSON），支持搜索、下载、删除（含「文件会从 director-packs 文件夹里去掉」确认）、空态提示；分镜页「导出导演包」按钮已改为写入该目录；确认后进入成片。
- **成片**（`web/src/views/Cut.vue`）：解码原版 `Cut-21a9246a.js` → `tools/strings/frontend/Cut-21a9246a-labels.txt`（451 项，shift=40）。逐镜播放器（上一镜/播放/下一镜）+ 可缩放时间轴（刻度、分镜段、播放指针拖动、帧步进、帧号输入）+ 导出成片弹窗（勾选已有视频的分镜，无视频不可勾）→ `POST /api/projects/:id/cut/export` 入队 `episode_export`，`GET /api/projects/:id/films` 列出 MP4/HTML 成片记录；`router/index.js` 的 pack/cut 已从占位 `Stages.vue` 切到 `Pack.vue`/`Cut.vue`。
- **验证**：`npm run build` 通过；`tools/verify_pack_cut_module.mjs` 全通过——导出 `director-pack-20261227041622-ep01.json`（1 集 · 30 镜，181212 字节，含 4 场次/16 资产）、下载 JSON 200、删除清理；导出任务 `tsk_my5c65c5qjg706` 由 ffmpeg 合成 MP4（315376 字节，`/api/media/exports/...mp4` 200 `video/mp4`）；阶段确认/回退接口正常，未改动真实项目数据。

### 5.15 阶段 9：顶部流程条显示修复与 Agent API 模型接入

- **流程条显示不全的根因**：`web/src/styles/main.css:28` 的旧版 `.dm-topbar { height:56px; display:flex; ... }` 与 `main.css:87` 的旧版 `.dm-stage-bar { height:3px; overflow:hidden; ... }` 覆盖了新两行布局——第一行与流程条被迫并排挤压，且 7 个节点被裁到 3px 高。已在 `ProjectLayout.vue` 与 `StageProgressBar.vue` 的 scoped 样式中显式覆盖为 `display:block; height:auto` 与 `height:auto; overflow:visible; min-height:30px`，7 节点（选题→大纲→剧本→资产→分镜→导演包→成片）完整可读。
- **Agent 无法使用可用模型的根因**：原平台配置 `prompt_master.db` 中 `dm_agent_default_provider=custom:localstrata`（`http://127.0.0.1:8095/v1`，`qwen4-35b-a3b-gsq-rco`），另有 `magpie`（`http://127.0.0.1:3425/v1`），但先前 `providers.js` 只读 `config.json` 的 `apisfreellm/free-ai`，且 Agent 浮层没有服务商/模型选择器。
- **后端修复**：`providers.js` 新增 `resolveLlmConfig()` / `listLlmProviderOptions()`，按原平台 `dm_agent_default_provider` + `pm_custom_llm_providers` 解析（缺失时回退 `config.json`），支持调用级 `baseUrl/apiKey/model` 覆盖；`agent.js` 改为按解析结果决定是否走 LLM，错误提示含服务商与模型名；`index.js` 新增 `GET /api/llm/providers`、`POST /api/llm/select`（同步默认服务商、模型与 config.json，且保留服务商 `name` 不被覆盖），`/api/config/models`、`/api/config/test` 支持按所选服务商/模型查询。
- **前端修复**：`StageAgentDock.vue` 顶部新增「API 服务商 + 模型」下拉、测试连接、拉取模型、连接状态与错误提示及「配置 API」快捷入口；选择后持久化并随 `POST /api/agents/generate` 传入模型。
- **验证**：`npm run build` 通过；`/api/llm/providers` 现返回 `active = localStrata / qwen4-35b-a3b-gsq-rco`（与原版截图一致），可在浮层切换 `magpie` 及 16 个远端模型；实测 `/api/llm/select` 往返选择正常并已还原原默认配置。注意：本机 8095 localStrata 当前未运行、3425 Magpie 上游经 karingService:3067 返回 502（`ECONNRESET / wsarecv`），故 Agent 实测回退本地模板引擎并明确提示原因；待任一真实 API 可用后，在浮层选择并「测试连接」即可正常调用。

### 5.16 阶段 10：系统设置与原版「设置」对齐（重点 Agent 设置）

- **原版证据**：解码 `tools/strings/frontend/AppSider-7b3c4821.pretty.js` 与 `index-f37a449b.pretty.js`，原版设置弹窗含通用/工作空间/Agent/图片/音频/音乐/视频/算力/云服务/关于等 tab；Agent 页核心键 `dm_agent_history_window`(默认 40)、`dm_agent_recursion_limit`(16)、`dm_agent_concurrency`(1)、`dm_agent_summary_memory`(1)、`dm_agent_stage_cards`(1)、`dm_agent_default_provider`、`dm_llm_timeout_sec`(1800 秒=30 分钟)、`dm_llm_max_tokens`(32768)、`pm_custom_llm_providers`、`pm_zhipu_*`、`pm_ollama_*`；预设表 `zt` 含 23 家供应商（aipopo/openai/anthropic/google/xai/deepseek/siliconflow/dashscope/moonshotai/zai/minimax/volcengine/stepfun/openrouter/groq/mistral/cerebras/together/fireworks/nvidia/huggingface），另有 zhipu/ollama/strata/lmstudio；原版面板布局切换仅写 Pinia store，不写 settings DB。
- **后端**：`platform-settings.js` 将 AGENT_KEYS / GENERAL_KEYS / WORKSPACE_KEYS 纳入白名单，`getPlatformSettings()` 新增 `agentRuntime` 与 `sections.agent/general/workspace`，并对 `pm_custom_llm_providers.models` 做数组规范化（兼容原版偶发空格字符串）；`index.js` 新增 `GET/PUT /api/agent/settings`（historyWindow 8–200、recursionLimit 4–100、concurrency 1–20、timeoutSec 60–6000000、maxTokens 1–1000000，布尔写 1/0，含备份返回）。`providers.js` 的 `resolveLlmConfig()` 接入 `timeoutSec`/`maxTokens`，`llmGenerate()` 接入 `stageCards`（收集阶段约定）、`summaryMemory`（历史窗口摘要与裁剪）、`recursionLimit`（提示词步数上限）；`agent.js` 按 `concurrency` 做进程内并发门。
- **前端**：重写 `Settings.vue` 为 8 tab（general/workspace/agent/image/audio/music/video/status），默认进入 Agent 页；1:1 对齐原版 5 项参数、历史窗口提示、默认服务商、回复超时（分钟）、最大输出 Token、测试连接、拉取模型、27 个预设、自定义服务商表与智谱/Ollama 折叠面板；通用页含 `auto_launch`/`dm_comfy_url`/`dm_comfy_api_key`/`dm_idle_shutdown_min`/云端与代理及 WebGUI 独立引擎覆盖；工作空间页可改目录。`StageAgentDock.vue` 增加「并排 / 浮层」切换按钮（localStorage 持久，原版为浮层，默认并排让 Agent 面板直接参与各阶段）。
- **常见第三方 API 预设目录**：新增单一维护源 `web/src/common/providerPresets.js`（49 项，含原版 27 项 + 腾讯混元 / 百度千帆 / 讯飞星火 / 零一万物 / 魔搭 / API易 / PackyAPI / UniAPI / Cohere / Perplexity / NovitaAI / localStrata / llama.cpp / vLLM / LM Studio / ComfyUI / MiniMax 视频 / Tela 等），后端 `GET /api/provider-presets?section=...` 共用同一目录；设置页「添加/编辑服务商」弹窗与「WebGUI 独立引擎」卡片均增加第三方下拉，选中即把 `baseUrl`（以及 `api`/`kind`/默认模型/提示）映射到对应输入框，并支持按服务区（模型/图片/音频/视频）筛选。
- **逐项核对原版解码结果**（`AppSider-7b3c4821.pretty.js` 行 32715–32788、36680–37198、37245–37451）：通用页补齐「外观（浅色/深色）」「读取分镜超时（dm_swap_read_timeout_sec）」与云端镜像接口/模型/百度翻译键；Agent 页原有 5 项参数与「窗口显示（右侧并排/浮层）」单选组、默认服务商、回复超时（分钟）、最大输出 Token、测试连接、拉取模型、27 个预设、自定义服务商表、智谱/Ollama 折叠面板均对齐；默认值按原版对齐为 `summaryMemory=false`、`stageCards=false`（DB 显式开启时以 DB 为准）、`dm_idle_shutdown_min=10`、`dm_comfy_url=http://127.0.0.1:8188`、智谱 `glm-4-flash-250414`/`glm-4v-flash` 且默认隐藏、Ollama `qwen3.5`。
- **验证**：`npm run build` 通过；`/api/platform/settings` 返回 `agentRuntime`、19 个通用键与 11+1 个原版自定义服务商模型；`PUT /api/agent/settings` 往返写入与恢复默认值正常；服务运行于 `http://127.0.0.1:3000`。
- **内置/第三方服务商测试连接与模型刷新**（补齐 m06189）：根因是设置页的「测试连接/拉取模型」只读取 WebGUI 独立配置 `cfg.llm`，与所选默认服务商无关；`probeUrl` 把任何 `<500` 都算成功且不解析模型列表。现 `providers.js` 新增 `resolveProviderById()`（`custom:`/`preset:`/`builtin:`/`config`/裸 id，覆盖自定义服务商、49 预设、智谱/Ollama、config.json）、`llmHeaders()`（Anthropic 使用 `x-api-key` + `anthropic-version`），`listLlmModels()`/`testLlmConnection()` 支持 `providerId` 并避免 `/v1` 重复拼接，401/403 明确提示「认证失败，请检查 API Key」；`platform-settings.js` 的 `probeUrl` 只认 2xx、带认证头，新增 `parseModelList()`/`fetchProviderModels()`（OpenAI/Anthropic `/v1/models`、ComfyUI `/object_info/CheckpointLoaderSimple`、Tela 自动启动后 `/v1/models`）。`index.js` 新增 `POST /api/llm/test`、`GET /api/llm/models`、`POST /api/platform/settings/models`，并让 `/api/llm/select` 支持预设/内置服务商；前端 `Settings.vue`（Agent 默认服务商、LLM 服务商表刷新模型、服务商弹窗测试连接/刷新模型/在线模型标签/连接结果）、`ServiceSection.vue`（图片/音频/音乐/视频服务商测试连接与刷新模型）、`StageAgentDock.vue`（浮层直接接触 49 预设/内置服务商并用新接口测试/拉模型）均已接入。
  - **实测**：本地 mock OpenAI 服务（带 Bearer 校验）测试连接返回 2 个模型、刷新模型返回同列表、错误 Key 返回 `HTTP 401：认证失败，请检查 API Key`；`GET /api/llm/models?providerId=magpie` 返回 16 个模型；`/api/llm/select` 切换 `preset:deepseek` → `custom:localstrata` 往返正常；`npm run build` 通过。

### 5.17 阶段 11：第三方预设 / 自定义服务商 / Agent 实际设置的逻辑关系与「添加模型」保存修复

- **原版逻辑**（`tools/strings/frontend/AppSider-7b3c4821.pretty.js:6128-6229` `configuredRows`、`:6781-6794`）：第三方预设表只是**只读模板**，提供地址/协议/示例模型；用户必须「添加服务商」把模板落地为 `pm_custom_llm_providers` 的一条自定义记录并填 API Key，才能作为可选服务商。`dm_agent_default_provider` 只保存**已配置服务商**的 key（内置 `zhipu`/`ollama`，自定义 `custom:<id>`），Agent 实际调用按该记录的 `baseUrl`/`apiKey`/`model` 执行；WebGUI 独立 `config.json` 的 `llm` 只是兜底，不参与此选择链。
- **「添加模型无法保存」根因**：① `Settings.vue` 的 `pickedModel` 未在 `load()` 初始化，刷新即空；② `saveAgentSettings` 后 `selectLlm` 只写 `expandModel` 不写 `model`/`models`，`resolveLlmConfig()` 又只认 `custom:` 前缀；③ `/api/llm/select` 反向覆写 `config.json`，混淆了原版 Agent 默认配置与 WebGUI 独立兜底；④ 服务商编辑弹窗保存时未把新模型并入 `models`。
- **修复**：`providers.js` 重写 `resolveLlmConfig(override)`，按 `override.providerId||override.provider||runtime.defaultProvider` 经 `resolveProviderById()` 解析自定义/内置/预设，模型优先级 `override.model > p.model > p.expandModel > p.reverseModel > p.models[0] > cfg.model`，并返回 `api`/`source`/`providerId`；`index.js` 的 `/api/llm/select` 改为拒绝 `preset:` 直选（400「预设只是模板，请先「添加服务商」并填入 API Key，再将其设为默认」），持久化所选 `model` 并追加进服务商 `models` 数组（内置写 `pm_zhipu_expand_model`/`pm_ollama_expand_model`），**不再覆写 config.json**。前端 `Settings.vue` 的「默认服务商」只列自定义/内置/config，`load()` 恢复 `pickedModel`/`pulledModels`，`saveProvider` 并入新模型；`StageAgentDock.vue` 浮层也只列已配置服务商，切换仅作本次调用的临时覆盖，不改写全局默认。
- **验证**：`tools/verify_llm_hierarchy.mjs` 全通过——预设直选被拒、预设落地自定义服务商并新增模型 `deepseek-reasoner` 持久化到 `model`+`models`、Agent 会话记录 `model=deepseek-reasoner` 且错误提示含「E2E DeepSeek / deepseek-reasoner」、`config.json` 兜底未被覆写、恢复默认并清理测试服务商与会话；`npm run build` 通过。

### 5.18 阶段 12：「添加服务商」弹窗保存按钮不可见与在线模型加载

- **根因**：`Settings.vue:420` 写成 `<template #footer">`（多一个双引号），被 Vue 编译成名为 `footer"` 的插槽，`el-dialog` 的 `footer` 插槽从未渲染，底部「取消 / 测试连接 / 刷新模型 / 保存」整排按钮根本不存在；同时弹窗内容超过视口高度且 body 无滚动，弹窗内「API 地址 / API Key」旁也没有加载模型入口，选预设不会带出原版内置智谱 Key。
- **修复**（`Settings.vue`、`ServiceSection.vue`）：修正 `<template #footer>`；用非 scoped `.dm-provider-dialog .el-dialog__body { overflow-y:auto; max-height:calc(100vh - 220px) }` 让内容区滚动且**不改动 el-dialog 居中定位**（曾误加 `display:flex; margin:0!important` 导致弹窗跑到左上角，已撤回）；在 API 地址行加「加载模型」、API Key 行加「测试并加载模型」内联按钮；选中 `zhipu`/`ollama` 预设时自动带出原版 `pm_zhipu_api_key`/`pm_ollama_api_key` 与默认模型并自动拉取在线模型；拉取成功即填入 `model` 与 `models` 并在「在线模型」列出可点击标签。「自定义 API 服务商」入口为「设置 → Agent 设置 → 自定义 API 服务商 → + 添加自定义服务商」，图片/音频/音乐/视频页同名的「+ 添加自定义服务商」按钮亦指向同一弹窗。
- **验证**：`npm run build` 通过；后端 `/api/platform/settings/models` 用内置智谱 Key 实测 `https://open.bigmodel.cn/api/paas/v4/models` HTTP 200，返回 13 个真实 GLM 模型（`glm-4.5`、`glm-4.6`、`glm-5.4` 等）；`/api/platform/settings/providers` 保存同结构 201 成功（测试服务商已清理）。

### 5.19 阶段 13：OpenRouter 测试连接成功但模型加载失败

- **根因**：`platform-settings.js` 的 `probeUrl()` 为健康检查把响应体截断到前 2000 字符（`detail`），而 OpenRouter `GET /api/v1/models` 返回约 934 KB 合法 JSON；`fetchProviderModels()` 原先复用 `probeUrl` 的截断文本做 `JSON.parse`，必然报「返回的不是合法 JSON」。测试连接只判断 HTTP 200，所以显示成功。
- **修复**：新增 `fetchJson(url, headers)` 读取完整响应体（15 秒超时），`testProvider()` 与 `fetchProviderModels()` 解析模型列表时改用它；`parseModelList` 默认上限 200 项避免数百标签压垮弹窗；失败时返回具体错误（含超时/非法 JSON 前 120 字符）而非笼统「无法获取模型列表」。
- **验证**：OpenRouter 实测 `POST /api/platform/settings/models` → `ok:true`、200 个模型（`moonshotai/kimi-k3.2-flash` 等，934827 字节），`GET /api/llm/models?providerId=...` 返回 464 个模型（其中 15 个 `:free`）；智谱等原有服务商不受影响。

### 5.20 阶段 14：模型关键字筛选

- **服务商弹窗**（`Settings.vue`）：「在线模型」上方新增关键字输入框与快捷筛选标签（`free` / `glm` / `qwen` / `claude` / `gpt`），显示「匹配 X / 共 Y」，最多渲染 120 个标签；切换预设、打开弹窗或重新拉取模型时重置筛选。
- **前台 Agent 浮层**（`StageAgentDock.vue`）：模型下拉加 `filter-method` 显式按关键字缩小候选项（无关键字最多 120 个、有关键字最多 200 个），占位提示「输入关键字筛选模型（如 free / glm）」；模型数 >30 时在状态行显示快捷筛选（`free` / `glm` / `qwen` / `claude`）；切换服务商时重置筛选。
- **验证**：`npm run build` 通过，编译产物含两处筛选 UI；OpenRouter 464 个模型中 `free` 命中 15 个（`prime-intellect/intellect-4:free`、`liquid/lfm-3-1.7b:free` 等）。

### 5.21 阶段 15：Agent 浮层「测试连接成功但对话失败」修复

- **现象**：浮层里 OpenRouter 测试连接显示「已连接 nvidia/nemotron-3.5-super-vl:free」，但发送消息报 `LLM 调用失败（localStrata / qwen4-35b-a3b-gsq-rco: fetch failed），已回退本地模板引擎`。
- **根因**：`StageAgentDock.vue` 的 `run()` 已把 `{ provider, model }` 传给 `POST /api/agents/generate`，但 `server/src/index.js:340` 的 `/api/agents/generate` 与 `/api/agents/:sessionId/chat` 只读取 `project_id/skill_key/instruction/text` 等字段，把 `provider`/`model` 丢掉；`runAgent → resolveLlmConfig` 因而回落到默认服务商 `custom:localstrata`（8095 未运行）。
- **修复**：`index.js` 新增 `llmOverride(body)`，把 `providerId/provider/model/baseUrl/apiKey/api` 透传给 `runAgent`；`StageAgentDock.vue` 通过 `syncAgentLlm()` 将当前浮层选择同步到 Pinia `store.agentLlm` 与 `localStorage('dm_agent_llm_choice')`，`studio.js` 的 `generate()` / `chatAgent()` 自动附带该覆盖，使各阶段页内嵌的 Agent 按钮也使用同一服务商/模型（浮层重新打开时优先恢复仍有效的已选服务商）。
- **验证**：以 `provider=custom_webmy5kza45_yimn`、`model=nvidia/nemotron-3.5-super-vl:free` 实测 `/api/agents/generate` 与 `/api/agents/:sessionId/chat` 均返回 `engine=openai-compatible`、`warning=null`、生成真实模型提案；`npm run build` 通过；测试会话已清理。

### 5.22 阶段 16：Agent 对话窗口对齐原版（选题节点起步）

- **对照依据**：原版 `StageAgentPanel-36827650.css`（`tools/strings/frontend/StageAgentPanel.css.txt`）、`agent-88f42351.js.readable.js`（行 1919–1925 快捷用语）、`StageAgentPanel-labels.txt` 与真实应用截图。
- **UI 重写**（`web-director/web/src/components/StageAgentDock.vue` 全量替换）：按原版 `.dm-stage-agent` 深色结构实现——头部「智能 Agent」+ 可点击改名会话标题 + 上下文行 + 布局（右侧并排/浮层）/历史会话抽屉/全屏/新对话/关闭；「{{stageLabel}}创作约定」可展开编辑卡（还原/保存约定）；日志区 `.dsh-user`/`.dsh-reply` 气泡 + 提案卡（采用并落库/拒绝/查看 Payload/状态）+ 更早消息折叠；底部原版选题 4 条快捷 chip（定一版选题/改受众/换画风/补一条设定，走原版完整指令文本；对齐原版 `sendQuick`：点击只把完整指令填入输入框、预置技能与网络搜索开关并聚焦光标至末尾，**不调用大模型**，点「发送 ↑」才走 `run()`）、大纲/剧本/资产/分镜对应原版快捷用语；网络搜索、要干什么、技能、每集时长、模型筛选下拉与发送框。原「服务商/测试连接/拉取模型」独立工具条收进「模型」popover，保留 §5.20 关键字筛选与 `syncAgentLlm()`。
- **创作约定（持久化 + 注入）**：`server/src/index.js` 新增 `GET /api/stage-contracts/:projectId`、`PUT /api/stage-contracts/:projectId/:stage`（存 `dm_projects.extra.stage_contracts[stage]`）；`server/src/agent.js` 的 `runAgent` 读取当前阶段约定并拼入 `effectiveInstruction`（追加「【本阶段创作约定，必须优先遵守】」），用户消息仍记原始指令；`api/client.js` 与 `store/studio.js` 同步补齐 `stageContracts` 与 `createSession/renameSession/removeSession/saveStageContract`，`generate()` 携带 `sessionId` 复用会话。
- **会话改名/删除/续聊**：`POST /api/agents/sessions/:id/rename`、`DELETE /api/agents/sessions/:id`（连带删消息）；历史会话抽屉可切换/新建/删除/相对时间展示；`ProjectLayout.vue` 增 `has-agent-dock`（`agentOpen && agentLayout === 'dock'`，`.dm-main` 右留白 540px）。
- **修 bug**：`PUT /api/stage-contracts/:projectId/:stage` 最初用 `p.id`（`SELECT extra` 无 id 列）导致 UPDATE 命中 0 行，改为 `req.params.projectId`。
- **验证**：`npm run build` 通过；浏览器实测选题页 Agent 面板布局、创作约定编辑保存与刷新、会话标题改名、历史会话抽屉均与 DB 一致；测试约定与改名已清理还原。
- **阶段 16 修正（用户反馈）**：原实现点击黄色 chip 直接 `run()` 调用大模型；对照原版 `StageAgentPanel.lines.js:2718-2753` `sendQuick` 与真实桌面端点击「改受众」实测，改为 `pickQuick()` 只填输入框+预置技能/网络搜索，实测日志无新消息、输入框显示「受众不太对。按现在的片子给三个更贴的受众让我选，先不要改其他项。」，点发送才调用大模型。

### 5.23 阶段 17：大纲/剧本/资产/分镜/导演包/成片逐节点 Agent 对齐（m07930）

- **快捷用语与技能映射**：`web-director/web/src/common/stages.js:37-133` 的 `STAGE_QUICK_PROMPTS`、`assetQuickPrompts(kind)`、`STAGE_AGENT_HINTS`、`resolveQuickPrompts()` 按原版 `agent-88f42351.js` 的 `sendQuick`/`he(kind)`/`Ke` 逐条对齐；新增 5 个原文模式技能 `drama-topic-from-script`、`drama-01-outline(-check)-from-script`、`drama-04-script(-check)-from-script`。
- **原文模式识别**：原版 `_0x423176(project)` 读 `dm_project_meta.data.mode==='script'`；`web-director/server/src/project-manager.js:309-326` `enrichProject()` 把 `meta.mode` 合并进 `project.extra.mode`（`extra.mode` 优先），`web-director/server/src/agent.js:198` 改用 `studio.project.extra`；前端 `Outline.vue` / `Script.vue` / `StageAgentDock.vue` 统一识别原文模式，展示「检测创作大纲 / 自动修改」「检测剧本 / 自动修改」与原文版指令文本。GUI 实测：原文项目「月亮邮局的最后一封信」大纲 4 chip、剧本 3 chip；普通项目「树洞里的天气预报员」大纲 2 chip、剧本 1 chip，与原版一致。
- **大纲「加一集」提案**：`providers.js` `localGenerate` + `actions.js` `allow`/`applyProposal` 新增 `nodeAction:'add_episodes'` 分支，仅产出 `episodes`+`startNumber` 并追加到末尾，不覆盖已有集；`StageAgentDock.vue` 的拒绝按钮同时删待审提案（原版行为）。
- **节点级 LLM 契约**：`web-director/server/src/providers.js` 新增 `nodeContract()`、`nodePromptRules()`、`normalizeLlmPayload()`，把 SYSTEM_PROMPT 与输出严格绑定到当前节点顶层键（topic/outline/scenes/assets/updates/shot_updates/asset_updates/issues 等），过滤伪造 id 与跨节点污染；`agent.js` 对成片节点直接本地回复（不调 LLM），支持 `local:true` 强制本地模板引擎；单资产任意指令固定输出 `asset_updates`；`StageAgentDock.vue:527` 透传 `nodeAction/opScope/assetKind/assetId/shotId/episodeId/phraseSet/local:true`。
- **成片节点无技能标签**：`agent.js` `createSession`/`runAgent` 与 `StageAgentDock.vue` 移除 `cut` 阶段默认 `drama-topic` 推断；`tools/fix_cut_sessions.mjs` 清理历史遗留标签。
- **验证**：`tools/verify_stage_alignment.mjs`（全节点 LLM）、`tools/verify_node_llm.mjs`（LLM 单资产/导演包/加集）、`tools/verify_local_nodes.mjs`（13 节点本地模板引擎 + apply）全部通过；`vite build` 通过；浏览器逐一实测选题/大纲/剧本/资产/分镜/导演包/成片 Agent 面板快捷用语、技能标签与提示文本。

### 5.24 阶段 18：Agent 发送体验、等待进度与每轮状态对齐原版（m13613 / m13616）

- **快捷用语直接发送（对齐原版 `sendQuick`）**：`web-director/web/src/components/StageAgentDock.vue` 黄色 chip 点击改为 `sendQuick()` 直接发送（Shift+点击仅填入输入框），用户反馈的「点击标签只粘贴、需再点发送」不再出现。
- **Enter 发送**：输入框 `@keydown.enter.exact.prevent="run()"`，Shift+Enter 换行，Esc 中断等待。
- **发送中不再常驻「发送中…」**：运行期间显示 `■ 停止生成`（可用 `AbortController` 中断前端等待，后台继续执行并把结果落为提案）；原版 `send`/`stopTurn` 语义。
- **读秒与进度条**：新增 `web-director/web/src/common/progress.js`（全局 reactive 进度状态 + 读秒）与 `web-director/web/src/components/TaskProgressBanner.vue`（右下角悬浮：phase「正在连接模型… → 正在思考… → 正在生成…」、已等待 X 秒、确定/不确定进度条、停止按钮），挂载于 `App.vue`；Agent 对话区另加 `dsh-live-turn` 内联等待提示。批量提示词 / 批量出图（`Assets.vue`）、批量生成视频（`Board.vue`）也接入同一进度条。
- **每轮对话状态更完整**：`web-director/server/src/agent.js` 新增 `turnMeta()`，为 user/assistant 消息写入 `skill_key`/`skill_name`/`stage`/`engine`/`status`/`duration_ms`/`warning`/`proposal_id`/`task_id`/`batch`，LLM 生成时附 `provider`/`model`；前端 `StageAgentDock.vue` 渲染时间、技能、引擎、模型、耗时、批量进度、状态徽章（已完成/待确认/失败已回退/已停止）与重试/复制按钮。实测 `/api/agents/generate` 返回 meta 含上述字段。

### 5.25 阶段 19：批量处理逐项产出 + 取消控制（m13919）

- **问题**：原批量逻辑（资产提示词 `agent.js:runAssetPromptBatch` 等）全部跑完才返回一份提案；批量出图/视频只显示总数，无法逐项看结果、无法中途取消。
- **后端**：新增 `web-director/server/src/batch-runner.js` 与 4 个 API —— `POST /api/batches`、`GET /api/batches/:id`、`GET /api/batches/:id/events`（SSE：`snapshot` / `item` / `cancel` / `done`）、`POST /api/batches/:id/cancel`。支持 `asset_prompt`（逐项生成提示词并即时写入资产）、`asset_image`（逐项入队出图）、`shot_video`（逐项入队生成）；每项完成立即 `emit('item')`，项间让出事件循环（30ms）保证前端实时刷新；提示词逐项写入复用 `actions.js:applyAssetUpdate()`（与提案采纳同一套字段/历史逻辑）；取消时停掉剩余项并对已入队任务调用 `queue.cancelTask()`，已完成结果保留。Agent 会话同步记录逐项状态与结束汇总。
- **前端**：新增 `web-director/web/src/common/batchClient.js`、`web-director/web/src/components/BatchProgressDialog.vue`（弹窗显示标题、进度条、读秒、逐项结果列表：状态徽章 / 提示词摘要 / 出图缩略图、「取消剩余项」与「关闭（后台继续）」；关闭后右下角悬浮胶囊可重新打开），挂载于 `App.vue`；`Assets.vue` 批量提示词/批量出图、`Board.vue` 批量视频、`StageAgentDock.vue` 黄色批量提示词标签均改为走逐项流式批处理。
- **验证**：`tools/verify_batch_stream.mjs` 实测 3 项本地批量逐项 `item` 事件时间戳递增（57ms/124ms）、中途取消立即终止剩余项；`asset_image` 批量取消后 3 项均 `cancelled`；`vite build` 通过。

### 5.26 后台服务独立启动脚本（m14158）

- 后台工具 job 在会话轮次结束时被回收，导致 `http://127.0.0.1:3000` 服务退出（exit 1，无新输出）。新增 `web-director/start-server.ps1`：以 `Start-Process -WindowStyle Hidden` 脱离终端启动 `server/src/index.js`，日志写入 `web-director/server.log` / `server.err.log`，启动前先检查 `/api/health` 避免重复实例；`./start-server.ps1 -Stop` 停止 3000 端口上的 node 服务。
- 用法：`powershell -ExecutionPolicy Bypass -File D:\Projects\dsh\Director\web-director\start-server.ps1`；验证 `/api/health` 返回 `ok:true, tables:35`。

## 六、Rust GUI 评估与 Ubuntu 跨平台

### 6.1 是否参考 Rust GUI？

结论：**不推荐用 Rust 原生 GUI 重写界面，但推荐把 Rust 作为可选后端 / Tauri 桌面壳**。

| 方案 | 说明 | 适配度 |
|---|---|---|
| Rust 原生 GUI（egui / Slint / iced / iced / GTK-rs） | 全部 UI 用 Rust 重画，失去 Element Plus、Vue Router、富文本、资产网格、提案卡片等现成能力，280 个动作的前端对接全部重写 | ❌ 成本高、收益低 |
| **Tauri（Rust 壳 + Web 前端）** | 仍用 Vue 3 SPA，Rust 负责系统托盘、文件对话框、进程管理、自动更新；安装包从 246MB 降到 ~10–20MB，Windows/Linux/macOS 通吃 | ✅ 推荐（跨平台桌面版） |
| **Rust 后端（Axum + rusqlite）** | 替代 Node/Fastify，单二进制、内存安全、长任务与 ffmpeg/llama.cpp 编排性能更好；SQLite 文件格式完全兼容 | ✅ 推荐（第二阶段可选升级） |
| Node/Fastify + Vue 3（当前主线） | 与原 Vue 技术栈和 better-sqlite3 最贴近，落地最快 | ✅ 阶段 1–3 首选 |

**建议路径**：阶段 1–3 先用 Node/Python 快速跑通业务；若需要「单文件桌面客户端 + Ubuntu 原生体验」，在阶段 4–5 把服务层替换为 Rust/Axum，并用 Tauri 包装同一套 Vue 前端，实现 **一套前端、两种后端（Web 服务 / Tauri 桌面壳）**。

### 6.2 Web 化后能否在 Ubuntu 下使用？

**可以，而且比 Windows 更自然**——纯 Web 模式不依赖 Electron、WebView2 或任何 Windows 专有 API。

- **数据层**：`studio.sqlite` 是标准 SQLite + 普通文件目录，跨平台。迁移时先关闭桌面端，把 `studio.sqlite`（连同 `-wal`/`-shm` 或先做 checkpoint）与 `projects/` 一起拷到 Ubuntu（如 `~/Director/workspace`），通过环境变量 `DIRECTOR_WORKSPACE` 指定即可；本方案 [server.py](web-director/server.py) 已做路径分隔符归一化。
- **浏览器访问**：Ubuntu 上启动服务（Python/Node/Rust），Chrome/Firefox 访问 `http://127.0.0.1:3000`；局域网可绑定 `0.0.0.0` 供其他设备访问。
- **外部引擎在 Ubuntu 的替代**：
  - ComfyUI：原生 Linux 支持，NVIDIA CUDA / AMD ROCm 通常优于 Windows；
  - ffmpeg：`sudo apt install ffmpeg` 或复用 `ffmpeg-static` Linux 构建；
  - LLM：OpenAI 兼容 API 或本机 `llama-server`（Linux 原生）；
  - 音频：Qwen3 / IndexTTS2 工作流在 Linux ComfyUI 下运行；
  - **Windows 专有需替换**：`director_master.exe`、`ffmpeg.exe`、`better-sqlite3.node`(Win ABI)、`@img/sharp-win32-x64`、`elevate.exe`、Tela 本机推理 `.exe`、Windows 电源/通知控制器。Tela 改为 ComfyUI H3 工作流或远端视频 API 适配器。
- **若选 Tauri 桌面壳**：Ubuntu 需安装 `libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev`（Windows 用 WebView2，macOS 用 WKWebView）。
- **交付建议**：阶段 5 增加 Ubuntu 部署产物：`systemd` 服务单元 + Docker/compose 镜像 + 可选 Tauri `.deb`/AppImage。

---

> 附：分析产物索引
> - `tools/studio_schema.txt`：35 张表完整 DDL
> - `tools/studio_sample.txt`：真实项目/资产/任务/提示词样本
> - `tools/ipc_actions.txt`：293 个去混淆动作标识符
> - `tools/strings/decoded/`：151 个后端模块去混淆字符串
> - `tools/asar_list.txt`：安装包内 423 个非 node_modules 文件清单
