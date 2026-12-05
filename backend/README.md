# Zomeli 后端

FastAPI 服务提供用户和管理员 Cookie 会话、对话执行队列、SSE 事件、附件、成果版本及积分账本。后端是 Agent 和任务状态的唯一执行方。

写稿上下文把近期聊天与原始素材分别提取：保留开头和近期的用户原文与已发送的附件，不把 Agent 旧回复当作产品事实。明确更正按用户消息顺序处理。长资料和附件上下文有上限，重要变更应明确告知 Agent；切换不同产品建议新开对话。

## 本地开发

需要 Python 3.11+ 和 uv。本地可通过 `docker compose up -d` 启动 PostgreSQL 17 和 MinIO（S3 兼容对象存储）；未设置 `ZOMELI_DATABASE_URL` 时回退到仓库 `.data/zomeli.sqlite3`，未设置 `ZOMELI_S3_*` 时回退到数据库 BLOB 存储。`.env.example` 是配置清单；当前服务不会自动加载 `.env`，请在终端、IDE 或进程管理器中设置相应环境变量。

```sh
uv sync --locked
uv run alembic upgrade head
uv run uvicorn zomeli.main:app --reload --host 127.0.0.1 --port 9110
```

创建本地测试账号：

```sh
uv run python -m zomeli.cli user@example.com --role user --points 100
uv run python -m zomeli.cli admin@example.com --role admin
```

命令会交互式读取密码，不要把密码放进 shell 历史或提交到仓库。管理员账号与用户账号使用不同的登录路径和 Cookie scope。

## 数据库迁移

使用服务的同一个 `ZOMELI_DATABASE_URL` 执行迁移。新建库或发布新版本时，先由单个发布进程执行 `uv run alembic upgrade head`，再启动 API。`uv run alembic current` 查看数据库版本，`uv run alembic check` 检查模型与当前迁移是否一致。

如果本地已经用旧版 `create_all` 建好 Zomeli 表并有测试数据，先停止开发服务并备份数据库。在备份副本中确认原有表结构与 `0001` 一致后，执行 `uv run alembic stamp 0001`、`uv run alembic upgrade head` 和 `uv run alembic check`，验证数据可读后再对原开发库执行。同一数据库只需做一次基线登记。全新库直接执行 `upgrade head`。

## 套餐与积分

管理员可以配置套餐的名称、积分、有效天数和上架状态，并为指定用户开通。一个用户同时只有一个生效套餐，编辑或下架套餐不会修改已经发放的额度与到期时间。本版不接入支付、自动续费或自助购买。

历史账户余额继续作为长期积分。创作先预留套餐积分，再使用长期积分；成功扣除、失败释放。套餐到期后不能用于新的任务，在途任务仍按提交时的预留结算。后台可增减未预留的长期积分，操作人、原因和变动记录写入积分流水。

## 资料库

聊天每条最多 4 个附件：文档和图片每个不超过 8 MB，H.264 MP4 / VP8、VP9 WebM 视频每个不超过 24 MB、5 分钟。聊天消息保留当次附件，图片和视频使用已鉴权的缩略图；视频传给视觉模型的是首帧和时长，不是整段音视频。处理视频需要 FFmpeg 和 FFprobe。

资产库回溯既有笔记、生成图片和生成视频。素材库按用户隔离，保存生成笔记时固定所选版本。使用素材会建立对话附件快照，之后移除素材不会改变历史对话。

视频上传需要 `PATH` 上可用的 `ffmpeg` 和 `ffprobe`（macOS 可执行 `brew install ffmpeg`）。支持 H.264 MP4 和 VP8/VP9 WebM，最多 24 MB、5 分钟、4K。视频可播放和下载，不进入 Agent 上下文。部署时仅将素材上传路由的请求体上限提高到 25 MiB；生产环境建议使用 S3 兼容对象存储存放媒体文件。列表请求不读取视频文件内容。

## 检查

```sh
uv run pytest -q
uv run ruff check
```

## 配置与上线边界

