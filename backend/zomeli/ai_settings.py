"""Only model IDs and instructions are editable. Credentials and destinations remain deployment-owned."""
import os
from copy import copy

from sqlalchemy import select

from .db import AiSetting
from .providers import Model

SLOTS = {
    "chat": "对话与写作",
    "research": "调研整理",
    "skill_generate": "Skill 总结生成",
    "memory_extract": "长期记忆提炼",
    "embedding": "知识库向量",
    "image": "图片与封面",
    "video": "视频生成",
}
TEXT_FALLBACK_SLOTS = frozenset({"research", "skill_generate", "memory_extract"})
TEXT_SLOTS = frozenset({"chat", *TEXT_FALLBACK_SLOTS})


def active_settings(db):
    return dict(db.execute(select(AiSetting.key, AiSetting.active).where(AiSetting.active.is_not(None))).all())


def defaults(worker):
    chat = getattr(worker.model, "name", None) or getattr(worker.model, "configured_name", None)
    return {
        "chat": chat,
        "research": chat,
        "skill_generate": chat,
        "memory_extract": chat,
        "embedding": os.getenv("ZOMELI_EMBEDDING_MODEL", "").strip() or None,
        "image": getattr(worker.images, "model", None),
        "video": getattr(worker.videos, "model", None),
    }


def assignment(values, slot, fallback):
    return values.get(f"model.{slot}") or (values.get("model.chat") if slot in TEXT_FALLBACK_SLOTS else None) or fallback


def bind(values, slot, base):
    if isinstance(base, Model):
        provider = copy(base)
        provider.name = assignment(values, slot, base.name)
        provider.prompts = {k[7:]: v for k, v in values.items() if k.startswith("prompt.")}
        return provider
    if base and slot in {"image", "video"} and values.get(f"model.{slot}"):
        provider = copy(base)
        provider.model = values[f"model.{slot}"]
        return provider
    return base
