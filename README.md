# Director Web Studio（导演大师 · Web 工作台）

> 从选题、大纲、剧本、资产、分镜、导演包到成片的 AI 影视创作流水线，在浏览器里完成从立项到成片管理的主要工作。

本项目是桌面端「导演大师（director_master）」的 Web 化工作台实现：以原版数据结构为底座，提供从创意立项到视频成片导出的 7 阶段创作流程、Agent 提案审批、批量任务与多服务商接入能力。后端直接读写工作区中的 `studio.sqlite`、媒体目录，以及原平台的全局服务配置库 `prompt_master.db`，可以读取与桌面端兼容的项目数据；由于两端共用同一份数据库文件，同一时刻建议只由一端写入。

> 说明：本项目是基于公开安装包与本地数据格式做的 Web 重构实现，与原桌面软件的著作权人无隶属或授权关系；桌面软件及相关商标归其权利人所有。

## 功能总览

| 模块 | 能力 |
| --- | --- |
| 项目工作台 | 项目搜索/筛选/排序/置顶/复制/删除、封面与封面历史、`.dmproj` 项目包导入导出、每个项目独立的媒体工作空间 |
| 七阶段创作流水线 | 选题 → 大纲 → 剧本 → 资产 → 分镜 → 导演包 → 成片；阶段确认/取消确认与流程进度 |
| AI Agent | 46 个创作技能（选题、大纲、剧本、角色/场景/道具/站位/音频提示词、分镜、H3/Muse 提示词等）、多会话、常用指令、结构化提案（JSON 预览、采用/拒绝后落库） |
| 多模型引擎 | 本地模板引擎（离线可用）与 OpenAI 兼容 LLM 引擎自动切换、多服务商预设/自定义、连接测试与在线模型列表 |
| 资产库 | 角色 / 场景 / 道具 / 站位 / 音频 / 视频 / 参考图；信息与提示词生成、参考图批量生成、音色合成（含 Qwen3-TTS 0.6B Base 参考音频克隆）、音频库、历史版本恢复、锁定定妆 |
| 分镜与导演包 | 单集/多集分镜管理、镜头设定与提示词编辑、设定/提示词历史、加镜/合并/删除、批量生成提示词与视频、镜头衔接（两镜共用边界关键帧优先，自动回退上一镜成片尾帧）、边界关键帧可由 Agent 生成或手动抽取现有成片的首/尾帧/指定秒数设定、平滑过渡模式（平滑优先/严格双端/只接上一镜/自由创作）、边界兼容度评估与自动降级、镜头内跳变检测与自动优化、首尾一致性校验（相似度阈值、自动重试、人工确认）、首/尾帧参考与成片抽帧预览、导演包导出/预览/下载 |
| 成片 | 逐镜预览播放、时间轴定位、逐帧/变速/循环控制、勾选已有视频分镜导出 H.264 MP4、分镜转场（淡化/擦除/滑动等，可调默认时长、逐镜自定义转场秒或全部硬切）、离线 HTML 成片播放器降级、导出记录管理 |
| 异步任务 | 任务队列持久化、SSE 实时进度、进度横幅、取消任务、批量进度与逐项产出、服务重启中断恢复 |
| 全局设置 | 通用/工作空间/Agent 设置、图片/音频/音乐/视频服务、**音色使用配置（资产设计 / 视频对白克隆 / H3 @音频1 参考 / 原声替换）**、ComfyUI 工作流导入与图编辑、内置 Qwen3-TTS 音色克隆工作流一键导入、BanZhang H3 三采工作流（首/尾帧自动切 fl2va）、Tela 本机视频服务、H3 视频 API、音色列表同步、运行状态与媒体能力探测 |

## 技术架构

```mermaid
flowchart LR
  U["浏览器<br/>Vue 3 + Element Plus + Pinia"] -->|REST /api| S["Web 服务<br/>Fastify 5"]
  U <-->|SSE 任务与批量进度| S
  S --> DB[("studio.sqlite<br/>项目 / 剧本 / 资产 / 分镜 / 任务")]
  S --> FS["工作区目录<br/>media / director-packs / projects"]
  S --> PS[("prompt_master.db<br/>原平台全局服务配置")]
  S --> LLM["OpenAI 兼容 LLM<br/>或本地模板引擎"]
  S --> MEDIA["ComfyUI / Tela / H3 API"]
  S --> FF["ffmpeg"]
```

