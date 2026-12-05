# Zomeli 后端

- 使用 `uv sync --locked` 安装依赖，使用 `uv run` 执行服务、检查和测试。提交 `uv.lock`。
- 在 `dev` 分支开发。按可独立验证的步骤提交，提交说明用 Conventional Commits 前缀和中文摘要，例如 `feat: 添加会话接口`。
- 开发、测试和部署使用独立的 Zomeli 数据库与凭据。
- 涉及数据库迁移时主动执行 `uv run --env-file .env alembic upgrade head`（无 `.env` 则直接 `uv run alembic upgrade head`）；每次完成代码改动后，务必检查本地后端（`9110`）及前端（`3100`、`3101`）服务是否正常响应，若因重载或异常卡死则直接重启并验证恢复，不要留给用户手动排查。
