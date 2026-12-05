import asyncio
import logging
import os
from copy import copy
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException
from sqlalchemy import delete, select

from .ai_settings import TEXT_FALLBACK_SLOTS
from .db import ProviderCatalog, ProviderConnection, now
from .images import CoverImages
from .providers import Model
from .secrets import decrypt_secret, mask_secret
from .videos import SeedanceVideos

logger = logging.getLogger(__name__)

VENDOR_RULES: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("Anthropic", ("claude",)),
    ("OpenAI", ("gpt", "o1", "o3", "o4", "chatgpt", "dall-e", "sora", "whisper", "tts-", "text-embedding")),
    ("Google", ("gemini", "imagen", "veo", "gemma")),
    ("DeepSeek", ("deepseek",)),
    ("阿里云 / Qwen", ("qwen", "qwq", "wanx", "wan-", "wan2")),
    ("智谱 / GLM", ("glm", "cogvideo", "cogview", "chatglm")),
    ("月之暗面", ("kimi", "moonshot")),
    ("字节跳动", ("doubao", "seedance", "seedream", "skylark")),
    ("BAAI / 智源", ("bge",)),
    ("Jina", ("jina",)),
    ("Voyage", ("voyage",)),
    ("xAI", ("grok",)),
    ("Meta", ("llama",)),
    ("Mistral", ("mistral", "mixtral", "codestral", "pixtral")),
    ("MiniMax", ("minimax", "abab", "hailuo")),
)


def classify_vendor(model_id: str) -> str:
    lower = model_id.lower()
    for vendor, keywords in VENDOR_RULES:
        if any(keyword in lower for keyword in keywords):
            return vendor
    return "待归组"


MODALITY_LABELS: dict[str, str] = {
    "text": "文本供应商",
    "embedding": "向量供应商",
    "image": "图片供应商",
    "video": "视频供应商",
}
BUILTIN_PROVIDER_KEYS: tuple[str, ...] = ("text", "embedding", "image", "video")


def _host_of(url: str | None) -> str:
    if not url:
        return ""
    return urlsplit(url).netloc or url


def provider_specs(worker) -> dict[str, dict]:
    text_model = worker.model if isinstance(worker.model, Model) else None
    text_url = (text_model.url if text_model else "") or ""
    text_key = (text_model.key if text_model else "") or ""

    images = worker.images
    image_url = getattr(images, "base", "") or ""
    image_key = getattr(images, "key", "") or ""

    videos = worker.videos
    video_url = getattr(videos, "base", "") or ""
    video_key = getattr(videos, "key", "") or ""

    embed_url = os.getenv("ZOMELI_EMBEDDING_BASE_URL", "").strip().rstrip("/")
    embed_key = os.getenv("ZOMELI_EMBEDDING_API_KEY", "").strip()
    embed_model = os.getenv("ZOMELI_EMBEDDING_MODEL", "").strip() or None

    text_host = _host_of(text_url) or "未配置文本供应商"
    embed_host = _host_of(embed_url) or "未配置向量供应商"
    image_host = _host_of(image_url) or "未配置图片供应商"
    video_host = _host_of(video_url) or "未配置视频供应商"

    return {
        "text": {
            "key": "text",
            "modality": "text",
            "name": text_host,
            "label": MODALITY_LABELS["text"],
            "base_url": text_url,
            "host": text_host,
            "api_key": text_key,
            "key_hint": mask_secret(text_key) if text_key else None,
            "source": "env" if (text_url and text_key) else "none",
            "ready": bool(text_url and text_key),
            "builtin": True,
            "default_model": getattr(worker.model, "name", None) or getattr(worker.model, "configured_name", None),
        },
        "embedding": {
            "key": "embedding",
            "modality": "embedding",
            "name": embed_host,
            "label": MODALITY_LABELS["embedding"],
            "base_url": embed_url,
            "host": embed_host,
            "api_key": embed_key,
            "key_hint": mask_secret(embed_key) if embed_key else None,
            "source": "env" if (embed_url and embed_key) else "none",
            "ready": bool(embed_url and embed_key),
            "builtin": True,
            "default_model": embed_model,
        },
        "image": {
            "key": "image",
            "modality": "image",
            "name": image_host,
            "label": MODALITY_LABELS["image"],
            "base_url": image_url,
            "host": image_host,
            "api_key": image_key,
            "key_hint": mask_secret(image_key) if image_key else None,
            "source": "env" if (image_url and image_key) else "none",
            "ready": bool(image_url and image_key),
            "builtin": True,
            "default_model": getattr(images, "model", None),
        },
        "video": {
            "key": "video",
            "modality": "video",
            "name": video_host,
            "label": MODALITY_LABELS["video"],
            "base_url": video_url,
            "host": video_host,
            "api_key": video_key,
            "key_hint": mask_secret(video_key) if video_key else None,
            "source": "env" if (video_url and video_key) else "none",
            "ready": bool(video_url and video_key),
            "builtin": True,
            "default_model": getattr(videos, "model", None),
        },
    }


