# Agent Scaffold — 通用全栈 AI Agent 开发脚手架

基于 **FastAPI + SQLAlchemy 2 + Alembic + PostgreSQL 17 + Next.js 16 (Turbopack) + shadcn/ui + Ant Design 6** 构建的生产级全栈 Agent 脚手架。

核心特性：**双端分离（官网落地页 + 用户工作台 + 运维管理后台，均采用独立路径路由与持久化布局）、独立登录路由、全栈中英文国际化（`/zh` & `/en` + `Accept-Language` + 双语业务字段与后台一键 AI 翻译）、统一分类字典管理、异步执行队列 + SSE 断线恢复、多供应商路由与测速、执行级可观测与成本估算、积分与套餐账本，以及 9 个可插拔通用 Agent 能力模块**。

---

## 一、初始化与快速开始（5 分钟跑通）

### 1. 一键初始化脚本（推荐）

克隆模板仓库后，先运行初始化脚本生成品牌配置与本地环境变量文件：

```sh
python3 scripts/init_project.py \
  --name "My Agent" \
  --description "你的产品简介" \
  --api-port 9110 \
  --default-locale zh \
  --modules "rag,mcp,hitl,skills,memory,tool_discovery,interactive"
```

**脚本参数说明**：

| 参数 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `--name` | `Agent Studio` | 品牌名称，自动写入 `frontend/packages/api/site.config.ts`、`frontend/packages/i18n/config.ts` 与 `backend/.env` 的 `APP_NAME` |
| `--description` | `通用全栈 AI Agent 工作台` | 应用简介，写入 `site.config.ts` |
| `--api-port` | `9110` | 本地后端端口，自动写入前后端代理配置 `ZOMELI_API_ORIGIN` |
| `--default-locale` | `zh` | 用户端根路径 `/` 的默认语言策略：`zh`（国内默认中文）、`en`（海外默认英文）、`auto`（跟随浏览器 `Accept-Language`） |
| `--modules` | 空（全部启用） | 逗号分隔的模块白名单，写入 `backend/.env` 的 `ZOMELI_ENABLED_MODULES` |

**脚本会自动完成以下初始化动作**（已存在的 `.env` 文件会自动跳过，不会覆盖）：
- 更新前端品牌名与管理端标题（`site.config.ts`、`packages/i18n/config.ts`）
- 生成 `backend/.env` 并自动生成随机强密钥 `ZOMELI_MASTER_KEY`
- 生成 `frontend/apps/web/.env.local` 与 `frontend/apps/admin/.env.local`

> 如需手动配置，也可直接复制 `backend/.env.example` → `backend/.env`，以及 `frontend/.env.example` → `frontend/apps/web/.env.local`、`frontend/apps/admin/.env.local`。

### 2. 初始化数据库、创建账号并启动服务

```sh
# 1. 启动本地 PostgreSQL 17 + MinIO（可选；不启则将 ZOMELI_DATABASE_URL / ZOMELI_S3_* 留空，自动回退本地 SQLite + DB BLOB）
cd backend && docker compose up -d

# 2. 安装后端依赖、执行基线迁移、创建管理员与测试用户（会交互提示设置密码）
uv sync
uv run --env-file .env alembic upgrade head
uv run --env-file .env python -m zomeli.cli admin@example.com --role admin
uv run --env-file .env python -m zomeli.cli user@example.com --role user --points 100

# 3. 启动后端（9110）
uv run --env-file .env uvicorn zomeli.main:app --reload --host 127.0.0.1 --port 9110

# 4. 启动用户端（3100）与管理端（3101）
cd ../frontend && pnpm install
pnpm dev:web
pnpm dev:admin
```

> **最小跑通提示**：本地开发**无需**在 `.env` 中填写任何大模型 API Key。服务启动后打开管理端 `http://localhost:3101` → 「**AI 能力 → 供应商与模型**」在界面中配置模型供应商与 Key，即可在 `http://localhost:3100` 开始对话。

---

## 二、环境变量完整说明

项目共涉及 3 份环境变量文件（前端不存放任何模型或供应商密钥）：

### 1. 后端：`backend/.env`（参考 `backend/.env.example`）

