from datetime import UTC, datetime
from typing import Literal

from fastapi import HTTPException
from sqlalchemy import select

from .common import timestamp
from .db import Artifact, Asset, Conversation, Execution, ExecutionEvent, LibraryMaterial, Revision
from .store import get_conversation

LibraryKind = Literal["note", "image", "video"]


def page(rows, offset, limit):
    return {"items": rows[:limit], "next_offset": offset + limit if len(rows) > limit else None}


def filtered(query, title, at, key, search, after, offset, limit):
    if search:
        query = query.where(title.icontains(search.strip(), autoescape=True))
    if after is not None:
        after = after.astimezone(UTC).replace(tzinfo=None) if after.tzinfo else after
        query = query.where(at >= after)
    return query.order_by(at.desc(), key.desc()).offset(offset).limit(limit + 1)


def history_note(artifact_id, version, data, created_at):
    return {
        "id": artifact_id, "kind": "note", "name": data["title"], "summary": data["body"][:240],
        "version": version, "created_at": timestamp(created_at),
    }


def history_media(kind, key, name, created_at, duration, has_poster=True):
    return {
        "id": key, "kind": kind, "name": name, "created_at": timestamp(created_at),
        "preview_url": f"/api/assets/{key}",
        **({"poster_url": f"/api/assets/{key}?thumbnail=true"} if kind != "video" or has_poster else {}),
        **({"duration": duration} if kind == "video" else {}),
    }


def material_source_key(kind, key, revision=None):
    return f"{kind}:{key}:{revision.version}" if revision else f"{kind}:{key}"


def list_history(db, user_id, kind, search: str, after: datetime | None, offset: int, limit: int):
    if kind == "note":
        query = select(Artifact.id, Revision.version, Revision.data, Artifact.created_at).join(
            Conversation, Conversation.id == Artifact.conversation_id
        ).join(Revision, (Revision.artifact_id == Artifact.id) & (Revision.version == Artifact.current_version)).where(
            Conversation.user_id == user_id, Artifact.kind == "draft"
        )
        rows = [history_note(*row) for row in db.execute(filtered(
            query, Revision.data["title"].as_string(), Artifact.created_at, Artifact.id, search, after, offset, limit
        ))]
    else:
        has_poster = (Asset.poster.is_not(None) | Asset.poster_key.is_not(None)).label("has_poster")
        query = select(Asset.id, Asset.name, Asset.generated_at, Asset.duration, has_poster).join(
            Conversation, Conversation.id == Asset.conversation_id
        ).where(Conversation.user_id == user_id, Asset.use == "generated", Asset.generated_at.is_not(None),
                Asset.mime.startswith(f"{kind}/"))
        rows = [history_media(kind, *row) for row in db.execute(filtered(
            query, Asset.name, Asset.generated_at, Asset.id, search, after, offset, limit
        ))]
    return page(rows, offset, limit)


def _get_history_item_with_conversation(db, user_id, kind, key, version=None):
    if kind == "note":
        artifact = db.get(Artifact, key)
        if not artifact or artifact.kind != "draft":
            raise HTTPException(404, "找不到笔记")
        conversation = get_conversation(db, artifact.conversation_id, user_id, include_deleted=True)
        revision = db.get(Revision, (key, version or artifact.current_version))
        if not revision:
            raise HTTPException(404, "找不到笔记版本")
        return artifact, revision, conversation
    if kind in {"image", "video"}:
        has_poster = (Asset.poster.is_not(None) | Asset.poster_key.is_not(None)).label("has_poster")
        item = db.execute(select(
            Asset.id, Asset.name, Asset.generated_at, Asset.conversation_id, Asset.source_artifact_id,
            Asset.source_version, Asset.mime, Asset.duration, has_poster,
        ).where(Asset.id == key, Asset.use == "generated", Asset.generated_at.is_not(None),
                Asset.mime.startswith(f"{kind}/"))).one_or_none()
        if item:
            conversation = get_conversation(db, item.conversation_id, user_id, include_deleted=True)
            return item, None, conversation
    raise HTTPException(404, "找不到资产")


def get_history_item(db, user_id, kind, key, version=None):
    item, revision, _ = _get_history_item_with_conversation(db, user_id, kind, key, version)
    return item, revision


def source_request(db, conversation_id, artifact_id, version):
    payloads = db.scalars(select(Execution.payload).join(
        ExecutionEvent, ExecutionEvent.execution_id == Execution.id
    ).where(
        Execution.conversation_id == conversation_id, Execution.status == "succeeded", ExecutionEvent.kind == "artifact",
        ExecutionEvent.data[("artifact", "id")].as_string() == artifact_id,
        ExecutionEvent.data[("artifact", "version")].as_integer() == version,
    ).order_by(ExecutionEvent.id.desc()).limit(1))
    return next((payload.get("text") for payload in payloads), None)


def history_detail(db, user_id, kind, key, version):
    item, revision, conversation = _get_history_item_with_conversation(db, user_id, kind, key, version)
    if revision:
        versions = db.execute(select(Revision.version, Revision.origin, Revision.created_at).where(
            Revision.artifact_id == key
        ).order_by(Revision.version.desc())).all()
        detail = {
            **history_note(key, revision.version, revision.data, item.created_at),
            "body": revision.data["body"],
            "versions": [{"version": v, "origin": origin, "created_at": timestamp(at)} for v, origin, at in versions],
        }
        source_id, source_version = key, revision.version
    else:
        detail = {**history_media(kind, key, item.name, item.generated_at, item.duration, item.has_poster),
                  "download_url": f"/api/assets/{key}?download=true"}
        source_id, source_version = item.source_artifact_id, item.source_version
    return {
        **detail, "conversation": {"id": conversation.id, "title": conversation.title} if conversation.deleted_at is None else None,
        "saved": db.scalar(select(LibraryMaterial.id).where(
            LibraryMaterial.user_id == user_id, LibraryMaterial.source_key == material_source_key(kind, key, revision)
        )) is not None,
        "request": source_request(db, conversation.id, source_id, source_version)
        if source_id and source_version else None,
    }