- **前端**：Vue 3.5 + Element Plus + Pinia + Vue Router + Vite 6 + axios。
- **后端**：Node.js（≥ 22.5）+ Fastify 5 + 内置 `node:sqlite`（`DatabaseSync`），无原生编译依赖。
- **存储**：SQLite（WAL）+ 文件系统；任务队列与批量任务进度通过 SSE 实时推送。
- **引擎**：LLM 生成失败自动回退本地模板；图片/视频/音频不可用时按任务能力降级为离线 SVG/HTML 结果并记录原因。

## 仓库结构

```text
Director/
├─ README.md                         # 项目总览与快速开始（本文件）
├─ director-service.bat              # Windows 后台服务管理脚本（start/stop/restart/status）
├─ .gitignore                        # 排除依赖、构建、密钥、运行时数据与逆向分析产物
├─ docs/
│  ├─ DESIGN.md                      # 设计文档：架构、数据模型、核心机制与取舍
│  ├─ DEVELOPMENT.md                 # 开发文档：环境、模块、API、扩展与提交规范
│  ├─ FEATURES.md                    # 功能说明：各模块功能清单与行为说明
│  ├─ USER_GUIDE.md                  # 使用操作指南：配置、七阶段流程、Agent、成片与排障
│  └─ archive/
│     └─ WebGUI解决方案.md           # 历史归档：原版逆向分析、总体方案与逐阶段演进记录
└─ web-director/                     # 可运行的 Web Studio 工程
   ├─ package.json                   # 根脚本：install:all / build / start / dev:server / dev:web / test
   ├─ config.example.json            # 脱敏配置示例（复制为 config.json 后填写）
   ├─ start-server.ps1               # Windows 前台/后台启动脚本（-Stop / -Port）
   ├─ start-ubuntu.sh                # Ubuntu 启动脚本（默认 Node 服务，缺依赖时回退 Python 原型）
   ├─ server.py                      # 阶段 1 遗留 Python 原型（仅作参考，不推荐使用）
   ├─ server/                        # Fastify 后端（src/*.js，纯 ESM）
   │  ├─ src/index.js                # 路由、静态资源、SSE
   │  ├─ src/db.js                   # 工作区解析、SQLite 访问、媒体路径安全
   │  ├─ src/project-manager.js      # 项目、阶段、分集、导入导出
   │  ├─ src/asset-manager.js        # 资产与锁定、历史
   │  ├─ src/board-manager.js        # 分镜与历史
   │  ├─ src/agent.js                # 技能目录与 Agent 执行
   │  ├─ src/providers.js            # LLM 调用与本地模板回退
   │  ├─ src/actions.js              # 提案落库、任务记录
   │  ├─ src/queue.js                # 串行任务队列与媒体任务执行
   │  ├─ src/batch-runner.js         # 批量任务（图片/音频/提示词/视频）
│  ├─ src/media.js                # ComfyUI / Tela / H3 / ffmpeg / 离线渲染
│  ├─ src/keyframes.js            # 边界关键帧、画面相似度校验、自动重试与人工确认
│  ├─ src/continuity.js           # 平滑过渡模式、边界兼容度评估、镜头内跳变/拼图检测与联合校验
│  ├─ src/platform-settings.js    # 原平台全局配置桥
│  ├─ src/{config,system,script-text,audio-normalize,events}.js
│  └─ test/                       # node:test 自动化测试（媒体核心 + 关键帧单元 + API/P2 集成）与 schema fixture
   └─ web/                           # Vue 3 前端
      ├─ src/views/                  # Home / Topic / Outline / Script / Assets / Board / Pack / Cut …
      ├─ src/components/             # StageAgentDock、批量进度、服务配置、工作流编辑器等
      ├─ src/store/studio.js         # 工作台状态与 SSE 连接
      ├─ src/common/                 # stages.js、providerPresets.js、batchClient.js 等
      └─ src/api/client.js           # REST 封装
```

## 快速开始

### 1. 环境要求

- **Node.js ≥ 22.5**（后端使用内置 `node:sqlite`；本项目在 Node v26.15.0、npm 11.21.3 下验证），npm。
- 可选：`ffmpeg`（成片导出）、ComfyUI（图片/音频/视频工作流）、Tela（本机视频模型）、H3 视频 API、OpenAI 兼容 LLM 服务。

### 2. 准备兼容的工作区（首次必读）

Web Studio **直接复用原桌面端的数据结构**，本身不执行建表/迁移。请将 `DIRECTOR_WORKSPACE` 指向一个由桌面端「导演大师」初始化过的工作区，或任何具有相同 `dm_*` 表结构的 `studio.sqlite` 所在目录。

```powershell
$env:DIRECTOR_WORKSPACE = 'D:\Projects\Director\director'
```

工作区包含：