| 分类 | 变量名 | 必填性 | 说明 |
| :--- | :--- | :--- | :--- |
| **品牌** | `APP_NAME` | 建议设置 | 应用展示名（用于系统提示词与 FastAPI 标题），默认 `Agent Studio` |
| **安全** | `ZOMELI_MASTER_KEY` | **生产必填** | 加密数据库中供应商 API Key 与 MCP 凭据的主密钥（`init_project.py` 会自动生成） |
| **安全** | `ZOMELI_ALLOWED_ORIGINS` | **生产必填** | 允许跨域写请求的前端 Origin（逗号分隔）；本地默认包含 `3100/3101` |
| **安全** | `ZOMELI_COOKIE_SECURE` | 生产设为 `true` | 本地 HTTP 用 `false`，生产 HTTPS 必须设为 `true` |
| **数据库** | `ZOMELI_DATABASE_URL` | 本地可选 / 生产必填 | PostgreSQL 连接串；**留空自动回退本地 SQLite**（`.data/zomeli.sqlite3`） |
| **对象存储** | `ZOMELI_S3_ENDPOINT` / `BUCKET` / `ACCESS_KEY` / `SECRET_KEY` / `REGION` | 可选 | 本地 MinIO 或云端 S3/OSS/TOS；**留空自动回退数据库 BLOB 存储** |
| **模块开关** | `ZOMELI_ENABLED_MODULES` / `ZOMELI_DISABLED_MODULES` | 可选 | 9 大可插拔模块白名单或黑名单（二选一），留空默认全部启用 |
| **计费** | `ZOMELI_TURN_POINTS` | 可选 | 单次 Agent 执行默认消耗积分（默认 `1`，管理后台支持精细费率卡） |
| **模型兜底** | `ZOMELI_MODEL_BASE_URL` / `API_KEY` / `NAME` | 可选 | 文本模型环境变量兜底；**推荐在管理后台配置** |
| **向量检索** | `ZOMELI_EMBEDDING_MODEL` / `BASE_URL` / `API_KEY` | 可选 | 启用 `rag` 时配置 Embedding 模型（不配则自动走中英文关键词混合检索，也可在后台配置） |
| **多模态** | `ZOMELI_IMAGE_*` / `ZOMELI_VIDEO_*` | 可选 | 生图与生视频服务配置（也可直接在管理后台配置） |
| **安全与调优** | `ZOMELI_ALLOW_LOCAL_PROVIDERS` / `ZOMELI_WORKER_CONCURRENCY` / `ZOMELI_*_RATE_LIMIT` | 可选 | 生产建议将 `ZOMELI_ALLOW_LOCAL_PROVIDERS=false` 禁止后台探测本机内网地址 |

### 2. 用户端：`frontend/apps/web/.env.local`（参考 `frontend/.env.example`）

| 变量名 | 必填性 | 说明 |
| :--- | :--- | :--- |
| `ZOMELI_API_ORIGIN` | **必填** | Next.js 反向代理到后端的地址，本地默认 `http://127.0.0.1:9110` |
| `NEXT_PUBLIC_DEFAULT_LOCALE` | 可选 | 根路径默认语言策略：`zh`（默认）/ `en` / `auto`（跟随浏览器语言） |

### 3. 管理端：`frontend/apps/admin/.env.local`

| 变量名 | 必填性 | 说明 |
| :--- | :--- | :--- |
| `ZOMELI_API_ORIGIN` | **必填** | Next.js 反向代理到后端的地址，本地默认 `http://127.0.0.1:9110` |

### 4. 生产上线必查清单

- `ZOMELI_MASTER_KEY` 已替换为独立强随机密钥且妥善备份（更换会导致已加密的供应商 Key 无法解密）
- `ZOMELI_DATABASE_URL` 指向正式 PostgreSQL（不要使用 SQLite）
- `ZOMELI_ALLOWED_ORIGINS` 替换为正式域名，`ZOMELI_COOKIE_SECURE=true`
- `ZOMELI_ALLOW_LOCAL_PROVIDERS=false`
- Nginx / 反向代理已对 `/api/` 关闭缓冲（参见 `deploy/nginx.conf` 中的 `proxy_buffering off`）

---

## 三、9 个可插拔 Agent 模块（按需开关）

在 `backend/.env` 中通过 `ZOMELI_ENABLED_MODULES`（白名单）或 `ZOMELI_DISABLED_MODULES`（黑名单）按项目自由组合；关闭后对应路由不挂载、工具不注入、前端入口自动隐藏：

