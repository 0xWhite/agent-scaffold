from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy import select, update

from .common import timestamp
from .db import Ledger, PackageGrant, PackagePlan, PackageReservation, QuotaOperation, User, now
from .i18n import Locale


def active_grant(db, user_id, at=None, *, lock=False):
    stmt = select(PackageGrant).where(PackageGrant.user_id == user_id, PackageGrant.expires_at > (at or now()))
    return db.scalar(stmt.with_for_update() if lock else stmt)


def package_points(grant):
    return grant.remaining - grant.reserved if grant else 0


def plan_json(plan, *, locale: Locale = "zh", include_i18n: bool = False):
    name_en = getattr(plan, "name_en", "") or ""
    description_en = getattr(plan, "description_en", "") or ""
    data = {
        "id": plan.id,
        "name": (name_en or plan.name) if (not include_i18n and locale == "en") else plan.name,
        "description": (description_en or plan.description) if (not include_i18n and locale == "en") else plan.description,
        "points": plan.points,
        "duration_days": plan.duration_days,
        "active": plan.active,
    }
    if include_i18n:
        data["name_en"] = name_en
        data["description_en"] = description_en
    return data


def grant_json(grant, at, *, plan=None, locale: Locale = "zh"):
    plan_name = grant.plan_name
    if locale == "en" and plan is not None:
        name_en = (getattr(plan, "name_en", "") or "").strip()
        if name_en:
            plan_name = name_en
    return {
        "id": grant.id,
        "plan_id": grant.plan_id,
        "plan_name": plan_name,
        "points": grant.points,
        "available": package_points(grant) if grant.expires_at > at else 0,
        "created_at": timestamp(grant.created_at),
        "expires_at": timestamp(grant.expires_at),
        "active": grant.expires_at > at,
    }


def lock_user(db, user_id, *, active=False):
    # Use the user row as the transaction lock for every quota mutation, including SQLite.
    stmt = update(User).where(User.id == user_id)
    if active:
        stmt = stmt.where(User.active.is_(True))
    if not db.execute(stmt.values(reserved=User.reserved)).rowcount:
        raise HTTPException(404, "找不到可用的用户账号")


def reserve_points(db, user_id, price):
    lock_user(db, user_id, active=True)
    grant = active_grant(db, user_id, lock=True)
    from_package = min(price, package_points(grant))
    permanent = price - from_package
    if (
        permanent
        and not db.execute(
            update(User)
            .where(User.id == user_id, User.balance - User.reserved >= permanent)
            .values(reserved=User.reserved + permanent)
        ).rowcount
    ):
        raise HTTPException(402, "积分不足")
    if grant and from_package:
        grant.reserved += from_package
        return grant.id, from_package
    return None, 0


def settle_points(db, execution, cost):
    hold = db.get(PackageReservation, execution.id)
    permanent = execution.price - (hold.amount if hold else 0)
    if execution.price:
        db.execute(
            update(User)
            .where(User.id == execution.user_id)
            .values(reserved=User.reserved - permanent, balance=User.balance - (permanent if cost else 0))
        )
    if hold:
        # Use the original grant even if it expired after the execution was accepted.
        db.execute(
            update(PackageGrant)
            .where(PackageGrant.id == hold.grant_id)
            .values(
                reserved=PackageGrant.reserved - hold.amount,
                remaining=PackageGrant.remaining - (hold.amount if cost else 0),
            )
        )


def previous_operation(db, user_id, admin_id, body, reason):
    prior = db.execute(
        select(QuotaOperation, Ledger)
        .join(Ledger, QuotaOperation.ledger_id == Ledger.id)
        .where(QuotaOperation.id == body.operation_id)
        .with_for_update()
    ).one_or_none()
    if not prior:
        return False
    operation, entry = prior
    if (entry.user_id, entry.reason, operation.admin_id, operation.note) != (user_id, reason, admin_id, body.note):
        raise HTTPException(409, "该操作编号已被使用")
    if reason == "package_grant":
        matches = db.get(PackageGrant, operation.id, with_for_update=True).plan_id == body.plan_id
    else:
        matches = entry.amount == body.amount
    if not matches:
        raise HTTPException(409, "该操作编号已被使用")
    return True


def log_operation(db, user_id, admin_id, body, amount, reason):
    entry = Ledger(user_id=user_id, amount=amount, reason=reason)
    db.add(entry)
    db.flush()
    db.add(QuotaOperation(id=body.operation_id, ledger_id=entry.id, admin_id=admin_id, note=body.note))


def activate_package(db, user_id, admin_id, body):
    lock_user(db, user_id, active=True)
    if previous_operation(db, user_id, admin_id, body, "package_grant"):
        return
    at = now()
    if active_grant(db, user_id, at, lock=True):
        raise HTTPException(409, "用户已有生效套餐，请在到期后再开通")
    plan = db.get(PackagePlan, body.plan_id, with_for_update=True)
    if not plan or not plan.active:
        raise HTTPException(404, "找不到已上架的套餐")
    db.add(
        PackageGrant(
            id=body.operation_id,
            user_id=user_id,
            plan_id=plan.id,
            plan_name=plan.name,
            points=plan.points,
            remaining=plan.points,
            created_at=at,
            expires_at=at + timedelta(days=plan.duration_days),
        )
    )
    log_operation(db, user_id, admin_id, body, plan.points, "package_grant")


def adjust_quota(db, user_id, admin_id, body):
    lock_user(db, user_id)
    if previous_operation(db, user_id, admin_id, body, "admin_adjustment"):
        return
    if not db.execute(
        update(User)
        .where(
            User.id == user_id,
            User.balance - User.reserved + body.amount >= 0,
            User.balance + body.amount <= 1_000_000_000,
        )
        .values(balance=User.balance + body.amount)
    ).rowcount:
        raise HTTPException(409, "变动后不能低于在途预留积分，也不能超过积分上限")
    log_operation(db, user_id, admin_id, body, body.amount, "admin_adjustment")
