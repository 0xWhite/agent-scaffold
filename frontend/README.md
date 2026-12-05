# Zomeli 前端

前端工作区包含创作者端 `apps/web` 和管理端 `apps/admin`，两者共享 `packages/api` 的类型与请求函数，不共享页面和登录会话。

## 本地开发

需要 Node.js 22+、pnpm 10+，并先启动独立的 Zomeli FastAPI 服务（默认 `http://127.0.0.1:9110`）。

```sh
pnpm install --frozen-lockfile
cp .env.example apps/web/.env.local
cp .env.example apps/admin/.env.local
pnpm dev:web
pnpm dev:admin
```

创作者端默认在 `http://localhost:3100`，管理端在 `http://localhost:3101`。Next.js rewrites 将 `/api/*` 代理到 `ZOMELI_API_ORIGIN`，浏览器使用同源 Cookie 和 SSE。

## 创作者端独立试用

不调用真实模型或生图服务，也不使用日常开发数据库。从仓库下 `backend/` 和 `frontend/` 目录分别启动：

```sh
# backend/
ZOMELI_BROWSER_PORT=9320 ZOMELI_BROWSER_ORIGINS=http://127.0.0.1:3120 \
  uv run --locked python -m tests.browser_server

# frontend/（另一个终端）
ZOMELI_LOCAL_PREVIEW=true ZOMELI_API_ORIGIN=http://127.0.0.1:9320 \
  pnpm --filter @zomeli/web exec next dev --hostname 127.0.0.1 --port 3120
```

打开 `http://127.0.0.1:3120/`，用 `creator-desktop@example.test` 或 `creator-phone@example.test` 登录，密码为 `fixture-password`。点击「写笔记」、发送提示语；被问到商品时，输入「是一个 500 毫升通勤水杯，杯盖可以拆下来洗。」；点开稿件，选「改标题」，发送「短一点」。预览仅绑定本机；停止后临时数据不保留。

## 套餐与积分管理

在管理端左侧「套餐管理」创建、编辑或下架套餐。在「用户管理 → 套餐与额度」为用户开通已上架的套餐，或增减未预留的长期积分。操作人和原因可在「积分流水」查看，填写的原因也会展示给用户。

创作者点击右上角积分余额即可查看当前套餐、到期时间、两类积分和已上架套餐。套餐默认空白，由管理员创建；当前不支持在线购买或自动续费。更新后端前需迁移数据库到最新版本。

## 检查与构建

```sh
pnpm typecheck
pnpm build
```

管理端账号需由后端 CLI 创建并分配 `admin` 角色。用户界面统一显示“积分”；积分定价以服务端 `ZOMELI_TURN_POINTS` 为准。

## 浏览器验收

```sh
pnpm exec playwright install chromium
pnpm test:e2e
```

macOS 上也可运行 `PLAYWRIGHT_CHANNEL=chrome pnpm test:e2e`，在独立临时配置中使用本机 Chrome。验收会在 `3310`、`3311`、`9310` 启动独立测试服务；后端默认使用同级 `backend/` 目录，可通过 `ZOMELI_BACKEND_DIR` 覆盖。测试只使用固定响应和临时 SQLite，不需要供应商密钥。

用生产构建验收两端的同源代理和断线恢复，可运行 `ZOMELI_E2E_PRODUCTION=true pnpm test:e2e`。此模式在相同的测试端口上使用 `next build` 和 `next start`。

## 网关验收

本机安装 Docker Compose 和 OpenSSL 后，运行 `ZOMELI_E2E_GATEWAY=true pnpm test:e2e`。本机 Chrome 可额外设置 `PLAYWRIGHT_CHANNEL=chrome`。Nginx 在本机 `3410`、`3411` 提供 HTTPS，页面转发至两个 Next.js 生产构建，`/api/*` 直接转发 FastAPI。测试使用固定响应和临时自签证书，只在 Playwright 测试环境接受该证书。网关启动脚本负责清理测试容器和证书。

HTTPS 模式检查管理端 Secure Cookie、登录角色隔离和跨来源写请求限制。断线测试要求进度事件在任务仍运行时到达。主动中断后，浏览器带 `Last-Event-ID` 订阅同一执行，连接跨过 15 秒空闲阈值，最终只产生一笔扣费和一次成果。测试容器通过 `host.docker.internal` 访问宿主机的本地测试端口。

该配置是本地参考，不是线上部署配置。接入目标网关时，针对执行事件路由关闭响应缓冲、缓存和压缩，所有中间层的读取空闲超时均应长于 FastAPI 约 10 秒的心跳间隔，并保留 `Last-Event-ID`。两个站点分别同源转发 `/api/*`，启用 HTTPS，设置后端允许的完整站点 origin 和 Secure Cookie；请求体上限需容纳 24 MB 视频附件及 multipart 开销（文档和图片单文件仍限 8 MB）。发布前用目标域名复测流式进度、断线恢复、超时、扣费和管理员权限隔离。
