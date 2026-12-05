"""Pluggable cross-session Memory module: user memory CRUD, agent tools, prompt injection, and post-turn extraction."""
from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import func, select

from ...agent_tools import ToolDef, ToolExecutionContext, ToolRegistry, ToolResult
from ...ai_settings import bind
from ...auth import principal
from ...common import timestamp
from ...db import UserMemory, UserMemorySetting, now
from ...provider_catalog import runtime_text_provider
from ...providers import Model
from ..registry import AgentModule, ExecutionCompletedContext, ModuleContext, ToolBuildContext

logger = logging.getLogger(__name__)
_MIN_AUTO_CONFIDENCE = 0.80

MemoryCategory = Literal["preference", "profile", "fact", "goal", "other"]
MEMORY_CATEGORIES: dict[str, str] = {
    "preference": "偏好习惯",
    "profile": "背景身份",
    "fact": "事实信息",
    "goal": "目标计划",
    "other": "其他",
}
_MAX_USER_MEMORIES = 200
_MAX_INJECTED_ITEMS = 12
_MAX_INJECTED_CHARS = 1800

_TOKEN_RE = re.compile(r"[a-zA-Z0-9]+|[\u4e00-\u9fff]{2,}")
_EXPLICIT_PATTERNS: tuple[tuple[re.Pattern[str], MemoryCategory], ...] = (
    (re.compile(r"(?:请记住|记住|记一下)[：:\s,，]*(.{4,160})"), "fact"),
    (re.compile(r"(?:以后(?:都|请|要|尽量|不要)|偏好[：:\s]*)(.{4,160})"), "preference"),
)


class MemoryCreate(BaseModel):
    category: MemoryCategory = "preference"
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=500)]
    enabled: bool = True


class MemoryUpdate(BaseModel):
    category: MemoryCategory | None = None
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=500)] | None = None
    enabled: bool | None = None


class MemorySettingUpdate(BaseModel):
    auto_extract: bool


class SearchMemoryArgs(BaseModel):
    query: str = Field(min_length=1, max_length=200, description="要检索的关键词或主题")
    category: MemoryCategory | None = Field(default=None, description="可选分类过滤：preference/profile/fact/goal/other")
    limit: int = Field(default=8, ge=1, le=20)


class SaveMemoryArgs(BaseModel):
    content: str = Field(min_length=2, max_length=500, description="精炼的一条长期记忆内容（如沟通偏好、身份背景、关键事实或长期目标）")
    category: MemoryCategory = Field(default="preference", description="记忆分类：preference/profile/fact/goal/other")


class DeleteMemoryArgs(BaseModel):
    memory_id: str = Field(min_length=1, max_length=64, description="要删除的记忆 ID")


def _normalize(text: str) -> str:
    return re.sub(r"\s+", " ", text.strip().lower())


def _tokenize(text: str) -> set[str]:
    tokens: set[str] = set()
    for part in _TOKEN_RE.findall(text.lower()):
        if len(part) >= 2 and all("\u4e00" <= ch <= "\u9fff" for ch in part):
            for idx in range(len(part) - 1):
                tokens.add(part[idx : idx + 2])
        else:
            tokens.add(part)
    return tokens


def _memory_json(row: UserMemory) -> dict[str, Any]:
    return {
        "id": row.id,
        "category": row.category,
        "content": row.content,
        "confidence": row.confidence,
        "source": row.source,
        "source_conversation_id": row.source_conversation_id,
        "enabled": row.enabled,
        "created_at": timestamp(row.created_at),
        "updated_at": timestamp(row.updated_at),
    }