```text
<WORKSPACE>/
├─ studio.sqlite              # 项目/集/场次/资产/镜头/提案/任务等 dm_* 表
├─ media/                     # 生成的图片/音频/视频/上传素材
├─ director-packs/            # 导出的导演包
├─ projects/                  # 项目级文件
└─ skills/                    # 技能素材
```

原平台的全局配置库 `prompt_master.db` 默认位于 `%APPDATA%\director_master\data\prompt_master.db`（可用 `DIRECTOR_PLATFORM_SETTINGS_DB` 指定），不在工作区目录内，详见下文「关键配置」。

> 若目录下没有 `studio.sqlite`，服务只会创建空文件而**不会建表**，随后接口会报缺表错误。请确保指向已初始化的数据库；Windows 默认工作区为 `D:\Projects\Director\director`，Linux/macOS 默认为 `~/Director/workspace`。

### 3. 安装、构建与启动

```powershell
cd web-director
npm run install:all                  # 分别安装 server 与 web 依赖
Copy-Item config.example.json config.json   # 可选；也可以首次启动后在「系统设置」中填写并保存
npm run build                        # 构建前端到 web/dist
npm start                            # 启动 Fastify，默认 http://127.0.0.1:3000
```

浏览器打开 <http://127.0.0.1:3000>。服务启动后可访问 `GET /api/health` 检查工作区、表数量与配置状态。

### 4. 开发模式

```powershell
# 终端 A：后端（node --watch，默认 3000）
npm run dev:server
# 终端 B：前端 Vite（默认 5173，/api 代理到 127.0.0.1:3000）
npm run dev:web
```

开发时访问 <http://127.0.0.1:5173>。修改前端后生产运行需重新执行 `npm run build`。

### 5. 自动化测试

```powershell
cd web-director
npm test                             # 等价于 npm --prefix server test，即 node --test test/*.test.mjs
```

当前分为七组 `node:test` 用例（共 52 项）：

- **媒体核心**（`server/test/media.test.mjs`）：`transitionPlan`（转场解析与时长限制）、`ffmpegAssemble`（硬切与淡化混合合成，校验输出时长）、ComfyUI 视频首/尾帧上传与暴露参数注入、BanZhang H3 `CSGlideCastCS` 工作流自动切 `fl2va` 并写入 `h3_data.slots` 与 `chain` 身份（含仅 ref2va 权重时明确跳过）、H3 尾部用原生 `MiniMaxH3AddGuide` + `RepeatImageBatch` 把尾帧做成 22 帧 guide clip、按 `size/aspectRatio` 设置图片工作流画幅、相似度宽高比惩罚，以及 H3 直连视频首/尾帧 data URL 提交与成片下载。
- **关键帧单元**（`server/test/keyframes.unit.test.mjs`）：`listBoundaries` 的分集隔离与多集排序、边界提示词哈希稳定性、边界帧只承接上一镜（开场只作场景/构图锚点、只写最后一拍收尾动作，不泄露下一镜角色或动作）、横向单幅尺寸校验、出镜前抽帧预检、阈值/重试次数规范化、`boundaryStatus` 与 `evaluateShotContinuity` 的 pass/fail/skipped/error 分支。
- **API 集成**（`server/test/api.integration.test.mjs`）：在随机空闲端口启动真实 Fastify 服务，用 `server/test/fixtures/schema.sql` 在临时目录创建 SQLite 结构，覆盖健康检查、项目创建与参数校验、分镜保存（setup/extra 合并与设定历史）、首/尾帧抽取接口与媒体访问、成片导出接口（启用转场与硬切两条路径，校验 MP4 时长、导出记录与文件下载）以及配置读写隔离。
- **P2 连续性集成**（`server/test/p2.integration.test.mjs`）：真实 Fastify + 临时 SQLite schema + 本地 mock 视频/ffmpeg，覆盖边界关键帧接口与 `keyframe_generate` 任务产出、`shot_video` 首尾边界关键帧注入与低相似度自动重试（每次重试使用新种子）、保留最佳候选、`continuity/recheck` 与 `continuity/accept` 人工确认，以及批量视频任务透传阈值/重试参数。
- **平滑过渡单元**（`server/test/continuity.unit.test.mjs`）：预设与配置归一化、`decideSeamMode` 严格/链拍/自由与自动降级、`analyzeShotSmoothness` 镜头内孤立跳变与分屏检测、`combineContinuityCheck` 与平滑过渡提示词构造。
- **Agent 衔接约束**（`server/test/continuity-agent.test.mjs`）：预设 `autoLinkPrev`、项目复制继承平滑过渡配置、Agent 本地分镜模板默认开启「接上一镜」与衔接描述，以及应用分镜提案时默认接上一镜（显式 false 与「自由创作」模式保持原值）、带提示词时同步 `prompt_status=ready`。
- **H3 提示词规范**（`server/test/h3-prompt.unit.test.mjs`）：T2VA/I2VA/FL2VA/L2VA 首行对齐指令、三字段结构、按 `duration_sec` 的 1/4、1/2、3/4 中间变化与末段收敛、禁止末帧硬切/跳变的过渡约束，以及逐镜 H3 上下文推断。

