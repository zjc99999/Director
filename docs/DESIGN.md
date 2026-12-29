# 项目设计文档

> 适用版本：Director Web Studio 0.1（仓库 `main` 分支）。  
> 相关文档：[README](../README.md) · [开发文档](DEVELOPMENT.md) · [功能说明](FEATURES.md) · [使用操作指南](USER_GUIDE.md)

## 1. 背景与目标

「导演大师」桌面端是一款本地优先的 AI 影视/短剧创作工具：以选题为起点，逐阶段完成大纲、剧本、资产、分镜、导演包与成片。本项目将其工作流 Web 化，目标如下：

1. **数据兼容**：直接复用桌面端的 `studio.sqlite`、媒体目录与原平台全局配置库 `prompt_master.db`，浏览器端与桌面端可以操作同一批项目。
2. **流程等价**：保留七个创作阶段、阶段确认门禁、提案审批、资产锁定、分镜/提示词版本历史、导演包与成片导出等核心语义。
3. **本地优先、可选云端**：默认使用本地模板引擎即可离线走通流程；填入 LLM、ComfyUI、Tela、H3 API 等配置后启用真实生成能力，不可用时优雅降级。
4. **易于部署**：后端仅依赖 Node.js 内置模块与纯 JS 依赖，不需要编译原生模块；单进程同时提供 API 与前端静态资源。

**非目标**：不复刻 Electron 桌面壳与安装器；不内置账号/多租户/计费；不提供数据库建表迁移（schema 由桌面端创建）；当前不追求多实例集群部署。

## 2. 设计原则

| 原则 | 落地方式 |
| --- | --- |
| 数据结构优先 | 表名、字段与 JSON 文档尽量沿用原版 `dm_*` 结构；动态探测表与列（`sqlite_master` / `PRAGMA table_info`），只更新真实存在的列。 |
| 读写分离的语义动作 | 查询走 REST 资源接口；生成与落库走 Agent 提案或任务队列，避免前端直接拼装复杂表写入。 |
| 异步与可观测 | 图像/音频/视频/合成等耗时操作进入任务队列；任务状态与批量进度通过 SSE 推送，前端有进度横幅和批量弹窗。 |
| 可插拔的生成能力 | LLM 引擎（本地模板 / OpenAI 兼容）、图片/音频/音乐/视频服务商（ComfyUI 工作流、Tela、H3 直连）均在服务端解析与调用，前端只提交意图与参数。 |
| 降级可用 | 外部服务缺失或失败时提供离线 SVG/HTML 结果并在任务详情记录原因，而不阻断创作流程。 |
| 密钥只留服务端 | `config.json` 仅落盘在服务端，接口输出掩码/布尔状态；仓库只跟踪脱敏示例。 |

## 3. 总体架构

```mermaid
flowchart TB
  subgraph Browser["浏览器（web/）"]
    V["Vue 视图层<br/>Home / Topic / Outline / Script / Assets / Board / Pack / Cut / Settings"]
    ST["Pinia store/studio.js"]
    API["api/client.js（axios）"]
    SSE["EventSource<br/>/api/tasks/stream · 批量事件"]
    V --- ST --- API
    ST --- SSE
  end

  subgraph Server["Node.js + Fastify（server/src）"]
    R["index.js 路由层"]
    PM["project-manager.js<br/>阶段/分集/项目包"]
    AM["asset-manager.js<br/>资产/锁定/历史"]
    BM["board-manager.js<br/>镜头/历史/合并"]
    AG["agent.js + providers.js<br/>技能/会话/提案/LLM"]
    AC["actions.js<br/>提案落库/任务记录"]
    Q["queue.js 串行任务队列"]
    B["batch-runner.js 批量执行"]
    MD["media.js<br/>ComfyUI/Tela/H3/ffmpeg/离线渲染"]
    HP["h3-prompt.js<br/>H3 分镜提示词规范与平滑过渡"]
    PS["platform-settings.js<br/>原平台配置桥"]
    EV["events.js progressBus"]
    R --- PM & AM & BM & AG & AC & Q & B & MD & PS
    Q --- HP
    AG --- HP
    Q --- MD
    B --- Q
    B & Q --- EV
  end

  subgraph Storage["存储与外部服务"]
    DB[("studio.sqlite<br/>dm_* 表")]
    FS["工作区目录<br/>media / director-packs / projects"]
    PDB[("prompt_master.db<br/>全局服务配置")]
    WF["ComfyUI 工作流目录<br/>*workflows/*.json"]
    EXT["LLM API · ComfyUI · Tela · H3 API · ffmpeg"]
  end

  API --> R
  SSE --> EV
  PM & AM & BM & AG & AC & Q & B & PS --> DB
  MD & Q & PS --> FS
  PS --> PDB
  PS --> WF
  AG & MD --> EXT
```

**请求路径**：浏览器 `api/client.js` 以 `/api/*` 访问 Fastify；生产模式下 Fastify 通过 `@fastify/static` 托管 `web/dist` 并做 SPA 回退。开发模式下 Vite 在 `5173` 端口把 `/api` 代理到 `3000`。

**服务启动**（`server/src/index.js`）：加载配置与工作区 → 恢复中断任务（把 `dm_tasks` 中 `running` 的行置为失败，原因「服务重启中断」）→ 注册路由与 SSE → 静态资源 → 监听 `DIRECTOR_BIND:DIRECTOR_WEB_PORT`（默认 `127.0.0.1:3000`）。

## 4. 数据模型

### 4.1 存储布局

