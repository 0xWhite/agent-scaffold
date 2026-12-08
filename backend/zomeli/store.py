import hashlib
import json

from fastapi import HTTPException
from sqlalchemy import select, tuple_, update
from sqlalchemy.exc import IntegrityError, OperationalError

from .common import timestamp
from .db import (
    Artifact,
    Asset,
    Conversation,
    Execution,
    ExecutionEvent,
    Ledger,
    Message,
    PackageReservation,
    Revision,
    now,
    uid,
)
from .i18n import translate_progress
from .packages import reserve_points, settle_points

ACTIVE = {"queued", "running", "waiting_approval"}


def get_conversation(db, key, user_id, *, include_deleted=False):
    row = db.get(Conversation, key)
    if not row or row.user_id != user_id or (row.deleted_at is not None and not include_deleted):
        raise HTTPException(404, "找不到对话")
    return row


def get_execution(db, key, user_id):
    row = db.get(Execution, key)
    if not row or row.user_id != user_id:
        raise HTTPException(404, "找不到执行记录")
    get_conversation(db, row.conversation_id, user_id)
    return row


def get_artifact(db, key, user_id, *, include_deleted=False):
    row = db.get(Artifact, key)
    if not row:
        raise HTTPException(404, "找不到成果")
    get_conversation(db, row.conversation_id, user_id, include_deleted=include_deleted)
    return row


def revision_json(row):
    return {
        "version": row.version,
        "data": row.data,
        "origin": row.origin,
        "created_at": timestamp(row.created_at),
    }


def artifact_json(db, row):
    return {"id": row.id, "kind": row.kind, **revision_json(db.get(Revision, (row.id, row.current_version)))}


def artifacts_json(db, rows):
    if not rows:
        return []
    keys = [(row.id, row.current_version) for row in rows]
    revisions = {
        (rev.artifact_id, rev.version): rev
        for rev in db.scalars(select(Revision).where(tuple_(Revision.artifact_id, Revision.version).in_(keys)))
    }
    return [{"id": row.id, "kind": row.kind, **revision_json(revisions[(row.id, row.current_version)])} for row in rows]


def execution_json(row):
    replay = row.payload.get("regenerate", {})
    return {
        **{key: getattr(row, key) for key in ("id", "conversation_id", "status", "price", "error", "request_id", "parent_id")},
        **({"regenerating": replay.get("source") or replay["replace"]} if replay else {}),
        **({"retryable": False} if row.status in {"failed", "interrupted", "cancelled"} and row.video_started_at is not None else {}),
    }


def append_event(db, key, kind, **data):
    db.add(ExecutionEvent(execution_id=key, kind=kind, data=data))


def write_revision(db, artifact, expected, data, origin):
    next_version = expected + 1
    changed = db.execute(
        update(Artifact)
        .where(Artifact.id == artifact.id, Artifact.current_version == expected)
        .values(current_version=next_version)
    ).rowcount
    if not changed:
        raise HTTPException(409, "成果已更新，请刷新后再试")
    db.add(Revision(artifact_id=artifact.id, version=next_version, data=data, origin=origin))
    db.flush()
    return artifact_json(db, artifact)


def new_artifact(db, key, kind, data):
    artifact = Artifact(id=uid(), conversation_id=key, kind=kind)
    db.add(artifact)
    db.flush()
    db.add(Revision(artifact_id=artifact.id, version=1, data=data, origin="agent"))
    db.flush()
    return artifact_json(db, artifact)


def save_answer(db, row, content):
    replay = row.payload.get("regenerate")
    if replay and "replace" in replay:
        changed = db.execute(update(Message).where(
            Message.conversation_id == row.conversation_id, Message.role == "assistant",
            Message.execution_id == replay["replace"],
        ).values(execution_id=row.id, content=content)).rowcount
        if changed != 1:
            raise HTTPException(409, "该回答已更新，请刷新后再试")
    else:
        db.add(Message(conversation_id=row.conversation_id, execution_id=row.id, role="assistant", content=content))


def quoted_answer(db, conversation_id, execution_id):
    source = db.get(Execution, execution_id)
    if not source or source.conversation_id != conversation_id or source.status != "succeeded":
        raise HTTPException(404, "找不到此对话中的引用回答")
    events = db.scalars(select(ExecutionEvent).where(ExecutionEvent.execution_id == execution_id,
                        ExecutionEvent.kind.in_(("message", "artifact"))).order_by(ExecutionEvent.id))
    quote = {}
    for event in events:
        if event.kind == "message":
            quote["text"] = event.data.get("content", "")[:12000]
        else:
            artifact = event.data.get("artifact", {})
            data = artifact.get("data", {})
            quote["artifact"] = {k: data[k] for k in ("title", "images", "video", "angles") if k in data}
            if "body" in data:
                quote["artifact"]["body"] = data["body"][:12000]
    if not quote:
        raise HTTPException(404, "没有可引用的回答")
    return quote


