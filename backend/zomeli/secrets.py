import base64
import hashlib
import ipaddress
import logging
import os
from urllib.parse import urlsplit

from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException

logger = logging.getLogger(__name__)
_WARNED_DEFAULT_KEY = False


def _fernet() -> Fernet:
    global _WARNED_DEFAULT_KEY
    raw = os.getenv("ZOMELI_MASTER_KEY", "").strip()
    if not raw:
        if not _WARNED_DEFAULT_KEY:
            logger.warning("ZOMELI_MASTER_KEY is not set; using local fallback key for provider secrets")
            _WARNED_DEFAULT_KEY = True
        raw = os.getenv("ZOMELI_DATABASE_URL", "") or "zomeli-local-dev-master-key"
    key = base64.urlsafe_b64encode(hashlib.sha256(raw.encode("utf-8")).digest())
    return Fernet(key)


def encrypt_secret(plaintext: str) -> str:
    return _fernet().encrypt(plaintext.encode("utf-8")).decode("ascii")


def decrypt_secret(ciphertext: str | None) -> str | None:
    if not ciphertext:
        return None
    try:
        return _fernet().decrypt(ciphertext.encode("ascii")).decode("utf-8")
    except InvalidToken:
        logger.error("Failed to decrypt stored provider API key; check ZOMELI_MASTER_KEY")
        return None


def mask_secret(plaintext: str) -> str:
    value = plaintext.strip()
    if len(value) <= 6:
        return "****"
    prefix = value[:3] if value.startswith("sk-") else ""
    return f"{prefix}****{value[-4:]}"


def validate_base_url(raw: str) -> str:
    value = raw.strip().rstrip("/")
    if not value or len(value) > 300:
        raise HTTPException(422, "请输入有效的连接地址")
    parts = urlsplit(value)
    if parts.username or parts.password or not parts.hostname:
        raise HTTPException(422, "连接地址格式无效，不能包含账号密码")
    host = parts.hostname.lower()
    is_loopback = host in {"localhost", "127.0.0.1", "::1"}
    allow_local = os.getenv("ZOMELI_ALLOW_LOCAL_PROVIDERS", "true").lower() == "true"
    if parts.scheme == "http":
        if not (is_loopback and allow_local):
            raise HTTPException(422, "外部供应商地址必须使用 HTTPS")
    elif parts.scheme != "https":
        raise HTTPException(422, "连接地址必须以 https:// 开头")

    if not is_loopback:
        try:
            addr = ipaddress.ip_address(host)
            if addr.is_private or addr.is_loopback or addr.is_link_local or addr.is_multicast or addr.is_reserved:
                raise HTTPException(422, "不允许配置内网或保留 IP 地址")
        except ValueError:
            pass
    return value