def upsert_user_memory(
    db,
    *,
    user_id: str,
    content: str,
    category: MemoryCategory = "preference",
    source: str = "manual",
    confidence: float = 1.0,
    conversation_id: str | None = None,
) -> tuple[UserMemory, bool]:
    cleaned = re.sub(r"\s+", " ", content).strip()[:500]
    norm = _normalize(cleaned)
    existing_rows = db.scalars(
        select(UserMemory)
        .where(UserMemory.user_id == user_id)
        .order_by(UserMemory.updated_at.desc(), UserMemory.id.desc())
        .limit(_MAX_USER_MEMORIES)
    ).all()
    for row in existing_rows:
        if _normalize(row.content) == norm:
            row.category = category
            row.enabled = True
            row.confidence = max(row.confidence, confidence)
            row.updated_at = now()
            return row, False
    if len(existing_rows) >= _MAX_USER_MEMORIES:
        raise HTTPException(422, f"长期记忆数量已达上限（{_MAX_USER_MEMORIES} 条），请先清理旧记忆")
    at = now()
    row = UserMemory(
        user_id=user_id,
        category=category,
        content=cleaned,
        confidence=confidence,
        source=source,
        source_conversation_id=conversation_id,
        enabled=True,
        created_at=at,
        updated_at=at,
    )
    db.add(row)
    db.flush()
    return row, True


def rank_memories(rows: list[UserMemory], query: str, limit: int) -> list[UserMemory]:
    if not rows:
        return []
    q_tokens = _tokenize(query)
    if not q_tokens:
        return rows[:limit]
    scored: list[tuple[float, int, UserMemory]] = []
    for idx, row in enumerate(rows):
        r_tokens = _tokenize(row.content)
        overlap = len(q_tokens & r_tokens)
        score = overlap * 2.0 + (row.confidence or 0.5) - idx * 0.01
        scored.append((score, -idx, row))
    scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
    return [item[2] for item in scored[:limit]]


def extract_explicit_memories(user_text: str) -> list[tuple[MemoryCategory, str]]:
    """Deterministically extract explicit user persistence instructions without extra LLM cost."""
    found: list[tuple[MemoryCategory, str]] = []
    seen: set[str] = set()
    for line in re.split(r"[\n。！？；;]+", user_text or ""):
        snippet = line.strip()
        if len(snippet) < 6:
            continue
        for pattern, category in _EXPLICIT_PATTERNS:
            match = pattern.search(snippet)
            if match:
                candidate = match.group(0).strip(" ，,：:。")
                if len(candidate) >= 6:
                    norm = _normalize(candidate)
                    if norm not in seen:
                        seen.add(norm)
                        found.append((category, candidate[:240]))
                break
    return found[:3]


def _get_auto_extract(db, user_id: str) -> bool:
    row = db.get(UserMemorySetting, user_id)
    return True if row is None else bool(row.auto_extract)