```text
<WORKSPACE>/
├─ studio.sqlite         # 主数据库：dm_* 表（WAL，busy_timeout=5000ms，外键约束 OFF）
├─ prompt_master.db      # 原平台全局配置：settings(id, key, value) + 工作流文件
├─ media/                # 上传与生成的媒体（generated/、项目文件等）
├─ director-packs/       # 导出的导演包文本/文件
├─ projects/             # 项目级导出/中间文件
└─ skills/               # 技能素材
```

- **默认工作区**：Windows `D:\Projects\Director\director`；Linux/macOS `~/Director/workspace`；可用 `DIRECTOR_WORKSPACE` 覆盖。
- **项目独立工作区**：项目可在 `dm_projects.extra.workspace_dir` 指定绝对路径（位于全局工作区之外）；图片/音频/视频与上传文件保存到该目录的 `media/` 下。媒体访问经过根目录白名单校验，防止路径穿越。
- **数据库连接**：使用 Node 内置 `node:sqlite` 的 `DatabaseSync`，打开即用；`TABLES` 从 `sqlite_master` 动态收集 `dm_%` 表（当前桌面端 schema 共 35 张），不硬编码列清单。

### 4.2 核心实体（`dm_*`）

| 领域 | 主要表 | 说明 |
| --- | --- | --- |
| 项目 | `dm_projects`、`dm_project_meta`、`dm_project_cover_history` | 项目名称、画幅/分辨率/帧率、默认镜头模式、`extra`（工作区、置顶、流水线状态、封面等）、元信息与封面历史 |
| 选题/大纲 | `dm_project_topic`、`dm_project_outline`、`dm_outline_episodes`（按项目/集组织） | 文档型数据存于 `data` JSON；支持按集读取大纲拆分 |
| 分集/场次 | `dm_episodes`、`dm_scenes` | 集信息与场次表；剧本确认后写入场次 |
| 资产 | `dm_assets` | `type`: character / scene / prop / standing / audio / video / reference；包含描述、提示词、`image_path`、`locked`、`attrs` JSON（角色音色等）；历史表记录图像/设定版本 |
| 分镜 | `dm_shots`、`dm_shot_prompt`、`dm_shot_setup`、对应历史表 | 镜头主体 + 分镜设定（画面/时间轴/景别/运镜/对白/声景/时长等）+ 视频提示词；支持设定/提示词历史与恢复 |
| Agent | 会话/消息表、`dm_agent_proposals`、`dm_agent_proposal_payloads`、技能记录表 | 会话与轮次元数据；提案正文存于独立 payload 表，审批状态在提案表 |
| 任务 | `dm_tasks`、`dm_video_calls` 等 | 队列任务状态/进度/参数/结果与视频调用记录 |
| 阶段契约 | 阶段契约文档（`/api/stage-contracts/:projectId/:stage`） | 阶段补充约定/约束文本，供 Agent 上下文使用 |

> 说明：Web 服务对表名做白名单校验（仅 `dm_%`），写操作只接收真实存在的列；JSON 文档以 `parseJson` 容错解析。Python 遗留原型 `server.py` 同样按这套 schema 读取，但不含完整功能。

### 4.3 原平台全局配置库（`prompt_master.db`）

位置：`%APPDATA%\director_master\data\prompt_master.db`（可用 `DIRECTOR_PLATFORM_SETTINGS_DB` 覆盖），为原桌面端的设置库。Web 侧通过 `platform-settings.js` 读写：

- `settings` 表按 key 存储：Agent 运行参数、默认服务商 ID、各类型服务商列表、通用项、工作区路径等。
- 服务商类型：`llm` → `pm_custom_llm_providers`；`image/audio/music/video` → `dm_<type>_providers`；默认项分别为 `dm_agent_default_provider`、`dm_image_default_id`、`dm_audio_default_id`、`dm_music_default_id`、`dm_video_default_id`。
- 工作流文件目录：`comfy-workflows/`、`audio-workflows/`、`music-workflows/`、`video-workflows/`（均可通过 `DIRECTOR_*_WORKFLOWS_DIR` 覆盖），支持从 ComfyUI API 导出的 workflow JSON、参数暴露图（`workflow graph`）编辑。
- 每次写入前生成 `prompt_master.db.bak-web-*` 备份；`resolveActive(section)` 依据默认项解析当前生效服务商与工作流。
- 当本机未安装/未初始化桌面端时，该库可能不存在：Web 端仍可运行，但服务商页为空；需通过实现或迁移初始化。

### 4.4 配置分层

| 层级 | 载体 | 内容 | 备注 |
| --- | --- | --- | --- |
| 进程环境变量 | `DIRECTOR_*` | 端口、监听地址、工作区、LLM/H3/ComfyUI/ffmpeg 默认值、平台库与工作流目录 | 仅在 `config.json` 字段缺省时起默认值作用 |
| Web 本地配置 | `web-director/config.json` | `llm`、`comfyui`、`video.provider`、`h3`、`ffmpeg.path`、`engine` | 设置页保存；**不同步到 Git** |
| 原平台配置 | `prompt_master.db` + 工作流目录 | 供应商、默认服务商、Agent 设置、工作流参数、音色选项等 | 设置页读写并自动备份 |

`loadConfig()` 读取顺序为：默认值（含环境变量）← `config.json` 磁盘值；当 `llm.baseUrl && llm.apiKey` 同时非空时 `engine` 自动判定为 `openai-compatible`，否则 `local-template`。保存时对 H3 key 的掩码占位（`••••••`）保留原值。

## 5. 阶段流水线与门禁

