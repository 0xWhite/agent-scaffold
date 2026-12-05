import hashlib
import hmac
import re
import secrets
from datetime import timedelta

from fastapi import HTTPException, Request, Response
from sqlalchemy import delete, select

from .db import AdminAccount, AdminLogin, Ledger, Login, User, now
from .ratelimit import SlidingWindowRateLimiter

COOKIE_PREFIX = "zomeli_"


class LoginRateLimiter(SlidingWindowRateLimiter):
    """In-memory sliding-window rate limiter to protect scrypt login endpoints."""

    def __init__(self, max_attempts: int = 30, window_seconds: int = 60):
        super().__init__(
            max_attempts=max_attempts,
            window_seconds=window_seconds,
            message="登录尝试过于频繁，请稍后再试",
        )


def purge_expired_logins(db) -> int:
    cutoff = now()
    removed = db.execute(delete(Login).where(Login.expires <= cutoff)).rowcount or 0
    removed += db.execute(delete(AdminLogin).where(AdminLogin.expires <= cutoff)).rowcount or 0
    return removed


def password_hash(password: str, salt: str | None = None) -> str:
    salt = salt or secrets.token_hex(16)
    digest = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1)
    return f"{salt}:{digest.hex()}"


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def validate_email(email: str) -> str:
    cleaned = email.strip().lower()
    if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", cleaned):
        raise ValueError("请输入有效邮箱")
    return cleaned


def validate_password(password: str) -> str:
    if len(password) < 10:
        raise ValueError("密码至少 10 位")
    return password_hash(password)


def validate_credentials(email, password):
    email = email.strip().lower()
    if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email) or len(password) < 10:
        raise ValueError("请输入有效邮箱和至少 10 位密码")
    return email, password_hash(password)


def create_user(db, email, password, points=0):
    email, hashed = validate_credentials(email, password)
    user = User(email=email, password_hash=hashed, balance=points)
    db.add(user)
    db.flush()
    if points:
        db.add(Ledger(user_id=user.id, amount=points, reason="initial_grant"))
    return user


def create_admin(db, email, password):
    email, hashed = validate_credentials(email, password)
    admin = AdminAccount(email=email, password_hash=hashed)
    db.add(admin)
    db.flush()
    return admin


def sign_in(db, email, password, scope, response: Response, secure):
    account_model, login_model, owner_field = (User, Login, "user_id") if scope == "user" else (AdminAccount, AdminLogin, "admin_id")
    user = db.scalar(select(account_model).where(account_model.email == email.strip().lower()))
    expected = user.password_hash if user else ("00" * 16 + ":" + "00" * 64)
    verified = hmac.compare_digest(expected, password_hash(password, expected.split(":")[0]))
    if not verified or not user or not user.active:
        raise HTTPException(401, "邮箱或密码不正确")
    token = secrets.token_urlsafe(32)
    login = login_model(token_hash=token_hash(token), expires=now() + timedelta(days=7), **{owner_field: user.id})
    if scope == "user":
        login.scope = "user"
    db.add(login)
    response.set_cookie(COOKIE_PREFIX + scope, token, httponly=True, secure=secure, samesite="strict", max_age=604800)
    return user


def principal(db, request: Request, scope: str = "user"):
    token = request.cookies.get(COOKIE_PREFIX + scope, "")
    if scope == "admin":
        login = db.get(AdminLogin, token_hash(token)) if token else None
        user = db.get(AdminAccount, login.admin_id) if login and login.expires > now() else None
    else:
        login = db.get(Login, token_hash(token)) if token else None
        user = db.get(User, login.user_id) if login and login.scope == "user" and login.expires > now() else None
    if not user or not user.active:
        raise HTTPException(401, "请先登录")
    return user


def sign_out(db, request, response, scope, secure):
    token = request.cookies.get(COOKIE_PREFIX + scope)
    if token:
        model = AdminLogin if scope == "admin" else Login
        login = db.get(model, token_hash(token))
        if login and (scope == "admin" or login.scope == scope):
            db.delete(login)
    response.delete_cookie(COOKIE_PREFIX + scope, httponly=True, secure=secure, samesite="strict")