| 模块名 | 说明 | 后端路径 |
| :--- | :--- | :--- |
| `mcp` | 标准 MCP Server（Streamable HTTP / SSE）外部工具动态接入与后台管理 | `backend/zomeli/modules/mcp/` |
| `rag` | 知识库（个人 + 后台公共 + 指定用户授权、双语文档分类、中英文混合检索、多模态向量与重建索引） | `backend/zomeli/modules/rag/` |
| `hitl` | 执行中人工确认（Checkpoint 挂起、前端确认/改参/拒绝卡片、无缝恢复） | `backend/zomeli/modules/hitl/` |
| `skills` | 多文件技能包（ZIP 导入导出、AI 生成、中英双语展示与分类、后台定向授权） | `backend/zomeli/modules/skills/` |
| `memory` | 跨会话长期记忆（对话后自动提炼、动态自定义分类、冲突更新、用户与管理后台双端管理） | `backend/zomeli/modules/memory/` |
| `tool_discovery` | 按需工具发现 `tool_search` 与工具策略分级 | `backend/zomeli/modules/tool_discovery/` |
| `interactive` | 结构化交互卡片（待办清单、澄清选项卡片、安全 HTML 卡片） | `backend/zomeli/modules/interactive/` |
| `media` | 多模态图片 / 连续套图 / 视频生成与前置确认 | `backend/zomeli/modules/builtins.py` |
| `library` | 用户素材库、资产沉淀与历史版本复用 | `backend/zomeli/modules/builtins.py` |

---

## 四、官网落地页、独立登录与全栈中英国际化

- **未登录官网落地页 & 独立路径路由**：
  - 未登录访问 `/`（自动跳转 `/zh` 或 `/en`）展示完整的产品落地页（Hero 快捷试玩输入框、多形态真实产出 Showcase、能力矩阵、工作流说明与 CTA），支持点击示例 prompt 自动携带至登录后直接进入工作台开聊。
  - 用户端工作台采用独立路径路由（`/[locale]` 新对话、`/[locale]/c/[id]` 会话详情、`/[locale]/library` 资产库、`/[locale]/home` 落地页、`/[locale]/login` 独立登录），配合客户端状态缓存消除中英文切换闪烁，并提供右上角账户胶囊与积分下拉浮层。
  - 管理后台采用持久化 `AdminShell` 与独立路径路由（`/users`、`/ai/*`、`/mcp`、`/rag`、`/skills`、`/memories`、`/categories` 等），并在「分类管理」页统一维护技能、长期记忆与知识库三类双语分类字典（自动联动模块开关）。
- **全栈中英文国际化（i18n）与一键翻译**：
  - **前端双语路由与文案包**：独立工作区包 `frontend/packages/i18n/`（`@zomeli/i18n`），包含 `config.ts`（品牌名 `BRAND_NAME`、语言解析与路径工具）、`locales/web.ts` 与 `locales/landing.ts`。
  - **路由策略**：Next.js `proxy.ts` 自动将 `/` 与 `/login` 按 `NEXT_PUBLIC_DEFAULT_LOCALE`（支持 `zh` 国内默认、`en` 海外默认、`auto` 跟随浏览器 `Accept-Language`）重定向至 `/zh/*` 或 `/en/*`，页面内置语言切换器并持久化至 Cookie。
  - **后端 `Accept-Language` 与双语数据**：`backend/zomeli/i18n.py` 自动识别请求头 `Accept-Language` 与 Cookie，本地化 HTTP 错误提示、SSE 实时执行进度与引用溯源文案、默认新对话标题、快捷追问建议，并向模型注入回复语言偏好指令；套餐、技能及各类分类字典均内置中英双语字段并按请求语言动态返回。
  - **后台一键 AI 翻译**：提供 `POST /api/admin/translate` 管理端接口，复用当前已配置的文本模型在套餐管理、技能管理与分类管理表单中一键完成中英文互译。

---

## 五、一处换皮 & 扩展新业务

1. **品牌换皮**：运行 `python3 scripts/init_project.py --name "My Agent" --default-locale auto`，或直接修改 `frontend/packages/i18n/config.ts`（`BRAND_NAME`）、`frontend/packages/api/site.config.ts` 与 `backend/.env` 中的 `APP_NAME`。
2. **自定义落地页与多语言文案**：直接编辑 `frontend/packages/i18n/locales/landing.ts` 与 `frontend/packages/i18n/locales/web.ts`。
3. **新增一个自定义模块 / 工具（5 分钟）**：
   - 在 `backend/zomeli/modules/<your_module>/module.py` 继承 `AgentModule`：
     - `register_routes(ctx)`：挂载你的业务路由
     - `register_tools(registry, ctx)`：向 `ToolRegistry` 注册你的 `ToolDef`（支持 Pydantic 或 JSON Schema，设置 `requires_approval=True` 即可自动接入 HITL 人工确认）
   - 在 `backend/zomeli/main.py` 调用 `module_registry.register(YourModule())`。
4. **生产部署**：参考 `deploy/docker-compose.prod.yaml` 与 `deploy/nginx.conf`（已内置 SSE 关闭缓冲与长超时配置）。

---

## 六、测试与构建验收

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
