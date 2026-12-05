import base64
from datetime import datetime

from sqlalchemy import or_, select, tuple_

from .db import Artifact, Asset, Execution, ExecutionEvent, Message, Revision
from .editing import idea_ordinal
from .materials import PRICE_LABELS, PRODUCT_PREFIXES, brief_update_kind
from .providers import ProviderError
from .storage import load_blob

HISTORY_LIMIT = 24
ORIGINAL_MESSAGE_LIMIT = 6
RECENT_USER_MESSAGE_LIMIT = 12
ORIGINAL_ATTACHMENT_LIMIT = 4
ATTACHMENT_LIMIT = 12


def before_original(row, column):
    replay = row.payload.get("regenerate")
    return (column < datetime.fromisoformat(replay["before"]),) if replay else ()


def context_revision(db, row, artifact):
    if not row.payload.get("regenerate"):
        return db.get(Revision, (artifact.id, artifact.current_version))
    return db.scalar(
        select(Revision)
        .where(Revision.artifact_id == artifact.id, *before_original(row, Revision.created_at))
        .order_by(Revision.version.desc())
        .limit(1)
    )


def creative_messages(row):
    local_info = select(Execution.id).where(
        Execution.id == Message.execution_id, Execution.payload["local_info"].as_boolean().is_(True),
    ).exists()
    return (
        Message.conversation_id == row.conversation_id,
        Message.execution_id != row.id,
        ~local_info,
        *before_original(row, Message.created_at),
    )


def user_materials(db, row):
    user_messages = select(Message.id, Message.content).where(
        *creative_messages(row), Message.role == "user",
    )
    first = db.execute(user_messages.order_by(Message.id).limit(ORIGINAL_MESSAGE_LIMIT)).all()
    last = db.execute(user_messages.order_by(Message.id.desc()).limit(RECENT_USER_MESSAGE_LIMIT)).all()
    excerpts = {item.id: item.content[:1600] for item in last}
    excerpts.update({item.id: item.content[:4000] for item in first})
    # Keep the latest explicit correction and the product declaration that bounds it.
    updates = user_messages.where(or_(*(
        Message.content.startswith(prefix) for prefix in (*PRICE_LABELS, *PRODUCT_PREFIXES)
    ))).order_by(Message.id.desc()).execution_options(yield_per=32)
    with db.execute(updates) as items:
        saw_price = False
        for item in items:
            kind = brief_update_kind(item.content)
            if kind == "product":
                excerpts.setdefault(item.id, item.content[:4000])
                break
            if kind == "price" and not saw_price:
                excerpts.setdefault(item.id, item.content)
                saw_price = True
    return [excerpts[key] for key in sorted(excerpts)]


def material_assets(db, row):
    with_attachments = select(Execution.payload).where(
        Execution.conversation_id == row.conversation_id,
        Execution.id != row.id, *before_original(row, Execution.created_at),
        Execution.payload[("attachment_ids", 0)].as_string().is_not(None),
    )
    early = db.scalars(with_attachments.order_by(Execution.created_at, Execution.id).limit(ORIGINAL_ATTACHMENT_LIMIT))
    recent = db.scalars(with_attachments.order_by(Execution.created_at.desc(), Execution.id.desc()).limit(ATTACHMENT_LIMIT))
    original_ids = list(dict.fromkeys(asset_id for turn in early for asset_id in turn["attachment_ids"]))
    return list(dict.fromkeys([
        *row.payload["attachment_ids"],
        *original_ids[:ORIGINAL_ATTACHMENT_LIMIT],
        *(asset_id for turn in recent for asset_id in turn["attachment_ids"]),
    ]))[:ATTACHMENT_LIMIT]


def numbered_idea_context(db, history, text):
    ordinal = idea_ordinal(text)
    if ordinal is None:
        return {}
    reply = next((message for message in history if message.role == "assistant"), None)
    if not reply:
        return {}
    stored_reply = db.scalar(
        select(ExecutionEvent.data)
        .where(ExecutionEvent.execution_id == reply.execution_id, ExecutionEvent.kind == "message")
        .order_by(ExecutionEvent.id.desc()).limit(1)
    )
    ideas = (stored_reply or {}).get("ideas", [])
    if not ideas:
        return {}
    if ordinal < 1 or ordinal > len(ideas):
        return {"unavailable_idea_selection": ideas}
    return {"selected_idea": ideas[ordinal - 1]}