七个阶段定义（服务端 `project-manager.js` 的 `PIPELINE_STAGES` 与前端 `web/src/common/stages.js` 镜像）：

| # | key | 名称 | 路由 | 主技能 |
| --- | --- | --- | --- | --- |
| 1 | `topic` | 选题 | `/projects/:id/topic` | `drama-topic` |
| 2 | `outline` | 大纲 | `/projects/:id/outline` | `drama-01-outline` |
| 3 | `script` | 剧本 | `/projects/:id/script` | `drama-04-script` |
| 4 | `assets` | 资产 | `/projects/:id/assets` | `drama-02-character` |
| 5 | `board` | 分镜 | `/projects/:id/board` | `drama-05-board` |
| 6 | `pack` | 导演包 | `/projects/:id/pack` | `drama-06-h3-prompt` |
| 7 | `cut` | 成片 | `/projects/:id/cut` | —（人工确认） |

- **流水线状态**：`extra.pipeline` 与 `dm_project_meta` 派生合并为每个阶段的 `{ status, done, manual? }`，项目卡片按阶段计算完成比例。`POST /api/projects/:id/stage-status` 可人工确认/取消确认当前阶段；确认后自动提示进入下一阶段。
- **文档型收敛**：`PUT /api/projects/:id/topic|outline` 等保存阶段文档；分集 reconcile 保持大纲集数与 `dm_episodes` 一致；`POST /api/projects/:id/script/confirm` 将剧本场次落库并推进后续阶段。
- **两种创作起点**：
  - **从选题开始**：先定选题，再生成大纲/剧本；
  - **从剧本开始**（`mode=script`）：导入剧本文本并拆集，启用「从剧本」技能变体与检查/修订快捷指令（大纲检查、剧本检查、自动修改等）。来源标记存于 `dm_project_meta.data.mode`（`enrichProject` 同时暴露到 `extra.mode`）。
  - **自由模式**：手动填写完整项目参数后按需逐阶段操作。
- **门禁辅助**：`/api/stage-contracts/:projectId/:stage` 保存阶段契约；阶段确认状态影响完成标记与导航提示，但不强制阻断编辑（可在 UI 取消确认）。

## 6. Agent 与提案机制

### 6.1 技能目录

`server/src/agent.js` 的 `SKILLS` 定义 46 个技能（`GET /api/agents/skills` 返回），每条含：key、名称、所属阶段、技能类型（`kind`）、节点动作（`nodeAction`，如 `asset:character`、`asset_prompt:scene`、`outline_check`、`script_check`、`shot_h3`、`pack_h3`、`frame_prompt` 等）、说明与期望输出键（`expectedKeys`，如 `topic`、`outline`、`issues`、`scenes`、`assets`、`shots`、`updates`、`asset_updates`）。典型分组：

- **选题**：`drama-topic`、`drama-topic-from-script`。
- **大纲**：生成、从剧本生成、检查与修订。
- **资产**：角色/场景/道具/站位信息（含缺口分析 `*-gap`），以及图像提示词（角色多语言与细节变体、场景主图/空镜/平面图反推、道具、站位、多角度润色等）、音色设计/音频生成。
- **剧本**：写本集、从原剧本、改剧本、检查/自动修正。
- **分镜**：拆分镜、H3 拆分镜、加一镜、修改当前镜设定、单镜 H3/Muse 提示词（中/英）。
- **导演包**：整集 H3/Muse 提示词、六段式提示词、分镜图像提示词。

### 6.2 运行流程

```mermaid
sequenceDiagram
  participant U as 用户
  participant UI as 前端 StageAgentDock
  participant R as POST /api/agents/:sessionId/chat 或 /generate
  participant P as providers.llmGenerate
  participant DB as studio.sqlite
  participant C as 提案卡片（ProposalStrip）
  U->>UI: 输入指令或点击快捷指令
  UI->>R: { project_id, stage, skillKey, instruction, context… }
  R->>P: 组装技能 prompt + 项目摘要上下文
  alt LLM 可用
    P->>P: /chat/completions（超时 60s），抽取 JSON
    P-->>R: 结构化 payload（失败时回退本地模板并记录告警）
  else 本地模板 / 无凭证
    P->>P: localGenerate(skillKey, studio, …) 生成草稿 JSON
  end
  R->>DB: 写入会话消息、dm_agent_proposals、dm_agent_proposal_payloads
  UI->>U: 展示提案与差异/字段预览
  U->>R: POST /api/proposals/:id/apply | reject
  R->>DB: applyProposal 将结构化字段合并进正式表并标记状态
```

关键设计：

- **提案而非直写**：Agent 产出一律先形成待审提案，采用后才由 `applyProposal` 按 payload 类型合并到选题/大纲/场次/资产/镜头/提示词等表，避免模型输出直接污染正式数据。
- **上下文装配**：`contextSummary(studio)` 汇总项目、阶段文档、集、资产与镜头等摘要，连同技能系统提示、用户指令、阶段契约一起发送给模型；`expectedKeys` 指导 JSON 结构。
- **会话与消息**：`dm_agent_sessions`、`dm_agent_messages`、`dm_agent_proposals`、`dm_agent_proposal_payloads` 保存多会话历史、轮次元数据（阶段、技能、耗时、告警等）与待审提案；左侧可切换/重命名/删除会话；`turnMeta` 记录每轮状态供 UI 展示。
- **快捷指令**：前端 `stages.js` 的 `STAGE_QUICK_PROMPTS` 与 `assetQuickPrompts(kind)` 按阶段/资产类型/选中的镜头/剧本起点动态解析，点击即可发送（含脚本来源技能变体）；部分条目附 `nodeAction` 用于回写处理。
- **批量提示词**：资产的「批量生成提示词」与分镜的「批量生成分镜提示词」由 `batch-runner.js` 逐项调用技能并写回（`applyAssetUpdate` 等），支持取消。