def enqueue(db, conversation, user, turn, price, parent_id=None, *, local_reply=None, regenerate=None, inferred_target=False, locale="zh"):
    payload = turn.model_dump(exclude={"request_id"}, mode="json")
    if not turn.quote_execution_id:
        payload.pop("quote_execution_id", None)  # Preserve existing request fingerprints.
    if not turn.skill_ids:
        payload.pop("skill_ids", None)  # Preserve existing request fingerprints.
    if turn.tool_policy is None:
        payload.pop("tool_policy", None)  # Preserve existing request fingerprints.
    if regenerate:
        payload["regenerate"] = regenerate
    fingerprint = hashlib.sha256(json.dumps([conversation.id, parent_id, payload], sort_keys=True).encode()).hexdigest()
    existing_query = select(Execution).where(Execution.user_id == user.id, Execution.request_id == turn.request_id)

    def existing_run():
        existing = db.scalar(existing_query)
        if existing and existing.request_hash != fingerprint:
            raise HTTPException(409, "该请求标识已用于其他内容")
        return existing

    existing = existing_run()
    if existing:
        return existing
    if locale == "en":
        payload["locale"] = "en"
    if inferred_target:
        payload["inferred_target"] = True
    if turn.quote_execution_id:
        if turn.target:
            raise HTTPException(422, "一次只能引用一条回答或一个成果")
        payload["quoted_answer"] = quoted_answer(db, conversation.id, turn.quote_execution_id)
    attachment_ids = payload["attachment_ids"]
    if attachment_ids:
        found_ids = set(db.scalars(select(Asset.id).where(
            Asset.id.in_(attachment_ids), Asset.conversation_id == conversation.id, Asset.use == "attachment",
        )))
        if any(key not in found_ids for key in attachment_ids):
            raise HTTPException(404, "找不到附件")
    if turn.target:
        artifact = get_artifact(db, turn.target.artifact_id, user.id)
        if artifact.conversation_id != conversation.id:
            raise HTTPException(404, "找不到当前对话中的成果")
        if not regenerate and artifact.current_version != turn.target.version:
            raise HTTPException(409, "成果已更新，请重新选择")
        if turn.target.field == "angle":
            revision = db.get(Revision, (artifact.id, turn.target.version))
            if artifact.kind != "research" or turn.target.item_id not in {
                str(index) for index, _ in enumerate(revision.data["angles"])
            }:
                raise HTTPException(422, "找不到选中的研究角度")
        if turn.target.field == "image":
            revision = db.get(Revision, (artifact.id, turn.target.version))
            if artifact.kind != "cover" or not any(item["id"] == turn.target.item_id for item in revision.data["images"]):
                raise HTTPException(422, "找不到选中的封面")
    key = uid()
    try:
        claimed = db.execute(
            update(Conversation)
            .where(Conversation.id == conversation.id, Conversation.deleted_at.is_(None), Conversation.active_execution.is_(None))
            .values(active_execution=key, updated_at=now())
        ).rowcount
        if not claimed:
            db.rollback()
            existing = existing_run()
            if existing:
                return existing
            raise HTTPException(409, "当前对话已有任务在执行")
        if regenerate and not db.scalar(select(Message.id).where(Message.conversation_id == conversation.id,
                Message.execution_id == (regenerate.get("source") or regenerate["replace"]), Message.role == "assistant")):
            raise HTTPException(409, "原回答已更新，请刷新后再试")
        grant_id, package_amount = reserve_points(db, user.id, price) if local_reply is None else (None, 0)
        row = Execution(
            id=key,
            conversation_id=conversation.id,
            user_id=user.id,
            request_id=turn.request_id,
            request_hash=fingerprint,
            payload=payload if local_reply is None else {**payload, "local_info": True},
            price=price if local_reply is None else 0,
            parent_id=parent_id,
        )
        db.add(row)
        db.flush()
        if grant_id:
            db.add(PackageReservation(execution_id=key, grant_id=grant_id, amount=package_amount))
        # A one-click resend appends one user turn. Retrying that run must not append another.
        if not parent_id or (regenerate and regenerate.get("source") == parent_id):
            if conversation.title == "新对话" and not db.scalar(
                select(Message.id).where(Message.conversation_id == conversation.id).limit(1)
            ):
                conversation.title = turn.text[:40]
            db.add(Message(conversation_id=conversation.id, execution_id=key, role="user", content=turn.text))
        if local_reply is None:
            exec_locale = "en" if isinstance(payload, dict) and payload.get("locale") == "en" else "zh"
            append_event(db, key, "status", status="queued", label=translate_progress("已收到请求", exec_locale))
        else:
            save_answer(db, row, local_reply)
            append_event(db, key, "message", content=local_reply)
            settle(db, row, "succeeded", state_already_locked=True)
        db.commit()
        return row
    except (IntegrityError, OperationalError):
        db.rollback()
        existing = existing_run()
        if existing:
            return existing
        raise HTTPException(409, "请求未提交，请稍后重试") from None


def settle(db, row, status, error=None, *, charge=False, state_already_locked=False, stale_before=None):
    if not state_already_locked:
        condition = Execution.status.in_(ACTIVE)
        if stale_before is not None:
            condition = (Execution.status == "running") & (Execution.updated_at < stale_before)
        claimed = db.execute(
            update(Execution)
            .where(Execution.id == row.id, condition)
            .values(status=status, error=error, updated_at=now())
        ).rowcount
        if not claimed:
            return False
    else:
        row.status, row.error, row.updated_at = status, error, now()
    db.execute(
        update(Conversation)
        .where(Conversation.id == row.conversation_id, Conversation.active_execution == row.id)
        .values(active_execution=None, updated_at=now())
    )
    cost = row.price if charge else 0
    settle_points(db, row, cost)
    if cost:
        db.add(Ledger(user_id=row.user_id, execution_id=row.id, amount=-cost, reason="agent_execution"))
    append_event(db, row.id, "status", status=status, error=error, charged=cost)
    return True
