# Agent Scaffold Monorepo

- 仓库结构：`backend/`（Python + `uv` 后端服务）与 `frontend/`（`pnpm` 工作区，包含用户端与管理端）。各端详细规范见 `backend/AGENTS.md` 和 `frontend/AGENTS.md`。
- 在 `dev` 分支开发。按可独立验证的步骤提交，提交说明用 Conventional Commits 前缀和中文摘要，例如 `feat: 添加会话接口`。
- 每次完成代码改动后，务必检查本地后端（`9110`）及前端（`3100`、`3101`）服务是否正常响应，若因重载或异常卡死则直接重启并验证恢复，不要留给用户手动排查。