## 7. 媒体生成、任务队列与批量处理

### 7.1 任务队列（`queue.js`）

- 内存执行队列 `pending` + 可取消集合 `cancelled`；每个任务持久化为 `dm_tasks` 行，状态：`queued → running → completed | failed | cancelled`。
- `enqueueTask` 可从 `project_id`、`episode_id` 或 `shot_id` 推导项目；`drain()` 逐项串行执行。
- `recoverTasks()` 在服务启动时把遗留 `running` 标记为 `failed`（「服务重启中断」）。
- 进度通过 `onProgress`/`progressBus` 推送，前端 `TaskProgressBanner` 显示阶段标签、耗时、进度百分比，并支持停止。

| kind | 行为要点 |
| --- | --- |
| `storyboard` | 按镜头生成 1280×720 SVG 分镜帧与 `player.html` 离线时间轴播放器 |
| `asset_image` | 读取已锁定状态（锁定且未 `force` 时拒绝）与提示词，调用 ComfyUI 图片工作流出图并写入 `dm_assets.image_path` 与历史；ComfyUI 不可用或失败时降级为离线 SVG 资产卡并记录告警 |
| `asset_audio` | 取文本与音色指令调用 ComfyUI 音频工作流；角色资产保存 `voicePath/voicePrompt/voiceNotes` 并同步/创建链接的 `audio` 资产；音频资产写入 `image_path` |
| `shot_video` | 汇总 H3/视频提示词、绑定场景/角色/道具参考图与首尾帧、声景与对白；开启「接上一镜」时先按需保障两镜边界关键帧作为本镜首/尾帧（入镜首帧优先边界关键帧，不可用时回退上一镜成片尾帧或手动首帧，出镜尾帧优先边界关键帧再回退手动 `end_image`）；若镜头存在已就绪的边界关键帧，对成片首尾抽帧做相似度校验，低于阈值自动重试（新种子）并保留最佳候选，结果写入 `extra.continuity_check`；按选择解析视频引擎（Tela 本地路径、普通 ComfyUI 上传后按暴露参数注入、BanZhang H3 自动切 `fl2va` 写入 `h3_data.slots`、H3 直连 API 转 data URL）；若角色有音色说明则先合成对白 TTS（带内容哈希缓存）并混音；生成后自动抽取成片首/尾帧写入镜头 `extra` 并记录镜头视频路径 |
| `keyframe_generate` | 为指定相邻镜头（`prev_shot_id` + `next_shot_id`/`shot_id`）按需生成或复用共用边界关键帧，成功后写回两镜 `extra.keyframe_tail/keyframe_head`，并清除旧的 `continuity_check`；手工拟合时也可由 `POST /api/projects/:id/keyframes/manual` 从现有成片抽首帧/尾帧/指定秒数直接设定为共享边界（`backend:'manual'`），校验 16:9 横图后写回并清除旧校验 |
| `episode_export` | 勾选已有视频的镜头按顺序合成 H.264 MP4；可按镜头「转场」字段与导出参数使用 `xfade`/`acrossfade` 做转场，关闭时全部硬切；ffmpeg 不可用时降级为离线 HTML 成片播放器，结果记录为导出影片、转场列表与时长 |

### 7.2 批量任务（`batch-runner.js`）

- 批量类型：`asset_prompt`、`shot_prompt`、`asset_image`、`asset_audio`、`shot_video`。
- 同一项目、同一类型、同一目标集合不允许重复运行；每个批量有独立 ID、状态、逐项结果与子任务。
- 前端通过 `GET /api/batches/:id/events`（SSE）与 `GET /api/batches/:id` 恢复/追踪进度；`BatchProgressDialog` 展示逐项产出与错误，取消时中止队列中未执行项并停止后续处理。
- 资产批量出图跳过已锁定项；批量提示词（`asset_prompt`、`shot_prompt`）会把结果逐项写回未锁定资产/镜头的对应提示词字段，**覆盖原有提示词**，执行前应确认或保留历史版本。

### 7.3 视频引擎解析链

```mermaid
flowchart LR
  A[shot_video 任务参数<br/>params.choiceId / params.engine] --> B{choiceId 指向?}
  B -->|comfywf:工作流| C[ComfyUI 视频工作流<br/>comfyGenerateVideo]
  B -->|服务商 ID / 未指定| D[resolveActive('video')<br/>默认视频服务商]
  D --> E{kind}
  E -->|tela| F[Tela 本机生成<br/>telaGenerateVideo]
  E -->|comfyui| C
  E -->|无可用或失败| G[H3 直连 API<br/>h3GenerateVideo]
  G --> H{已配置 baseUrl+apiKey?}
  H -->|否| I[任务失败：H3 视频 Provider 未配置]
```