async def _extract_memories_with_llm(
    text_model: Any,
    user_text: str,
    assistant_text: str,
    existing: list[dict[str, str]],
) -> list[dict[str, Any]]:
    """Ask the configured text model to extract durable cross-session memories as strict JSON."""
    if (
        text_model is None
        or not getattr(text_model, "url", None)
        or not getattr(text_model, "key", None)
        or not str(getattr(text_model, "url", "")).startswith(("http://", "https://"))
        or not hasattr(text_model, "chat_with_tools")
    ):
        return []
    existing_lines = "\n".join(
        f"- id={item['id']} [{item['category']}] {item['content']}"
        for item in existing[:25]
    ) or "（暂无）"
    system = (
        "你是长期记忆提炼器。请判断用户本轮消息中是否包含值得跨会话长期记住的信息（偏好习惯、背景身份、长期事实、长期目标）。\n"
        "规则：\n"
        "1. 忽略一次性任务、寒暄、临时提问；没有长期价值时返回 {\"items\": []}。\n"
        "2. 最多返回 2 条高置信度记忆（confidence >= 0.80），每条简洁精炼（<=120字）。\n"
        "3. 如果与已有记忆重复则忽略；如果更新/修正了某条已有记忆，使用 action=\"update\" 并填对应 target_id。\n"
        "4. category 只能是 preference / profile / fact / goal / other。\n"
        "必须只输出合法 JSON，不要附带任何说明或代码块：\n"
        '{"items": [{"action": "add", "target_id": null, "category": "preference", "content": "...", "confidence": 0.9}]}'
    )
    user_payload = (
        f"已有长期记忆：\n{existing_lines}\n\n"
        f"本轮用户消息：\n{user_text[:2000]}\n\n"
        f"本轮助手回复摘要：\n{assistant_text[:600]}"
    )
    try:
        turn = await asyncio.wait_for(
            text_model.chat_with_tools(
                [
                    {"role": "system", "content": system},
                    {"role": "user", "content": user_payload},
                ],
                [],
                step_name="memory_extract",
            ),
            timeout=15.0,
        )
        raw = (turn.content or "").strip()
        if raw.startswith("```"):
            raw = re.sub(r"^```[a-zA-Z]*\s*|\s*```$", "", raw).strip()
        data = json.loads(raw)
        items = data.get("items") if isinstance(data, dict) else None
        if not isinstance(items, list):
            return []
        valid: list[dict[str, Any]] = []
        for item in items[:2]:
            if not isinstance(item, dict):
                continue
            content = str(item.get("content") or "").strip()
            if len(content) < 4:
                continue
            try:
                conf = float(item.get("confidence", 0.0))
            except (TypeError, ValueError):
                conf = 0.0
            if conf < _MIN_AUTO_CONFIDENCE:
                continue
            cat = str(item.get("category") or "other").strip()
            if cat not in MEMORY_CATEGORIES:
                cat = "other"
            action = "update" if item.get("action") == "update" and item.get("target_id") else "add"
            valid.append({
                "action": action,
                "target_id": str(item.get("target_id") or "").strip() or None,
                "category": cat,
                "content": content[:500],
                "confidence": min(1.0, conf),
            })
        return valid
    except Exception:  # noqa: BLE001 - Background memory extraction must never disrupt turns.
        logger.debug("Background LLM memory extraction skipped/failed", exc_info=True)
        return []


