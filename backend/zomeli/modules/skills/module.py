"""Pluggable Skill module: single-file & multi-file skill packages, AI builder, restricted grants, and progressive agent tools."""
from __future__ import annotations

import re
from typing import Annotated, Any, Literal
from urllib.parse import quote

from fastapi import APIRouter, File, Form, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import delete, exists, func, or_, select, update

from ...agent_tools import ToolDef, ToolExecutionContext, ToolRegistry, ToolResult
from ...ai_settings import active_settings, bind
from ...auth import principal
from ...common import timestamp
from ...db import AgentSkill, AgentSkillFile, AgentSkillGrant, SkillCategory, User, now
from ...i18n import Locale, request_locale
from ...provider_catalog import runtime_text_provider
from ...providers import Model
from ..registry import AgentModule, ModuleContext, ToolBuildContext
from .package import (
    MAX_UPLOAD_BYTES,
    export_skill_package,
    generate_skill_draft,
    parse_uploaded_skill,
)

_KEY_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{1,58}$")
_MAX_INJECTED_SKILL_CHARS = 4000
_MAX_TOTAL_SKILL_CHARS = 9000
_MAX_SKILL_FILE_READ_CHARS = 8000


class SkillCreate(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    name_en: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] = ""
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] = ""
    description_en: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] = ""
    category: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)] = "通用"
    category_en: Annotated[str, StringConstraints(strip_whitespace=True, max_length=40)] = ""
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20000)]
    key: str | None = Field(default=None, max_length=64)
    enabled: bool = True


class AdminSkillCreate(SkillCreate):
    scope: Literal["global", "restricted"] = "global"
    user_ids: list[str] = Field(default_factory=list, max_length=500)


class SkillUpdate(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)] | None = None
    name_en: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] | None = None
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] | None = None
    description_en: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] | None = None
    category: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)] | None = None
    category_en: Annotated[str, StringConstraints(strip_whitespace=True, max_length=40)] | None = None
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20000)] | None = None
    enabled: bool | None = None


class AdminSkillUpdate(SkillUpdate):
    scope: Literal["global", "restricted"] | None = None
    user_ids: list[str] | None = Field(default=None, max_length=500)


class SkillGenerateRequest(BaseModel):
    prompt: Annotated[str, StringConstraints(strip_whitespace=True, min_length=4, max_length=6000)]


class SkillCategoryCreate(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
    name_en: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
    sort_order: int = Field(default=0, ge=-1000, le=10000)


class SkillCategoryUpdate(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)] | None = None
    name_en: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)] | None = None
    sort_order: int | None = Field(default=None, ge=-1000, le=10000)


class ListSkillsArgs(BaseModel):
    category: str | None = Field(default=None, max_length=40, description="可选分类筛选")


class ActivateSkillArgs(BaseModel):
    skill_id: str = Field(min_length=1, max_length=80, description="要加载的技能 ID（由 list_skills 返回）")


class ReadSkillFileArgs(BaseModel):
    skill_id: str = Field(min_length=1, max_length=80, description="技能 ID")
    path: str = Field(min_length=1, max_length=260, description="技能包内的相对文件路径，例如 references/guide.md")


class CreateSkillArgs(BaseModel):
    name: str = Field(min_length=1, max_length=80, description="简短技能名称")
    description: str = Field(default="", max_length=300, description="一句话适用场景说明")
    category: str = Field(default="通用", max_length=40, description="分类名称")
    content: str = Field(min_length=10, max_length=20000, description="结构化 Markdown 执行规范")


def _builtin_json(item: dict[str, str], *, locale: Locale = "zh", include_i18n: bool = False) -> dict[str, Any]:
    name_en = item.get("name_en", "")
    description_en = item.get("description_en", "")
    category_en = item.get("category_en", "")
    data: dict[str, Any] = {
        "id": item["id"],
        "key": item.get("key"),
        "scope": "builtin",
        "readonly": True,
        "name": (name_en or item["name"]) if (not include_i18n and locale == "en") else item["name"],
        "description": (description_en or item.get("description", "")) if (not include_i18n and locale == "en") else item.get("description", ""),
        "category": (category_en or item.get("category", "通用")) if (not include_i18n and locale == "en") else item.get("category", "通用"),
        "content": item["content"],
        "enabled": True,
        "file_count": 0,
        "granted_users": [],
        "created_at": None,
        "updated_at": None,
    }
    if include_i18n:
        data["name_en"] = name_en
        data["description_en"] = description_en
        data["category_en"] = category_en
    return data


