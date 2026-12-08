import asyncio
import io
import json
import logging
import os
import time
from collections import defaultdict
from contextlib import asynccontextmanager, suppress
from urllib.parse import urlsplit

from fastapi import BackgroundTasks, Depends, FastAPI, File, HTTPException, Request, Response, UploadFile
from fastapi.responses import JSONResponse, StreamingResponse
from PIL import Image
from pypdf import PdfReader
from sqlalchemy import case, desc, func, select, update

from .admin_ai import ai_router
from .ai_settings import active_settings, assignment
from .auth import LoginRateLimiter, principal
from .common import asset_file_response, file_suffix, safe_filename
from .contracts import (
    Edit,
    Id,
    PinConversation,
    RenameConversation,
    Restore,
    Retry,
    Turn,
)
from .db import (
    Artifact,
    Asset,
    Conversation,
    Execution,
    ExecutionApproval,
    ExecutionEvent,
    Message,
    Revision,
    database,
    now,
)
from .i18n import localize_event_data, request_locale, translate_error, translate_progress
from .images import CoverImages
from .library_materials import attach_material
from .library_thumbnails import make_thumbnail
from .library_video import VIDEO_MAX, video_metadata
from .model_probes import probe_scheduler_loop
from .modules import ModuleContext, ModuleRegistry
from .modules.builtins import LibraryModule, MediaModule
from .modules.hitl import HitlModule, approval_json
from .modules.interactive import InteractiveModule
from .modules.mcp import McpModule
from .modules.memory import MemoryModule
from .modules.rag import RagModule
from .modules.skills import SkillModule
from .modules.tool_discovery import ToolDiscoveryModule
from .pricing import pricing_router
from .product_info import ProductInfo, display_model
from .provider_catalog import effective_provider_specs
from .providers import Model
from .ratelimit import SlidingWindowRateLimiter
from .research import create_note_search_provider
from .routes import admin_router, auth_router
from .schema import require_current_schema
from .storage import store_blob
from .store import (
    ACTIVE,
    artifacts_json,
    enqueue,
    execution_json,
    get_artifact,
    get_conversation,
    get_execution,
    revision_json,
    settle,
    write_revision,
)
from .videos import SeedanceVideos
from .wakeup import WakeupHub
from .worker import Worker

logger = logging.getLogger(__name__)


def composer_inputs(db, conversation_id, messages):
    # A retried answer may not share an execution ID with the visible user message.
    # Read the selected execution, not the preceding message or the model's history.
    payload = Execution.payload
    rows = db.execute(select(
        Execution.id, payload["text"].as_string(), payload["attachment_ids"],
        case((payload["inferred_target"].as_boolean().is_(True), None), else_=payload["target"]),
        payload["quote_execution_id"].as_string(), payload[("quoted_answer", "artifact", "title")].as_string(),
        func.substr(payload[("quoted_answer", "text")].as_string(), 1, 180),
    ).where(Execution.conversation_id == conversation_id,
            Execution.id.in_({m.execution_id for m in messages}))).all()
    ids = {key for _, _, files, *_ in rows for key in files or []}
    files_by_id = {row.id: dict(row._mapping) for row in db.execute(select(Asset.id, Asset.name, Asset.mime).where(
        Asset.conversation_id == conversation_id, Asset.id.in_(ids), Asset.use == "attachment",
    ))} if ids else {}
    return {key: {
        "text": text, "attachments": [files_by_id[fid] for fid in files or [] if fid in files_by_id],
        "target": target, "quote": {"execution": quote_id, "preview": (title or preview or "")[:180]} if quote_id else None,
    } for key, text, files, target, quote_id, title, preview in rows}


def message_artifacts(db, conversation_id, messages, artifacts):
    execution_ids = {item.execution_id for item in messages if item.role == "assistant"}
    if not execution_ids or not artifacts:
        return {}
    unique_replies = select(Message.execution_id).where(
        Message.conversation_id == conversation_id, Message.execution_id.in_(execution_ids), Message.role == "assistant",
    ).group_by(Message.execution_id).having(func.count() == 1)
    events = db.scalars(select(ExecutionEvent).where(
        ExecutionEvent.execution_id.in_(unique_replies), ExecutionEvent.kind == "artifact",
    ).order_by(ExecutionEvent.id))
    current = {item.id: item for item in artifacts}
    linked = defaultdict(dict)
    for event in events:
        snapshot = event.data.get("artifact")
        if not isinstance(snapshot, dict) or not isinstance(snapshot.get("id"), str):
            continue
        artifact = current.get(snapshot["id"])
        version = snapshot.get("version")
        if (artifact and snapshot.get("kind") == artifact.kind and type(version) is int
                and 0 < version <= artifact.current_version and isinstance(snapshot.get("data"), dict)
                and {"origin", "created_at"} <= snapshot.keys()):
            linked[event.execution_id].setdefault((artifact.id, version), snapshot)
    return {key: list(items.values()) for key, items in linked.items()}


