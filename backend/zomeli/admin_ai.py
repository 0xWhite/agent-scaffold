import asyncio
from typing import Annotated, Literal
from uuid import uuid4

import httpx
from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm.exc import StaleDataError

from .ai_settings import SLOTS, TEXT_SLOTS, active_settings, assignment, defaults
from .common import authorize_admin, timestamp
from .db import AiSetting, ModelProbe, ProviderCatalog, ProviderConnection, now
from .model_probes import (
    build_probe_board,
    probe_text_model,
    run_batch_probes,
    set_probe_schedule,
)
from .provider_catalog import (
    BUILTIN_PROVIDER_KEYS,
    classify_vendor,
    effective_provider_specs,
    fetch_upstream_models,
    resolve_slot_spec,
    runtime_providers,
    sync_provider_catalog,
)
from .providers import PROMPTS, Model
from .secrets import encrypt_secret, mask_secret, validate_base_url

ModelId = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200,
                                          pattern=r"^[a-zA-Z0-9][a-zA-Z0-9_./:@+-]*$")]


class ModelChange(BaseModel):
    model: ModelId | None
    provider_key: str | None = Field(default=None, max_length=24)
    revision: int = Field(ge=0)


class PromptChange(BaseModel):
    action: Literal["save", "apply", "reset"]
    revision: int = Field(ge=0)
    text: str | None = Field(default=None, max_length=12000)


class ProbeRequest(BaseModel):
    model: ModelId
    provider_key: str | None = Field(default=None, max_length=24)


class ProbeScheduleUpdate(BaseModel):
    enabled: bool
    interval_minutes: Literal[15, 30, 60] = 30


class CatalogProjectUpdate(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=200)
    enabled: bool


class ManualCatalogModel(BaseModel):
    provider_key: str = Field(min_length=1, max_length=24)
    model_id: ModelId
    enabled: bool = True


class ProviderCreate(BaseModel):
    modality: Literal["text", "embedding", "image", "video"]
    name: str | None = Field(default=None, max_length=80)
    base_url: str = Field(min_length=1, max_length=300)
    api_key: str | None = Field(default=None, max_length=500)


class ProviderConnectionUpdate(BaseModel):
    name: str | None = Field(default=None, max_length=80)
    base_url: str = Field(min_length=1, max_length=300)
    api_key: str | None = Field(default=None, max_length=500)
    clear_key: bool = False


def revise(db, key, revision):
    row = db.get(AiSetting, key)
    if (row.revision if row else 0) != revision:
        raise HTTPException(409, "配置已变更，请刷新后重试")
    if row is None:
        row = AiSetting(key=key)
        db.add(row)
    return row


def commit(db):
    try:
        db.commit()
    except (IntegrityError, StaleDataError):
        db.rollback()
        raise HTTPException(409, "配置已变更，请刷新后重试") from None


async def probe(model, name):
    try:
        async with asyncio.timeout(30), httpx.AsyncClient(timeout=25, follow_redirects=False) as client:
            result = await client.post(f"{model.url}/chat/completions", headers={"Authorization": f"Bearer {model.key}"},
                                       json={"model": name, "messages": [{"role": "user", "content": "Reply only OK."}],
                                             "max_tokens": 64})
            result.raise_for_status()
            if not result.json()["choices"][0]["message"]["content"].strip():
                return "未返回文本"
    except (TimeoutError, httpx.TimeoutException):
        return "响应超时"
    except httpx.HTTPStatusError as exc:
        return f"供应商返回 HTTP {exc.response.status_code}"
    except (httpx.HTTPError, KeyError, ValueError, IndexError, TypeError, AttributeError):
        return "连接失败或响应格式异常"
    return None