- **ComfyUI**：`comfyGenerateImage/Audio/Video` 提交 `/prompt` 并轮询 `/history`，下载输出；视频工作流支持从平台导入并编辑参数暴露图。普通视频工作流会先把首/尾帧上传到 `/upload/image`，再按工作流暴露的参数（如 `first_frame` / `last_frame`）注入，不覆盖人工设置的参数；未暴露对应参数时不注入，并在任务结果中警示「按工作流默认生成」。
- **BanZhang H3 三采工作流（ComfyUI 节点 `CSGlideDeskCS` / `CSGlideCastCS`）**：`comfyGenerateVideo` 解析提交图中的 `desk_data` 与 `h3_data`，把分镜提示词写入文案台时间段、把 `duration × fps` 写入 `h3_data.length`，并注入稳定的 `chain.name = Director-<projectId|standalone>` 与 `chain.shot = <规范化 shotId>`（`desk_data.chain.clip` 保留 `clip_0001`；`h3_data.chain.clip` 提交时清空，由 ComfyUI 按 `shot` 自登记或复用分段，避免导入模板携带旧工程 clip 导致 `_SegBindingLost`）。当提供首/尾帧且模型 `slots_config` 含 `fl2va` 权重（1224 模板为 `hybrid_fl2va_ref2va`）时，自动将 `h3_data.mode` 设为 `fl2va`，把上传后的首/尾帧文件名写入 `slots.first/last`（仅首帧时清空 `slots.last`，防止继承旧尾帧）；无 `fl2va` 权重时保持原模式并在 `frameInput.skipped` 记录 `h3_ref2va_only`，`frameInput.h3` 记录 `{mode,nodes}`。注意：ComfyUI 续拍归档要求 `chain.name` 非空且 `clip`/`shot` 至少一个非空；若导入工作流后报「Ticket 认段失败 / h3_data.chain.name 为空」，应修复 chain 注入，不要通过 `BZ_TICKET_FALLBACK` 绕过。
- **Tela**：本机模型服务，支持 `refImages`、首尾帧（本地绝对路径）、音频文件与进度回调；可按需自动拉起 `tela serve`。
- **H3 直连**：使用 `config.h3.baseUrl/apiKey/model` 调用视频生成接口并下载结果；首/尾帧先由 `frameAsDataUrl` 转为 data URL 写入 `first_frame_image` / `last_frame_image`（远程接口不接受本地绝对路径）；未配置时给出明确报错。
- **媒体能力探测**：`GET /api/media/capabilities` 检查 ComfyUI、H3 配置与 ffmpeg 可用性，供前端按钮态与任务前置判断。

### 7.4 镜头衔接、边界关键帧、一致性与转场导出