def effective_provider_specs(db, worker) -> dict[str, dict]:
    specs = provider_specs(worker)
    rows = db.scalars(select(ProviderConnection).order_by(ProviderConnection.updated_at, ProviderConnection.provider_key)).all()
    for conn in rows:
        key = conn.provider_key
        base_url = conn.base_url.rstrip("/")
        host = _host_of(base_url)
        if key in specs:
            spec = specs[key]
            api_key = decrypt_secret(conn.encrypted_key) or spec["api_key"]
            key_hint = conn.key_hint or (mask_secret(api_key) if api_key else None)
            display_name = (conn.name or "").strip() or host or spec["host"]
            specs[key] = {
                **spec,
                "name": display_name,
                "base_url": base_url,
                "host": host or spec["host"],
                "api_key": api_key,
                "key_hint": key_hint,
                "source": "admin",
                "ready": bool(base_url and api_key),
            }
        else:
            modality = conn.modality if conn.modality in MODALITY_LABELS else "text"
            api_key = decrypt_secret(conn.encrypted_key) or ""
            key_hint = conn.key_hint or (mask_secret(api_key) if api_key else None)
            display_name = (conn.name or "").strip() or host or key
            specs[key] = {
                "key": key,
                "modality": modality,
                "name": display_name,
                "label": MODALITY_LABELS[modality],
                "base_url": base_url,
                "host": host or display_name,
                "api_key": api_key,
                "key_hint": key_hint,
                "source": "admin",
                "ready": bool(base_url and api_key),
                "builtin": False,
                "default_model": None,
            }
    return specs


def resolve_slot_spec(db, specs: dict[str, dict], settings: dict[str, str], slot_key: str, modality: str) -> dict:
    explicit_key = settings.get(f"provider.{slot_key}")
    if not explicit_key and slot_key in TEXT_FALLBACK_SLOTS and not settings.get(f"model.{slot_key}"):
        explicit_key = settings.get("provider.chat")
    if explicit_key and explicit_key in specs:
        candidate = specs[explicit_key]
        if candidate["modality"] == modality and candidate["ready"]:
            return candidate

    target_model = settings.get(f"model.{slot_key}")
    if not target_model and slot_key in TEXT_FALLBACK_SLOTS:
        target_model = settings.get("model.chat")
    if target_model:
        matched_keys = db.scalars(
            select(ProviderCatalog.provider_key).where(
                ProviderCatalog.model_id == target_model,
                ProviderCatalog.enabled.is_(True),
            )
        ).all()
        for pkey in matched_keys:
            candidate = specs.get(pkey)
            if candidate and candidate["modality"] == modality and candidate["ready"]:
                return candidate

    builtin = specs[modality]
    if builtin["ready"]:
        return builtin
    for candidate in specs.values():
        if candidate["modality"] == modality and candidate["ready"]:
            return candidate
    return builtin


def resolve_slot_fallbacks(
    db,
    specs: dict[str, dict],
    settings: dict[str, str],
    slot_key: str,
    modality: str,
    primary_key: str,
    primary_model: str | None,
) -> list[dict]:
    """Resolve ordered fallback (provider, model) targets for automatic failover."""
    fallbacks: list[dict] = []
    seen: set[tuple[str, str]] = {(primary_key, primary_model or "")}

    def _add(pkey: str, model_id: str | None):
        if len(fallbacks) >= 2:
            return
        spec = specs.get(pkey)
        if not spec or spec["modality"] != modality or not spec["ready"]:
            return
        chosen = (model_id or spec.get("default_model") or primary_model or "").strip()
        if not chosen or (pkey, chosen) in seen:
            return
        seen.add((pkey, chosen))
        fallbacks.append({
            "provider_key": pkey,
            "base_url": spec["base_url"],
            "api_key": spec["api_key"],
            "model": chosen,
        })

    explicit_provider = settings.get(f"fallback_provider.{slot_key}")
    explicit_model = settings.get(f"fallback_model.{slot_key}")
    if explicit_provider:
        _add(explicit_provider, explicit_model or primary_model)

    # Prefer another ready provider that has the exact same model enabled in catalog.
    if primary_model:
        same_model_keys = db.scalars(
            select(ProviderCatalog.provider_key).where(
                ProviderCatalog.model_id == primary_model,
                ProviderCatalog.enabled.is_(True),
            )
        ).all()
        for pkey in same_model_keys:
            _add(pkey, primary_model)

    # Next, any other ready provider of the same modality with an enabled model in catalog.
    other_rows = db.execute(
        select(ProviderCatalog.provider_key, ProviderCatalog.model_id)
        .where(ProviderCatalog.enabled.is_(True))
        .order_by(ProviderCatalog.provider_key, ProviderCatalog.model_id)
    ).all()
    for pkey, model_id in other_rows:
        if pkey != primary_key:
            _add(pkey, model_id)

    return fallbacks


