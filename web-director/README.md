# Director Web Studio（`web-director`）

Vue 3 + Element Plus + Vite 前端，Fastify + Node 内置 `node:sqlite` 后端，直连导演大师桌面端的 `studio.sqlite`、媒体目录与原平台设置库 `prompt_master.db`，无需原生编译依赖。

> 完整文档在仓库根目录 [docs](../docs/README.md)：
> [设计文档](../docs/DESIGN.md) · [开发文档](../docs/DEVELOPMENT.md) · [功能说明](../docs/FEATURES.md) · [使用操作指南](../docs/USER_GUIDE.md) · [项目主页](../README.md)

## 快速开始

环境：Node.js ≥ 22.5（内置 `node:sqlite`）、npm；工作区需指向桌面端初始化过的 `studio.sqlite`。

```powershell
cd web-director
npm run install:all       # 安装 server 与 web 依赖
Copy-Item config.example.json config.json   # 可选：手工配置，或在页面系统设置中填写
npm run build             # 构建 web/dist
npm start                 # 默认 http://127.0.0.1:3000
```

- 开发模式：`npm run dev:server`（3000）与 `npm run dev:web`（5173，Vite 代理 `/api`）。
- 健康检查：`GET /api/health`；配置接口不返回明文密钥。
- 不要提交 `config.json`（含 API Key）、`node_modules/`、`web/dist/`、日志和工作区数据；`.gitignore` 已排除。
- 目录内 `server.py` 为阶段 1 的 Python 零依赖原型，仅历史参考；正式服务入口是 `server/src/index.js`。

## 目录

- `server/src/`：Fastify 服务、SQLite 访问、Agent/提案、任务队列、批量执行、媒体生成、原平台设置。
- `web/src/`：工作台、七阶段页面（选题/大纲/剧本/资产/分镜/导演包/成片）、Agent 面板、任务与系统设置。