- **接上一镜与边界定义**：分镜设定里的 `setup.linkPrev`（兼容 `extra.linkPrev`）开启后，该镜与同一集内按镜号排序的前一镜构成连续镜头边界；边界 ID 为 `kb_<prevShotId>__<nextShotId>`（`listBoundaries`）。`buildBoundaryKeyframePrompt` 只取上一镜：项目风格、上一镜角色/场景/道具身份锁定、上一镜开场第一拍（仅作场景/构图/机位锚点）与最后一拍（收尾动作状态），生成一张「同时作为上镜结束画面与下镜开头画面」的共用横版单幅画面；绝不引用下一镜的画面描述，避免把下一镜才登场的角色/动作提前画进尾帧，也避免把多个时间片段拼成多格。图片按 `landscape`/16:9 画幅请求并通过宽高比校验，计算 `prompt_hash` 用于失效判断；关键帧文件保存于项目媒体目录 `generated/keyframes/boundary-<prev>-<next>-<hash>.<ext>`。
- **边界关键帧状态与生成**：`ensureBoundaryKeyframe` 读取/写入两镜的 `extra.keyframe_tail`（上一镜的出镜边界）与 `extra.keyframe_head`（下一镜的入镜边界），二者共享同一对象（`boundary_id/status/path/prompt_hash/prompt/backend/...`）；任一镜重生成成功会清除两镜旧的 `continuity_check`。`boundaryStatus` 区分 `ready`、`missing`、`stale`（`prompt_hash` 不匹配）、`generation_failed`、`file_missing`、`not_ready`。`buildBoundaryKeyframePrompt` 的 `beatTexts` 同时识别时间戳分拍与 `首态/中段/尾态` 标签：只取最后一拍作为收尾结果，标签式首态不再混入提示词，避免单幅静帧同时画出入场与收尾姿态导致角色重复；项目风格锁只约束画风、光线阶段以本镜收尾为准。分镜页可先「生成边界关键帧」预生成当前集（`POST /api/projects/:id/keyframes/generate` 返回 `queued/skipped/task_ids`，已就绪边界跳过；`force` 可强制重生成；支持 `prev_shot_id`+`next_shot_id` 或 `boundary_ids` 过滤以只重生成单条边界，前端对应每张预览卡的「仅重生成」按钮）；已有成片时还可在入镜/出镜边界卡点「从视频抽帧设边界」（`POST /api/projects/:id/keyframes/manual`，body `{prev_shot_id,next_shot_id,source_shot_id?,which?:'first'|'last'|'at',at_seconds?}`，从指定镜头成片抽首帧/尾帧/指定秒数并校验 16:9 横图后写为同一共享边界，标记 `backend:'manual'` + `source:'manual_video_frame'`，失败不动原边界）；生成 `shot_video` 前也会按需为该镜的入镜/出镜边界自动补齐关键帧，补帧失败仅记入任务详情 `keyframe_warnings`，不阻断视频生成。
- **首/尾帧优先级（P2）**：入镜首帧优先使用入镜边界关键帧（`linkInfo.source='boundary_keyframe'`）；若该边界不可用，则回退到旧逻辑——开启衔接且上一镜已有成片时抽取其尾帧作为首帧（记录 `extra.tail_frame/tail_frame_video/tail_frame_at` 与本镜 `extra.continuity`），仍不可用（`no_previous_shot` / `previous_video_missing` / `extract_failed`）时回退手动 `start_image` 或场景参考图。出镜尾帧优先使用出镜边界关键帧，其次手动 `end_image`。`extra.frame_input` 记录首/尾帧是否实际注入（不同引擎能力不同：BanZhang H3 三采工作流会记录 `h3:{mode,nodes}` 与上传后的文件名）；任务失败不会因衔接不可用而中断。
- **平滑过渡策略（`continuity.js`）**：`shot_video` 生成前先按 `dm_projects.extra.continuity` 读取项目配置（默认 `smooth`：阈值 0.72、重试 2、平滑度检测开、自动降级开、尾帧 guide 22 帧），再以 `assessBoundaryCompatibility` 比较本镜入镜边界与出镜边界的宽高比/亮度/色彩/边缘构图兼容度：`>=0.44`（或 `strictCompatibility`）走 `strict` 双端锚定，**首镜没有入镜边界但出镜边界已就绪时同样进入 `strict`，只锚出镜尾帧**（避免镜 1 错过与镜 2 共用的边界关键帧）；`<0.44` 且上一镜有成片则走 `chain` 只锚定上一镜成片最后一帧（不钉本镜尾帧），无边界则 `free`。重试时换种子并逐步减弱尾帧 guide（22→5→0），第 3 次起自动降级 `strict→chain→free`。`buildContinuityPrompt` 按模式为 H3/视频提示词拼接通用过渡约束（首帧固定、尾帧收束、禁止中途换机位/重排站位、不重演首帧已完成动作）；`analyzeShotSmoothness` 从成片抽 8 帧做相邻帧突变与上下/左右拼图检测，`combineContinuityCheck` 把边界相似度与平滑度联合判定，边界通过但中途跳变仍判 `fail`。项目配置通过 `PUT /api/projects/:id/continuity-config` 保存，模式可在分镜页「平滑过渡」下拉明确选择；`POST /api/projects/:id/continuity/optimize` 可扫描并重跑不平滑镜头。
- **H3 提示词编排（`h3-prompt.js`）**：「生成分镜提示词」LLM 节点（`providers.js`）与本地模板、`shot_video` 提交前（`queue.js`）共用同一套 H3 规范。按镜头 `duration_sec`、前后镜首/尾态与锚帧情况推断 `t2va` / `i2va` / `fl2va` / `l2va`，输出首行对齐指令 + `integrated_multimodal_description` / `overall_soundscape` / `non_diegetic_music`；描述中按约 1/4、1/2、3/4 时长给出可观察中间变化与末段差异收敛，明确禁止为对齐尾帧插入硬切、最后一瞬跳变、定格或分屏多格。角色定妆以 `<Subject N>` 纯文字清单附于 `fullPrompt`，与 H3 首尾帧 `<Picture N>` 编号隔离，避免模型混淆参考图与角色编号。
- **一致性校验**：仅当本镜存在已就绪的入镜/出镜边界关键帧时启用（否则 `skipped`，不算失败）。对成片自动抽取首/尾帧（`extractVideoFrame`），出镜另抽「片尾前约 0.6 秒」的 `tail_pre` 帧，三者分别与对应边界关键帧比较：`compareImageSimilarity` 用 ffmpeg 把两图缩放到 32×18（可配）RGB24 后逐字节计算平均绝对误差得到像素相似度 `1 - MAE/255`，再按宽高比差异乘惩罚系数（比例差 ≥2% 时按 `(短/长)^2` 折扣，最小 0.1；仅 1 个像素的轻微差异不扣），防止竖版/四格图被强行压成横向后误判高相似；`tail_pre` 用于拦截「只在最后一帧硬切到尾帧关键帧」的突跳，同样必须达到阈值。总分取各校验目标相似度的最小值。阈值默认 `0.72`（前端调节范围 0.10–0.99，后端规范化到 0–1；分镜页按项目记忆），自动重试次数默认 `2`（可选 0–4），最多总尝试 5 次。
- **重试与人工确认**：仅当校验 `status='fail'`（相似度未达阈值）时自动重试，每次使用新种子（`baseSeed + attempt - 1`；未指定时由引擎随机）；`status='error'`（关键帧/抽帧缺失或比较异常）不自动重试。每个候选视频与分数记录在 `continuity_check.attempt_log`，最终成片保留分数最高的候选（`best`），`extra.continuity_check` 记录 `status`（`pass`/`fail`/`error`/`skipped`/`accepted`）、`score`、`threshold`、`targets[{role,boundary_id,keyframe,extracted,similarity,passed,error?}]`、`attempts`、`max_attempts`、`auto_retried`、`reason`、`attempt_log`。未达标不会删除成片或阻断任务，镜头卡片展示「边界一致性未达标」等标签；`POST /api/shots/:id/continuity/recheck` 按当前成片重新抽帧校验，`POST /api/shots/:id/continuity/accept` 用于人工接受当前成片（写入 `status='accepted', passed=false, manual_decision='accepted'`，不修改视频文件）。
- **帧输入与抽帧**：Tela 直接接收本地绝对路径；普通 ComfyUI 工作流先上传图片再按已暴露的首/尾帧参数注入（未暴露时按默认生成并提示）。BanZhang H3 三采工作流自动切 `fl2va` 并把首帧写入 `h3_data.slots.first`；当 ComfyUI 暴露原生 `MiniMaxH3AddGuide` 节点时，尾帧通过新增的 `LoadImage → RepeatImageBatch(22 帧) → MiniMaxH3AddGuide(frame_idx:-22)` 作为片尾 guide clip 接入，并清空 `slots.last` 避免单帧重复锚定；不支持时回退旧的 `slots.last` 单帧锚定。`frameInput.tailGuide` 记录 `{applied,frames,node}`。H3 直连 API 将首/尾帧转为 data URL 提交；普通 ComfyUI 图片工作流按 `size/aspectRatio` 覆写 `ResolutionSelector.aspect_ratio`（边界关键帧传 landscape/16:9），并在落盘前校验横版单幅尺寸。生成完成后自动抽取成片首/尾帧写入 `extra.head_frame` / `extra.tail_frame` 供分镜卡片预览；`POST /api/shots/:id/extract-frame` 支持手动重新抽取并更新这两个字段。手动首/尾帧参考文本分别保存在 `start_image` / `end_image`。
- **转场解析**：`parseTransition` 把镜头 `transition` 文本映射为 `cut` / `fade` / `fadeblack` / `fadewhite` / `wipe*` / `slide*` / `circleopen` / `circleclose` / `pixelize` / `radial`；空值或明确硬切为 `cut`，未知非空文本回退 `fade` 并标记 `fallback`。`transitionPlan` 第一镜固定硬切，后续每镜转场时长取 `setup.transitionSec`（分镜卡片可设置，0.1–1.5s）或导出请求的 `transition_duration`（默认 0.4s），并限制在前后镜时长一半与 1.5s 以内；`use_transitions=false` 时全部硬切。
- **合成**：`ffmpegAssemble` 对带转场的相邻片段使用 `xfade`（视频）与 `acrossfade`（音频），硬切处直接拼接；每段转场使成片总时长减少对应时长，任务结果保存 `transitions` 与 `duration_sec`。前端 `Cut.vue` 在导出弹窗展示每镜转场（单镜自定义转场秒会标注覆盖默认时长）、默认转场时长（0.1–1.5s）与预估成片时长；缺少 ffmpeg 时仍回退为离线 HTML 播放器。

