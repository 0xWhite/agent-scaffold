import asyncio
import json
import logging
import os
import time
from contextlib import suppress
from datetime import timedelta

from fastapi import HTTPException
from PIL import Image
from sqlalchemy import or_, select, update
from sqlalchemy.exc import SQLAlchemyError

from .agent_tools import (
    TOOL_CALLING_ADDENDUM,
    ToolCallItem,
    ToolExecutionContext,
    build_zomeli_registry,
)
from .ai_settings import active_settings, bind
from .auth import purge_expired_logins
from .common import build_media_filename, derive_media_title
from .db import Artifact, Asset, Execution, ExecutionApproval, ExecutionEvent, Revision, now
from .editing import cover_ordinals, only_background, visible_length, wants_shorter_title
from .i18n import language_instruction, translate_progress
from .images import verified_image
from .library_thumbnails import make_thumbnail
from .library_video import video_metadata
from .modules import ExecutionCompletedContext, ToolBuildContext
from .modules.hitl import approval_json
from .observability import ExecutionTracer, bind_tracer
from .provider_catalog import runtime_providers
from .providers import Decision, IdeaReply, Model, ProviderError, ResearchSynthesis
from .research import verified_quotes
from .storage import load_blob, store_blob
from .store import append_event, new_artifact, save_answer, settle, write_revision
from .videos import VideoPollUnavailable, VideoRejected
from .wakeup import WakeupHub
from .worker_context import before_original, build_context, context_revision, creative_messages

logger = logging.getLogger(__name__)
LEASE = timedelta(seconds=45)
HEARTBEAT_SECONDS = 10
VIDEO_POLL_SECONDS = 5
VIDEO_TIMEOUT = timedelta(minutes=20)


class _ApprovalPaused:
    """Sentinel returned when an execution pauses for human-in-the-loop approval."""


def save_edit(db, row, selected, version, data):
    # A replay may edit an old revision; never roll back a later user edit.
    if row.payload.get("regenerate"):
        return new_artifact(db, row.conversation_id, selected.kind, data)
    return write_revision(db, selected, version, data, "agent")