测试使用临时工作区、临时配置（`DIRECTOR_CONFIG_PATH`）与本地 mock HTTP 服务，不读写真实工作区、不调用外部模型；其中合成、抽帧与导出用例需要 PATH 中或测试环境变量 `DIRECTOR_FFMPEG_BIN` 指定的 ffmpeg（含 libx264/AAC）可用。仓库已配置 GitHub Actions（`.github/workflows/ci.yml`），在 push/PR 时于 Ubuntu + Node 22 上执行后端测试与前端构建。

### 6. Windows 后台服务脚本

在仓库根目录执行：

```bat
director-service.bat start      :: 启动后台服务并等待健康检查
director-service.bat status     :: 查看状态、PID、URL 与日志位置
director-service.bat restart    :: 重启
director-service.bat stop       :: 停止（仅结束匹配本服务入口的 Node 进程）
```

脚本自动寻找 Node ≥ 22.5，日志位于 `web-director/service-<PORT>.log`。另可用 `web-director/start-server.ps1 [-Port 3000] [-Stop]`。

### 7. Linux / Ubuntu

```bash
cd Director/web-director
npm run install:all && npm run build
DIRECTOR_WORKSPACE="$HOME/Director/workspace" DIRECTOR_WEB_PORT=3000 DIRECTOR_BIND=127.0.0.1 npm start
```

`start-ubuntu.sh` 在检测到 `server/node_modules/fastify` 时启动正式 Fastify 服务；若依赖未安装会回退到 `server.py` 遗留原型。生产部署建议使用 Node 正式服务并配合 systemd / 反向代理。

## 关键配置

配置有两个来源：

1. **本机引擎配置** `web-director/config.json`（由「系统设置 → 通用设置」写回，已被 `.gitignore` 排除）：`llm`、`comfyui`、`video`、`h3`、`ffmpeg`、`engine`。其中 `llm.baseUrl` 与 `llm.apiKey` 同时存在时自动启用 `openai-compatible`，否则使用 `local-template`。
2. **原平台全局配置库** `prompt_master.db`（通过「系统设置」的 Agent/图片/音频/音乐/视频页读写，写入前自动备份）：服务商列表、默认服务商、ComfyUI 工作流、工作流目录等。

常用环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DIRECTOR_WORKSPACE` | Windows `D:\Projects\Director\director` / 其他 `~/Director/workspace` | 数据工作区目录 |
| `DIRECTOR_WEB_PORT` | `3000` | Web 服务端口 |
| `DIRECTOR_BIND` | `127.0.0.1` | 监听地址 |
| `DIRECTOR_CONFIG_PATH` | `web-director/config.json` | 本机引擎配置文件路径；测试与多实例部署可指向独立文件 |
| `DIRECTOR_LLM_BASE_URL` / `DIRECTOR_LLM_API_KEY` / `DIRECTOR_LLM_MODEL` | 空 / 空 / `gpt-4o-mini` | LLM 默认值（`config.json` 中同名字段会覆盖） |
| `DIRECTOR_COMFYUI_URL` | `http://127.0.0.1:8189` | ComfyUI 地址 |
| `DIRECTOR_H3_BASE_URL` / `DIRECTOR_H3_API_KEY` / `DIRECTOR_H3_MODEL` | 空 / 空 / `MiniMax-Hailuo-02` | H3 直连视频 API 默认值 |
| `DIRECTOR_FFMPEG` | `ffmpeg` | ffmpeg 可执行路径 |
| `DIRECTOR_PLATFORM_SETTINGS_DB` | `%APPDATA%\director_master\data\prompt_master.db` | 原平台全局配置库路径 |
| `DIRECTOR_COMFY_WORKFLOWS_DIR` / `DIRECTOR_AUDIO_WORKFLOWS_DIR` / `DIRECTOR_MUSIC_WORKFLOWS_DIR` / `DIRECTOR_VIDEO_WORKFLOWS_DIR` | 位于原平台配置目录下 | 各类 ComfyUI 工作流 JSON 目录 |