def _build_text_provider(worker, spec: dict, fallbacks: list[dict] | None = None):
    text_provider = worker.model
    if isinstance(text_provider, Model):
        need_copy = (
            ((spec["source"] == "admin" or not spec["builtin"]) and spec["ready"])
            or spec["key"] != getattr(text_provider, "provider_key", "text")
            or bool(fallbacks)
        )
        if need_copy:
            text_provider = copy(text_provider)
            if (spec["source"] == "admin" or not spec["builtin"]) and spec["ready"]:
                text_provider.url = spec["base_url"]
                text_provider.key = spec["api_key"]
            text_provider.provider_key = spec["key"]
            text_provider.fallback_targets = list(fallbacks or [])
    return text_provider


def runtime_text_provider(db, worker, settings: dict[str, str] | None = None, slot: str = "chat"):
    specs = effective_provider_specs(db, worker)
    cfg = settings or {}
    spec = resolve_slot_spec(db, specs, cfg, slot, "text")
    primary_model = cfg.get(f"model.{slot}") or (cfg.get("model.chat") if slot in TEXT_FALLBACK_SLOTS else None) or spec.get("default_model")
    fallbacks = resolve_slot_fallbacks(db, specs, cfg, slot, "text", spec["key"], primary_model)
    return _build_text_provider(worker, spec, fallbacks)


def runtime_providers(db, worker, settings: dict[str, str] | None = None):
    specs = effective_provider_specs(db, worker)
    cfg = settings or {}

    chat_spec = resolve_slot_spec(db, specs, cfg, "chat", "text")
    chat_model = cfg.get("model.chat") or chat_spec.get("default_model")
    chat_fallbacks = resolve_slot_fallbacks(db, specs, cfg, "chat", "text", chat_spec["key"], chat_model)
    text_provider = _build_text_provider(worker, chat_spec, chat_fallbacks)

    image_provider = worker.images
    image_spec = resolve_slot_spec(db, specs, cfg, "image", "image")
    if (image_spec["source"] == "admin" or not image_spec["builtin"]) and image_spec["ready"]:
        if isinstance(image_provider, CoverImages):
            image_provider = copy(image_provider)
            image_provider.base = image_spec["base_url"]
            image_provider.key = image_spec["api_key"]
        elif image_provider is None:
            hosts = {h.strip().lower() for h in os.getenv("ZOMELI_IMAGE_DOWNLOAD_HOSTS", "").split(",") if h.strip()}
            image_provider = CoverImages(
                image_spec["api_key"],
                image_spec["base_url"],
                os.getenv("ZOMELI_IMAGE_MODEL_NAME", "gpt-image-2.6"),
                hosts,
            )

    video_provider = worker.videos
    video_spec = resolve_slot_spec(db, specs, cfg, "video", "video")
    if (video_spec["source"] == "admin" or not video_spec["builtin"]) and video_spec["ready"]:
        if isinstance(video_provider, SeedanceVideos):
            video_provider = copy(video_provider)
            video_provider.base = video_spec["base_url"]
            video_provider.key = video_spec["api_key"]
        elif video_provider is None:
            hosts = [h.strip().lower() for h in os.getenv("ZOMELI_VIDEO_DOWNLOAD_HOSTS", "").split(",") if h.strip()]
            video_provider = SeedanceVideos(
                video_spec["api_key"],
                video_spec["base_url"],
                os.getenv("ZOMELI_VIDEO_MODEL_NAME", "doubao-seedance-2-0-fast-260128"),
                hosts,
            )

    return text_provider, image_provider, video_provider


_IMAGE_KEYWORDS = (
    "gpt-image", "dall-e", "imagen", "seedream", "flux", "midjourney", "sdxl",
    "stable-diffusion", "ideogram", "recraft", "cogview", "wanx", "kolors",
    "nano-banana", "qwen-image", "-image", "image-",
)
_VIDEO_KEYWORDS = (
    "seedance", "sora", "veo", "kling", "runway", "luma", "pika", "hailuo",
    "cogvideo", "vidu", "pixverse", "wan-", "wan2", "-video", "video-",
)
_NON_TEXT_KEYWORDS = (
    *_IMAGE_KEYWORDS,
    *_VIDEO_KEYWORDS,
    "embedding", "rerank", "whisper", "tts-", "seed3d", "moderation",
)