class Worker:
    def __init__(
        self,
        sessions,
        model,
        research=None,
        images=None,
        videos=None,
        wakeup=None,
        concurrency=None,
        modules=None,
    ):
        self.sessions = sessions
        self.model = model
        self.research = research
        self.images = images
        self.videos = videos
        self.wakeup = wakeup or WakeupHub()
        self.concurrency = max(1, concurrency or int(os.getenv("ZOMELI_WORKER_CONCURRENCY", "4")))
        self.modules = modules
        self._tasks = {}
        self._exec_locales = {}
        self._last_purge = 0.0

    def cancel_local(self, key):
        # The sync API route runs on a different thread from the worker loop.
        task = self._tasks.get(key)
        if task is not None:
            task.get_loop().call_soon_threadsafe(task.cancel)
        self.wakeup.notify_execution(key)

    def progress(self, key, label, **meta):
        localized_label = translate_progress(label, self._exec_locales.get(key, "zh"))
        with self.sessions.begin() as db:
            if self.renew(db, key):
                extra = {k: v for k, v in meta.items() if v is not None}
                append_event(db, key, "progress", label=localized_label, **extra)
            else:
                raise asyncio.CancelledError
        self.wakeup.notify_execution(key)

    def claim(self):
        notified = []
        claimed_key = None
        with self.sessions.begin() as db:
            cutoff = now() - LEASE
            stale = db.scalars(
                select(Execution)
                .where(Execution.status == "running", Execution.updated_at < cutoff)
                .order_by(Execution.updated_at)
                .limit(50)
            ).all()
            for row in stale:
                if row.video_task_id:
                    db.execute(update(Execution).where(
                        Execution.id == row.id, Execution.status == "running", Execution.updated_at < cutoff,
                    ).values(status="queued", video_poll_at=now(), updated_at=now()))
                else:
                    text = "视频提交结果未确认，为避免重复扣费未重发" if row.video_started_at else "任务已中断，可以重试"
                    if settle(db, row, "interrupted", text, stale_before=cutoff):
                        notified.append(row.id)
            claim_stmt = (
                select(Execution.id)
                .where(
                    Execution.status == "queued",
                    or_(Execution.video_poll_at.is_(None), Execution.video_poll_at <= now()),
                )
                .order_by(Execution.created_at, Execution.id)
                .limit(1)
            )
            if db.bind and db.bind.dialect.name != "sqlite":
                claim_stmt = claim_stmt.with_for_update(skip_locked=True)
            key = db.scalar(claim_stmt)
            if key:
                taken = db.execute(
                    update(Execution)
                    .where(Execution.id == key, Execution.status == "queued")
                    .values(status="running", updated_at=now())
                ).rowcount
                if taken:
                    claimed_row = db.get(Execution, key)
                    if claimed_row and not claimed_row.video_task_id:
                        claimed_locale = "en" if isinstance(claimed_row.payload, dict) and claimed_row.payload.get("locale") == "en" else "zh"
                        append_event(db, key, "status", status="running", label=translate_progress("正在思考…", claimed_locale))
                        notified.append(key)
                    claimed_key = key
        for item_id in notified:
            self.wakeup.notify_execution(item_id)
        return claimed_key

    @staticmethod
    def renew(db, key):
        current_time = now()
        return (
            db.execute(
                update(Execution)
                .where(
                    Execution.id == key,
                    Execution.status == "running",
                    Execution.updated_at >= current_time - LEASE,
                )
                .values(updated_at=current_time)
            ).rowcount
            > 0
        )

    def _renew_tx(self, key):
        with self.sessions.begin() as db:
            return self.renew(db, key)

    async def keep_alive(self, key, execution):
        while not execution.done():
            await asyncio.sleep(HEARTBEAT_SECONDS)
            try:
                current = await asyncio.to_thread(self._renew_tx, key)
                if not current:
                    execution.cancel()
                    return
            except SQLAlchemyError:
                logger.warning("Execution heartbeat failed (%s)", key)

    creative_messages = staticmethod(creative_messages)

    def context(self, key):
        with self.sessions() as db:
            row = db.get(Execution, key)
            if row is None or row.status != "running" or row.updated_at < now() - LEASE:
                return None, None
            return row, build_context(db, row)

    def _load_execution(self, key):
        with self.sessions() as db:
            return db.get(Execution, key)

    def _load_settings(self):
        with self.sessions() as db:
            settings = active_settings(db)
            return settings, *runtime_providers(db, self, settings)

    def _cancel_execution(self, key):
        notified = False
        with self.sessions.begin() as db:
            row = db.get(Execution, key)
            if row and row.status == "running":
                if row.video_task_id:
                    if self.renew(db, key):
                        row.status = "queued"
                        row.video_poll_at = now()
                else:
                    text = "视频提交结果未确认，为避免重复扣费未重发" if row.video_started_at else "服务已停止，可以重试"
                    notified = settle(db, row, "interrupted", text)
        if notified:
            self.wakeup.notify_execution(key)

    async def process(self, key):
        tracer = ExecutionTracer(
            self.sessions,
            key,
            stream_emitter=lambda channel, text: self.wakeup.publish_stream(
                key,
                "reasoning_delta" if channel == "reasoning" else "delta",
                {"text": text},
            ),
        )
        with bind_tracer(tracer):
            try:
                await self._process_with_tracer(key, tracer)
            finally:
                self._exec_locales.pop(key, None)

    def _pause_for_approval(
        self,
        key: str,
        user_id: str,
        *,
        tool_call: ToolCallItem,
        tool_def,
        parsed_args,
        checkpoint: dict,
    ) -> dict:
        args_dict = parsed_args.model_dump() if hasattr(parsed_args, "model_dump") else (parsed_args if isinstance(parsed_args, dict) else {})
        with self.sessions.begin() as db:
            at = now()
            exec_row = db.get(Execution, key)
            if tool_def.metadata.get("interactive_kind") == "media_confirm" and exec_row is not None:
                args_dict = {**args_dict, "_estimated_points": int(exec_row.price or 0)}
            approval = ExecutionApproval(
                execution_id=key,
                user_id=user_id,
                tool_call_id=tool_call.id,
                tool_name=tool_call.name,
                tool_source=tool_def.source,
                description=tool_def.description[:300],
                arguments=args_dict,
                status="pending",
                checkpoint=checkpoint,
                created_at=at,
            )
            db.add(approval)
            db.flush()
            payload = approval_json(approval)
            db.execute(
                update(Execution)
                .where(Execution.id == key, Execution.status == "running")
                .values(status="waiting_approval", updated_at=at)
            )
            exec_locale = "en" if exec_row and isinstance(exec_row.payload, dict) and exec_row.payload.get("locale") == "en" else "zh"
            if tool_call.name == "ask_user_input":
                pause_label = f"等待你的选择：{str(args_dict.get('question') or '')[:40]}"
            elif tool_call.name == "generate_video":
                pause_label = "请确认视频生成参数"
            elif tool_call.name == "generate_covers":
                pause_label = "请确认套图分镜与张数"
            elif tool_call.name == "generate_image":
                pause_label = "请确认批量生图参数"
            else:
                pause_label = f"等待人工确认：{tool_call.name}"
            append_event(
                db,
                key,
                "approval_required",
                approval=payload,
                label=translate_progress(pause_label, exec_locale),
            )
        self.wakeup.notify_execution(key)
        return payload

    def _pop_resolved_approval(self, key: str) -> dict | None:
        with self.sessions.begin() as db:
            row = db.scalar(
                select(ExecutionApproval)
                .where(
                    ExecutionApproval.execution_id == key,
                    ExecutionApproval.status.in_(("approved", "rejected")),
                    ExecutionApproval.checkpoint.is_not(None),
                )
                .order_by(ExecutionApproval.resolved_at.desc(), ExecutionApproval.id.desc())
                .limit(1)
            )
            if row is None:
                return None
            snap = {
                "id": row.id,
                "status": row.status,
                "tool_call_id": row.tool_call_id,
                "tool_name": row.tool_name,
                "approved_arguments": row.approved_arguments if row.approved_arguments is not None else row.arguments,
                "note": row.note,
                "checkpoint": row.checkpoint,
            }
            row.checkpoint = None
            return snap

    async def _run_with_tools(self, key, row, context, settings, text_model: Model, tracer: ExecutionTracer):
        """Native OpenAI tool-calling loop with dynamic module tool dispatch and HITL pause/resume."""
        chat_model = bind(settings, "chat", text_model)
        if (
            not isinstance(chat_model, Model)
            or not chat_model.url
            or not chat_model.key
            or not chat_model.url.startswith(("http://", "https://"))
        ):
            return None
        include_media = self.modules.is_enabled("media") if self.modules is not None else True
        hitl_enabled = self.modules.is_enabled("hitl") if self.modules is not None else False
        registry = build_zomeli_registry(include_media=include_media)
        tool_policy = str((row.payload or {}).get("tool_policy") or "auto")
        prompt_sections: list[str] = []
        if self.modules is not None:
            build_ctx = ToolBuildContext(
                execution_id=key,
                user_id=row.user_id,
                conversation_id=row.conversation_id,
                sessions=self.sessions,
                worker=self,
                settings=settings,
                payload=dict(row.payload or {}),
                user_text=str(context.get("text") or ""),
            )
            await self.modules.populate_tools(registry, build_ctx)
            if self.modules.is_enabled("tool_discovery"):
                discovery_mod = self.modules.get("tool_discovery")
                if discovery_mod is not None and hasattr(discovery_mod, "prepare_registry"):
                    discovery_prompt = discovery_mod.prepare_registry(registry, policy=tool_policy)
                    if discovery_prompt:
                        prompt_sections.append(discovery_prompt)
            prompt_sections.extend(await self.modules.collect_prompt_context(build_ctx))
        include_all_deferred = tool_policy == "all"
        if not registry.openai_tools(include_deferred=include_all_deferred):
            return None
        system_prompt = chat_model.prompt("chat")
        if not settings.get("prompt.chat"):
            system_prompt += TOOL_CALLING_ADDENDUM
        lang_hint = language_instruction(self._exec_locales.get(key, "zh"))
        if lang_hint:
            system_prompt += lang_hint
        if prompt_sections:
            system_prompt = f"{system_prompt}\n\n" + "\n\n".join(prompt_sections)
        images = tuple(context.get("images") or ())
        payload = {k: v for k, v in context.items() if k != "images"}
        user_text = json.dumps(payload, ensure_ascii=False)
        user_content: str | list[dict] = (
            [
                {"type": "text", "text": user_text},
                *[{"type": "image_url", "image_url": {"url": img}} for img in images],
            ]
            if images
            else user_text
        )
        messages: list[dict] = [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_content},
        ]
        research_data = None
        tool_counts: dict[str, int] = {}

        async def _emit_progress(label: str, **meta):
            await asyncio.to_thread(self.progress, key, label, **meta)

        async def _process_tool_calls(
            tool_calls: list[ToolCallItem],
            turn_content: str,
            *,
            start_index: int = 0,
            resolved_first: dict | None = None,
        ):
            nonlocal research_data
            for idx in range(start_index, len(tool_calls)):
                tc = tool_calls[idx]
                tool_def = registry.get(tc.name)
                if tool_def is None:
                    messages.append({"role": "tool", "tool_call_id": tc.id, "content": json.dumps({"error": f"未知工具 {tc.name}"}, ensure_ascii=False)})
                    continue

                is_resumed_current = resolved_first is not None and idx == start_index
                if is_resumed_current and resolved_first["status"] == "rejected":
                    reason = resolved_first.get("note") or "用户拒绝执行该操作"
                    messages.append({
                        "role": "tool",
                        "tool_call_id": tc.id,
                        "content": json.dumps({"rejected_by_user": True, "reason": reason}, ensure_ascii=False),
                    })
                    continue

                if not is_resumed_current:
                    count = tool_counts.get(tc.name, 0) + 1
                    if tool_def.max_calls_per_turn and count > tool_def.max_calls_per_turn:
                        messages.append({"role": "tool", "tool_call_id": tc.id, "content": json.dumps({"error": "本轮调用次数已达上限"}, ensure_ascii=False)})
                        continue

                if is_resumed_current:
                    approved_raw = resolved_first["approved_arguments"]
                    if isinstance(approved_raw, dict):
                        approved_raw = {k: v for k, v in approved_raw.items() if not str(k).startswith("_")}
                    raw_args_str = json.dumps(approved_raw, ensure_ascii=False)
                else:
                    raw_args_str = tc.arguments
                try:
                    args = registry.parse_args(tc.name, raw_args_str)
                except ValueError as exc:
                    messages.append({"role": "tool", "tool_call_id": tc.id, "content": json.dumps({"error": str(exc)}, ensure_ascii=False)})
                    continue

                if not is_resumed_current:
                    tool_counts[tc.name] = tool_counts.get(tc.name, 0) + 1

                needs_approval = tool_def.requires_approval
                if not needs_approval and tool_def.metadata.get("interactive_kind") == "media_confirm":
                    raw_count = getattr(args, "count", None) or len(getattr(args, "slides", None) or []) or 1
                    needs_approval = int(raw_count) > 1
                if hitl_enabled and needs_approval and not is_resumed_current:
                    checkpoint = {
                        "messages": messages,
                        "tool_counts": tool_counts,
                        "research_data": research_data,
                        "turn_content": turn_content,
                        "active_deferred": registry.active_deferred_names(),
                        "pending_tool_calls": [
                            {"id": item.id, "name": item.name, "arguments": item.arguments}
                            for item in tool_calls
                        ],
                        "current_index": idx,
                    }
                    await asyncio.to_thread(
                        self._pause_for_approval,
                        key,
                        row.user_id,
                        tool_call=tc,
                        tool_def=tool_def,
                        parsed_args=args,
                        checkpoint=checkpoint,
                    )
                    return _ApprovalPaused()

                exec_ctx = ToolExecutionContext(
                    execution_id=key,
                    user_id=row.user_id,
                    conversation_id=row.conversation_id,
                    worker=self,
                    tracer=tracer,
                    settings=settings,
                    turn_content=turn_content,
                    progress=_emit_progress,
                )
                tool_started = time.monotonic()
                try:
                    result = await registry.execute(tc.name, args, exec_ctx)
                except Exception as exc:  # noqa: BLE001 - Tool failures feed back to the model gracefully.
                    logger.warning("Tool %s execution failed: %s", tc.name, exc)
                    messages.append({
                        "role": "tool",
                        "tool_call_id": tc.id,
                        "content": json.dumps({"error": f"工具 {tc.name} 执行失败：{exc}"}, ensure_ascii=False),
                    })
                    continue
                elapsed_ms = max(1, int((time.monotonic() - tool_started) * 1000))
                tool_source = getattr(tool_def, "source", "") or ""
                if tool_source != "interactive" and tc.name not in {"generate_image", "generate_covers", "edit_cover", "generate_video"}:
                    category = {
                        "rag": "knowledge",
                        "memory": "memory",
                        "mcp": "mcp",
                        "skills": "skill",
                        "tool_discovery": "search",
                    }.get(tool_source, "search" if "search" in tc.name or "research" in tc.name else "tool")
                    summary_label = {
                        "knowledge": "检索知识库",
                        "memory": "同步用户记忆",
                        "skill": "读取技能规范",
                        "search": "检索参考资料",
                        "mcp": f"调用外部服务：{tc.name}",
                    }.get(category, f"执行步骤：{tc.name}")
                    if isinstance(result.content, dict):
                        hits = result.content.get("hits") or result.content.get("results") or result.content.get("sources") or result.content.get("memories")
                        if isinstance(hits, list):
                            summary_label = f"{summary_label}（命中 {len(hits)} 条）"
                        raw_sources = result.content.get("results") if category == "knowledge" else result.content.get("sources")
                        if isinstance(raw_sources, list) and raw_sources:
                            citations_payload = []
                            for idx_src, src in enumerate(raw_sources[:8], start=1):
                                if not isinstance(src, dict):
                                    continue
                                exec_locale = self._exec_locales.get(key, "zh")
                                title = str(src.get("document_title") or src.get("title") or (f"Source {idx_src}" if exec_locale == "en" else f"来源 {idx_src}")).strip()
                                excerpt = str(src.get("content") or src.get("excerpt") or "").strip()[:280]
                                if not title and not excerpt:
                                    continue
                                source_label = (
                                    ("Knowledge Base" if category == "knowledge" else "Reference Notes")
                                    if exec_locale == "en"
                                    else ("知识库" if category == "knowledge" else "参考笔记")
                                )
                                citations_payload.append({
                                    "id": str(src.get("chunk_id") or src.get("id") or f"{tc.name}-{idx_src}"),
                                    "title": title,
                                    "excerpt": excerpt,
                                    "source": source_label,
                                    **({"url": str(src["url"])} if src.get("url") else {}),
                                })
                            if citations_payload:
                                def _emit_citations(c_items=citations_payload):
                                    with self.sessions.begin() as cdb:
                                        append_event(cdb, key, "citations", items=c_items)
                                await asyncio.to_thread(_emit_citations)
                                self.wakeup.notify_execution(key)
                    await asyncio.to_thread(
                        self.progress,
                        key,
                        summary_label,
                        category=category,
                        tool_name=tc.name,
                        elapsed_ms=elapsed_ms,
                    )

                if result.research_data is not None:
                    research_data = result.research_data
                if result.decision is not None:
                    return result.decision, research_data
                messages.append({
                    "role": "tool",
                    "tool_call_id": tc.id,
                    "content": result.serialized_content(),
                })
            return None

        # Check if we are resuming from a resolved HITL approval checkpoint
        resumed = await asyncio.to_thread(self._pop_resolved_approval, key)
        if resumed is not None and isinstance(resumed.get("checkpoint"), dict):
            cp = resumed["checkpoint"]
            messages = list(cp.get("messages") or messages)
            tool_counts = dict(cp.get("tool_counts") or {})
            research_data = cp.get("research_data")
            registry.restore_active_deferred(cp.get("active_deferred") or [])
            pending_calls = [
                ToolCallItem(id=item["id"], name=item["name"], arguments=item["arguments"])
                for item in (cp.get("pending_tool_calls") or [])
            ]
            current_index = int(cp.get("current_index") or 0)
            outcome = await _process_tool_calls(
                pending_calls,
                str(cp.get("turn_content") or ""),
                start_index=current_index,
                resolved_first=resumed,
            )
            if outcome is not None:
                return outcome

        for _step in range(12):
            tools = registry.openai_tools(include_deferred=include_all_deferred)
            turn = await chat_model.chat_with_tools(messages, tools, step_name="chat_tools")
            if turn.unsupported_tools:
                return None
            if not turn.tool_calls:
                raw = turn.content.strip()
                if raw.startswith("{"):
                    try:
                        parsed = Decision.model_validate_json(raw)
                        if parsed.action in {"clarify_product", "ideas", "draft"}:
                            if parsed.action == "draft" and (not parsed.title.strip() or not parsed.body.strip()):
                                await asyncio.to_thread(self.progress, key, "正在撰写笔记草稿")
                            elif parsed.action == "ideas":
                                await asyncio.to_thread(self.progress, key, "正在整理创作方向")
                            parsed = await chat_model.resolve_decision(parsed, context)
                        return parsed, research_data
                    except ValueError:
                        pass
                return Decision(action="reply", message=raw or translate_progress("已完成处理。", self._exec_locales.get(key, "zh"))), research_data

            messages.append({
                "role": "assistant",
                "content": turn.content or None,
                "tool_calls": [
                    {
                        "id": tc.id,
                        "type": "function",
                        "function": {"name": tc.name, "arguments": tc.arguments},
                    }
                    for tc in turn.tool_calls
                ],
            })

            outcome = await _process_tool_calls(turn.tool_calls, turn.content)
            if outcome is not None:
                return outcome

        messages.append({
            "role": "system",
            "content": "本轮工具调用次数已达上限，请直接基于以上工具执行结果向用户输出完整、清晰的最终回复，不要再调用任何工具。",
        })
        final_turn = await chat_model.chat_with_tools(messages, [], step_name="chat_tools")
        raw = (final_turn.content or "").strip()
        if raw:
            if raw.startswith("{"):
                try:
                    parsed = Decision.model_validate_json(raw)
                    if parsed.action in {"clarify_product", "ideas", "draft"}:
                        parsed = await chat_model.resolve_decision(parsed, context)
                    return parsed, research_data
                except ValueError:
                    pass
            return Decision(action="reply", message=raw), research_data
        return Decision(action="reply", message=translate_progress("本轮工具调用步骤已达上限，请简化需求后重试。", self._exec_locales.get(key, "zh"))), research_data

    async def _process_with_tracer(self, key, tracer: ExecutionTracer):
        try:
            pending = await asyncio.to_thread(self._load_execution, key)
            if pending and isinstance(pending.payload, dict) and pending.payload.get("locale") == "en":
                self._exec_locales[key] = "en"
            if pending and pending.status == "running" and pending.video_task_id:
                await self.poll_video(pending)
                return
            row, context = await asyncio.to_thread(self.context, key)
            if row is None:
                return
            exec_locale = "en" if isinstance(row.payload, dict) and row.payload.get("locale") == "en" else "zh"
            self._exec_locales[key] = exec_locale
            if exec_locale == "en":
                context["locale"] = "en"
            if ideas := context.get("unavailable_idea_selection"):
                message = (
                    f"I listed {len(ideas)} angles above. Which one would you like to pick?"
                    if exec_locale == "en"
                    else f"刚才列了 {len(ideas)} 个方向。你想选哪一个？"
                )
                await asyncio.to_thread(self.finish, row, context, IdeaReply(ideas=ideas, message=message), None, None, charge=False)
                return
            settings, text_model, images_provider, videos_provider = await asyncio.to_thread(self._load_settings)
            research_data = None
            tool_outcome = None
            if isinstance(text_model, Model) and os.getenv("ZOMELI_TOOL_CALLING", "true").lower() == "true":
                tool_outcome = await self._run_with_tools(key, row, context, settings, text_model, tracer)
            if isinstance(tool_outcome, _ApprovalPaused):
                return
            if tool_outcome is not None:
                decision, research_data = tool_outcome
            else:
                decision = await bind(settings, "chat", text_model)(context)
            if (context["target"] or {}).get("field") == "image" and decision.action not in {"edit_cover", "reply"}:
                raise ProviderError("本次没有返回选中封面的修改指令，请重试")
            generated = None
            if decision.action == "edit" and not context["target"] and context["sole_draft"] and decision.edit_field:
                context["target"] = {
                    **context["sole_draft"],
                    "field": decision.edit_field,
                    "excerpt": None,
                    "item_id": None,
                }
            if decision.action == "research":
                query = decision.query.strip()
                if not query:
                    raise ProviderError("模型没有返回检索关键词，请重试")
                if not (research_data and research_data.get("sources") and research_data.get("query") == query):
                    await asyncio.to_thread(self.progress, key, "正在查找参考笔记")
                    if self.research:
                        provider_key = getattr(self.research, "provider_key", "note_search")
                        r_started = time.monotonic()
                        try:
                            research_data = await self.research(query)
                            tracer.record(
                                step="research_fetch",
                                modality="research",
                                provider_key=provider_key,
                                model="search_notes",
                                status="succeeded",
                                elapsed_ms=int((time.monotonic() - r_started) * 1000),
                                unit_count=len(research_data.get("sources") or []),
                                request_preview=query,
                                response_preview=f"sources={len(research_data.get('sources') or [])}",
                            )
                        except ProviderError as exc:
                            tracer.record(
                                step="research_fetch",
                                modality="research",
                                provider_key=provider_key,
                                model="search_notes",
                                status="failed",
                                elapsed_ms=int((time.monotonic() - r_started) * 1000),
                                request_preview=query,
                                error=str(exc),
                            )
                            research_data = {"query": query, "sources": [], "limitation": "外部检索服务暂不可用"}
                    else:
                        research_data = {"query": query, "sources": [], "limitation": "外部检索数据源尚未配置"}
                await asyncio.to_thread(self.progress, key, "正在整理参考与内容角度")
                try:
                    decision = await bind(settings, "research", text_model)({**context, "research_result": research_data}, research=True)
                except ProviderError:
                    if not research_data["sources"]:
                        raise
                    research_data = {
                        **research_data,
                        "limitation": f"{research_data['limitation']}。角度整理未完成。",
                    }
                    await asyncio.to_thread(
                        self.finish,
                        row, context,
                        ResearchSynthesis(action="reply", angles=["用现有产品资料写一篇具体使用场景的笔记"]),
                        research_data, None, charge=False,
                        research_notice="已找到参考笔记，暂时无法整理角度。你可以先查看来源，或用已有素材继续写稿。本次未扣积分。",
                    )
                    return
            elif decision.action in {"image", "video"}:
                reference = await asyncio.to_thread(self.media_reference, row, decision.media_reference)
                prompt = decision.prompt.strip() or context["text"]
                if decision.action == "video":
                    if decision.next_video_clips:
                        next_clip = decision.next_video_clips[0]
                        next_label = str(next_clip.get("label") or ("Next clip" if exec_locale == "en" else "下一条视频"))
                        next_prompt = str(next_clip.get("prompt") or "")
                        next_sec = int(next_clip.get("video_seconds") or decision.video_seconds or 5)
                        followup_items = [{
                            "label": f"Next clip: {next_label[:16]}" if exec_locale == "en" else f"继续生成：{next_label[:16]}",
                            "prompt": (
                                f"Generate the next video clip \"{next_label}\" (~{next_sec}s): {next_prompt}"
                                if exec_locale == "en"
                                else f"请生成下一个视频分镜「{next_label}」（约 {next_sec} 秒）：{next_prompt}"
                            ),
                        }]
                        def _save_next_video_followup(items=followup_items):
                            with self.sessions.begin() as fdb:
                                append_event(fdb, key, "followups", items=items)
                        await asyncio.to_thread(_save_next_video_followup)
                    await self.start_video(row, decision, prompt, reference, bind(settings, "video", videos_provider))
                    return
                if not images_provider:
                    raise ProviderError("生图服务尚未配置")
                await asyncio.to_thread(
                    self.progress,
                    key,
                    "正在生成图片",
                    media_kind="image",
                    media_ratio=decision.media_ratio or "3:4",
                    media_stage="generating",
                    prompt=prompt[:2000],
                    tool_name="generate_image",
                )
                img_provider = bind(settings, "image", images_provider)
                img_started = time.monotonic()
                try:
                    try:
                        generated = await img_provider.generate(prompt, reference, decision.media_ratio, count=decision.media_count)
                    except TypeError:
                        generated = await img_provider.generate(prompt, reference, decision.media_ratio)
                except Exception as exc:
                    tracer.record(
                        step="image",
                        modality="image",
                        provider_key=settings.get("provider.image") or "image",
                        model=getattr(img_provider, "model", "") or "",
                        status="failed",
                        elapsed_ms=int((time.monotonic() - img_started) * 1000),
                        request_preview=prompt,
                        error=str(exc),
                    )
                    raise
                if not generated:
                    raise ProviderError("没有收到可用图片")
                tracer.record(
                    step="image",
                    modality="image",
                    provider_key=settings.get("provider.image") or "image",
                    model=getattr(img_provider, "model", "") or "",
                    status="succeeded",
                    elapsed_ms=int((time.monotonic() - img_started) * 1000),
                    unit_count=len(generated),
                    request_preview=prompt,
                    response_preview=f"images={len(generated)}",
                )
            elif decision.action in {"covers", "edit_cover"}:
                reference = None
                prompt = decision.prompt
                if decision.action == "edit_cover":
                    reference, clarification = await asyncio.to_thread(self.cover_reference, row, context)
                    if clarification:
                        await asyncio.to_thread(self.finish, row, context, Decision(action="reply", message=clarification), None, None, charge=False)
                        return
                    if not prompt.strip():
                        raise ProviderError("模型没有返回封面修改指令，请重试")
                    if only_background(context["text"]):
                        prompt = f"{prompt}\n只替换参考图的背景，保持主体、构图和文字不变。"
                if not images_provider:
                    raise ProviderError("生图服务尚未配置")
                await asyncio.to_thread(
                    self.progress,
                    key,
                    "正在修改选中的封面" if reference else "正在生成封面候选",
                    media_kind="image" if reference else "covers",
                    media_ratio="3:4",
                    media_stage="generating",
                    prompt=prompt[:2000],
                    tool_name="edit_cover" if reference else "generate_covers",
                )
                img_provider = bind(settings, "image", images_provider)
                img_started = time.monotonic()
                try:
                    if (
                        not reference
                        and decision.cover_mode == "series"
                        and decision.cover_slides
                        and hasattr(img_provider, "generate_series")
                    ):
                        generated = await img_provider.generate_series(
                            decision.cover_slides[: decision.media_count],
                            decision.cover_style,
                            reference,
                            decision.media_ratio,
                        )
                    else:
                        try:
                            generated = await img_provider(
                                prompt, reference, count=decision.media_count, ratio=decision.media_ratio
                            )
                        except TypeError:
                            generated = await img_provider(prompt, reference)
                except Exception as exc:
                    tracer.record(
                        step=decision.action,
                        modality="image",
                        provider_key=settings.get("provider.image") or "image",
                        model=getattr(img_provider, "model", "") or "",
                        status="failed",
                        elapsed_ms=int((time.monotonic() - img_started) * 1000),
                        request_preview=prompt,
                        error=str(exc),
                    )
                    raise
                if not generated:
                    raise ProviderError("没有收到可用图片")
                tracer.record(
                    step=decision.action,
                    modality="image",
                    provider_key=settings.get("provider.image") or "image",
                    model=getattr(img_provider, "model", "") or "",
                    status="succeeded",
                    elapsed_ms=int((time.monotonic() - img_started) * 1000),
                    unit_count=len(generated),
                    request_preview=prompt,
                    response_preview=f"images={len(generated)}",
                )
            charge = not ((context["target"] or {}).get("field") == "image" and decision.action == "reply")
            await asyncio.to_thread(self.finish, row, context, decision, research_data, generated, charge=charge)
            if self.modules is not None:
                assistant_text = (
                    getattr(decision, "body", "") or getattr(decision, "message", "") or ""
                )
                await self.modules.notify_execution_completed(
                    ExecutionCompletedContext(
                        execution_id=key,
                        user_id=row.user_id,
                        conversation_id=row.conversation_id,
                        user_text=str(context.get("text") or ""),
                        assistant_text=str(assistant_text),
                        sessions=self.sessions,
                        worker=self,
                        settings=settings,
                        text_model=bind(settings, "chat", text_model) if isinstance(text_model, Model) else None,
                    )
                )
        except asyncio.CancelledError:
            await asyncio.to_thread(self._cancel_execution, key)
            raise
        except (ProviderError, HTTPException) as exc:
            detail = str(exc.detail if isinstance(exc, HTTPException) else exc)
            logger.warning("Execution failed (%s): %s", key, detail)
            await asyncio.to_thread(self.fail, key, detail)
        except Exception:
            logger.exception("Execution failed (%s)", key)
            await asyncio.to_thread(self.fail, key, "本次执行失败，请重试")

    def media_reference(self, row, mode):
        if not mode:
            return None
        with self.sessions() as db:
            query = select(Asset.data, Asset.data_key, Asset.mime).where(
                Asset.conversation_id == row.conversation_id, Asset.mime.startswith("image/"),
            )
            if mode == "attachment":
                items = db.execute(query.where(Asset.use == "attachment", Asset.id.in_(row.payload["attachment_ids"]))).all()
                if len(items) != 1:
                    raise ProviderError("请为这条消息添加一张参考图")
                reference = items[0]
            else:
                quoted_images = row.payload.get("quoted_answer", {}).get("artifact", {}).get("images", [])
                if quoted_images:
                    if len(quoted_images) != 1:
                        raise ProviderError("引用的回答有多张图，请选择一张作为附件")
                    query = query.where(Asset.id == quoted_images[0]["id"])
                newest = db.execute(query.add_columns(Asset.generated_at).where(
                    Asset.use == "generated", Asset.generated_at.is_not(None), *before_original(row, Asset.generated_at),
                ).order_by(
                    Asset.generated_at.desc(), Asset.id.desc(),
                ).limit(2)).all()
                if not newest:
                    raise ProviderError("当前对话没有可用的生成图片，请添加一张参考图")
                if len(newest) == 2 and newest[0].generated_at == newest[1].generated_at:
                    raise ProviderError("最近一次生成了多张图，请将其中一张添加为参考图")
                reference = newest[0]
        try:
            blob = load_blob(reference.data, reference.data_key)
            if not blob:
                raise ValueError("Missing reference")
            return verified_image(blob)
        except (ValueError, OSError, Image.DecompressionBombError):
            raise ProviderError("无法读取参考图，请重新上传") from None

    def _mark_video_started(self, key, *, ratio: str = "9:16", prompt: str = "", title: str = ""):
        with self.sessions.begin() as db:
            if not self.renew(db, key):
                return False
            current = db.get(Execution, key)
            current.video_started_at = now()
            exec_locale = "en" if isinstance(current.payload, dict) and current.payload.get("locale") == "en" else "zh"
            media_title = derive_media_title(title, prompt, fallback="Generated Video" if exec_locale == "en" else "生成视频")
            append_event(
                db,
                key,
                "progress",
                label=translate_progress("正在提交视频生成任务", exec_locale),
                media_kind="video",
                media_ratio=ratio,
                media_stage="submitting",
                media_title=media_title,
                prompt=prompt[:2000],
                tool_name="generate_video",
            )
            return True

    async def start_video(self, row, decision, prompt, reference, provider):
        if not provider:
            raise ProviderError("视频生成服务尚未配置")
        provider.check_runtime()
        ratio = decision.media_ratio or ("adaptive" if reference else "9:16")
        if not await asyncio.to_thread(
            self._mark_video_started, row.id, ratio=ratio, prompt=prompt, title=decision.title
        ):
            return
        self.wakeup.notify_execution(row.id)
        try:
            task_id = await provider.create(prompt, reference, ratio=ratio,
                                               seconds=decision.video_seconds or 5)
        except VideoRejected:
            await asyncio.to_thread(self.fail, row.id, "视频请求被拒绝，请检查模型权限、额度或输入后重试", video_can_retry=True)
            return
        await asyncio.to_thread(self.schedule_video, row.id, task_id=task_id, ratio=ratio)

    def schedule_video(self, key, *, task_id=None, ratio: str | None = None):
        notified = False
        with self.sessions.begin() as db:
            if not self.renew(db, key):
                return
            row = db.get(Execution, key)
            if task_id:
                row.video_task_id = task_id
                exec_locale = "en" if isinstance(row.payload, dict) and row.payload.get("locale") == "en" else "zh"
                extra = {"media_kind": "video", "media_stage": "generating", "tool_name": "generate_video"}
                if ratio:
                    extra["media_ratio"] = ratio
                append_event(db, key, "progress", label=translate_progress("正在生成视频", exec_locale), **extra)
                notified = True
            row.status = "queued"
            row.video_poll_at = now() + timedelta(seconds=VIDEO_POLL_SECONDS)
        if notified:
            self.wakeup.notify_execution(key)

    async def poll_video(self, row):
        _, _, _, videos_provider = await asyncio.to_thread(self._load_settings)
        if not videos_provider:
            raise ProviderError("已提交视频任务，但视频服务配置不可用")
        if now() - row.video_started_at >= VIDEO_TIMEOUT:
            raise ProviderError("视频任务等待超时，为避免重复扣费未重发")
        try:
            result = await videos_provider.poll(row.video_task_id)
        except VideoPollUnavailable:
            await asyncio.to_thread(self.schedule_video, row.id)
            return
        if result.state == "pending":
            await asyncio.to_thread(self.schedule_video, row.id)
            return
        if result.state == "failed":
            await asyncio.to_thread(self.fail, row.id, "视频生成未完成，可调整要求后重试", video_can_retry=True)
            return
        await asyncio.to_thread(
            self.progress,
            row.id,
            "正在保存视频到资产库",
            media_kind="video",
            media_stage="saving",
            tool_name="generate_video",
        )
        data = await videos_provider.download(result.url)
        try:
            mime, duration, poster = await asyncio.to_thread(video_metadata, data, "mp4")
        except HTTPException as exc:
            if exc.status_code != 503 or data[4:8] != b"ftyp":
                raise
            logger.warning("ffmpeg/ffprobe unavailable; saving generated video without poster (execution=%s)", row.id)
            mime, duration, poster = "video/mp4", result.duration or 5, None
        await asyncio.to_thread(
            self.finish, row, {"target": None}, Decision(action="video"), None, None,
            video=(data, mime, duration, poster),
        )

    def cover_reference(self, row, context):
        target = context["target"]
        ordinals = cover_ordinals(context["text"])
        if len(ordinals) > 1 or None in ordinals:
            return None, "这次要改哪一张？请在成果区点选一张封面。"
        ordinal = next(iter(ordinals), None)
        with self.sessions.begin() as db:
            if target:
                if target["field"] != "image":
                    return None, "请在成果区选中要改的封面。"
                cover = db.get(Artifact, target["artifact_id"])
                if not cover or cover.kind != "cover" or cover.conversation_id != row.conversation_id:
                    raise ProviderError("找不到选中的封面")
                if not row.payload.get("regenerate") and cover.current_version != target["version"]:
                    raise ProviderError("封面已更新，请重新选择后发送")
            else:
                covers = db.scalars(select(Artifact).where(
                    Artifact.conversation_id == row.conversation_id, Artifact.kind == "cover", *before_original(row, Artifact.created_at),
                ).limit(2)).all()
                if not covers:
                    return None, "这段对话还没有封面。要先生成一组封面吗？"
                if len(covers) != 1:
                    return None, "这段对话里有多组封面，请在成果区选中要改的那一张。"
                cover = covers[0]
            revision = db.get(Revision, (cover.id, target["version"])) if target else context_revision(db, row, cover)
            images = revision.data["images"]
            if target:
                index = next((i for i, item in enumerate(images, 1) if item["id"] == target["item_id"]), None)
                if index is None:
                    raise ProviderError("找不到选中的封面")
                if ordinal is not None and ordinal != index:
                    return None, f"你选中的是第 {index} 张，但消息里提到了第 {ordinal} 张。要改哪一张？"
            else:
                index = ordinal if ordinal is not None else (1 if len(images) == 1 else None)
                if index is None or not 1 <= index <= len(images):
                    return None, "请告诉我是第几张，或在成果区点选要改的封面。"
                target = {
                    "artifact_id": cover.id, "version": revision.version, "field": "image",
                    "item_id": images[index - 1]["id"], "excerpt": None,
                }
                if not self.renew(db, row.id):
                    raise ProviderError("任务已中断，可以重试")
                current = db.get(Execution, row.id)
                current.payload = {**current.payload, "target": target, "inferred_target": True}
                context["target"] = target
            asset = db.get(Asset, target["item_id"])
            if not asset or asset.conversation_id != row.conversation_id or asset.use != "generated":
                raise ProviderError("找不到选中的封面")
            return (load_blob(asset.data, asset.data_key), asset.mime), None

    def finish(self, row, context, decision, research, generated, *, charge=True, research_notice="", video=None):
        with self.sessions.begin() as db:
            if not self.renew(db, row.id):
                return
            current = db.get(Execution, row.id)
            exec_locale = "en" if isinstance(row.payload, dict) and row.payload.get("locale") == "en" else "zh"
            target = context["target"]
            artifact = None
            is_research_synthesis = research is not None and isinstance(decision, ResearchSynthesis)
            message = research_notice if is_research_synthesis else decision.message
            no_op_edit = False
            if is_research_synthesis:
                sources = research["sources"]
                source_by_id = {source["id"]: source for source in sources}
                angles, angle_evidence = [], []
                for index, angle in enumerate(decision.angles):
                    if angle.strip():
                        angles.append(angle.strip())
                        quotes = decision.angle_evidence[index] if index < len(decision.angle_evidence) else []
                        angle_evidence.append(verified_quotes(quotes, source_by_id, limit=2))
                if not angles:
                    if sources:
                        raise ProviderError("模型没有整理出可用角度，请重试")
                    angles, angle_evidence = [
                        "Write a post focused on a concrete real-life usage scenario using your existing product notes"
                        if exec_locale == "en"
                        else "用现有产品资料写一篇具体使用场景的笔记"
                    ], [[]]
                data = {
                    "title": f"{research['query']} · Research" if exec_locale == "en" else f"{research['query']} · 研究",
                    **research,
                    "observations": [],
                    "sample_quotes": verified_quotes(decision.observations, source_by_id, limit=3),
                    "angles": angles,
                    "angle_evidence": angle_evidence,
                    "angle_source_ids": [list(dict.fromkeys(item["source_id"] for item in quotes)) for quotes in angle_evidence],
                    "unknowns": decision.unknowns if sources else [],
                }
                artifact = new_artifact(db, row.conversation_id, "research", data)
                if not sources:
                    message = (
                        "No verifiable external sources were found. The suggested directions in the workspace are for brainstorming—you can continue drafting from your own materials."
                        if exec_locale == "en"
                        else "没有取得可核对的外部参考样本。工作区里的方向仅供构思，可继续用你已有的资料推进。"
                    )
            elif decision.action == "draft":
                if not decision.title.strip() or not decision.body.strip():
                    raise ProviderError("模型没有返回完整草稿，请重试")
                if target and target["field"] in {"title", "body"}:
                    raise ProviderError("模型没有按选区返回修改，请重试")
                data = {"title": decision.title, "body": decision.body}
                if target and target["field"] == "angle" and context["selected_angle"]:
                    data["research_basis"] = {
                        "artifact_id": target["artifact_id"],
                        "version": target["version"],
                        **context["selected_angle"],
                    }
                artifact = new_artifact(db, row.conversation_id, "draft", data)
            elif decision.action == "edit":
                if not target:
                    message = (
                        "Which draft and section would you like to edit? You can select the title or body in the workspace and tell me how to revise it."
                        if exec_locale == "en"
                        else "你想改哪篇的哪一部分？也可以在成果区选中草稿的标题或正文，再告诉我怎么改。"
                    )
                else:
                    selected = db.get(Artifact, target["artifact_id"])
                    if not selected or selected.kind != "draft":
                        raise ProviderError("请选择一份草稿")
                    data = dict(db.get(Revision, (selected.id, target["version"])).data)
                    field = target["field"]
                    excerpt = target["excerpt"]
                    if field in (None, "title") and decision.title.strip():
                        original_title = data["title"]
                        new_title = self.replace_section(
                            original_title, excerpt if field == "title" else None, decision.title
                        )
                        if wants_shorter_title(context["text"], field) and visible_length(new_title) >= visible_length(original_title):
                            message = (
                                "The headline was not shortened this time, so the original title was kept. Please try again with a shorter direction."
                                if exec_locale == "en"
                                else "这次没有缩短标题，原标题已保留。请换个更短的说法再试一次。"
                            )
                            no_op_edit = True
                        else:
                            data["title"] = new_title
                    elif field == "title":
                        raise ProviderError("模型没有返回新标题，请重试")
                    if field in (None, "body") and decision.body.strip():
                        data["body"] = self.replace_section(
                            data["body"], excerpt if field == "body" else None, decision.body
                        )
                    elif field == "body":
                        raise ProviderError("模型没有返回新的正文，请重试")
                    if not no_op_edit:
                        artifact = save_edit(db, row, selected, target["version"], data)
            elif video:
                data, mime, duration, poster = video
                submitted_title = None
                submitted_prompt = None
                if not decision.title.strip() and not decision.prompt.strip():
                    events = db.scalars(
                        select(ExecutionEvent)
                        .where(ExecutionEvent.execution_id == row.id, ExecutionEvent.kind == "progress")
                        .order_by(ExecutionEvent.id.desc())
                    ).all()
                    for ev in events:
                        payload = ev.data if isinstance(ev.data, dict) else {}
                        if payload.get("media_kind") == "video" and (
                            payload.get("media_title") or payload.get("prompt")
                        ):
                            submitted_title = payload.get("media_title")
                            submitted_prompt = payload.get("prompt")
                            break
                fallback_video_title = "Generated Video" if exec_locale == "en" else "生成视频"
                media_title = derive_media_title(
                    decision.title,
                    submitted_title,
                    decision.prompt,
                    submitted_prompt,
                    fallback=fallback_video_title,
                )
                asset_name = build_media_filename(media_title, "mp4", fallback=fallback_video_title)
                stored_data, data_key = store_blob(data, content_type=mime, prefix="generated")
                stored_poster, poster_key = store_blob(poster, content_type="image/jpeg", prefix="posters")
                asset = Asset(
                    conversation_id=row.conversation_id, name=asset_name, mime=mime,
                    data=stored_data, data_key=data_key, poster=stored_poster, poster_key=poster_key,
                    duration=duration, use="generated",
                )
                db.add(asset)
                db.flush()
                artifact = new_artifact(db, row.conversation_id, "video", {
                    "title": media_title,
                    "video": {
                        "id": asset.id,
                        "duration": duration,
                        "has_poster": bool(stored_poster or poster_key),
                    },
                })
                self.index_generated(db, artifact, [asset])
            elif generated:
                items = []
                created_assets = []
                image = decision.action == "image"
                is_edit_cover = decision.action == "edit_cover"
                selected = db.get(Artifact, target["artifact_id"]) if is_edit_cover else None
                existing_data = (
                    dict(db.get(Revision, (selected.id, target["version"])).data)
                    if is_edit_cover and selected is not None
                    else None
                )
                existing_title = (existing_data or {}).get("title") if existing_data else None
                existing_label = None
                if existing_data:
                    for item in existing_data.get("images") or []:
                        if item.get("id") == target.get("item_id"):
                            existing_label = item.get("label")
                            break
                if exec_locale == "en":
                    fallback_title = "Generated Image" if image else ("Cover" if is_edit_cover else "Cover Candidates")
                else:
                    fallback_title = "生成图片" if image else ("封面" if is_edit_cover else "封面候选")
                media_title = derive_media_title(
                    decision.title,
                    existing_title if is_edit_cover else None,
                    decision.prompt,
                    fallback=fallback_title,
                )
                batch = generated[:1] if is_edit_cover else generated
                total_images = len(batch)
                for idx, (payload, mime) in enumerate(batch):
                    try:
                        thumb = make_thumbnail(payload)
                    except HTTPException:
                        thumb = None
                    stored_data, data_key = store_blob(payload, content_type=mime, prefix="generated")
                    stored_poster, poster_key = store_blob(thumb, content_type="image/webp", prefix="posters")
                    ext = mime.split("/")[-1]
                    if is_edit_cover:
                        slide_label = existing_label or ("Cover" if exec_locale == "en" else "封面")
                        file_suffix = existing_label
                    elif image:
                        slide_label = media_title if total_images == 1 else f"{media_title} {idx + 1}"
                        file_suffix = None if total_images == 1 else str(idx + 1)
                    elif idx < len(decision.cover_slides) and decision.cover_slides[idx].get("label"):
                        slide_label = decision.cover_slides[idx]["label"]
                        file_suffix = slide_label
                    else:
                        slide_label = f"Option {idx + 1}" if exec_locale == "en" else f"候选 {idx + 1}"
                        file_suffix = f"option-{idx + 1}" if exec_locale == "en" else f"候选{idx + 1}"
                    asset = Asset(
                        conversation_id=row.conversation_id,
                        name=build_media_filename(
                            media_title,
                            ext,
                            suffix=file_suffix,
                            fallback=("Generated Image" if image else "Cover") if exec_locale == "en" else ("生成图片" if image else "封面"),
                        ),
                        mime=mime,
                        data=stored_data,
                        data_key=data_key,
                        poster=stored_poster,
                        poster_key=poster_key,
                        use="generated",
                    )
                    db.add(asset)
                    db.flush()
                    created_assets.append(asset)
                    items.append({"id": asset.id, "label": slide_label})
                if is_edit_cover:
                    data = dict(existing_data)
                    data["images"] = [
                        {**item, "id": items[0]["id"]} if item["id"] == target["item_id"] else item
                        for item in data["images"]
                    ]
                    artifact = save_edit(db, row, selected, target["version"], data)
                else:
                    artifact = new_artifact(db, row.conversation_id, "image" if image else "cover", {
                        "title": media_title, "images": items,
                    })
                self.index_generated(db, artifact, created_assets)
            if artifact:
                append_event(db, row.id, "artifact", artifact=artifact)
                has_followups = db.scalar(
                    select(ExecutionEvent.id).where(ExecutionEvent.execution_id == row.id, ExecutionEvent.kind == "followups").limit(1)
                )
                if not has_followups:
                    exec_locale = "en" if isinstance(row.payload, dict) and row.payload.get("locale") == "en" else "zh"
                    followups_by_locale = {
                        "en": {
                            "draft": [
                                {"label": "Design covers for this post", "prompt": "Create a set of cover candidates based on the draft above."},
                                {"label": "Make the headline punchier", "prompt": "Shorten the headline to be more click-worthy while keeping the body unchanged."},
                                {"label": "Make it more conversational", "prompt": "Rewrite the draft in a more natural, authentic everyday voice."},
                            ],
                            "research": [
                                {"label": "Draft angle #1", "prompt": "Write a post draft based on the first angle."},
                                {"label": "Add 3 pain-point angles", "prompt": "Suggest 3 more angles starting from core user pain points."},
                            ],
                            "cover": [
                                {"label": "Swap cover #1 background", "prompt": "Use the first cover and switch to a cleaner, brighter background."},
                                {"label": "Try a lifestyle photo style", "prompt": "Generate another set of covers in a natural lifestyle photography style."},
                            ],
                            "image": [
                                {"label": "Animate this image", "prompt": "Turn the generated image into a 5-second showcase video."},
                            ],
                        },
                        "zh": {
                            "draft": [
                                {"label": "为这篇内容做一组封面", "prompt": "根据刚才这篇草稿，帮我生成一组配套视觉封面"},
                                {"label": "标题再短一点", "prompt": "把刚才那篇稿件的标题缩短得更吸睛，正文不动"},
                                {"label": "换个更口语的风格", "prompt": "把刚才那篇稿件改得更像真实用户分享、更口语化一些"},
                            ],
                            "research": [
                                {"label": "按第 1 个角度成稿", "prompt": "按第 1 个方向帮我写一篇笔记草稿"},
                                {"label": "补充痛点切入方向", "prompt": "再帮我补充 3 个从用户核心痛点切入的创作方向"},
                            ],
                            "cover": [
                                {"label": "换第 1 张封面背景", "prompt": "用第 1 张封面，帮我换一个更清爽明亮的背景"},
                                {"label": "再生成一组风格", "prompt": "换一种更有生活感的实拍风格，再生成一组封面"},
                            ],
                            "image": [
                                {"label": "让这张图动起来", "prompt": "基于刚才生成的图片，帮我生成一段 5 秒展示视频"},
                            ],
                        },
                    }
                    default_followups = followups_by_locale[exec_locale].get(artifact.get("kind") or "")
                    if default_followups:
                        append_event(db, row.id, "followups", items=default_followups)
            if not message.strip() and not artifact:
                raise ProviderError("模型未返回有效内容，请重试")
            exec_locale = "en" if isinstance(row.payload, dict) and row.payload.get("locale") == "en" else "zh"
            message = message.strip() or ("Artifact updated." if exec_locale == "en" else "成果已更新。")
            save_answer(db, row, message)
            if isinstance(decision, IdeaReply):
                append_event(db, row.id, "message", content=message, ideas=decision.ideas)
            else:
                append_event(db, row.id, "message", content=message)
            settle(db, current, "succeeded", charge=charge and not no_op_edit, state_already_locked=True)
        self.wakeup.notify_execution(row.id)

    @staticmethod
    def index_generated(db, artifact, assets):
        generated_at = db.get(Revision, (artifact["id"], artifact["version"])).created_at
        for asset in assets:
            asset.generated_at = generated_at
            asset.source_artifact_id = artifact["id"]
            asset.source_version = artifact["version"]

    @staticmethod
    def replace_section(original, excerpt, replacement):
        if not excerpt:
            return replacement
        if original.count(excerpt) != 1:
            raise ProviderError("选区不再唯一，请重新选择要改的文字")
        return original.replace(excerpt, replacement, 1)

    def fail(self, key, error, status="failed", *, video_can_retry=False):
        settled = False
        with self.sessions.begin() as db:
            row = db.get(Execution, key)
            if row and settle(db, row, status, error):
                settled = True
                if video_can_retry:
                    row.video_started_at = None
        if settled:
            self.wakeup.notify_execution(key)

    def _maybe_purge_expired_logins(self):
        now_ts = time.monotonic()
        if now_ts - self._last_purge < 300:
            return
        self._last_purge = now_ts
        try:
            with self.sessions.begin() as db:
                purge_expired_logins(db)
        except SQLAlchemyError:
            logger.warning("Expired session cleanup failed")

    async def _run_claimed(self, key, sem):
        execution = asyncio.create_task(self.process(key))
        self._tasks[key] = execution
        heartbeat = asyncio.create_task(self.keep_alive(key, execution))
        try:
            await asyncio.wait_for(asyncio.shield(execution), timeout=20 * 60)
        except TimeoutError:
            logger.warning("Execution exceeded time limit (%s)", key)
        except asyncio.CancelledError:
            if asyncio.current_task().cancelling() or not execution.cancelled():
                raise
        except Exception:
            logger.exception("Execution runner error (%s)", key)
        finally:
            self._tasks.pop(key, None)
            heartbeat.cancel()
            execution.cancel()
            with suppress(asyncio.CancelledError):
                await heartbeat
            with suppress(asyncio.CancelledError):
                await execution
            sem.release()
            self.wakeup.notify_worker()

    async def loop(self):
        wake_event = self.wakeup.bind_worker()
        sem = asyncio.Semaphore(self.concurrency)
        active: set[asyncio.Task] = set()
        try:
            while True:
                try:
                    await asyncio.to_thread(self._maybe_purge_expired_logins)
                    while True:
                        if sem.locked():
                            break
                        await sem.acquire()
                        key = await asyncio.to_thread(self.claim)
                        if not key:
                            sem.release()
                            break
                        runner = asyncio.create_task(self._run_claimed(key, sem))
                        active.add(runner)
                        runner.add_done_callback(active.discard)
                except asyncio.CancelledError:
                    raise
                except Exception:
                    logger.exception("Worker loop error")
                wake_event.clear()
                with suppress(TimeoutError):
                    await asyncio.wait_for(wake_event.wait(), timeout=1.5)
        finally:
            for runner in list(active):
                runner.cancel()
            for runner in list(active):
                with suppress(asyncio.CancelledError):
                    await runner