> 优先级提示：环境变量只提供**未写入 `config.json` 时的默认值**；`config.json` 中存在的字段会覆盖环境变量。部署时请按需选择其一并保护密钥文件。

## 数据与安全

- **不要提交密钥**：`config.json` 与 `.env*` 已加入 `.gitignore`，仓库只提供脱敏的 `config.example.json`。若密钥曾进入版本历史，请立即在服务商侧轮换。
- **不要提交数据**：工作区（`studio.sqlite*`、`prompt_master.db*`、`media/`、`director-packs/`、`projects/`）、日志、PID、构建产物与截图均不入库。
- **只读优先与备份**：对原平台 `prompt_master.db` 的写入（服务商/工作流/默认项变更）会先生成 `.bak-web-*` 备份；SQLite 使用 WAL 模式，支持与同机桌面端共享（同一时刻避免两边同时做长写事务）。
- **仅本地使用**：服务默认只监听 `127.0.0.1`，没有内建登录/权限模型。若需暴露到局域网或公网，请自行在前置代理增加认证、HTTPS 与访问控制。
- **API 返回脱敏**：`GET /api/config` 不返回 LLM/H3 明文密钥，仅返回 `hasApiKey` 等状态。

## 已知边界

- 当前任务队列为**进程内串行队列**（状态持久化在 `dm_tasks`），服务重启会把运行中的任务标记为失败（`服务重启中断`），需要重新提交。
- 视频/图片/音频/成片依赖外部服务与 ffmpeg；不可用时会按功能降级（SVG 资产卡、离线分镜播放器、HTML 成片播放器、视频模型自带音频等），并在任务详情中记录原因。
- 镜头衔接优先使用边界关键帧，不要求上一镜先有成片；上一镜无成片或抽帧失败时会回退到手动首帧，并被记录在镜头卡片与任务详情中。第 1 镜没有入镜边界时，只要出镜边界（本镜→镜 2）已就绪，也会按 `strict` 锚定出镜尾帧并做一致性校验，不会退化为 `chain`。普通 ComfyUI 视频工作流需暴露首/尾帧参数才会注入，否则按工作流默认生成并告警；BanZhang `CSGlideCastCS` 工作流（如「minimax h3-三采-1224」）会自动切 `fl2va` 并写入 `h3_data.slots.first`，检测到原生 `MiniMaxH3AddGuide` 时还会把尾帧重复成 22 帧 guide clip 锚在片尾，避免最后一帧突跳，无需额外暴露参数。若仅使用 ref2va 权重，首/尾帧会被明确标记为跳过；若工作流缺少合法的 `h3_data.chain` 身份，ComfyUI 侧续拍归档会报错。
- **H3 分镜提示词与平滑过渡**：`server/src/h3-prompt.js` 按 MiniMax H3 规范组织每条分镜提示词（首行对齐指令 + `integrated_multimodal_description` / `overall_soundscape` / `non_diegetic_music`），结合剧情、对白、声景、风格锁定与 `duration_sec` 写出 1/4、1/2、3/4 可观察中间变化及末段差异收敛，明确禁止为凑首尾帧插入硬切或最后一瞬跳变。`providers.js` 的「生成分镜提示词」节点与本地模板、`queue.js` 实际提交到 H3 的 `fullPrompt` 共用这套编排；角色定妆改用 `<Subject N>` 纯文字身份清单，避免与 H3 首尾帧 `<Picture N>` 编号冲突。
- 项目不包含自动化建表/迁移脚本；数据兼容性以原桌面端生成的 schema 为前提。
- 仓库目前未附带开源许可证，公开发布前请确认授权与许可证选择。

## 文档导航

| 文档 | 内容 |
| --- | --- |
| [设计文档](docs/DESIGN.md) | 背景与目标、设计原则、总体架构、数据模型、阶段流水线、Agent 与提案、媒体任务、前端设计、关键取舍 |
| [开发文档](docs/DEVELOPMENT.md) | 环境搭建、目录与模块职责、运行与调试、API 约定、配置与密钥、二次开发指南、验证与排障、贡献与提交规范 |
| [功能说明](docs/FEATURES.md) | 工作台、设置、七阶段、Agent、资产、分镜、导演包、成片、批量任务与离线降级的功能级说明 |
| [使用操作指南](docs/USER_GUIDE.md) | 从配置服务、新建项目到完成成片的逐步操作，以及窗口/快捷键/常见问题 |
| [历史方案与演进记录](docs/archive/WebGUI解决方案.md) | 原版逆向分析结论、总体方案、阶段进度与问题修复记录（历史归档） |
