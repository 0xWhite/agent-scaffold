import json
import re
from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, desc, func, select
from sqlalchemy.exc import IntegrityError, OperationalError

from ..ai_settings import SLOTS, active_settings, assignment, bind, defaults
from ..auth import create_admin, principal, validate_email, validate_password
from ..common import asset_file_response, authorize_admin, timestamp
from ..contracts import (
    AdminCreate,
    AdminStatus,
    Id,
    PackageActivation,
    PackagePlanInput,
    QuotaAdjustment,
    UserUpdate,
)
from ..db import (
    AdminAccount,
    Artifact,
    Asset,
    Execution,
    ExecutionEvent,
    ExecutionTrace,
    Ledger,
    Login,
    Message,
    ModelProbe,
    PackageGrant,
    PackagePlan,
    QuotaOperation,
    Revision,
    User,
    now,
)
from ..observability import summarize_traces, trace_json
from ..packages import activate_package, active_grant, adjust_quota, grant_json, plan_json
from ..provider_catalog import effective_provider_specs, resolve_slot_spec, runtime_text_provider
from ..providers import Model
from ..store import ACTIVE, execution_json, revision_json
from ..worker_context import creative_messages
from .auth import account, record


class AdminTranslateRequest(BaseModel):
    fields: dict[str, str] = Field(min_length=1, max_length=10)
    source_lang: Literal["zh", "en"] = "zh"
    target_lang: Literal["zh", "en"] = "en"
    context: str = Field(default="", max_length=200)


def admin_execution_row(row, email):
    text = row.payload.get("text", "")
    preview = " ".join(text.split())
    return {
        **execution_json(row),
        "user_id": row.user_id,
        "user_email": email,
        "input_preview": preview[:120] + ("…" if len(preview) > 120 else ""),
        "created_at": timestamp(row.created_at),
    }


