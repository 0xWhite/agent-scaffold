# Agent Scaffold — 通用全栈 AI Agent 开发脚手架

基于 **FastAPI + SQLAlchemy 2 + Alembic + PostgreSQL 17 + Next.js 16 (Turbopack) + shadcn/ui + Ant Design 6** 构建的生产级全栈 Agent 脚手架。

核心特性：**双端分离（官网落地页 + 用户工作台 + 运维管理后台）、独立登录路由、全栈中英文国际化（`/zh` & `/en` + `Accept-Language`）、异步执行队列 + SSE 断线恢复、多供应商路由与测速、执行级可观测与成本估算、积分与套餐账本，以及 9 个可插拔通用 Agent 能力模块**。

---

## 一、快速开始（5 分钟跑通）

```sh
# 1. 一键初始化品牌配置与本地 .env
python3 scripts/init_project.py --name "My Agent" --modules "rag,mcp,hitl,skills,memory,tool_discovery,interactive"

# 2. 启动本地 PostgreSQL 17 + MinIO（可选；不启则自动回退本地 SQLite + DB BLOB）
cd backend && docker compose up -d

# 3. 安装后端依赖、执行基线迁移、创建管理员与测试用户
uv sync
uv run --env-file .env alembic upgrade head
uv run --env-file .env python -m zomeli.cli admin@example.com --role admin
uv run --env-file .env python -m zomeli.cli user@example.com --role user --points 100

# 4. 启动后端（9110）
uv run --env-file .env uvicorn zomeli.main:app --reload --host 127.0.0.1 --port 9110

# 5. 启动用户端（3100）与管理端（3101）
cd ../frontend && pnpm install
pnpm dev:web
pnpm dev:admin
```

打开管理端 `http://localhost:3101` → 「**AI 能力 → 供应商与模型**」配置你的模型地址与 API Key，即可在 `http://localhost:3100` 开始对话。

---

## 二、9 个可插拔 Agent 模块（按需开关）

在 `backend/.env` 中通过 `ZOMELI_ENABLED_MODULES`（白名单）或 `ZOMELI_DISABLED_MODULES`（黑名单）按项目自由组合；关闭后对应路由不挂载、工具不注入、前端入口自动隐藏：

| 模块名 | 说明 | 后端路径 |
| :--- | :--- | :--- |
| `mcp` | 标准 MCP Server（Streamable HTTP / SSE）外部工具动态接入与后台管理 | `backend/zomeli/modules/mcp/` |
| `rag` | 知识库（个人 + 后台公共 + 指定用户授权、中英文混合检索、多模态向量与重建索引） | `backend/zomeli/modules/rag/` |
| `hitl` | 执行中人工确认（Checkpoint 挂起、前端确认/改参/拒绝卡片、无缝恢复） | `backend/zomeli/modules/hitl/` |
| `skills` | 多文件技能包（ZIP 导入导出、AI 生成、后台定向授权） | `backend/zomeli/modules/skills/` |
| `memory` | 跨会话长期记忆（对话后自动提炼、冲突更新、用户手动管理） | `backend/zomeli/modules/memory/` |
| `tool_discovery` | 按需工具发现 `tool_search` 与工具策略分级 | `backend/zomeli/modules/tool_discovery/` |
| `interactive` | 结构化交互卡片（待办清单、澄清选项卡片、安全 HTML 卡片） | `backend/zomeli/modules/interactive/` |
| `media` | 多模态图片 / 连续套图 / 视频生成与前置确认 | `backend/zomeli/modules/builtins.py` |
| `library` | 用户素材库、资产沉淀与历史版本复用 | `backend/zomeli/modules/builtins.py` |

---

## 三、官网落地页、独立登录与全栈中英国际化

- **未登录官网落地页 & 独立登录路由**：
  - 未登录访问 `/`（自动跳转 `/zh` 或 `/en`）展示完整的产品落地页（Hero 快捷试玩输入框、多形态真实产出 Showcase、能力矩阵、工作流说明与 CTA），支持点击示例 prompt 自动携带至登录后直接进入工作台开聊。
  - 独立登录页 `/[locale]/login`（含 `/login` 兼容跳转），已登录态自动进入对话工作台；未登录在落地页触发登录也可通过弹窗或独立路由无缝衔接。
- **全栈中英文国际化（i18n）**：
  - **前端双语路由与文案包**：独立工作区包 `frontend/packages/i18n/`（`@zomeli/i18n`），包含 `config.ts`（品牌名 `BRAND_NAME`、语言解析与路径工具）、`locales/web.ts` 与 `locales/landing.ts`。
  - **路由策略**：Next.js `proxy.ts` 自动将 `/` 与 `/login` 按 `NEXT_PUBLIC_DEFAULT_LOCALE`（支持 `zh` 国内默认、`en` 海外默认、`auto` 跟随浏览器 `Accept-Language`）重定向至 `/zh/*` 或 `/en/*`，页面内置语言切换器并持久化至 Cookie。
  - **后端 `Accept-Language` 适配**：`backend/zomeli/i18n.py` 自动识别请求头 `Accept-Language` 与 Cookie，本地化 HTTP 错误提示、SSE 实时执行进度文案、默认新对话标题、快捷追问建议，并向模型注入回复语言偏好指令。

---

## 四、一处换皮 & 扩展新业务

1. **品牌换皮**：运行 `python3 scripts/init_project.py --name "My Agent" --default-locale auto`，或直接修改 `frontend/packages/i18n/config.ts`（`BRAND_NAME`）、`frontend/packages/api/site.config.ts` 与 `backend/.env` 中的 `APP_NAME`。
2. **自定义落地页与多语言文案**：直接编辑 `frontend/packages/i18n/locales/landing.ts` 与 `frontend/packages/i18n/locales/web.ts`。
3. **新增一个自定义模块 / 工具（5 分钟）**：
   - 在 `backend/zomeli/modules/<your_module>/module.py` 继承 `AgentModule`：
     - `register_routes(ctx)`：挂载你的业务路由
     - `register_tools(registry, ctx)`：向 `ToolRegistry` 注册你的 `ToolDef`（支持 Pydantic 或 JSON Schema，设置 `requires_approval=True` 即可自动接入 HITL 人工确认）
   - 在 `backend/zomeli/main.py` 调用 `module_registry.register(YourModule())`。
4. **生产部署**：参考 `deploy/docker-compose.prod.yaml` 与 `deploy/nginx.conf`（已内置 SSE 关闭缓冲与长超时配置）。

---

## 五、测试与构建验收

```sh
# 后端代码检查与全量测试
cd backend
uv run ruff check
uv run pytest -q
uv run alembic check

# 前端类型检查与生产构建
cd frontend
pnpm typecheck
pnpm build
```