def ai_router(worker, scoped_db):
    router = APIRouter(prefix="/api/admin/ai")
    pending = asyncio.Lock()
    authorize = authorize_admin

    @router.get("/models")
    def models(request: Request, response: Response, db=scoped_db):
        authorize(db, request, response)
        all_rows = {row.key: row for row in db.scalars(select(AiSetting))}
        values = {key: row.active for key, row in all_rows.items() if row.active is not None}
        base = defaults(worker)
        specs = effective_provider_specs(db, worker)
        options_by_modality: dict[str, list[dict]] = {"text": [], "embedding": [], "image": [], "video": []}
        models_by_modality: dict[str, list[str]] = {"text": [], "embedding": [], "image": [], "video": []}
        seen_models: dict[str, set[str]] = {"text": set(), "embedding": set(), "image": set(), "video": set()}
        for provider_key, model_id in db.execute(
            select(ProviderCatalog.provider_key, ProviderCatalog.model_id)
            .where(ProviderCatalog.enabled.is_(True))
            .order_by(ProviderCatalog.model_id, ProviderCatalog.provider_key)
        ):
            spec = specs.get(provider_key)
            if not spec:
                continue
            modality = spec["modality"]
            options_by_modality.setdefault(modality, []).append({
                "model_id": model_id,
                "provider_key": provider_key,
                "provider_name": spec["name"],
                "provider_host": spec["host"],
            })
            if model_id not in seen_models[modality]:
                seen_models[modality].add(model_id)
                models_by_modality[modality].append(model_id)
        rows = []
        modules = getattr(worker, "modules", None)
        rag_enabled = modules.is_enabled("rag") if modules is not None else True
        skills_enabled = modules.is_enabled("skills") if modules is not None else True
        memory_enabled = modules.is_enabled("memory") if modules is not None else True
        for key, label in SLOTS.items():
            if key == "embedding" and not rag_enabled:
                continue
            if key == "skill_generate" and not skills_enabled:
                continue
            if key == "memory_extract" and not memory_enabled:
                continue
            row = all_rows.get(f"model.{key}")
            modality = "text" if key in TEXT_SLOTS else key
            active_spec = resolve_slot_spec(db, specs, values, key, modality)
            ready = any(s["ready"] for s in specs.values() if s["modality"] == modality)
            rows.append({
                "key": key,
                "label": label,
                "provider_key": modality,
                "selected_provider_key": active_spec["key"],
                "selected_provider_name": active_spec["name"],
                "effective": assignment(values, key, base[key]),
                "ready": ready,
                "override": row.active if row else None,
                "revision": row.revision if row else 0,
                "project_models": models_by_modality.get(modality, []),
                "project_model_options": options_by_modality.get(modality, []),
            })
        return rows

    @router.get("/providers")
    def list_providers(request: Request, response: Response, db=scoped_db):
        authorize(db, request, response)
        specs = effective_provider_specs(db, worker)
        stats = {
            row.provider_key: (row.total, row.enabled_count, row.last_synced)
            for row in db.execute(
                select(
                    ProviderCatalog.provider_key,
                    func.count(ProviderCatalog.id).label("total"),
                    func.count(ProviderCatalog.id).filter(ProviderCatalog.enabled.is_(True)).label("enabled_count"),
                    func.max(ProviderCatalog.synced_at).label("last_synced"),
                ).group_by(ProviderCatalog.provider_key)
            )
        }
        ordered_keys = [*BUILTIN_PROVIDER_KEYS, *[k for k in specs if k not in BUILTIN_PROVIDER_KEYS]]
        result = []
        for key in ordered_keys:
            spec = specs[key]
            total, enabled_count, last_synced = stats.get(key, (0, 0, None))
            result.append({
                "key": spec["key"],
                "modality": spec["modality"],
                "name": spec["name"],
                "label": spec["label"],
                "host": spec["host"],
                "base_url": spec["base_url"],
                "ready": spec["ready"],
                "source": spec["source"],
                "builtin": spec["builtin"],
                "key_hint": spec["key_hint"],
                "default_model": spec["default_model"],
                "model_count": total,
                "enabled_count": enabled_count,
                "last_synced_at": timestamp(last_synced) if last_synced else None,
            })
        return result

    @router.post("/providers", status_code=201)
    def create_provider(body: ProviderCreate, request: Request, response: Response, db=scoped_db):
        authorize(db, request, response)
        cleaned_url = validate_base_url(body.base_url)
        provider_key = f"{body.modality}_{uuid4().hex[:8]}"
        raw_key = (body.api_key or "").strip()
        row = ProviderConnection(
            provider_key=provider_key,
            modality=body.modality,
            name=(body.name or "").strip() or None,
            base_url=cleaned_url,
            encrypted_key=encrypt_secret(raw_key) if raw_key else None,
            key_hint=mask_secret(raw_key) if raw_key else None,
            updated_at=now(),
        )
        db.add(row)
        db.commit()
        return {"ok": True, "key": provider_key}

    @router.delete("/providers/{provider_key}")
    def delete_provider(provider_key: str, request: Request, response: Response, db=scoped_db):
        authorize(db, request, response)
        if provider_key in BUILTIN_PROVIDER_KEYS:
            raise HTTPException(400, "内置默认供应商不可删除，如需重置请使用「恢复环境默认」")
        row = db.get(ProviderConnection, provider_key)
        if row is None:
            raise HTTPException(404, "未知供应商")
        db.execute(delete(ProviderCatalog).where(ProviderCatalog.provider_key == provider_key))
        db.execute(
            update(AiSetting)
            .where(AiSetting.key.startswith("provider."), AiSetting.active == provider_key)
            .values(active=None)
        )
        db.delete(row)
        db.commit()
        return {"ok": True}

    @router.put("/providers/{provider_key}/connection")
    def save_provider_connection(
        provider_key: str, body: ProviderConnectionUpdate, request: Request, response: Response, db=scoped_db
    ):
        authorize(db, request, response)
        row = db.get(ProviderConnection, provider_key)
        if row is None and provider_key not in BUILTIN_PROVIDER_KEYS:
            raise HTTPException(404, "未知供应商")
        cleaned_url = validate_base_url(body.base_url)
        cleaned_name = (body.name or "").strip() or None if body.name is not None else None
        if row is None:
            row = ProviderConnection(
                provider_key=provider_key,
                modality=provider_key,
                name=cleaned_name,
                base_url=cleaned_url,
            )
            db.add(row)
        else:
            row.base_url = cleaned_url
            if body.name is not None:
                row.name = cleaned_name
            row.updated_at = now()
        if body.clear_key:
            row.encrypted_key = None
            row.key_hint = None
        elif body.api_key is not None and body.api_key.strip():
            raw_key = body.api_key.strip()
            row.encrypted_key = encrypt_secret(raw_key)
            row.key_hint = mask_secret(raw_key)
        db.commit()
        return {"ok": True}

    @router.delete("/providers/{provider_key}/connection")
    def reset_provider_connection(provider_key: str, request: Request, response: Response, db=scoped_db):
        authorize(db, request, response)
        if provider_key not in BUILTIN_PROVIDER_KEYS:
            raise HTTPException(400, "自定义供应商请直接删除，不支持恢复环境默认")
        row = db.get(ProviderConnection, provider_key)
        if row is not None:
            db.delete(row)
            db.commit()
        return {"ok": True}

    @router.post("/providers/{provider_key}/sync")
    async def sync_provider(provider_key: str, request: Request, response: Response):
        def _load_spec():
            with worker.sessions() as db:
                authorize(db, request, response)
                return effective_provider_specs(db, worker)

        specs = await asyncio.to_thread(_load_spec)
        if provider_key not in specs:
            raise HTTPException(404, "未知供应商")
        spec = specs[provider_key]
        if not spec["ready"]:
            raise HTTPException(409, f"{spec['name']}尚未配置连接地址或密钥")
        model_ids = await fetch_upstream_models(spec["base_url"], spec["api_key"], provider_key=spec["modality"])

        def _save():
            with worker.sessions.begin() as db:
                return sync_provider_catalog(db, provider_key, model_ids)

        count, synced_at = await asyncio.to_thread(_save)
        return {"ok": True, "count": count, "synced_at": timestamp(synced_at)}

    @router.get("/catalog")
    def get_catalog(
        request: Request,
        response: Response,
        provider: str = Query("", max_length=24),
        q: str = Query("", max_length=120),
        group: str = Query("", max_length=60),
        status: str = Query("", max_length=16),
        db=scoped_db,
    ):
        authorize(db, request, response)
        specs = effective_provider_specs(db, worker)
        base_stmt = select(ProviderCatalog)
        if provider:
            base_stmt = base_stmt.where(ProviderCatalog.provider_key == provider)
        if q.strip():
            base_stmt = base_stmt.where(ProviderCatalog.model_id.icontains(q.strip(), autoescape=True))
        if status == "enabled":
            base_stmt = base_stmt.where(ProviderCatalog.enabled.is_(True))
        elif status == "disabled":
            base_stmt = base_stmt.where(ProviderCatalog.enabled.is_(False))

        all_matching = db.scalars(base_stmt.order_by(ProviderCatalog.vendor_group, ProviderCatalog.model_id)).all()
        group_counts: dict[str, int] = {}
        for row in all_matching:
            group_counts[row.vendor_group] = group_counts.get(row.vendor_group, 0) + 1
        filtered = [row for row in all_matching if not group or row.vendor_group == group]
        return {
            "total": len(all_matching),
            "groups": [{"name": name, "count": count} for name, count in sorted(group_counts.items())],
            "items": [
                {
                    "id": row.id,
                    "provider_key": row.provider_key,
                    "provider_name": specs.get(row.provider_key, {}).get("name", row.provider_key),
                    "provider_host": specs.get(row.provider_key, {}).get("host", row.provider_key),
                    "provider_label": specs.get(row.provider_key, {}).get("label", row.provider_key),
                    "model_id": row.model_id,
                    "vendor_group": row.vendor_group,
                    "enabled": row.enabled,
                    "synced_at": timestamp(row.synced_at),
                }
                for row in filtered
            ],
        }

    @router.post("/catalog/project")
    def update_catalog_project(body: CatalogProjectUpdate, request: Request, response: Response, db=scoped_db):
        authorize(db, request, response)
        removed_pairs: list[tuple[str, str]] = []
        if not body.enabled:
            removed_pairs = list(
                db.execute(
                    select(ProviderCatalog.provider_key, ProviderCatalog.model_id).where(
                        ProviderCatalog.id.in_(body.ids)
                    )
                ).all()
            )
        changed = db.execute(
            update(ProviderCatalog).where(ProviderCatalog.id.in_(body.ids)).values(enabled=body.enabled)
        ).rowcount
        cleared_slots: list[str] = []
        if removed_pairs:
            removed_set = set(removed_pairs)
            removed_models = {model_id for _, model_id in removed_pairs}
            for slot_key in SLOTS:
                model_row = db.get(AiSetting, f"model.{slot_key}")
                if model_row is None or not model_row.active:
                    continue
                prov_row = db.get(AiSetting, f"provider.{slot_key}")
                prov_key = prov_row.active if prov_row else None
                if (prov_key, model_row.active) in removed_set or (prov_key is None and model_row.active in removed_models):
                    model_row.active = None
                    model_row.revision = (model_row.revision or 0) + 1
                    if prov_row is not None:
                        prov_row.active = None
                    cleared_slots.append(slot_key)
        db.commit()
        return {"ok": True, "updated": changed, "cleared_slots": cleared_slots}

    @router.post("/catalog/manual", status_code=201)
    def add_catalog_manual(body: ManualCatalogModel, request: Request, response: Response, db=scoped_db):
        authorize(db, request, response)
        specs = effective_provider_specs(db, worker)
        if body.provider_key not in specs:
            raise HTTPException(404, "未知供应商")
        existing = db.scalar(
            select(ProviderCatalog).where(
                ProviderCatalog.provider_key == body.provider_key,
                ProviderCatalog.model_id == body.model_id,
            )
        )
        if existing is not None:
            existing.enabled = body.enabled
            existing.synced_at = now()
            row = existing
        else:
            row = ProviderCatalog(
                provider_key=body.provider_key,
                model_id=body.model_id,
                vendor_group=classify_vendor(body.model_id),
                enabled=body.enabled,
                synced_at=now(),
            )
            db.add(row)
        db.commit()
        return {"ok": True, "id": row.id}

    @router.put("/models/{key}")
    def set_model(key: str, body: ModelChange, request: Request, response: Response, db=scoped_db):
        authorize(db, request, response)
        if key not in SLOTS:
            raise HTTPException(404, "未知模型用途")
        modality = "text" if key in TEXT_SLOTS else key
        specs = effective_provider_specs(db, worker)
        if body.provider_key:
            spec = specs.get(body.provider_key)
            if not spec or spec["modality"] != modality:
                raise HTTPException(400, "所选供应商与该模型用途不匹配")
        revise(db, f"model.{key}", body.revision).active = body.model
        prov_row = db.get(AiSetting, f"provider.{key}")
        if body.model is None:
            if prov_row is not None:
                prov_row.active = None
        elif body.provider_key is not None:
            if prov_row is None:
                db.add(AiSetting(key=f"provider.{key}", active=body.provider_key))
            else:
                prov_row.active = body.provider_key
        commit(db)
        return {"ok": True}

    @router.get("/prompts")
    def prompts(request: Request, response: Response, db=scoped_db):
        authorize(db, request, response)
        all_rows = {row.key: row for row in db.scalars(select(AiSetting).where(AiSetting.key.startswith("prompt.")))}
        rows = []
        for key, (label, baseline) in PROMPTS.items():
            row = all_rows.get(f"prompt.{key}")
            rows.append({"key": key, "label": label, "baseline": baseline, "active": (row and row.active) or baseline,
                         "draft": row.draft if row else None, "revision": row.revision if row else 0})
        return rows

    @router.put("/prompts/{key}")
    def set_prompt(key: str, body: PromptChange, request: Request, response: Response, db=scoped_db):
        authorize(db, request, response)
        if key not in PROMPTS:
            raise HTTPException(404, "未知提示词")
        row = revise(db, f"prompt.{key}", body.revision)
        if body.action == "save":
            if not (body.text or "").strip():
                raise HTTPException(422, "提示词不能为空")
            row.draft = body.text.strip()
        elif body.action == "apply":
            if not row.draft:
                raise HTTPException(409, "请先保存草稿")
            row.active, row.draft = row.draft, None
        else:
            row.active = row.draft = None
        commit(db)
        return {"ok": True}

    @router.get("/probes/board")
    def probe_board(
        request: Request,
        response: Response,
        days: int = Query(7, ge=1, le=30),
        db=scoped_db,
    ):
        authorize(db, request, response)
        return build_probe_board(db, worker, days=days)

    @router.put("/probes/schedule")
    def update_probe_schedule(body: ProbeScheduleUpdate, request: Request, response: Response, db=scoped_db):
        authorize(db, request, response)
        return set_probe_schedule(db, enabled=body.enabled, interval_minutes=body.interval_minutes)

    @router.post("/probes/batch", status_code=201)
    async def measure_batch(request: Request, response: Response):
        def _auth():
            with worker.sessions() as db:
                return authorize(db, request, response).id

        admin_id = await asyncio.to_thread(_auth)
        if pending.locked():
            raise HTTPException(409, "已有测速进行中，请稍后再试")
        async with pending:
            results = await run_batch_probes(worker, admin_id=admin_id)
        return {"ok": True, "count": len(results)}

    @router.get("/probes")
    def probes(request: Request, response: Response, db=scoped_db):
        authorize(db, request, response)
        specs = effective_provider_specs(db, worker)
        return [
            {
                "id": row.id,
                "provider_key": row.provider_key or "text",
                "provider_name": specs.get(row.provider_key or "text", {}).get("name", row.provider_key or "text"),
                "model": row.model,
                "elapsed_ms": row.elapsed_ms,
                "ping_ms": row.ping_ms,
                "error": row.error,
                "scheduled": row.admin_id is None,
                "created_at": timestamp(row.created_at),
            }
            for row in db.scalars(select(ModelProbe).order_by(ModelProbe.id.desc()).limit(100))
        ]

    @router.post("/probes", status_code=201)
    async def measure(body: ProbeRequest, request: Request, response: Response):
        def _prepare():
            with worker.sessions() as db:
                aid = authorize(db, request, response).id
                specs = effective_provider_specs(db, worker)
                if body.provider_key:
                    spec = specs.get(body.provider_key)
                    if not spec or spec["modality"] != "text":
                        raise HTTPException(404, "未知文本供应商")
                    if not spec["ready"]:
                        raise HTTPException(409, f"{spec['name']}尚未配置连接地址或密钥")
                    return aid, spec["key"], spec["base_url"], spec["api_key"]
                settings = active_settings(db)
                spec = resolve_slot_spec(db, specs, settings, "chat", "text")
                text_model, _, _ = runtime_providers(db, worker, settings)
                base_url = spec["base_url"] or (text_model.url if isinstance(text_model, Model) else "")
                api_key = spec["api_key"] or (text_model.key if isinstance(text_model, Model) else "")
                if not base_url or not api_key:
                    raise HTTPException(409, "未配置文本供应商连接")
                return aid, spec["key"], base_url, api_key

        admin_id, provider_key, base_url, api_key = await asyncio.to_thread(_prepare)
        if pending.locked():
            raise HTTPException(409, "已有测速进行中，请稍后再试")
        async with pending:
            elapsed_ms, ping_ms, error = await probe_text_model(base_url, api_key, body.model)

            def _save():
                with worker.sessions.begin() as db:
                    db.add(ModelProbe(
                        provider_key=provider_key,
                        model=body.model,
                        elapsed_ms=elapsed_ms,
                        ping_ms=ping_ms,
                        error=error,
                        admin_id=admin_id,
                    ))

            await asyncio.to_thread(_save)
        return {"ok": error is None}

    return router