- 生产环境使用专用 PostgreSQL 数据库和独立凭据，通过 `ZOMELI_DATABASE_URL` 配置，例如 `postgresql+psycopg://user:password@host:5432/zomeli`。不要复用旧产品数据库。
- 通过 `ZOMELI_S3_ENDPOINT`、`ZOMELI_S3_BUCKET`、`ZOMELI_S3_ACCESS_KEY`、`ZOMELI_S3_SECRET_KEY`、`ZOMELI_S3_REGION` 配置 S3 兼容对象存储（本地可使用 `docker-compose.yaml` 中的 MinIO，线上可使用 S3 / OSS / TOS）；未配置时媒体文件回退到数据库 BLOB 存储。
- `ZOMELI_MODEL_BASE_URL`、`ZOMELI_MODEL_API_KEY`、`ZOMELI_MODEL_NAME` 配置 OpenAI 兼容模型端点。密钥仅放在服务端密钥管理中。兼容端点支持 `reasoning_effort` 时，可选设 `ZOMELI_MODEL_REASONING_EFFORT`。端点支持 `json_schema` 响应格式时，可通过 `ZOMELI_MODEL_JSON_SCHEMA=true` 启用结构化输出。
- `ZOMELI_ALLOWED_ORIGINS` 使用逗号分隔的完整前端 origin；HTTPS 部署需设置 `ZOMELI_COOKIE_SECURE=true`。
- `ZOMELI_TURN_POINTS` 是每次执行的积分价格，界面文案从服务端价格读取。
- `ZOMELI_REDFOX_API_KEY` 启用小红书关键词研究。仅向数据源提交搜索关键词；无凭据、检索故障或没有可核对的笔记时，成果会说明限制，仍可从已有素材选角度写稿。样本摘录必须逐字存在于相应笔记的返回标题或摘要；创作角度是建议，摘录不是该角度或本产品事实的验证。
- `ZOMELI_IMAGE_API_KEY` 启用图片、封面生成和改图；`ZOMELI_IMAGE_BASE_URL` 与 `ZOMELI_IMAGE_MODEL_NAME` 可配置。若供应商只返回图片 URL，通过 `ZOMELI_IMAGE_DOWNLOAD_HOSTS` 允许已核实的 CDN 主机（逗号分隔，不使用通配符）。图片下载不携带 API 密钥、不跟随跳转；生成请求不会自动重试。
- `ZOMELI_VIDEO_API_KEY` 启用方舟 Seedance 视频生成；`ZOMELI_VIDEO_BASE_URL` 默认 `https://ark.cn-beijing.volces.com/api/v3`，`ZOMELI_VIDEO_MODEL_NAME` 默认 `doubao-seedance-2-0-fast-260128`，也可填账号已开通的对应推理接入点。`ZOMELI_VIDEO_DOWNLOAD_HOSTS` 仅用于额外的可信 HTTPS 下载域名。生成和下载使用独立认证，API Key 不随下载请求发送。
- 在对话中直接要求生成图片、海报或视频即可。视频支持纯文字或从一张附图／当前对话最近生成的一张图起步；默认竖屏（图生视频默认跟随首帧比例）、5 秒、720p，时长可在 4–15 秒内指定。结果最多 48 MB，需要 FFmpeg 和 FFprobe。创建视频任务后保存上游编号，后台轮询不阻塞其他对话；失败不扣 Zomeli 积分，供应商是否扣费由供应商决定，结果未确认时不重复提交。
- 修改本地 `.env` 后请用 `uv run --env-file .env ...` 启动或重启 API。升级已经运行的数据库前先备份，再执行 `uv run --env-file .env alembic upgrade head`；前端不需要新增密钥变量。

## 上线前验收

- 用目标写作模型跑完整对话：缺资料时只追问当前所缺信息，给三个不同方向，按第二个出稿，缩短标题但逐字保留正文，换方向时继续使用商品原始资料。核对选题、标题和正文都未把未经提供的功能、效果或体验写成事实；模型审核只是额外检查，不代替人工抽检。
- 使用 Zomeli 专属 RedFox 凭据验证真实研究来源、选中角度后写稿、刷新重开后的写稿依据。固定样本只能验证流程，不能验证搜索质量或来源与角度的相关性。
- 使用 Zomeli 专属图片服务凭据验证封面候选、只修改第二张、下载和旧版本恢复。单组候选可直接说「用第二张封面，只换背景」，多组时在成果区点选；核对真实改图没有改动主体、文字和构图。用部署环境的同源网关验证 SSE 的代理缓冲、超时和断线恢复，确认重连不重复扣积分。

用独立的验收账号从目标创作者域名跑研究和封面联调。需预先配置该环境的专用模型、笔记检索数据源与生图供应商凭据，并发放测试积分。写作阶段需要 5 次执行的积分，调研和封面各需要 2 次。命令交互式读取密码。用 `--stage writing`、`--stage research` 或 `--stage cover` 单独验收。包含封面阶段时，`--output-dir` 必须指向尚不存在的目录。使用私有测试证书时可通过 `--ca-file` 指定信任的证书。

```sh
uv run --locked python -m zomeli.acceptance https://staging.example.com \
  --email acceptance@example.com --output-dir .data/acceptance-run \
  --confirm-provider-calls
```

命令会提交真实测试内容、可能消耗供应商额度和账号积分，并在目标环境留下对话。写作阶段核对追问、三个选题、按序号出稿、重复请求、标题定点修改、版本恢复和换角度后保留资料。调研和封面阶段会中断并恢复事件流，核对运行中的进度、终态及一次扣费，并检查来源随稿保留、第二张封面更新及旧版恢复。它不会重新提交失败或超时的任务；需要先用输出的执行 ID 检查。自动检查不判断真实素材质量：仍需打开原笔记、审核稿件事实，并对比输出目录中的第二张封面前后图片。

### 后台 · AI 能力

先执行 `uv run --env-file .env alembic upgrade head`。模型配置按对话与写作、调研整理、图片与封面、视频生成分配模型 ID；未覆盖时沿用环境变量，调研默认跟随对话模型。只应填写对应供应商账号已开通的模型 ID，保存不代表已验证可用。连接地址及 Key 不入配置表，也不返回给网页。

模型测速手动发送固定短请求，展示完整响应耗时、成功/失败及最近 100 次记录；仅测试文本端点，不做隐式定时调用、不生成媒体、不扣用户积分。Agent Prompt 可保存草稿、应用或恢复内置；已开始的执行保留本次的配置快照。发布前请保留各步骤的 JSON 输出约定。

### 后台积分定价

管理员可维护模型输入区间（含上下界）、图片规格和视频参考输入场景。文本每百万 Token 积分 = 对应输入/输出美元成本 × USD/CNY × 文本倍率 × 每元积分；视频每百万输出 Token 积分 = 人民币成本 × 视频倍率 × 每元积分；图片按 SKU 直接设置积分/张。初始价格簿为空，没有自动发布供应商价格。保存草稿、发布、放弃均留下不可从后台修改的快照，旧修订不能覆盖新修订。

价格簿与执行结算独立：发布不会替换现行 `ZOMELI_TURN_POINTS` 扣费，也不会回算历史积分流水。上线先执行 `uv run alembic upgrade head`，无需新增环境变量。
