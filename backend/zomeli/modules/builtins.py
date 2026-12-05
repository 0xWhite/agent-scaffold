"""Descriptor modules for existing capabilities (media generation, material library)."""
from __future__ import annotations

from ..routes import library_router
from .registry import AgentModule, ModuleContext


class MediaModule(AgentModule):
    name = "media"
    label = "多模态媒体"
    description = "图片、封面生成与修改，以及异步视频生成能力"
    default_enabled = True

    def describe(self, ctx: ModuleContext | None = None) -> dict:
        if ctx is None or ctx.worker is None:
            return {"image_configured": False, "video_configured": False}
        return {
            "image_configured": bool(getattr(ctx.worker, "images", None)),
            "video_configured": bool(getattr(ctx.worker, "videos", None)),
        }


class LibraryModule(AgentModule):
    name = "library"
    label = "资料库"
    description = "用户素材库、生成资产沉淀与历史复用"
    default_enabled = True

    def __init__(self, *, attachment_content=None) -> None:
        self._attachment_content = attachment_content

    def register_routes(self, ctx: ModuleContext) -> None:
        parser = self._attachment_content or ctx.extra.get("attachment_content")
        if parser is not None:
            ctx.app.include_router(library_router(ctx.scoped_db, attachment_content=parser))