### 7.5 资产一致性与版本

- **锁定（锁定定妆）**：`dm_assets.locked=1` 表示定稿；单资产/批量出图、提示词更新、删除等在服务端或前端受锁定保护（任务层面在 `asset_image` 校验，未带 `force` 直接拒绝）。
- **版本恢复**：资产图像历史/设定历史、镜头设定/提示词历史、项目封面历史均保留快照，可通过恢复接口回退到某个版本。
- **音色绑定**：角色资产可保存音色说明并关联音频资产（`extra.voiceOf`），合成镜头对白时自动取绑定角色的音色说明；音频资产可保存参考音频与逐字稿（`extra.voicePath` / `extra.voicePrompt`，或 `attrs.ref_audio` / `attrs.ref_text`）。`platform-settings.js:pickAudioChoiceId` 按「显式选择 > 有参考素材用克隆 > 无参考素材用音色设计 > 全局默认」解析音频工作流；内置 Qwen3-TTS 音色克隆工作流（`Qwen3VoiceClone` + `LoadAudio`，本地 `Qwen3-TTS-12Hz-0.6B-Base`）由 `comfyGenerateAudio` 上传参考音频并单独绑定 `ref_text`，与朗读文本 `text` 分离；弹窗的下拉选择不再回写全局默认。音频库可同步平台已配置音色列表（`POST /api/platform/audio-choices/sync`，含 `isVoiceClone` 标记）。
- **音色使用可视化配置**：`dm_audio_voice_usage` 保存 `designChoiceId`/`cloneChoiceId`/`dialogueMode`（clone/design/off）/`h3AudioRef`/`bgMixMode`（replace/mix/off）/`voiceVolume`，由「设置 → 音频服务 → 音色使用配置」编辑（`POST /api/platform/settings/voice-usage`）。`shot_video` 先从台词中清洗出真实念白（丢弃「（无对白）」/字幕/舞台提示），调用所选克隆工作流合成对白并按 `workspace/media` 绝对路径落盘（`dialogue_<sha1>.<ext>`）；随后把该对白上传到 H3 `CSGlideH3MediaRackCS.rack_data.slots.audios[0]` 与 `h3_data.slots.audios[0]`（`@音频1`，`ref_audio_seconds` ≥ 片长）作为音色参考，最后按 `bgMixMode` 替换或低音量混入视频模型自带音轨，避免模型自行发音造成乱语、音色漂移。
- **对象引用**：镜头视频与媒体访问统一走安全路径解析，返回 `/api/media/...` 或 `/api/media/file?path=…&project_id=…`，服务端校验根目录归属。

## 8. 前端设计

- **技术栈**：Vue 3 `<script setup>` + Element Plus + Pinia + Vue Router（history 模式）+ axios + Vite。
- **路由**：
  - `/` → `Home.vue` 项目工作台；
  - `/projects/:id` → `ProjectLayout.vue`，子路由 `topic/outline/script/assets/board/pack/cut`、`chats`（Stages.vue 阶段会话）、`tasks`（Tasks.vue）、`settings`（ProjectSettings.vue）；
  - `/settings` → `Settings.vue` 系统设置。