def attachment_content(name, data):
    suffix = file_suffix(name)
    try:
        if suffix in {"txt", "md", "csv"}:
            return "text/plain", data.decode("utf-8-sig")[:30000]
        if suffix == "pdf":
            reader = PdfReader(io.BytesIO(data))
            text = "\n".join((page.extract_text() or "")[:6000] for page in reader.pages[:30]).strip()
            if not text:
                raise HTTPException(422, "PDF 没有可读取的正文")
            return "application/pdf", text[:30000]
        if suffix in {"jpg", "jpeg", "png", "webp"}:
            with Image.open(io.BytesIO(data), formats=["JPEG", "PNG", "WEBP"]) as image:
                if image.width * image.height > 20_000_000 or getattr(image, "is_animated", False):
                    raise HTTPException(422, "图片像素过大或不支持动图")
                image.verify()
                return Image.MIME[image.format], ""
    except HTTPException:
        raise
    except Exception:  # noqa: BLE001 - Normalize parser-specific errors for untrusted uploads.
        raise HTTPException(422, "无法读取附件") from None
    raise HTTPException(415, "支持 TXT、Markdown、CSV、PDF、常见图片和 MP4 / WebM 视频")


def create_app(
    url=None,
    model=None,
    research=None,
    images=None,
    *,
    background=True,
    videos=None,
    enabled_modules=None,
    disabled_modules=None,
    extra_modules=None,
):
    engine, sessions = database(url)
    wakeup = WakeupHub()
    module_registry = ModuleRegistry(enabled_modules=enabled_modules, disabled_modules=disabled_modules)
    module_registry.register(MediaModule())
    module_registry.register(LibraryModule(attachment_content=attachment_content))
    module_registry.register(McpModule())
    module_registry.register(RagModule())
    module_registry.register(HitlModule())
    module_registry.register(SkillModule())
    module_registry.register(MemoryModule())
    module_registry.register(ToolDiscoveryModule())
    module_registry.register(InteractiveModule())
    for custom_mod in extra_modules or ():
        module_registry.register(custom_mod)

    worker = Worker(
        sessions,
        model or Model(),
        research if research is not None else create_note_search_provider(),
        images if images is not None else CoverImages.from_env(),
        videos if videos is not None else SeedanceVideos.from_env(),
        wakeup=wakeup,
        modules=module_registry,
    )
    login_limiter = LoginRateLimiter(max_attempts=int(os.getenv("ZOMELI_LOGIN_RATE_LIMIT", "30")))
    submit_limiter = SlidingWindowRateLimiter(
        max_attempts=int(os.getenv("ZOMELI_SUBMIT_RATE_LIMIT", "60")),
        window_seconds=60,
        message="提交任务过于频繁，请稍后再试",
    )
    upload_limiter = SlidingWindowRateLimiter(
        max_attempts=int(os.getenv("ZOMELI_UPLOAD_RATE_LIMIT", "60")),
        window_seconds=60,
        message="上传附件过于频繁，请稍后再试",
    )
    default_text = getattr(worker.model, "configured_name", None)
    default_image = getattr(worker.images, "model", None)

    def product(db):
        values = active_settings(db)
        specs = effective_provider_specs(db, worker)
        text_connected = default_text or specs["text"]["ready"]
        image_connected = worker.images or specs["image"]["ready"]
        return ProductInfo(
            text_model=display_model(assignment(values, "chat", default_text)) if text_connected else None,
            cover_model=display_model(assignment(values, "image", default_image)) if image_connected else None,
        )

    secure = os.getenv("ZOMELI_COOKIE_SECURE", "false").lower() == "true"
    allowed_origins = frozenset(
        value.rstrip("/") for value in os.getenv("ZOMELI_ALLOWED_ORIGINS", "").split(",") if value.strip()
    )
    if not secure and any(origin.startswith("https://") for origin in allowed_origins):
        logger.warning("ZOMELI_COOKIE_SECURE is false while HTTPS origins are configured")
    price = int(os.getenv("ZOMELI_TURN_POINTS", "1"))
    if price < 0:
        raise ValueError("ZOMELI_TURN_POINTS cannot be negative")

    @asynccontextmanager
    async def lifespan(_app):
        task = None
        probe_task = None
        try:
            require_current_schema(engine)
            await module_registry.startup(module_ctx)
            task = asyncio.create_task(worker.loop()) if background else None
            probe_task = asyncio.create_task(probe_scheduler_loop(worker)) if background else None
            yield
        finally:
            for bg in (task, probe_task):
                if bg:
                    bg.cancel()
                    with suppress(asyncio.CancelledError):
                        await bg
            await module_registry.shutdown(module_ctx)
            for provider in (worker.model, worker.images, worker.videos):
                closer = getattr(provider, "aclose", None)
                if callable(closer):
                    with suppress(Exception):
                        await closer()
            engine.dispose()

    app = FastAPI(title=f"{os.getenv('APP_NAME', 'Agent Studio')} API", lifespan=lifespan)
    app.state.worker = worker
    app.state.sessions = sessions
    app.state.modules = module_registry

    @app.exception_handler(HTTPException)
    async def localized_http_exception(request: Request, exc: HTTPException):
        detail = translate_error(exc.detail, request_locale(request)) if isinstance(exc.detail, str) else exc.detail
        return JSONResponse(status_code=exc.status_code, content={"detail": detail}, headers=exc.headers)

    @app.middleware("http")
    async def browser_origin(request, call_next):
        origin = request.headers.get("origin")
        if (
            origin
            and request.method not in {"GET", "HEAD", "OPTIONS"}
            and origin not in allowed_origins
            and (allowed_origins or urlsplit(origin).netloc != request.headers.get("host"))
        ):
            return Response(status_code=403)
        return await call_next(request)

    def connection():
        with sessions() as db:
            yield db

    scoped_db = Depends(connection)
    module_ctx = ModuleContext(
        app=app,
        scoped_db=scoped_db,
        sessions=sessions,
        worker=worker,
        extra={"attachment_content": attachment_content},
    )
    app.include_router(auth_router(scoped_db, secure=secure, price=price, product=product, login_limiter=login_limiter))
    app.include_router(ai_router(worker, scoped_db))
    app.include_router(pricing_router(scoped_db))
    # Mount pluggable module routes before admin_router so explicit /api/admin/<module> routes
    # are never shadowed by admin_router's catch-all GET /api/admin/{collection}.
    module_registry.mount_routes(module_ctx)
    app.include_router(admin_router(scoped_db, worker=worker))

    @app.get("/api/capabilities")
    def capabilities(response: Response):
        response.headers["Cache-Control"] = "private, no-store"
        return module_registry.capabilities(module_ctx)
    uploaded_file = File()

    @app.get("/api/conversations")
    def conversations(request: Request, db=scoped_db):
        user = principal(db, request)
        rows = db.scalars(
            select(Conversation)
            .where(Conversation.user_id == user.id, Conversation.deleted_at.is_(None),
                   select(Message.id).where(Message.conversation_id == Conversation.id, Message.role == "user").exists())
            .order_by(Conversation.pinned.desc(), Conversation.updated_at.desc(), Conversation.id.desc())
            .limit(100)
        )
        return [{"id": row.id, "title": row.title, "pinned": row.pinned} for row in rows]

    @app.post("/api/conversations", status_code=201)
    def new_conversation(request: Request, db=scoped_db):
        user = principal(db, request)
        default_title = "New Chat" if request_locale(request) == "en" else "新对话"
        row = Conversation(user_id=user.id, title=default_title)
        db.add(row)
        db.commit()
        return {"id": row.id, "title": row.title}

    @app.patch("/api/conversations/{key}")
    def edit_conversation(key: Id, change: RenameConversation | PinConversation, request: Request, db=scoped_db):
        row = get_conversation(db, key, principal(db, request).id)
        if isinstance(change, RenameConversation):
            row.title = change.title
        else:
            row.pinned = change.pinned
        db.commit()
        return {"id": row.id, "title": row.title, "pinned": row.pinned}

    @app.delete("/api/conversations/{key}", status_code=204)
    def delete_conversation(key: Id, request: Request, db=scoped_db):
        user = principal(db, request)
        removed = db.execute(update(Conversation).where(
            Conversation.id == key, Conversation.user_id == user.id,
            Conversation.deleted_at.is_(None), Conversation.active_execution.is_(None),
        ).values(deleted_at=now())).rowcount
        if not removed:
            get_conversation(db, key, user.id)
            raise HTTPException(409, "请先停止生成，再删除对话")
        db.commit()
        return Response(status_code=204)

    @app.get("/api/conversations/{key}")
    def conversation(key: Id, request: Request, db=scoped_db):
        row = get_conversation(db, key, principal(db, request).id)
        message_rows = list(
            db.scalars(select(Message).where(Message.conversation_id == key).order_by(Message.id.desc()).limit(200))
        )
        artifacts = list(db.scalars(select(Artifact).where(Artifact.conversation_id == key).order_by(Artifact.created_at)))
        linked = message_artifacts(db, key, message_rows, artifacts)
        inputs = composer_inputs(db, key, message_rows)
        execution = db.scalar(
            select(Execution).where(Execution.conversation_id == key).order_by(Execution.created_at.desc()).limit(1)
        )
        exec_ids = {item.execution_id for item in message_rows if item.role == "assistant" and item.execution_id}
        if execution:
            exec_ids.add(execution.id)
        resolved_inputs_by_exec: dict[str, list[dict]] = {}
        todos_by_exec: dict[str, dict] = {}
        cards_by_exec: dict[str, list[dict]] = {}
        steps_by_exec: dict[str, list[dict]] = {}
        followups_by_exec: dict[str, list[dict]] = {}
        citations_by_exec: dict[str, list[dict]] = {}
        if exec_ids:
            approvals = db.scalars(
                select(ExecutionApproval)
                .where(
                    ExecutionApproval.execution_id.in_(exec_ids),
                    ExecutionApproval.tool_name == "ask_user_input",
                    ExecutionApproval.status.in_(("approved", "rejected")),
                )
                .order_by(ExecutionApproval.created_at, ExecutionApproval.id)
            )
            for ap in approvals:
                args = ap.approved_arguments if isinstance(ap.approved_arguments, dict) else (ap.arguments or {})
                resolved_inputs_by_exec.setdefault(ap.execution_id, []).append({
                    "id": ap.id,
                    "question": str(args.get("question") or ""),
                    "selected": [str(x) for x in (args.get("selected") or [])],
                    "custom_text": str(args.get("custom_text") or ""),
                    "status": ap.status,
                })
            events = db.scalars(
                select(ExecutionEvent)
                .where(
                    ExecutionEvent.execution_id.in_(exec_ids),
                    ExecutionEvent.kind.in_(("todo_list", "interactive_ui", "progress", "approval_required", "approval_resolved", "followups", "citations")),
                )
                .order_by(ExecutionEvent.id)
            )
            req_locale = request_locale(request)
            for ev in events:
                data = ev.data if isinstance(ev.data, dict) else {}
                if ev.kind == "todo_list" and isinstance(data.get("title"), str) and isinstance(data.get("items"), list):
                    todos_by_exec[ev.execution_id] = {"title": data["title"], "items": data["items"]}
                elif ev.kind == "interactive_ui" and isinstance(data.get("title"), str) and isinstance(data.get("html"), str):
                    cards_by_exec.setdefault(ev.execution_id, []).append({
                        "id": ev.id,
                        "title": data["title"],
                        "html": data["html"],
                    })
                elif ev.kind == "followups" and isinstance(data.get("items"), list):
                    followups_by_exec[ev.execution_id] = [
                        {"label": str(it["label"]), "prompt": str(it["prompt"])}
                        for it in data["items"]
                        if isinstance(it, dict) and it.get("label") and it.get("prompt")
                    ]
                elif ev.kind == "citations" and isinstance(data.get("items"), list):
                    existing = citations_by_exec.setdefault(ev.execution_id, [])
                    seen_ids = {c["id"] for c in existing}
                    for it in data["items"]:
                        if isinstance(it, dict) and it.get("id") and str(it["id"]) not in seen_ids:
                            seen_ids.add(str(it["id"]))
                            existing.append({
                                "id": str(it["id"]),
                                "title": translate_progress(str(it.get("title") or ""), req_locale),
                                "excerpt": str(it.get("excerpt") or ""),
                                "source": translate_progress(str(it.get("source") or ""), req_locale),
                                **({"url": str(it["url"])} if it.get("url") else {}),
                            })
                label = data.get("label")
                if isinstance(label, str) and label.strip():
                    step_item: dict = {"id": ev.id, "label": translate_progress(label.strip(), req_locale)}
                    if isinstance(data.get("category"), str):
                        step_item["category"] = data["category"]
                    elif ev.kind in {"todo_list", "interactive_ui", "approval_required", "approval_resolved"}:
                        step_item["category"] = "interactive"
                    elif isinstance(data.get("media_kind"), str):
                        step_item["category"] = "media"
                    if isinstance(data.get("tool_name"), str):
                        step_item["tool_name"] = data["tool_name"]
                    if isinstance(data.get("elapsed_ms"), int):
                        step_item["elapsed_ms"] = data["elapsed_ms"]
                    steps_by_exec.setdefault(ev.execution_id, []).append(step_item)
        execution_payload = execution_json(execution) if execution else None
        if execution and execution_payload is not None:
            if isinstance(execution_payload.get("error"), str):
                execution_payload["error"] = translate_error(execution_payload["error"], request_locale(request))
            if execution.status == "waiting_approval":
                pending_approval = db.scalar(
                    select(ExecutionApproval)
                    .where(ExecutionApproval.execution_id == execution.id, ExecutionApproval.status == "pending")
                    .order_by(ExecutionApproval.created_at.desc(), ExecutionApproval.id.desc())
                    .limit(1)
                )
                execution_payload["pending_approval"] = approval_json(pending_approval) if pending_approval else None
            if resolved_inputs_by_exec.get(execution.id):
                execution_payload["resolved_inputs"] = resolved_inputs_by_exec[execution.id]
        return {
            "id": key,
            "title": row.title, "pinned": row.pinned,
            "execution": execution_payload,
            "messages": [
                {
                    "id": item.id, "execution_id": item.execution_id, "role": item.role, "content": item.content,
                    **({"input": inputs[item.execution_id]} if item.role == "assistant" else {"attachments": inputs[item.execution_id]["attachments"]}),
                    **({"quote_preview": inputs[item.execution_id]["quote"]["preview"]}
                       if item.role == "user" and inputs[item.execution_id]["quote"] else {}),
                    "artifacts": linked.get(item.execution_id, []) if item.role == "assistant" else [],
                    **(
                        {
                            **({"resolved_inputs": resolved_inputs_by_exec[item.execution_id]} if resolved_inputs_by_exec.get(item.execution_id) else {}),
                            **({"todo_list": todos_by_exec[item.execution_id]} if todos_by_exec.get(item.execution_id) else {}),
                            **({"interactive_cards": cards_by_exec[item.execution_id]} if cards_by_exec.get(item.execution_id) else {}),
                            **({"process_steps": steps_by_exec[item.execution_id]} if steps_by_exec.get(item.execution_id) else {}),
                            **({"followups": followups_by_exec[item.execution_id]} if followups_by_exec.get(item.execution_id) else {}),
                            **({"citations": citations_by_exec[item.execution_id]} if citations_by_exec.get(item.execution_id) else {}),
                        }
                        if item.role == "assistant"
                        else {}
                    ),
                }
                for item in reversed(message_rows)
            ],
            "artifacts": artifacts_json(db, artifacts),
        }

    @app.post("/api/conversations/{key}/attachments", status_code=201)
    def upload(key: Id, request: Request, file: UploadFile = uploaded_file, db=scoped_db):
        user = principal(db, request)
        upload_limiter.check(user.id)
        get_conversation(db, key, user.id)
        name = safe_filename(file.filename, "附件", 180)
        suffix = file_suffix(name)
        video = suffix in {"mp4", "webm"}
        limit = VIDEO_MAX if video else 8_000_000
        data = file.file.read(limit + 1)
        if not data or len(data) > limit:
            raise HTTPException(413, f"附件大小须在 {limit // 1_000_000} MB 以内")
        poster = duration = None
        if video:
            mime, duration, poster = video_metadata(data, suffix)
            text = ""
        else:
            mime, text = attachment_content(name, data)
            if mime.startswith("image/"):
                poster = make_thumbnail(data)
        stored_data, data_key = store_blob(data, content_type=mime, prefix="assets")
        stored_poster, poster_key = store_blob(poster, content_type="image/jpeg" if video else "image/webp", prefix="posters")
        asset = Asset(
            conversation_id=key, name=name, mime=mime, text=text,
            data=stored_data, data_key=data_key, poster=stored_poster, poster_key=poster_key, duration=duration,
        )
        db.add(asset)
        db.commit()
        return {"id": asset.id, "name": name, "mime": mime}

    @app.get("/api/assets/{key}")
    def asset(key: Id, request: Request, download: bool = False, thumbnail: bool = False, db=scoped_db):
        user = principal(db, request)
        asset_query = select(Asset.id, Asset.name, Asset.mime).join(
            Conversation, Conversation.id == Asset.conversation_id,
        ).where(Asset.id == key, Conversation.user_id == user.id,
                Conversation.deleted_at.is_(None) | (Asset.use == "generated"))
        item = db.execute(asset_query).one_or_none()
        if not item:
            raise HTTPException(404)
        return asset_file_response(
            db, asset_query, Asset.data, Asset.poster,
            key=key, item=item, download=download, thumbnail=thumbnail,
            range_header=request.headers.get("range"),
            if_none_match=request.headers.get("if-none-match"),
            etag_prefix="asset",
            data_key_column=Asset.data_key,
            poster_key_column=Asset.poster_key,
        )

    @app.post("/api/conversations/{key}/materials/{material_id}", status_code=201)
    def use_material(key: Id, material_id: Id, request: Request, db=scoped_db):
        user = principal(db, request)
        get_conversation(db, key, user.id)
        return attach_material(db, user.id, key, material_id)

    @app.post("/api/conversations/{key}/executions", status_code=202)
    def submit(key: Id, turn: Turn, request: Request, db=scoped_db):
        user = principal(db, request)
        submit_limiter.check(user.id)
        row = get_conversation(db, key, user.id)
        execution = enqueue(db, row, user, turn, price, local_reply=product(db).reply(turn), locale=request_locale(request))
        if execution.status in ACTIVE:
            wakeup.notify_worker()
        return execution_json(execution)

    @app.post("/api/executions/{key}/stop")
    def stop_execution(key: Id, request: Request, background_tasks: BackgroundTasks, db=scoped_db):
        row = get_execution(db, key, principal(db, request).id)
        # Only the winner of the terminal transition may release the reservation.
        stopped = settle(db, row, "cancelled") if row.status in ACTIVE else False
        db.commit()
        db.refresh(row)
        if stopped:
            worker.cancel_local(key)
            if row.video_task_id and worker.videos:
                background_tasks.add_task(worker.videos.cancel_if_queued, row.video_task_id)
        return execution_json(row)

    @app.post("/api/executions/{key}/retry", status_code=202)
    def retry(key: Id, body: Retry, request: Request, db=scoped_db):
        user = principal(db, request)
        submit_limiter.check(user.id)
        original = get_execution(db, key, user.id)
        if original.status not in {"failed", "interrupted", "cancelled"}:
            raise HTTPException(409, "当前执行不能重试")
        if original.video_started_at is not None:
            raise HTTPException(409, "已有视频请求已提交或状态未确认，不能重复提交")
        turn = Turn(**original.payload, request_id=body.request_id)
        execution = enqueue(
            db, get_conversation(db, original.conversation_id, user.id), user, turn, price, key,
            regenerate=original.payload.get("regenerate"), inferred_target=original.payload.get("inferred_target"),
            locale=request_locale(request),
        )
        if execution.status in ACTIVE:
            wakeup.notify_worker()
        return execution_json(execution)

    @app.post("/api/executions/{key}/regenerate", status_code=202)
    def regenerate_answer(key: Id, body: Retry, request: Request, append: bool = False, db=scoped_db):
        user = principal(db, request)
        submit_limiter.check(user.id)
        original = get_execution(db, key, user.id)
        if original.status != "succeeded":
            raise HTTPException(409, "只能重新生成已完成的回答")
        turn = Turn(**original.payload, request_id=body.request_id)
        replay = {"source" if append else "replace": key,
                  "before": original.payload.get("regenerate", {}).get("before", original.created_at.isoformat())}
        execution = enqueue(
            db, get_conversation(db, original.conversation_id, user.id), user,
            turn, price, key, local_reply=product(db).reply(turn), regenerate=replay,
            inferred_target=original.payload.get("inferred_target"),
            locale=request_locale(request),
        )
        if execution.status in ACTIVE:
            wakeup.notify_worker()
        return execution_json(execution)

    @app.get("/api/executions/{key}/events")
    async def stream(key: Id, request: Request, after: int = 0):
        def _authorize_stream():
            with sessions() as db:
                user_id = principal(db, request).id
                get_execution(db, key, user_id)

        await asyncio.to_thread(_authorize_stream)
        try:
            cursor = max(0, after, int(request.headers.get("last-event-id", "0")))
        except ValueError:
            raise HTTPException(400, "无效的事件位置") from None

        def _poll_events(since: int):
            with sessions() as db:
                row = db.get(Execution, key)
                if row is None:
                    return True, []
                terminal = row.status not in ACTIVE
                updates = list(
                    db.scalars(
                        select(ExecutionEvent)
                        .where(ExecutionEvent.execution_id == key, ExecutionEvent.id > since)
                        .order_by(ExecutionEvent.id)
                        .limit(200)
                    )
                )
                return terminal, updates

        stream_locale = request_locale(request)

        async def events():
            nonlocal cursor
            yield ": connected\n\n"
            last_heartbeat = time.monotonic()
            async with wakeup.subscribe(key) as notify, wakeup.subscribe_stream(key) as stream_q:
                while not await request.is_disconnected():
                    notify.clear()
                    drained = False
                    while not stream_q.empty():
                        try:
                            skind, sdata = stream_q.get_nowait()
                        except asyncio.QueueEmpty:
                            break
                        drained = True
                        yield f"event: {skind}\ndata: {json.dumps(sdata, ensure_ascii=False)}\n\n"
                    terminal, updates = await asyncio.to_thread(_poll_events, cursor)
                    for item in updates:
                        cursor = item.id
                        payload_data = localize_event_data(item.kind, item.data, stream_locale)
                        yield f"id: {cursor}\nevent: {item.kind}\ndata: {json.dumps(payload_data, ensure_ascii=False)}\n\n"
                    if terminal and len(updates) < 200:
                        while not stream_q.empty():
                            try:
                                skind, sdata = stream_q.get_nowait()
                            except asyncio.QueueEmpty:
                                break
                            yield f"event: {skind}\ndata: {json.dumps(sdata, ensure_ascii=False)}\n\n"
                        return
                    now_ts = time.monotonic()
                    if now_ts - last_heartbeat >= 10.0:
                        yield ": heartbeat\n\n"
                        last_heartbeat = now_ts
                    if not updates and not drained:
                        with suppress(TimeoutError):
                            await asyncio.wait_for(notify.wait(), timeout=2.0)

        return StreamingResponse(
            events(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no"},
        )

    @app.get("/api/artifacts/{key}/versions")
    def versions(key: Id, request: Request, db=scoped_db):
        get_artifact(db, key, principal(db, request).id)
        rows = db.scalars(select(Revision).where(Revision.artifact_id == key).order_by(desc(Revision.version)))
        return [revision_json(row) for row in rows]

    @app.patch("/api/artifacts/{key}")
    def edit(key: Id, body: Edit, request: Request, db=scoped_db):
        artifact = get_artifact(db, key, principal(db, request).id)
        if artifact.kind != "draft":
            raise HTTPException(422, "该成果不能直接编辑")
        base_revision = db.get(Revision, (artifact.id, body.version))
        if base_revision is None:
            raise HTTPException(409, "成果已更新，请刷新后再试")
        revised_content = {**base_revision.data, "title": body.title, "body": body.body}
        data = write_revision(db, artifact, body.version, revised_content, "user")
        db.commit()
        return data

    @app.post("/api/artifacts/{key}/restore")
    def restore(key: Id, body: Restore, request: Request, db=scoped_db):
        artifact = get_artifact(db, key, principal(db, request).id)
        revision = db.get(Revision, (artifact.id, body.restore_version))
        if not revision:
            raise HTTPException(404, "找不到该版本")
        data = write_revision(db, artifact, body.version, revision.data, "restore")
        db.commit()
        return data

    return app


app = create_app()