def _skill_json(
    row: AgentSkill,
    *,
    viewer_user_id: str | None = None,
    file_count: int = 0,
    granted_users: list[dict[str, str]] | None = None,
    locale: Locale = "zh",
    include_i18n: bool = False,
) -> dict[str, Any]:
    readonly = viewer_user_id is not None and (row.scope != "personal" or row.user_id != viewer_user_id)
    name_en = getattr(row, "name_en", "") or ""
    description_en = getattr(row, "description_en", "") or ""
    category_en = getattr(row, "category_en", "") or ""
    use_en = not include_i18n and locale == "en"
    data: dict[str, Any] = {
        "id": row.id,
        "key": row.key,
        "scope": row.scope,
        "readonly": readonly,
        "name": (name_en or row.name) if use_en else row.name,
        "description": (description_en or row.description) if use_en else row.description,
        "category": (category_en or row.category) if use_en else row.category,
        "content": row.content,
        "enabled": row.enabled,
        "file_count": file_count,
        "granted_users": granted_users or [],
        "created_at": timestamp(row.created_at),
        "updated_at": timestamp(row.updated_at),
    }
    if include_i18n:
        data["name_en"] = name_en
        data["description_en"] = description_en
        data["category_en"] = category_en
    return data


def _file_counts_map(db, skill_ids: list[str]) -> dict[str, int]:
    if not skill_ids:
        return {}
    rows = db.execute(
        select(AgentSkillFile.skill_id, func.count(AgentSkillFile.id))
        .where(AgentSkillFile.skill_id.in_(skill_ids))
        .group_by(AgentSkillFile.skill_id)
    ).all()
    return {sid: int(cnt) for sid, cnt in rows}


def _grants_map(db, skill_ids: list[str]) -> dict[str, list[dict[str, str]]]:
    if not skill_ids:
        return {}
    rows = db.execute(
        select(AgentSkillGrant.skill_id, User.id, User.email)
        .join(User, User.id == AgentSkillGrant.user_id)
        .where(AgentSkillGrant.skill_id.in_(skill_ids))
        .order_by(User.email.asc())
    ).all()
    result: dict[str, list[dict[str, str]]] = {}
    for sid, uid, email in rows:
        result.setdefault(sid, []).append({"id": uid, "email": email})
    return result


def _sync_grants(db, skill_id: str, user_ids: list[str]) -> list[dict[str, str]]:
    cleaned = list(dict.fromkeys(u.strip() for u in user_ids if u and u.strip()))
    db.execute(delete(AgentSkillGrant).where(AgentSkillGrant.skill_id == skill_id))
    if not cleaned:
        return []
    users = db.scalars(select(User).where(User.id.in_(cleaned))).all()
    at = now()
    for user in users:
        db.add(AgentSkillGrant(skill_id=skill_id, user_id=user.id, created_at=at))
    return [{"id": u.id, "email": u.email} for u in users]


def _save_bundled_files(db, skill_id: str, files: list[dict[str, Any]]) -> int:
    if not files:
        return 0
    at = now()
    for item in files:
        db.add(
            AgentSkillFile(
                skill_id=skill_id,
                path=item["path"],
                mime=item["mime"],
                size=item["size"],
                content=item["content"],
                created_at=at,
            )
        )
    return len(files)


def _visible_to_user_clause(user_id: str, *, include_disabled_personal: bool = False):
    granted_subq = exists(
        select(AgentSkillGrant.id).where(
            AgentSkillGrant.skill_id == AgentSkill.id,
            AgentSkillGrant.user_id == user_id,
        )
    )
    personal_clause = (
        (AgentSkill.scope == "personal") & (AgentSkill.user_id == user_id)
        if include_disabled_personal
        else (AgentSkill.scope == "personal") & (AgentSkill.user_id == user_id) & (AgentSkill.enabled.is_(True))
    )
    return or_(
        (AgentSkill.scope == "global") & (AgentSkill.enabled.is_(True)),
        (AgentSkill.scope == "restricted") & (AgentSkill.enabled.is_(True)) & granted_subq,
        personal_clause,
    )


def _export_response(skill: dict[str, Any], files: list[dict[str, Any]]) -> Response:
    blob, media_type, filename = export_skill_package(skill, files)
    encoded = quote(filename)
    return Response(
        content=blob,
        media_type=media_type,
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{encoded}"},
    )