def admin_router(scoped_db, worker=None):
    router = APIRouter(prefix="/api/admin")

    @router.get("/dashboard")
    def admin_dashboard(request: Request, response: Response, days: int = Query(7, ge=1, le=90), db=scoped_db):
        authorize_admin(db, request, response)
        current_time = now()
        since = current_time - timedelta(days=days)

        # 1. Execution stats & daily trend
        exec_rows = list(db.scalars(
            select(Execution).where(Execution.created_at >= since).order_by(desc(Execution.created_at))
        ))
        active_count = db.scalar(select(func.count(Execution.id)).where(Execution.status.in_(ACTIVE))) or 0
        succeeded = sum(1 for r in exec_rows if r.status == "succeeded")
        failed = sum(1 for r in exec_rows if r.status == "failed")
        interrupted = sum(1 for r in exec_rows if r.status == "interrupted")
        cancelled = sum(1 for r in exec_rows if r.status == "cancelled")
        finished = succeeded + failed + interrupted
        success_rate = round((succeeded / finished) * 100, 1) if finished else 100.0

        day_span = min(days, 14)
        daily_map: dict[str, dict] = {}
        for offset in range(day_span - 1, -1, -1):
            day_str = (current_time - timedelta(days=offset)).strftime("%Y-%m-%d")
            daily_map[day_str] = {"date": day_str, "succeeded": 0, "failed": 0, "total": 0}
        for r in exec_rows:
            day_str = r.created_at.strftime("%Y-%m-%d")
            if day_str in daily_map:
                daily_map[day_str]["total"] += 1
                if r.status == "succeeded":
                    daily_map[day_str]["succeeded"] += 1
                elif r.status in {"failed", "interrupted"}:
                    daily_map[day_str]["failed"] += 1

        # 2. Trace & token usage summary + top models
        trace_rows = list(db.scalars(
            select(ExecutionTrace).where(ExecutionTrace.created_at >= since).order_by(desc(ExecutionTrace.id)).limit(5000)
        ))
        usage_agg = summarize_traces(trace_rows)
        by_model: dict[tuple[str, str], dict] = {}
        for tr in trace_rows:
            mkey = (tr.provider_key, tr.model or "(unknown)")
            bucket = by_model.setdefault(mkey, {
                "provider_key": tr.provider_key,
                "model": tr.model or "(unknown)",
                "modality": tr.modality,
                "calls": 0,
                "failed_calls": 0,
                "total_tokens": 0,
                "estimated_points": 0.0,
                "has_estimate": False,
            })
            bucket["calls"] += 1
            if tr.status == "failed":
                bucket["failed_calls"] += 1
            bucket["total_tokens"] += tr.total_tokens
            if tr.estimated_points is not None:
                bucket["estimated_points"] = round(bucket["estimated_points"] + tr.estimated_points, 4)
                bucket["has_estimate"] = True
        top_models = sorted(
            [
                {
                    "provider_key": b["provider_key"],
                    "model": b["model"],
                    "modality": b["modality"],
                    "calls": b["calls"],
                    "failed_calls": b["failed_calls"],
                    "total_tokens": b["total_tokens"],
                    "estimated_points": b["estimated_points"] if b["has_estimate"] else None,
                }
                for b in by_model.values()
            ],
            key=lambda x: (x["total_tokens"], x["calls"]),
            reverse=True,
        )[:8]

        # 3. Points ledger summary
        charged_sum = db.scalar(
            select(func.coalesce(func.sum(-Ledger.amount), 0))
            .where(Ledger.created_at >= since, Ledger.reason == "agent_execution", Ledger.amount < 0)
        ) or 0
        granted_sum = db.scalar(
            select(func.coalesce(func.sum(Ledger.amount), 0))
            .where(Ledger.created_at >= since, Ledger.amount > 0)
        ) or 0

        # 4. Users & packages
        total_users = db.scalar(select(func.count(User.id))) or 0
        active_users = len({r.user_id for r in exec_rows})
        active_packages = db.scalar(
            select(func.count(PackageGrant.id)).where(PackageGrant.expires_at > current_time)
        ) or 0
        expiring_soon = db.scalar(
            select(func.count(PackageGrant.id)).where(
                PackageGrant.expires_at > current_time,
                PackageGrant.expires_at <= current_time + timedelta(days=7),
            )
        ) or 0

        # 5. AI slots & provider health + latest probes
        slots_info = []
        ready_providers = 0
        total_providers = 0
        if worker is not None:
            settings = active_settings(db)
            specs = effective_provider_specs(db, worker)
            default_models = defaults(worker)
            total_providers = len(specs)
            ready_providers = sum(1 for sp in specs.values() if sp["ready"])
            slot_modalities = {
                "chat": "text",
                "research": "text",
                "skill_generate": "text",
                "memory_extract": "text",
                "embedding": "embedding",
                "image": "image",
                "video": "video",
            }
            for slot_key, label in SLOTS.items():
                mod = slot_modalities.get(slot_key, "text")
                spec = resolve_slot_spec(db, specs, settings, slot_key, mod)
                model_id = assignment(settings, slot_key, default_models.get(slot_key))
                slots_info.append({
                    "slot": slot_key,
                    "label": label,
                    "provider_key": spec["key"],
                    "provider_name": spec["name"],
                    "model": model_id or "",
                    "ready": bool(spec["ready"] and model_id),
                })

        recent_probe_rows = list(db.scalars(
            select(ModelProbe).order_by(desc(ModelProbe.created_at), desc(ModelProbe.id)).limit(30)
        ))
        seen_probe_keys: set[tuple[str, str]] = set()
        latest_probes = []
        for p in recent_probe_rows:
            pk = (p.provider_key, p.model)
            if pk in seen_probe_keys:
                continue
            seen_probe_keys.add(pk)
            latest_probes.append({
                "provider_key": p.provider_key,
                "model": p.model,
                "elapsed_ms": p.elapsed_ms,
                "ping_ms": p.ping_ms,
                "error": p.error,
                "created_at": timestamp(p.created_at),
            })
            if len(latest_probes) >= 6:
                break

        # 6. Recent failed / interrupted executions
        failure_rows = db.execute(
            select(Execution, User.email)
            .join(User, User.id == Execution.user_id)
            .where(Execution.status.in_(("failed", "interrupted")))
            .order_by(desc(Execution.created_at))
            .limit(6)
        ).all()

        return {
            "days": days,
            "executions": {
                "total": len(exec_rows),
                "succeeded": succeeded,
                "failed": failed,
                "interrupted": interrupted,
                "cancelled": cancelled,
                "active": int(active_count),
                "success_rate": success_rate,
                "daily": list(daily_map.values()),
            },
            "usage": {
                **usage_agg,
                "top_models": top_models,
            },
            "points": {
                "charged_points": int(charged_sum),
                "granted_points": int(granted_sum),
            },
            "users": {
                "total": int(total_users),
                "active_in_period": active_users,
                "active_packages": int(active_packages),
                "expiring_soon": int(expiring_soon),
            },
            "ai": {
                "ready_providers": ready_providers,
                "total_providers": total_providers,
                "slots": slots_info,
                "recent_probes": latest_probes,
            },
            "recent_failures": [admin_execution_row(row, email) for row, email in failure_rows],
        }

    @router.get("/{collection}")
    def admin(
        collection: str, request: Request, response: Response, q: str = Query("", max_length=120),
        execution_id: Id | None = None, db=scoped_db,
    ):
        authorize_admin(db, request, response)
        if collection == "admins":
            rows = db.scalars(
                select(AdminAccount)
                .where(AdminAccount.email.contains(q, autoescape=True))
                .order_by(desc(AdminAccount.created_at))
                .limit(100)
            )
            return [
                {"id": row.id, "email": row.email, "active": row.active, "created_at": timestamp(row.created_at)}
                for row in rows
            ]
        if collection == "package-plans":
            return [plan_json(plan, include_i18n=True) for plan in db.scalars(
                select(PackagePlan).order_by(PackagePlan.points, PackagePlan.created_at, PackagePlan.id)
            )]
        if collection == "users":
            return [
                {**account(row, grant), "active": row.active, "package_name": grant.plan_name if grant else None}
                for row, grant in db.execute(
                    select(User, PackageGrant).outerjoin(PackageGrant, (PackageGrant.user_id == User.id)
                                                         & (PackageGrant.expires_at > now()))
                    .where(User.email.contains(q, autoescape=True))
                    .order_by(desc(User.created_at)).limit(100)
                )
            ]
        if collection == "executions":
            stmt = select(Execution, User.email).join(User, User.id == Execution.user_id)
            if q:
                stmt = stmt.where((Execution.id == q) | (Execution.status == q) | User.email.contains(q, autoescape=True))
            return [
                admin_execution_row(row, email)
                for row, email in db.execute(stmt.order_by(desc(Execution.created_at)).limit(100))
            ]
        if collection == "ledger":
            stmt = (
                select(Ledger, User.email, QuotaOperation.note, AdminAccount.email)
                .join(User, User.id == Ledger.user_id).outerjoin(QuotaOperation, QuotaOperation.ledger_id == Ledger.id)
                .outerjoin(AdminAccount, AdminAccount.id == QuotaOperation.admin_id)
            )
            if execution_id:
                stmt = stmt.where(Ledger.execution_id == execution_id)
            elif q:
                stmt = stmt.where(
                    (Ledger.user_id == q)
                    | (Ledger.execution_id == q)
                    | User.email.contains(q, autoescape=True)
                )
            return [
                {"id": row.id, "user_id": row.user_id, "user_email": email, "admin_email": operator, **record(row, note)}
                for row, email, note, operator in db.execute(stmt.order_by(desc(Ledger.id)).limit(100))
            ]
        raise HTTPException(404)

    @router.get("/assets/{key}")
    def admin_asset(key: Id, request: Request, download: bool = False, thumbnail: bool = False, db=scoped_db):
        principal(db, request, "admin")
        asset_query = select(Asset.id, Asset.name, Asset.mime).where(Asset.id == key)
        item = db.execute(asset_query).one_or_none()
        if not item:
            raise HTTPException(404)
        return asset_file_response(
            db, asset_query, Asset.data, Asset.poster,
            key=key, item=item, download=download, thumbnail=thumbnail,
            range_header=request.headers.get("range"),
            if_none_match=request.headers.get("if-none-match"),
            etag_prefix="admin",
            data_key_column=Asset.data_key,
            poster_key_column=Asset.poster_key,
        )

    @router.get("/executions/{key}")
    def admin_execution_detail(key: Id, request: Request, response: Response, db=scoped_db):
        authorize_admin(db, request, response)
        found = db.execute(
            select(Execution, User.email, Ledger).join(User, User.id == Execution.user_id)
            .outerjoin(Ledger, (Ledger.execution_id == Execution.id) & (Ledger.reason == "agent_execution"))
            .where(Execution.id == key)
        ).one_or_none()
        if not found:
            raise HTTPException(404, "找不到执行记录")
        row, email, ledger = found
        payload = row.payload
        attachment_ids = payload.get("attachment_ids", [])
        attachments = {item.id: item for item in db.execute(select(Asset.id, Asset.name, Asset.mime).where(
            Asset.id.in_(attachment_ids), Asset.conversation_id == row.conversation_id, Asset.use == "attachment",
        ))} if attachment_ids else {}
        target = payload.get("target")
        target_revision = None
        if target:
            target_revision = db.scalar(select(Revision).join(Artifact, Artifact.id == Revision.artifact_id).where(
                Artifact.conversation_id == row.conversation_id, Revision.artifact_id == target["artifact_id"],
                Revision.version == target["version"],
            ))
        first_message_id = db.scalar(select(func.min(Message.id)).where(Message.execution_id == key))
        history_cutoff = Message.id < first_message_id if first_message_id else Message.created_at < row.created_at
        history = db.execute(select(Message.role, Message.content).where(*creative_messages(row), history_cutoff)
                             .order_by(Message.id.desc()).limit(12)).all()
        replies = db.scalars(select(Message.content).where(
            Message.execution_id == key, Message.role == "assistant",
        ).order_by(Message.id)).all()
        snapshots = db.scalars(select(ExecutionEvent.data).where(
            ExecutionEvent.execution_id == key, ExecutionEvent.kind == "artifact",
        ).order_by(ExecutionEvent.id))
        traces = list(db.scalars(
            select(ExecutionTrace)
            .where(ExecutionTrace.execution_id == key)
            .order_by(ExecutionTrace.seq, ExecutionTrace.id)
        ))
        return {
            **admin_execution_row(row, email),
            "updated_at": timestamp(row.updated_at),
            "input": {
                "text": payload.get("text", ""), "target": target,
                "attachments": [
                    {"id": asset_id, "name": attachments[asset_id].name, "mime": attachments[asset_id].mime}
                    if asset_id in attachments else {"id": asset_id, "name": None, "mime": None}
                    for asset_id in attachment_ids
                ],
                "target_revision": revision_json(target_revision) if target_revision else None,
            },
            "history": [{"role": item.role, "content": item.content} for item in reversed(history)],
            "replies": replies,
            "artifacts": [item["artifact"] for item in snapshots if isinstance(item.get("artifact"), dict)],
            "charged_points": -ledger.amount if ledger else None if row.status in ACTIVE else 0,
            "ledger_id": ledger.id if ledger else None,
            "usage_summary": summarize_traces(traces),
            "traces": [trace_json(item) for item in traces],
        }

    @router.get("/usage/summary")
    def usage_summary(request: Request, response: Response, days: int = Query(7, ge=1, le=90), db=scoped_db):
        authorize_admin(db, request, response)
        since = now() - timedelta(days=days)
        rows = list(db.scalars(
            select(ExecutionTrace).where(ExecutionTrace.created_at >= since).order_by(desc(ExecutionTrace.id)).limit(5000)
        ))
        by_model: dict[tuple[str, str], dict] = {}
        for row in rows:
            mkey = (row.provider_key, row.model or "(unknown)")
            bucket = by_model.setdefault(mkey, {
                "provider_key": row.provider_key,
                "model": row.model or "(unknown)",
                "modality": row.modality,
                "calls": 0,
                "failed_calls": 0,
                "fallback_calls": 0,
                "prompt_tokens": 0,
                "completion_tokens": 0,
                "cached_tokens": 0,
                "total_tokens": 0,
                "estimated_points": 0.0,
                "has_estimate": False,
            })
            bucket["calls"] += 1
            if row.status == "failed":
                bucket["failed_calls"] += 1
            if row.fallback_from:
                bucket["fallback_calls"] += 1
            bucket["prompt_tokens"] += row.prompt_tokens
            bucket["completion_tokens"] += row.completion_tokens
            bucket["cached_tokens"] += row.cached_tokens
            bucket["total_tokens"] += row.total_tokens
            if row.estimated_points is not None:
                bucket["estimated_points"] = round(bucket["estimated_points"] + row.estimated_points, 4)
                bucket["has_estimate"] = True
        models = sorted(
            [
                {
                    **item,
                    "estimated_points": item["estimated_points"] if item["has_estimate"] else None,
                }
                for item in by_model.values()
            ],
            key=lambda x: (x["total_tokens"], x["calls"]),
            reverse=True,
        )
        for item in models:
            item.pop("has_estimate", None)
        return {
            "days": days,
            "summary": summarize_traces(rows),
            "models": models[:50],
        }

    @router.post("/package-plans", status_code=201)
    def create_package_plan(body: PackagePlanInput, request: Request, db=scoped_db):
        principal(db, request, "admin")
        row = PackagePlan(**body.model_dump())
        db.add(row)
        db.commit()
        return plan_json(row, include_i18n=True)

    @router.put("/package-plans/{key}")
    def update_package_plan(key: Id, body: PackagePlanInput, request: Request, db=scoped_db):
        principal(db, request, "admin")
        row = db.get(PackagePlan, key, with_for_update=True)
        if not row:
            raise HTTPException(404, "找不到套餐")
        for field, value in body.model_dump().items():
            setattr(row, field, value)
        db.commit()
        return plan_json(row, include_i18n=True)

    @router.patch("/users/{key}")
    def update_user(key: Id, body: UserUpdate, request: Request, db=scoped_db):
        principal(db, request, "admin")
        row = db.get(User, key, with_for_update=True)
        if not row:
            raise HTTPException(404, "找不到用户账号")
        invalidate_logins = False
        try:
            if body.email is not None:
                row.email = validate_email(body.email)
            if body.password is not None:
                row.password_hash = validate_password(body.password)
                invalidate_logins = True
            if body.active is not None:
                row.active = body.active
                if not body.active:
                    invalidate_logins = True
            if invalidate_logins:
                db.execute(delete(Login).where(Login.user_id == row.id))
            db.commit()
        except IntegrityError:
            db.rollback()
            raise HTTPException(409, "该用户邮箱已存在") from None
        except ValueError as exc:
            db.rollback()
            raise HTTPException(422, str(exc)) from None
        grant = active_grant(db, row.id)
        return {**account(row, grant), "active": row.active, "package_name": grant.plan_name if grant else None}

    @router.get("/users/{key}/quota")
    def user_quota(key: Id, request: Request, db=scoped_db):
        principal(db, request, "admin")
        user = db.get(User, key)
        if not user:
            raise HTTPException(404, "找不到用户账号")
        at = now()
        grants = db.scalars(select(PackageGrant).where(PackageGrant.user_id == key)
                            .order_by(desc(PackageGrant.created_at), desc(PackageGrant.id)).limit(30))
        return {"permanent_points": user.balance - user.reserved, "grants": [grant_json(grant, at) for grant in grants]}

    def change_quota(db, handler, key, operator, body):
        try:
            handler(db, key, operator.id, body)
            db.commit()
        except IntegrityError:
            db.rollback()
            raise HTTPException(409, "该操作编号已被使用") from None
        except OperationalError:
            db.rollback()
            raise HTTPException(409, "额度正在更新，请重试") from None
        return Response(status_code=204)

    @router.post("/users/{key}/packages", status_code=204)
    def grant_user_package(key: Id, body: PackageActivation, request: Request, db=scoped_db):
        return change_quota(db, activate_package, key, principal(db, request, "admin"), body)

    @router.post("/users/{key}/quota", status_code=204)
    def adjust_user_quota(key: Id, body: QuotaAdjustment, request: Request, db=scoped_db):
        return change_quota(db, adjust_quota, key, principal(db, request, "admin"), body)

    @router.post("/admins", status_code=201)
    def add_admin(body: AdminCreate, request: Request, db=scoped_db):
        principal(db, request, "admin")
        try:
            row = create_admin(db, body.email, body.password)
            db.commit()
        except IntegrityError:
            db.rollback()
            raise HTTPException(409, "该管理员邮箱已存在") from None
        except ValueError as exc:
            db.rollback()
            raise HTTPException(422, str(exc)) from None
        return {"id": row.id, "email": row.email, "active": row.active, "created_at": timestamp(row.created_at)}

    @router.patch("/admins/{key}")
    def update_admin(key: Id, body: AdminStatus, request: Request, db=scoped_db):
        current = principal(db, request, "admin")
        row = db.get(AdminAccount, key, with_for_update=True)
        if not row:
            raise HTTPException(404, "找不到管理员账号")
        if not body.active and row.id == current.id:
            raise HTTPException(409, "不能停用当前登录的管理员账号")
        if not body.active and row.active:
            active_admins = db.scalars(
                select(AdminAccount.id).where(AdminAccount.active.is_(True)).with_for_update()
            ).all()
            if len(active_admins) <= 1:
                raise HTTPException(409, "至少需要保留一个启用的管理员账号")
        row.active = body.active
        db.commit()
        return {"id": row.id, "email": row.email, "active": row.active, "created_at": timestamp(row.created_at)}

    @router.post("/translate")
    async def admin_translate(body: AdminTranslateRequest, request: Request, db=scoped_db):
        principal(db, request, "admin")
        cleaned = {
            k: v.strip()[:1000]
            for k, v in body.fields.items()
            if isinstance(k, str) and k.strip() and isinstance(v, str) and v.strip()
        }
        if not cleaned:
            raise HTTPException(422, "请先填写需要翻译的源文案")
        if body.source_lang == body.target_lang:
            return {"translations": cleaned}
        if worker is None:
            raise HTTPException(409, "尚未配置可用的文本模型，无法自动翻译")
        settings = active_settings(db)
        provider = runtime_text_provider(db, worker, settings, slot="chat")
        if not isinstance(provider, Model):
            raise HTTPException(409, "尚未配置可用的文本模型，请先在「模型配置」中配置文本模型")
        model = bind(settings, "chat", provider)
        if not model.url or not model.key or not str(model.url).startswith(("http://", "https://")):
            raise HTTPException(409, "尚未配置可用的文本模型，请先在「供应商与模型」中配置文本供应商")
        target_name = "natural, concise English UI copy" if body.target_lang == "en" else "自然简洁的简体中文界面文案"
        ctx_line = f"\nDomain context: {body.context.strip()}" if body.context.strip() else ""
        system = (
            f"You are a professional UI localization translator. Translate every value in the input JSON object into {target_name}.{ctx_line}\n"
            "Rules:\n"
            "- Return ONLY a valid JSON object with the exact same keys as the input (no markdown code fences, no explanations).\n"
            "- Keep names/labels crisp and idiomatic for a SaaS AI product UI.\n"
            "- Preserve numbers, brand names, and technical terms."
        )
        try:
            turn = await model.chat_with_tools(
                [
                    {"role": "system", "content": system},
                    {"role": "user", "content": json.dumps(cleaned, ensure_ascii=False)},
                ],
                [],
                step_name="admin_translate",
            )
            raw = (turn.content or "").strip()
            if raw.startswith("```"):
                raw = re.sub(r"^```[a-zA-Z]*\s*|\s*```$", "", raw).strip()
            parsed = json.loads(raw)
            if not isinstance(parsed, dict):
                raise ValueError("Non-object JSON response")
            translations = {
                k: str(parsed.get(k) or "").strip()
                for k in cleaned
                if isinstance(parsed.get(k), str) and parsed.get(k).strip()
            }
            if not translations:
                raise ValueError("Empty translations")
            return {"translations": translations}
        except HTTPException:
            raise
        except Exception as exc:  # noqa: BLE001 - Surface clean translation error to admin UI.
            raise HTTPException(502, f"自动翻译失败，请稍后重试或手动填写（{str(exc)[:80]}）") from None

    return router