class MemoryModule(AgentModule):
    name = "memory"
    label = "长期记忆"
    description = "通用跨会话长期记忆能力，支持用户手动管理、Agent 主动读写与对话自动提取"
    default_enabled = True

    def register_routes(self, ctx: ModuleContext) -> None:
        router = APIRouter()
        scoped_db = ctx.scoped_db

        @router.get("/api/memories/settings")
        def get_memory_settings(request: Request, db=scoped_db):
            user = principal(db, request)
            return {"auto_extract": _get_auto_extract(db, user.id)}

        @router.patch("/api/memories/settings")
        def update_memory_settings(body: MemorySettingUpdate, request: Request, db=scoped_db):
            user = principal(db, request)
            row = db.get(UserMemorySetting, user.id)
            at = now()
            if row is None:
                row = UserMemorySetting(user_id=user.id, auto_extract=body.auto_extract, updated_at=at)
                db.add(row)
            else:
                row.auto_extract = body.auto_extract
                row.updated_at = at
            db.commit()
            return {"auto_extract": bool(row.auto_extract)}

        @router.get("/api/memories")
        def list_memories(request: Request, category: str | None = None, db=scoped_db):
            user = principal(db, request)
            stmt = select(UserMemory).where(UserMemory.user_id == user.id)
            if category and category in MEMORY_CATEGORIES:
                stmt = stmt.where(UserMemory.category == category)
            rows = db.scalars(stmt.order_by(UserMemory.updated_at.desc(), UserMemory.id.desc())).all()
            return [_memory_json(row) for row in rows]

        @router.post("/api/memories", status_code=201)
        def create_memory(body: MemoryCreate, request: Request, db=scoped_db):
            user = principal(db, request)
            row, _ = upsert_user_memory(
                db,
                user_id=user.id,
                content=body.content,
                category=body.category,
                source="manual",
                confidence=1.0,
            )
            row.enabled = body.enabled
            db.commit()
            db.refresh(row)
            return _memory_json(row)

        @router.patch("/api/memories/{memory_id}")
        def update_memory(memory_id: str, body: MemoryUpdate, request: Request, db=scoped_db):
            user = principal(db, request)
            row = db.scalar(
                select(UserMemory).where(UserMemory.id == memory_id, UserMemory.user_id == user.id)
            )
            if row is None:
                raise HTTPException(404, "找不到该条记忆")
            if body.category is not None:
                row.category = body.category
            if body.content is not None:
                row.content = body.content
            if body.enabled is not None:
                row.enabled = body.enabled
            row.updated_at = now()
            db.commit()
            db.refresh(row)
            return _memory_json(row)

        @router.delete("/api/memories/{memory_id}", status_code=204)
        def delete_memory(memory_id: str, request: Request, db=scoped_db):
            user = principal(db, request)
            row = db.scalar(
                select(UserMemory).where(UserMemory.id == memory_id, UserMemory.user_id == user.id)
            )
            if row is None:
                raise HTTPException(404, "找不到该条记忆")
            db.delete(row)
            db.commit()

        ctx.app.include_router(router)

    def build_prompt_context(self, ctx: ToolBuildContext) -> str | None:
        with ctx.sessions() as db:
            rows = db.scalars(
                select(UserMemory)
                .where(UserMemory.user_id == ctx.user_id, UserMemory.enabled.is_(True))
                .order_by(UserMemory.updated_at.desc(), UserMemory.id.desc())
                .limit(60)
            ).all()
        if not rows:
            return None
        selected = rank_memories(rows, ctx.user_text, _MAX_INJECTED_ITEMS)
        lines: list[str] = []
        used = 0
        for row in selected:
            label = MEMORY_CATEGORIES.get(row.category, row.category)
            line = f"- [{label}] {row.content}"
            if used + len(line) > _MAX_INJECTED_CHARS:
                break
            lines.append(line)
            used += len(line)
        if not lines:
            return None
        return (
            "【用户长期记忆（跨会话背景与偏好；若本轮用户有新要求，以本轮为准）】\n"
            + "\n".join(lines)
        )

    def register_tools(self, registry: ToolRegistry, ctx: ToolBuildContext) -> None:
        sessions = ctx.sessions

        def _search_memory(args: SearchMemoryArgs, exec_ctx: ToolExecutionContext) -> ToolResult:
            with sessions() as db:
                stmt = select(UserMemory).where(
                    UserMemory.user_id == exec_ctx.user_id,
                    UserMemory.enabled.is_(True),
                )
                if args.category:
                    stmt = stmt.where(UserMemory.category == args.category)
                rows = db.scalars(
                    stmt.order_by(UserMemory.updated_at.desc(), UserMemory.id.desc()).limit(100)
                ).all()
                ranked = rank_memories(rows, args.query, args.limit)
                return ToolResult(
                    content={
                        "memories": [
                            {"id": r.id, "category": r.category, "content": r.content}
                            for r in ranked
                        ]
                    }
                )

        async def _save_memory(args: SaveMemoryArgs, exec_ctx: ToolExecutionContext) -> ToolResult:
            with sessions.begin() as db:
                row, created = upsert_user_memory(
                    db,
                    user_id=exec_ctx.user_id,
                    content=args.content,
                    category=args.category,
                    source="tool",
                    confidence=0.95,
                    conversation_id=exec_ctx.conversation_id,
                )
                payload = _memory_json(row)
            await exec_ctx.emit_progress("已保存长期记忆")
            return ToolResult(content={"created": created, "memory": payload})

        def _delete_memory(args: DeleteMemoryArgs, exec_ctx: ToolExecutionContext) -> ToolResult:
            with sessions.begin() as db:
                row = db.scalar(
                    select(UserMemory).where(
                        UserMemory.id == args.memory_id,
                        UserMemory.user_id == exec_ctx.user_id,
                    )
                )
                if row is None:
                    return ToolResult(content={"error": "找不到指定记忆"})
                db.delete(row)
            return ToolResult(content={"deleted": True, "memory_id": args.memory_id})

        registry.register(
            ToolDef(
                name="search_memory",
                description="检索当前用户的跨会话长期记忆（偏好习惯、背景身份、事实信息、目标计划等）。",
                parameters_model=SearchMemoryArgs,
                handler=_search_memory,
                max_calls_per_turn=3,
                source="memory",
            )
        )
        registry.register(
            ToolDef(
                name="save_memory",
                description="保存一条值得跨会话记住的用户长期记忆（如沟通偏好、背景信息或长期有效事实）。",
                parameters_model=SaveMemoryArgs,
                handler=_save_memory,
                max_calls_per_turn=3,
                source="memory",
            )
        )
        registry.register(
            ToolDef(
                name="delete_memory",
                description="当用户明确要求遗忘某条旧记忆时，按 ID 删除该记忆。",
                parameters_model=DeleteMemoryArgs,
                handler=_delete_memory,
                max_calls_per_turn=3,
                source="memory",
            )
        )

    async def on_execution_completed(self, ctx: ExecutionCompletedContext) -> None:
        user_text = (ctx.user_text or "").strip()
        if len(user_text) < 6:
            return
        with ctx.sessions() as db:
            if not _get_auto_extract(db, ctx.user_id):
                return
            count = db.scalar(select(func.count(UserMemory.id)).where(UserMemory.user_id == ctx.user_id)) or 0
            if count >= _MAX_USER_MEMORIES:
                return
            existing_rows = db.scalars(
                select(UserMemory)
                .where(UserMemory.user_id == ctx.user_id, UserMemory.enabled.is_(True))
                .order_by(UserMemory.updated_at.desc(), UserMemory.id.desc())
                .limit(25)
            ).all()
            existing_snap = [
                {"id": r.id, "category": r.category, "content": r.content}
                for r in existing_rows
            ]
            extract_model = ctx.text_model
            if ctx.worker is not None:
                resolved = runtime_text_provider(db, ctx.worker, ctx.settings, slot="memory_extract")
                if isinstance(resolved, Model):
                    extract_model = bind(ctx.settings, "memory_extract", resolved)

        llm_items = await _extract_memories_with_llm(
            extract_model,
            user_text,
            ctx.assistant_text or "",
            existing_snap,
        )

        # Fall back to deterministic explicit extraction if LLM returned nothing
        explicit_items = [] if llm_items else extract_explicit_memories(user_text)
        if not llm_items and not explicit_items:
            return

        with ctx.sessions.begin() as db:
            if not _get_auto_extract(db, ctx.user_id):
                return
            for item in llm_items:
                if item["action"] == "update" and item["target_id"]:
                    target = db.scalar(
                        select(UserMemory).where(
                            UserMemory.id == item["target_id"],
                            UserMemory.user_id == ctx.user_id,
                        )
                    )
                    if target is not None:
                        target.content = item["content"]
                        target.category = item["category"]
                        target.confidence = item["confidence"]
                        target.source = "auto"
                        target.source_conversation_id = ctx.conversation_id
                        target.updated_at = now()
                        continue
                upsert_user_memory(
                    db,
                    user_id=ctx.user_id,
                    content=item["content"],
                    category=item["category"],
                    source="auto",
                    confidence=item["confidence"],
                    conversation_id=ctx.conversation_id,
                )
            for category, content in explicit_items:
                upsert_user_memory(
                    db,
                    user_id=ctx.user_id,
                    content=content,
                    category=category,
                    source="auto",
                    confidence=0.85,
                    conversation_id=ctx.conversation_id,
                )

    def describe(self, ctx: ModuleContext | None = None) -> dict[str, Any]:
        return {"categories": list(MEMORY_CATEGORIES.keys())}