- **状态**：`store/studio.js` 保存项目列表、当前项目聚合（`loadStudio`）、健康状态、当前集/镜头、提案与任务；`init()` 连接 `/api/tasks/stream` 并在页面加载时恢复运行中的批量任务。
- **核心组件**：
  - `StageAgentDock.vue`：阶段/镜头/资产级 Agent 侧栏（会话列表、快捷指令、消息流、提案审批、生成进度、节点动作上下文）；
  - `BatchProgressDialog.vue` / `TaskProgressBanner.vue`：批量与任务进度；
  - `ProposalStrip.vue`：提案卡片与采用/拒绝；
  - `ServiceSection.vue`、`WorkflowEditor.vue`、`TelaProviderFields.vue`：系统设置中的服务商配置、工作流编辑与 Tela 字段；
  - `StageCompleteMark.vue`、`StageProgressBar.vue`：阶段确认与流程进度；
  - `FolderPickerDialog.vue`、`VoiceLibraryDialog.vue`、`AudioGenDialog.vue`、`EpisodeNav.vue`、`EditableText.vue` 等。
- **共用定义**：`common/stages.js`（阶段、任务类型、快捷指令、资产类型提示）、`common/providerPresets.js`（第三方服务商预设）、`common/batchClient.js`（批量 SSE 订阅与恢复）、`common/progress.js`（进度条状态）。

## 9. 安全、降级与限制

- **本地单用户假设**：无登录/鉴权；默认绑定回环地址。暴露网络前必须加前置认证与 TLS。
- **密钥保护**：`config.json` 不入库；`GET /api/config` 输出掩码状态；日志与任务详情不应打印明文密钥。平台配置写入前备份。
- **路径安全**：`safeMediaPath` 与项目工作区校验拒绝 `..`、非法字符与单独盘符；上传/媒体接口只读取注册根目录内文件。`/api/system/browse|open-dir|mkdir` 为本地便利功能，部署到多人环境需额外限制或关闭。
- **降级链**：LLM 失败 → 本地模板 + 告警；ComfyUI 不可用 → SVG 资产卡/离线分镜/离线播放器；TTS 失败 → 视频模型自带音频；ffmpeg 不可用 → HTML 成片播放器。
- **一致性边界**：SQLite 与桌面端共享，WAL 模式与外键关闭是兼容原版的选择；不做分布式锁，避免桌面端与 Web 端同时对同一项目做长写操作。进程内队列与内存批量状态在服务重启后只保留数据库快照，运行中任务会标记失败。
- **Schema 依赖**：不自动建表；指向空库/非原版库时接口报缺表。跨平台使用时需保证工作区路径与媒体根目录正确。

## 10. 关键设计决策与取舍

| 决策 | 原因 | 代价 |
| --- | --- | --- |
| Node 内置 `node:sqlite` 而非 `better-sqlite3` | 免原生编译、跨平台安装简单，与桌面端 SQLite 文件直接互通 | 要求 Node ≥ 22.5；仅提供同步 API |
| 保留 `dm_*` 动态表结构 | 与桌面端双向兼容，迁移风险最低 | 依赖桌面端 schema，无迁移工具；字段拼写需匹配 |
| Agent 提案审批后落库 | 让结构化输出可审查、可回滚，避免脏数据 | 多一步人工确认；payload 合并逻辑需按类型维护 |
| 任务队列进程内串行 | 简单可靠，限制并发对本地模型/ComfyUI 更友好 | 无分布式；重启中断运行中任务；批量依赖子任务顺序 |
| 全局配置桥接 `prompt_master.db` | 复用桌面端已配置的供应商/工作流，Web 与原版设置一致 | 直接写第三方设置库需备份，schema 变化时有耦合 |
| 离线 SVG/HTML 降级 | 无外部服务也能演示完整创作流程 | 降级产物不是真实 AI 生成内容，会在任务详情标注原因 |
| Vite + Fastify 分离开发、生产静态托管 | 开发体验好，生产单端口部署简单 | 修改前端需重新 build |
| 连续镜头优先使用共用边界关键帧，其次回退上一镜成片尾帧 | 不需要先生成上一镜即可保证衔接画面，且同一边界关键帧同时用于首尾帧注入与一致性校验；旧项目仍可沿用尾帧抽帧逻辑 | 需先有图片生成服务，且关键帧会占用一次图片生成额度；关键帧与成片仍有引擎级差异 |
| 相似度校验不达标只重试并保留最佳候选，不自动删除成片 | 像素级相似度不能完全代表语义连续性，人工确认可避免误删可用成片；重试次数有上限防止无限消耗 | 阈值默认 0.72 且基于降采样像素 MAE，对风格变化/转场较敏感，需要按工作流实测调整；异常候选不会自动重试 |

## 11. 后续演进方向

- 补齐原版剩余 `/api/actions/:name` 动作、Swap/Prompt Master 等高级模块。
- 提供可选的 schema 初始化/迁移与演示数据集，降低首次部署门槛。
- 任务/批量状态外置（SQLite 持久化批量状态、可选并发控制），提升重启恢复与多用户能力。
- 已具备后端媒体/转场/首尾帧注入测试（`server/test/media.test.mjs`）、关键帧单元测试（`server/test/keyframes.unit.test.mjs`）、API 集成测试（`server/test/api.integration.test.mjs`）与 P2 连续性集成测试（`server/test/p2.integration.test.mjs`，真实 Fastify + 临时 SQLite schema + mock 视频/ffmpeg，覆盖边界关键帧、自动重试、重新校验与人工确认），并由 GitHub Actions CI 执行测试 + 前端构建；后续补充前端组件测试并扩大后端集成测试覆盖范围。
- 生产部署加固：认证、HTTPS、反向代理、systemd/Docker 封装与跨平台路径验证。
- 阶段演进与问题修复细节见 [历史方案与演进记录](archive/WebGUI解决方案.md)。