def build_context(db, row):
    artifacts = db.scalars(
        select(Artifact)
        .where(Artifact.conversation_id == row.conversation_id, *before_original(row, Artifact.created_at))
        .order_by(Artifact.created_at.desc())
        .limit(12)
    ).all()
    history = db.scalars(
        select(Message)
        .where(*creative_messages(row))
        .order_by(Message.id.desc())
        .limit(HISTORY_LIMIT)
    ).all()
    payload = row.payload
    images = []
    materials = []
    asset_ids = material_assets(db, row)
    assets_by_id = {
        item.id: item
        for item in db.scalars(
            select(Asset).where(
                Asset.id.in_(asset_ids),
                Asset.conversation_id == row.conversation_id,
                Asset.use == "attachment",
            )
        )
    } if asset_ids else {}
    for asset_id in asset_ids:
        attachment = assets_by_id.get(asset_id)
        if attachment:
            text = attachment.text[:6000]
            video = attachment.mime.startswith("video/")
            if video:
                text = f"视频时长 {attachment.duration} 秒；仅提供首帧预览，未提供后续画面及音频。"
            if len(images) < 4 and (video or attachment.mime.startswith("image/")):
                data = (
                    load_blob(attachment.poster, attachment.poster_key)
                    if video
                    else load_blob(attachment.data, attachment.data_key)
                )
                if data:
                    encoded = base64.b64encode(data).decode()
                    images.append(f"data:{'image/jpeg' if video else attachment.mime};base64,{encoded}")
            materials.append({"name": attachment.name, "text": text})
    target = payload["target"]
    sole_draft = None
    if not target:
        drafts = db.scalars(
            select(Artifact)
            .where(Artifact.conversation_id == row.conversation_id, Artifact.kind == "draft", *before_original(row, Artifact.created_at))
            .limit(2)
        ).all()
        if len(drafts) == 1:
            sole_draft = {"artifact_id": drafts[0].id, "version": context_revision(db, row, drafts[0]).version}
            if drafts[0] not in artifacts:
                artifacts.append(drafts[0])
    if target:
        selected = db.get(Artifact, target["artifact_id"])
        if not selected or (not payload.get("regenerate") and selected.current_version != target["version"]):
            raise ProviderError("成果已更新，请重新选择后发送")
        if selected not in artifacts:
            artifacts.append(selected)
    summaries = []
    selected_angle = None
    revisions_by_key = {}
    if artifacts and not payload.get("regenerate"):
        rev_keys = [
            (artifact.id, target["version"] if target and target["artifact_id"] == artifact.id else artifact.current_version)
            for artifact in artifacts
        ]
        revisions_by_key = {
            (rev.artifact_id, rev.version): rev
            for rev in db.scalars(select(Revision).where(tuple_(Revision.artifact_id, Revision.version).in_(rev_keys)))
        }
    for artifact in artifacts:
        if target and target["artifact_id"] == artifact.id:
            revision = revisions_by_key.get((artifact.id, target["version"])) or db.get(Revision, (artifact.id, target["version"]))
        elif not payload.get("regenerate"):
            revision = revisions_by_key.get((artifact.id, artifact.current_version)) or db.get(Revision, (artifact.id, artifact.current_version))
        else:
            revision = context_revision(db, row, artifact)
        data = dict(revision.data)
        if target and target["field"] == "angle" and artifact.kind == "research":
            if target["artifact_id"] == artifact.id:
                index = int(target["item_id"])
                citations = data.get("angle_source_ids", [])
                evidence = data.get("angle_evidence", [])
                chosen_ids = citations[index] if index < len(citations) else []
                selected_angle = {
                    "angle": data["angles"][index],
                    "query": data["query"],
                    "sources": [source for source in data["sources"] if source["id"] in chosen_ids],
                    "limitation": data.get("limitation"),
                }
                if index < len(evidence):
                    selected_angle["evidence"] = evidence[index]
            continue
        if isinstance(data.get("body"), str) and not (target and target["artifact_id"] == artifact.id):
            data["body"] = data["body"][:2500]
        summaries.append({"id": artifact.id, "kind": artifact.kind, **data})
    idea_context = numbered_idea_context(db, history, payload["text"]) if not target and not payload.get("quoted_answer") else {}
    return {
        **idea_context,
        **({"quoted_answer": payload["quoted_answer"]} if payload.get("quoted_answer") else {}),
        "text": payload["text"],
        "history": [
            {"role": item.role, "content": item.content[:1600]}
            for item in reversed(history)
        ],
        "facts_from_user": user_materials(db, row),
        "materials": materials,
        "artifacts": summaries,
        "target": target,
        "selected_angle": selected_angle,
        "sole_draft": sole_draft,
        "images": images,
    }
