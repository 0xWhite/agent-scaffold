from fastapi import APIRouter, HTTPException, Request, Response
from sqlalchemy import desc, select

from ..auth import LoginRateLimiter, principal, sign_in, sign_out
from ..common import timestamp
from ..contracts import Credentials
from ..db import Ledger, PackagePlan, QuotaOperation, User, now
from ..i18n import request_locale
from ..packages import active_grant, grant_json, package_points, plan_json


def account(user, grant=None):
    balance = user.balance - user.reserved + package_points(grant) if isinstance(user, User) else 0
    role = "user" if isinstance(user, User) else "admin"
    return {"id": user.id, "email": user.email, "role": role, "balance": balance}


def record(row, note=None):
    return {
        "amount": row.amount,
        "reason": row.reason,
        **({"note": note} if note is not None else {}),
        "execution_id": row.execution_id,
        "created_at": timestamp(row.created_at),
    }


def auth_router(scoped_db, *, secure: bool, price: int, product, login_limiter: LoginRateLimiter):
    router = APIRouter()

    @router.get("/api/health")
    def health():
        return {"status": "ok"}

    @router.post("/api/auth/{scope}/login")
    def login(scope: str, credentials: Credentials, request: Request, response: Response, db=scoped_db):
        if scope not in {"admin", "user"}:
            raise HTTPException(404)
        client_ip = request.client.host if request.client else "unknown"
        login_limiter.check(f"{scope}:{client_ip}:{credentials.email.strip().lower()}")
        user = sign_in(db, credentials.email, credentials.password, scope, response, secure)
        db.commit()
        return account(user, active_grant(db, user.id) if scope == "user" else None)

    @router.post("/api/auth/{scope}/logout", status_code=204)
    def logout(scope: str, request: Request, response: Response, db=scoped_db):
        if scope not in {"admin", "user"}:
            raise HTTPException(404)
        sign_out(db, request, response, scope, secure)
        db.commit()
        return response

    @router.get("/api/auth/{scope}/me")
    def me(scope: str, request: Request, db=scoped_db):
        if scope not in {"admin", "user"}:
            raise HTTPException(404)
        user = principal(db, request, scope)
        return account(user, active_grant(db, user.id) if scope == "user" else None)

    @router.get("/api/points")
    def points(request: Request, db=scoped_db):
        user = principal(db, request)
        entries = db.execute(
            select(Ledger, QuotaOperation.note).outerjoin(QuotaOperation, QuotaOperation.ledger_id == Ledger.id)
            .where(Ledger.user_id == user.id).order_by(desc(Ledger.id)).limit(100)
        )
        return {
            "balance": account(user, active_grant(db, user.id))["balance"],
            "price": price,
            "entries": [record(row, note) for row, note in entries],
        }

    @router.get("/api/packages")
    def packages(request: Request, db=scoped_db):
        user = principal(db, request)
        locale = request_locale(request)
        at = now()
        grant = active_grant(db, user.id, at)
        current_plan = db.get(PackagePlan, grant.plan_id) if grant else None
        plans = db.scalars(
            select(PackagePlan).where(PackagePlan.active.is_(True))
            .order_by(PackagePlan.points, PackagePlan.created_at, PackagePlan.id)
        )
        return {
            "plans": [plan_json(plan, locale=locale) for plan in plans],
            "current": grant_json(grant, at, plan=current_plan, locale=locale) if grant else None,
            "permanent_points": user.balance - user.reserved,
        }

    @router.get("/api/about")
    def about(request: Request, response: Response, db=scoped_db):
        principal(db, request)
        response.headers["Cache-Control"] = "private, no-store"
        return {"text_model": product(db).text_model}

    return router