def matches_provider_capability(provider_key: str, model_id: str, entry: dict | None = None) -> bool:
    """Filter models by capability: prefer structured upstream metadata, fall back to model-ID rules."""
    if isinstance(entry, dict):
        modalities = entry.get("modalities")
        out_mod = {
            m.lower() for m in (modalities.get("output_modalities", []) if isinstance(modalities, dict) else [])
            if isinstance(m, str)
        }
        domain = str(entry.get("domain") or "").lower()
        api_sup = entry.get("api_supported") if isinstance(entry.get("api_supported"), dict) else {}
        endpoints = {
            str(e).lower() for e in (entry.get("supported_endpoint_types") or [])
            if isinstance(e, str)
        }
        if out_mod or domain or api_sup or endpoints:
            if provider_key == "video":
                return (
                    "video" in out_mod
                    or "video" in domain
                    or bool(api_sup.get("contents/generations"))
                    or any("video" in e for e in endpoints)
                )
            if provider_key == "image":
                return (
                    "image" in out_mod
                    or "image" in domain
                    or bool(api_sup.get("images/generations"))
                    or any("image" in e for e in endpoints)
                )
            if provider_key == "text":
                return (
                    "text" in out_mod
                    or domain in {"llm", "chat", "text"}
                    or bool(api_sup.get("chat/completions"))
                )

    lower = model_id.lower()
    if provider_key == "image":
        return any(k in lower for k in _IMAGE_KEYWORDS)
    if provider_key == "video":
        return any(k in lower for k in _VIDEO_KEYWORDS)
    if provider_key == "text":
        return not any(k in lower for k in _NON_TEXT_KEYWORDS)
    return True


async def fetch_upstream_models(base_url: str, api_key: str, *, provider_key: str = "") -> list[str]:
    endpoint = f"{base_url.rstrip('/')}/models"
    try:
        async with asyncio.timeout(25), httpx.AsyncClient(timeout=20, follow_redirects=False) as client:
            response = await client.get(endpoint, headers={"Authorization": f"Bearer {api_key}"})
            response.raise_for_status()
            payload = response.json()
    except (TimeoutError, httpx.TimeoutException) as exc:
        logger.warning("Upstream /models timeout (%s): %s", endpoint, exc)
        raise HTTPException(502, "读取供应商模型目录超时，请重试") from None
    except httpx.HTTPStatusError as exc:
        status = exc.response.status_code
        detail = ""
        try:
            err_body = exc.response.json()
            if isinstance(err_body, dict):
                raw_msg = err_body.get("message") or (err_body.get("error") or {}).get("message")
                if isinstance(raw_msg, str) and raw_msg.strip():
                    detail = f"：{raw_msg.strip()[:120]}"
        except Exception:  # noqa: BLE001
            pass
        logger.warning("Upstream /models HTTP %s (%s)%s", status, endpoint, detail)
        if status == 404:
            raise HTTPException(409, "该供应商不支持 /models 接口，请使用「手动添加」登记模型") from None
        raise HTTPException(502, f"供应商返回 HTTP {status}{detail}，无法读取模型目录") from None
    except (httpx.HTTPError, ValueError, TypeError) as exc:
        logger.warning("Upstream /models failed (%s): %s", endpoint, exc)
        raise HTTPException(502, "连接供应商失败或返回格式异常") from None

    raw_items = payload.get("data") if isinstance(payload, dict) else payload
    if raw_items is None and isinstance(payload, dict):
        raw_items = payload.get("models")
    if not isinstance(raw_items, list):
        raise HTTPException(502, "供应商返回了无法识别的模型目录格式")

    seen: dict[str, None] = {}
    for entry in raw_items:
        model_id = entry.get("id") if isinstance(entry, dict) else (entry if isinstance(entry, str) else None)
        if isinstance(model_id, str):
            cleaned = model_id.strip()
            if 1 <= len(cleaned) <= 200 and (
                not provider_key or matches_provider_capability(provider_key, cleaned, entry if isinstance(entry, dict) else None)
            ):
                seen[cleaned] = None
    return sorted(seen.keys(), key=str.lower)


def sync_provider_catalog(db, provider_key: str, model_ids: list[str]):
    synced_at = now()
    existing = {
        row.model_id: row
        for row in db.scalars(select(ProviderCatalog).where(ProviderCatalog.provider_key == provider_key))
    }
    keep = set(model_ids)
    stale_ids = [row.id for mid, row in existing.items() if mid not in keep and not row.enabled]
    if stale_ids:
        db.execute(delete(ProviderCatalog).where(ProviderCatalog.id.in_(stale_ids)))
    for model_id in model_ids:
        row = existing.get(model_id)
        if row is not None:
            row.synced_at = synced_at
        else:
            db.add(ProviderCatalog(
                provider_key=provider_key,
                model_id=model_id,
                vendor_group=classify_vendor(model_id),
                enabled=False,
                synced_at=synced_at,
            ))
    return len(model_ids), synced_at