class SkillModule(AgentModule):
    name = "skills"
    label = "Skill 技能"
    description = "通用可插拔技能包（支持单文件 .md 与多文件 .zip 技能包、AI 生成、按用户授权与按需读取）"
    default_enabled = True

    def __init__(self, *, builtin_skills: tuple[dict[str, str], ...] | list[dict[str, str]] = ()) -> None:
        self._builtins: tuple[dict[str, str], ...] = tuple(builtin_skills)
        self._builtin_map: dict[str, dict[str, str]] = {item["id"]: item for item in self._builtins}

    def _list_visible_skills(
        self,
        db,
        user_id: str,
        *,
        include_disabled_personal: bool = False,
        locale: Locale = "zh",
    ) -> list[dict[str, Any]]:
        items = [_builtin_json(item, locale=locale) for item in self._builtins]
        rows = db.scalars(
            select(AgentSkill)
            .where(_visible_to_user_clause(user_id, include_disabled_personal=include_disabled_personal))
            .order_by(AgentSkill.scope.asc(), AgentSkill.updated_at.desc(), AgentSkill.id.desc())
        ).all()
        counts = _file_counts_map(db, [r.id for r in rows])
        items.extend(_skill_json(row, viewer_user_id=user_id, file_count=counts.get(row.id, 0), locale=locale) for row in rows)
        return items

    def _find_visible_skill(self, db, user_id: str, skill_id: str) -> dict[str, Any] | None:
        cleaned = skill_id.strip()
        if cleaned in self._builtin_map:
            return _builtin_json(self._builtin_map[cleaned])
        if f"builtin:{cleaned}" in self._builtin_map:
            return _builtin_json(self._builtin_map[f"builtin:{cleaned}"])
        row = db.scalar(
            select(AgentSkill).where(
                ((AgentSkill.id == cleaned) | (AgentSkill.key == cleaned)),
                _visible_to_user_clause(user_id, include_disabled_personal=False),
            )
        )
        if row is None:
            return None
        cnt = db.scalar(select(func.count(AgentSkillFile.id)).where(AgentSkillFile.skill_id == row.id)) or 0
        return _skill_json(row, viewer_user_id=user_id, file_count=int(cnt))

    def _list_skill_files(self, db, skill_id: str) -> list[dict[str, Any]]:
        rows = db.scalars(
            select(AgentSkillFile)
            .where(AgentSkillFile.skill_id == skill_id)
            .order_by(AgentSkillFile.path.asc())
        ).all()
        return [
            {
                "id": r.id,
                "path": r.path,
                "mime": r.mime,
                "size": r.size,
                "content": r.content,
            }
            for r in rows
        ]

    def _resolve_chat_model(self, ctx: ModuleContext, db) -> Model | None:
        worker = ctx.worker
        if worker is None:
            return None
        settings = active_settings(db)
        provider = runtime_text_provider(db, worker, settings, slot="skill_generate")
        if not isinstance(provider, Model):
            return None
        return bind(settings, "skill_generate", provider)

    def register_routes(self, ctx: ModuleContext) -> None:
        router = APIRouter()
        scoped_db = ctx.scoped_db

        @router.get("/api/skill-categories")
        def get_user_skill_categories(request: Request, db=scoped_db):
            principal(db, request)
            locale = request_locale(request)
            rows = db.scalars(
                select(SkillCategory).order_by(SkillCategory.sort_order.asc(), SkillCategory.created_at.asc())
            ).all()
            return [
                {
                    "id": r.id,
                    "name": r.name,
                    "name_en": r.name_en,
                    "label": (r.name_en or r.name) if locale == "en" else r.name,
                    "sort_order": r.sort_order,
                }
                for r in rows
            ]

        @router.get("/api/skills")
        def get_user_skills(request: Request, db=scoped_db):
            user = principal(db, request)
            return self._list_visible_skills(db, user.id, include_disabled_personal=True, locale=request_locale(request))

        @router.post("/api/skills", status_code=201)
        def create_personal_skill(body: SkillCreate, request: Request, db=scoped_db):
            user = principal(db, request)
            count = db.scalar(
                select(func.count(AgentSkill.id)).where(
                    AgentSkill.scope == "personal", AgentSkill.user_id == user.id
                )
            ) or 0
            if count >= 50:
                raise HTTPException(422, "个人技能数量已达上限（50 个）")
            at = now()
            row = AgentSkill(
                scope="personal",
                user_id=user.id,
                name=body.name,
                description=body.description,
                category=body.category,
                content=body.content,
                enabled=body.enabled,
                created_at=at,
                updated_at=at,
            )
            db.add(row)
            db.commit()
            db.refresh(row)
            return _skill_json(row, viewer_user_id=user.id, file_count=0)

        @router.post("/api/skills/import", status_code=201)
        async def import_personal_skill(request: Request, file: UploadFile = File(...), db=scoped_db):
            user = principal(db, request)
            count = db.scalar(
                select(func.count(AgentSkill.id)).where(
                    AgentSkill.scope == "personal", AgentSkill.user_id == user.id
                )
            ) or 0
            if count >= 50:
                raise HTTPException(422, "个人技能数量已达上限（50 个）")
            data = await file.read(MAX_UPLOAD_BYTES + 1)
            if not data or len(data) > MAX_UPLOAD_BYTES:
                raise HTTPException(413, "上传文件大小须在 5 MB 以内")
            parsed = parse_uploaded_skill(file.filename or "SKILL.md", data)
            at = now()
            row = AgentSkill(
                scope="personal",
                user_id=user.id,
                name=parsed["name"],
                description=parsed["description"],
                category=parsed["category"],
                content=parsed["content"],
                enabled=True,
                created_at=at,
                updated_at=at,
            )
            db.add(row)
            db.flush()
            file_count = _save_bundled_files(db, row.id, parsed["files"])
            db.commit()
            db.refresh(row)
            payload = _skill_json(row, viewer_user_id=user.id, file_count=file_count)
            payload["skipped_files"] = parsed["skipped_files"]
            return payload

        @router.post("/api/skills/generate")
        async def generate_personal_skill_draft(body: SkillGenerateRequest, request: Request, db=scoped_db):
            principal(db, request)
            model = self._resolve_chat_model(ctx, db)
            return await generate_skill_draft(model, body.prompt)

        @router.get("/api/skills/{skill_id}/files")
        def get_user_skill_files(skill_id: str, request: Request, db=scoped_db):
            user = principal(db, request)
            skill = self._find_visible_skill(db, user.id, skill_id)
            if skill is None:
                # Allow owner to inspect disabled personal skill files
                row = db.scalar(
                    select(AgentSkill).where(
                        AgentSkill.id == skill_id,
                        AgentSkill.scope == "personal",
                        AgentSkill.user_id == user.id,
                    )
                )
                if row is None:
                    raise HTTPException(404, "找不到该技能")
                skill_id = row.id
            else:
                skill_id = skill["id"]
            if skill_id.startswith("builtin:"):
                return []
            return self._list_skill_files(db, skill_id)

        @router.get("/api/skills/{skill_id}/export")
        def export_user_skill(skill_id: str, request: Request, db=scoped_db):
            user = principal(db, request)
            skill = self._find_visible_skill(db, user.id, skill_id)
            if skill is None:
                row = db.scalar(
                    select(AgentSkill).where(
                        AgentSkill.id == skill_id,
                        AgentSkill.scope == "personal",
                        AgentSkill.user_id == user.id,
                    )
                )
                if row is None:
                    raise HTTPException(404, "找不到该技能")
                skill = _skill_json(row, viewer_user_id=user.id)
            files = [] if skill["id"].startswith("builtin:") else self._list_skill_files(db, skill["id"])
            return _export_response(skill, files)

        @router.patch("/api/skills/{skill_id}")
        def update_personal_skill(skill_id: str, body: SkillUpdate, request: Request, db=scoped_db):
            user = principal(db, request)
            row = db.scalar(
                select(AgentSkill).where(
                    AgentSkill.id == skill_id,
                    AgentSkill.scope == "personal",
                    AgentSkill.user_id == user.id,
                )
            )
            if row is None:
                raise HTTPException(404, "找不到个人技能")
            if body.name is not None:
                row.name = body.name
            if body.description is not None:
                row.description = body.description
            if body.category is not None:
                row.category = body.category
            if body.content is not None:
                row.content = body.content
            if body.enabled is not None:
                row.enabled = body.enabled
            row.updated_at = now()
            db.commit()
            db.refresh(row)
            cnt = db.scalar(select(func.count(AgentSkillFile.id)).where(AgentSkillFile.skill_id == row.id)) or 0
            return _skill_json(row, viewer_user_id=user.id, file_count=int(cnt))

        @router.delete("/api/skills/{skill_id}", status_code=204)
        def delete_personal_skill(skill_id: str, request: Request, db=scoped_db):
            user = principal(db, request)
            row = db.scalar(
                select(AgentSkill).where(
                    AgentSkill.id == skill_id,
                    AgentSkill.scope == "personal",
                    AgentSkill.user_id == user.id,
                )
            )
            if row is None:
                raise HTTPException(404, "找不到个人技能")
            db.delete(row)
            db.commit()

        # ---------------- Admin endpoints ----------------
        @router.get("/api/admin/skill-categories")
        def admin_list_skill_categories(request: Request, db=scoped_db):
            principal(db, request, "admin")
            rows = db.scalars(
                select(SkillCategory).order_by(SkillCategory.sort_order.asc(), SkillCategory.created_at.asc())
            ).all()
            count_rows = db.execute(
                select(AgentSkill.category, func.count(AgentSkill.id)).group_by(AgentSkill.category)
            ).all()
            counts = {cat: int(cnt) for cat, cnt in count_rows}
            return [
                {
                    "id": r.id,
                    "name": r.name,
                    "name_en": r.name_en,
                    "sort_order": r.sort_order,
                    "skill_count": counts.get(r.name, 0),
                    "created_at": timestamp(r.created_at),
                }
                for r in rows
            ]

        @router.post("/api/admin/skill-categories", status_code=201)
        def admin_create_skill_category(body: SkillCategoryCreate, request: Request, db=scoped_db):
            principal(db, request, "admin")
            if db.scalar(select(SkillCategory.id).where(SkillCategory.name == body.name)):
                raise HTTPException(409, f"分类「{body.name}」已存在")
            row = SkillCategory(
                name=body.name,
                name_en=body.name_en,
                sort_order=body.sort_order,
                created_at=now(),
            )
            db.add(row)
            db.commit()
            db.refresh(row)
            return {
                "id": row.id,
                "name": row.name,
                "name_en": row.name_en,
                "sort_order": row.sort_order,
                "skill_count": 0,
                "created_at": timestamp(row.created_at),
            }

        @router.patch("/api/admin/skill-categories/{category_id}")
        def admin_update_skill_category(category_id: str, body: SkillCategoryUpdate, request: Request, db=scoped_db):
            principal(db, request, "admin")
            row = db.get(SkillCategory, category_id)
            if row is None:
                raise HTTPException(404, "找不到该分类")
            old_name = row.name
            if body.name is not None and body.name != row.name:
                if db.scalar(select(SkillCategory.id).where(SkillCategory.name == body.name, SkillCategory.id != category_id)):
                    raise HTTPException(409, f"分类「{body.name}」已存在")
                row.name = body.name
            if body.name_en is not None:
                row.name_en = body.name_en
            if body.sort_order is not None:
                row.sort_order = body.sort_order
            # Keep existing skills referencing this category synced with renamed zh/en labels
            if body.name is not None or body.name_en is not None:
                db.execute(
                    update(AgentSkill)
                    .where(AgentSkill.category == old_name)
                    .values(category=row.name, category_en=row.name_en)
                )
            db.commit()
            db.refresh(row)
            skill_count = int(db.scalar(select(func.count(AgentSkill.id)).where(AgentSkill.category == row.name)) or 0)
            return {
                "id": row.id,
                "name": row.name,
                "name_en": row.name_en,
                "sort_order": row.sort_order,
                "skill_count": skill_count,
                "created_at": timestamp(row.created_at),
            }

        @router.delete("/api/admin/skill-categories/{category_id}", status_code=204)
        def admin_delete_skill_category(category_id: str, request: Request, db=scoped_db):
            principal(db, request, "admin")
            row = db.get(SkillCategory, category_id)
            if row is None:
                raise HTTPException(404, "找不到该分类")
            in_use = int(db.scalar(select(func.count(AgentSkill.id)).where(AgentSkill.category == row.name)) or 0)
            if in_use > 0:
                raise HTTPException(409, f"分类「{row.name}」下还有 {in_use} 个技能，请先调整这些技能的分类后再删除")
            db.delete(row)
            db.commit()

        @router.get("/api/admin/skills")
        def admin_list_skills(request: Request, db=scoped_db):
            principal(db, request, "admin")
            items = [_builtin_json(item, include_i18n=True) for item in self._builtins]
            rows = db.scalars(
                select(AgentSkill)
                .where(AgentSkill.scope.in_(("global", "restricted")))
                .order_by(AgentSkill.updated_at.desc(), AgentSkill.id.desc())
            ).all()
            ids = [r.id for r in rows]
            counts = _file_counts_map(db, ids)
            grants = _grants_map(db, ids)
            items.extend(
                _skill_json(row, file_count=counts.get(row.id, 0), granted_users=grants.get(row.id, []), include_i18n=True)
                for row in rows
            )
            return items

        @router.post("/api/admin/skills", status_code=201)
        def admin_create_skill(body: AdminSkillCreate, request: Request, db=scoped_db):
            admin = principal(db, request, "admin")
            key = body.key.strip().lower() if body.key and body.key.strip() else None
            if key:
                if not _KEY_RE.match(key):
                    raise HTTPException(422, "技能标识仅支持小写字母、数字、下划线或短横线（2-60 位）")
                if f"builtin:{key}" in self._builtin_map:
                    raise HTTPException(409, f"技能标识 {key} 与内置技能冲突")
                if db.scalar(select(AgentSkill.id).where(AgentSkill.key == key)):
                    raise HTTPException(409, f"技能标识 {key} 已存在")
            at = now()
            row = AgentSkill(
                key=key,
                scope=body.scope,
                created_by_admin_id=admin.id,
                name=body.name,
                name_en=body.name_en,
                description=body.description,
                description_en=body.description_en,
                category=body.category,
                category_en=body.category_en,
                content=body.content,
                enabled=body.enabled,
                created_at=at,
                updated_at=at,
            )
            db.add(row)
            db.flush()
            granted = _sync_grants(db, row.id, body.user_ids) if body.scope == "restricted" else []
            db.commit()
            db.refresh(row)
            return _skill_json(row, file_count=0, granted_users=granted, include_i18n=True)

        @router.post("/api/admin/skills/import", status_code=201)
        async def admin_import_skill(
            request: Request,
            file: UploadFile = File(...),
            scope: Literal["global", "restricted"] = Form("global"),
            user_ids: str = Form(""),
            db=scoped_db,
        ):
            admin = principal(db, request, "admin")
            data = await file.read(MAX_UPLOAD_BYTES + 1)
            if not data or len(data) > MAX_UPLOAD_BYTES:
                raise HTTPException(413, "上传文件大小须在 5 MB 以内")
            parsed = parse_uploaded_skill(file.filename or "SKILL.md", data)
            at = now()
            row = AgentSkill(
                scope=scope,
                created_by_admin_id=admin.id,
                name=parsed["name"],
                description=parsed["description"],
                category=parsed["category"],
                content=parsed["content"],
                enabled=True,
                created_at=at,
                updated_at=at,
            )
            db.add(row)
            db.flush()
            file_count = _save_bundled_files(db, row.id, parsed["files"])
            uid_list = [u.strip() for u in user_ids.split(",") if u.strip()]
            granted = _sync_grants(db, row.id, uid_list) if scope == "restricted" else []
            db.commit()
            db.refresh(row)
            payload = _skill_json(row, file_count=file_count, granted_users=granted)
            payload["skipped_files"] = parsed["skipped_files"]
            return payload

        @router.post("/api/admin/skills/generate")
        async def admin_generate_skill_draft(body: SkillGenerateRequest, request: Request, db=scoped_db):
            principal(db, request, "admin")
            model = self._resolve_chat_model(ctx, db)
            return await generate_skill_draft(model, body.prompt)

        @router.get("/api/admin/skills/{skill_id}/files")
        def admin_get_skill_files(skill_id: str, request: Request, db=scoped_db):
            principal(db, request, "admin")
            row = db.scalar(
                select(AgentSkill).where(
                    AgentSkill.id == skill_id,
                    AgentSkill.scope.in_(("global", "restricted")),
                )
            )
            if row is None:
                raise HTTPException(404, "找不到平台技能")
            return self._list_skill_files(db, row.id)

        @router.get("/api/admin/skills/{skill_id}/export")
        def admin_export_skill(skill_id: str, request: Request, db=scoped_db):
            principal(db, request, "admin")
            row = db.scalar(
                select(AgentSkill).where(
                    AgentSkill.id == skill_id,
                    AgentSkill.scope.in_(("global", "restricted")),
                )
            )
            if row is None:
                raise HTTPException(404, "找不到平台技能")
            return _export_response(_skill_json(row), self._list_skill_files(db, row.id))

        @router.patch("/api/admin/skills/{skill_id}")
        def admin_update_skill(skill_id: str, body: AdminSkillUpdate, request: Request, db=scoped_db):
            principal(db, request, "admin")
            row = db.scalar(
                select(AgentSkill).where(
                    AgentSkill.id == skill_id,
                    AgentSkill.scope.in_(("global", "restricted")),
                )
            )
            if row is None:
                raise HTTPException(404, "找不到平台技能")
            if body.name is not None:
                row.name = body.name
            if body.name_en is not None:
                row.name_en = body.name_en
            if body.description is not None:
                row.description = body.description
            if body.description_en is not None:
                row.description_en = body.description_en
            if body.category is not None:
                row.category = body.category
            if body.category_en is not None:
                row.category_en = body.category_en
            if body.content is not None:
                row.content = body.content
            if body.enabled is not None:
                row.enabled = body.enabled
            if body.scope is not None:
                row.scope = body.scope
                if row.scope == "global":
                    _sync_grants(db, row.id, [])
            if body.user_ids is not None:
                _sync_grants(db, row.id, body.user_ids if row.scope == "restricted" else [])
            row.updated_at = now()
            db.commit()
            db.refresh(row)
            cnt = db.scalar(select(func.count(AgentSkillFile.id)).where(AgentSkillFile.skill_id == row.id)) or 0
            granted = _grants_map(db, [row.id]).get(row.id, [])
            return _skill_json(row, file_count=int(cnt), granted_users=granted, include_i18n=True)

        @router.delete("/api/admin/skills/{skill_id}", status_code=204)
        def admin_delete_skill(skill_id: str, request: Request, db=scoped_db):
            principal(db, request, "admin")
            row = db.scalar(
                select(AgentSkill).where(
                    AgentSkill.id == skill_id,
                    AgentSkill.scope.in_(("global", "restricted")),
                )
            )
            if row is None:
                raise HTTPException(404, "找不到平台技能")
            db.delete(row)
            db.commit()

        ctx.app.include_router(router)

    def build_prompt_context(self, ctx: ToolBuildContext) -> list[str]:
        selected_ids = ctx.payload.get("skill_ids") or []
        with ctx.sessions() as db:
            visible = self._list_visible_skills(db, ctx.user_id)
            if not visible:
                return []
            by_id = {item["id"]: item for item in visible}
            by_key = {item["key"]: item for item in visible if item.get("key")}
            sections: list[str] = []

            chosen: list[dict[str, Any]] = []
            seen: set[str] = set()
            for raw_id in selected_ids:
                if not isinstance(raw_id, str):
                    continue
                item = by_id.get(raw_id) or by_key.get(raw_id)
                if item and item["id"] not in seen:
                    seen.add(item["id"])
                    chosen.append(item)

            if chosen:
                parts = ["【本轮已激活技能规范（请严格遵循）】"]
                used = 0
                for item in chosen:
                    body = (item.get("content") or "")[:_MAX_INJECTED_SKILL_CHARS]
                    manifest = ""
                    if item.get("file_count", 0) > 0:
                        paths = db.scalars(
                            select(AgentSkillFile.path)
                            .where(AgentSkillFile.skill_id == item["id"])
                            .order_by(AgentSkillFile.path.asc())
                        ).all()
                        if paths:
                            manifest = (
                                "\n\n附属参考文件（可按需调用 `read_skill_file` 读取）：\n"
                                + "\n".join(f"- `{p}`" for p in paths[:20])
                            )
                    block = f"### 技能：{item['name']}（{item['id']}）\n{body}{manifest}"
                    if used + len(block) > _MAX_TOTAL_SKILL_CHARS:
                        break
                    parts.append(block)
                    used += len(block)
                sections.append("\n\n".join(parts))

            unselected = [item for item in visible if item["id"] not in seen][:12]
            if unselected:
                catalog_lines = [
                    f"- `{item['id']}`：{item['name']}（{item['category']}）— {item['description'][:80]}"
                    for item in unselected
                ]
                sections.append(
                    "【可按需加载的技能目录】如当前任务需要对应规范，可调用 `activate_skill` 加载：\n"
                    + "\n".join(catalog_lines)
                )
            return sections

    def register_tools(self, registry: ToolRegistry, ctx: ToolBuildContext) -> None:
        sessions = ctx.sessions

        def _list_skills(args: ListSkillsArgs, exec_ctx: ToolExecutionContext) -> ToolResult:
            with sessions() as db:
                items = self._list_visible_skills(db, exec_ctx.user_id)
            if args.category:
                cat = args.category.strip().lower()
                items = [item for item in items if (item.get("category") or "").lower() == cat]
            return ToolResult(
                content={
                    "skills": [
                        {
                            "id": item["id"],
                            "name": item["name"],
                            "category": item["category"],
                            "scope": item["scope"],
                            "file_count": item.get("file_count", 0),
                            "description": item["description"],
                        }
                        for item in items
                    ]
                }
            )

        async def _activate_skill(args: ActivateSkillArgs, exec_ctx: ToolExecutionContext) -> ToolResult:
            with sessions() as db:
                skill = self._find_visible_skill(db, exec_ctx.user_id, args.skill_id)
                if skill is None:
                    return ToolResult(content={"error": f"找不到或无权访问技能：{args.skill_id}"})
                file_rows = (
                    []
                    if skill["id"].startswith("builtin:")
                    else db.execute(
                        select(AgentSkillFile.path, AgentSkillFile.size)
                        .where(AgentSkillFile.skill_id == skill["id"])
                        .order_by(AgentSkillFile.path.asc())
                    ).all()
                )
            await exec_ctx.emit_progress(f"已加载技能：{skill['name']}")
            result: dict[str, Any] = {
                "id": skill["id"],
                "name": skill["name"],
                "category": skill["category"],
                "instructions": skill["content"][:_MAX_INJECTED_SKILL_CHARS],
            }
            if file_rows:
                result["files"] = [{"path": p, "size": s} for p, s in file_rows]
                result["hint"] = "该技能包含附属参考文件，如需查阅请调用 read_skill_file(skill_id, path)。"
            return ToolResult(content=result)

        async def _read_skill_file(args: ReadSkillFileArgs, exec_ctx: ToolExecutionContext) -> ToolResult:
            with sessions() as db:
                skill = self._find_visible_skill(db, exec_ctx.user_id, args.skill_id)
                if skill is None:
                    return ToolResult(content={"error": f"找不到或无权访问技能：{args.skill_id}"})
                row = db.scalar(
                    select(AgentSkillFile).where(
                        AgentSkillFile.skill_id == skill["id"],
                        AgentSkillFile.path == args.path.strip().lstrip("/"),
                    )
                )
                if row is None:
                    return ToolResult(content={"error": f"技能包内找不到文件：{args.path}"})
                content = row.content[:_MAX_SKILL_FILE_READ_CHARS]
                truncated = len(row.content) > _MAX_SKILL_FILE_READ_CHARS
            await exec_ctx.emit_progress(f"已读取技能参考文件：{args.path}")
            return ToolResult(content={"skill_id": skill["id"], "path": row.path, "content": content, "truncated": truncated})

        async def _create_skill(args: CreateSkillArgs, exec_ctx: ToolExecutionContext) -> ToolResult:
            with sessions.begin() as db:
                count = db.scalar(
                    select(func.count(AgentSkill.id)).where(
                        AgentSkill.scope == "personal",
                        AgentSkill.user_id == exec_ctx.user_id,
                    )
                ) or 0
                if count >= 50:
                    return ToolResult(content={"error": "个人技能数量已达上限（50 个），请先清理旧技能"})
                at = now()
                row = AgentSkill(
                    scope="personal",
                    user_id=exec_ctx.user_id,
                    name=args.name.strip()[:80],
                    description=args.description.strip()[:300],
                    category=args.category.strip()[:40] or "通用",
                    content=args.content.strip()[:20000],
                    enabled=True,
                    created_at=at,
                    updated_at=at,
                )
                db.add(row)
                db.flush()
                created_payload = _skill_json(row, viewer_user_id=exec_ctx.user_id, file_count=0)
            await exec_ctx.emit_progress(f"已保存个人技能：{created_payload['name']}")
            return ToolResult(content={"created": True, "skill": created_payload})

        registry.register(
            ToolDef(
                name="list_skills",
                description="列出当前用户可用的平台与个人技能包目录，用于按需发现可执行规范。",
                parameters_model=ListSkillsArgs,
                handler=_list_skills,
                max_calls_per_turn=2,
                source="skills",
            )
        )
        registry.register(
            ToolDef(
                name="activate_skill",
                description="按 ID 加载指定技能包的主操作规范及附属文件清单，供当前回合执行遵循。",
                parameters_model=ActivateSkillArgs,
                handler=_activate_skill,
                max_calls_per_turn=4,
                source="skills",
            )
        )
        registry.register(
            ToolDef(
                name="read_skill_file",
                description="按需读取多文件技能包内的指定参考文件（如 references/xxx.md 或 examples/xxx.md）。",
                parameters_model=ReadSkillFileArgs,
                handler=_read_skill_file,
                max_calls_per_turn=6,
                source="skills",
            )
        )
        registry.register(
            ToolDef(
                name="create_skill",
                description="当用户明确要求将当前总结的方法、流程或规范保存为可复用技能时，创建一条个人 Skill。",
                parameters_model=CreateSkillArgs,
                handler=_create_skill,
                max_calls_per_turn=2,
                source="skills",
            )
        )

    def describe(self, ctx: ModuleContext | None = None) -> dict[str, Any]:
        return {"builtin_count": len(self._builtins), "supports_packages": True}
