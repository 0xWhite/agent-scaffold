import asyncio
import logging
import time
from datetime import datetime, timedelta
from urllib.parse import urlsplit

import httpx
from sqlalchemy import select

from .ai_settings import active_settings, assignment, defaults
from .common import timestamp
from .db import AiSetting, ModelProbe, ProviderCatalog, now
from .provider_catalog import classify_vendor, effective_provider_specs, resolve_slot_spec

logger = logging.getLogger(__name__)

SLOW_THRESHOLD_MS = 5000
ALLOWED_WINDOWS = (7, 15, 30)
ALLOWED_INTERVALS = (15, 30, 60)
SETTING_SCHEDULE_ENABLED = "probe.schedule_enabled"
SETTING_INTERVAL_MINUTES = "probe.interval_minutes"
SETTING_LAST_RUN_AT = "probe.last_run_at"


def _upsert_setting(db, key: str, value: str | None):
    row = db.get(AiSetting, key)
    if row is None:
        db.add(AiSetting(key=key, active=value))
    else:
        row.active = value


def get_probe_schedule(db) -> dict:
    rows = {
        row.key: row.active
        for row in db.scalars(
            select(AiSetting).where(
                AiSetting.key.in_([SETTING_SCHEDULE_ENABLED, SETTING_INTERVAL_MINUTES, SETTING_LAST_RUN_AT])
            )
        )
    }
    enabled = (rows.get(SETTING_SCHEDULE_ENABLED) or "false").lower() == "true"
    try:
        interval = int(rows.get(SETTING_INTERVAL_MINUTES) or "30")
    except ValueError:
        interval = 30
    if interval not in ALLOWED_INTERVALS:
        interval = 30
    return {
        "enabled": enabled,
        "interval_minutes": interval,
        "last_run_at": rows.get(SETTING_LAST_RUN_AT),
    }


def set_probe_schedule(db, *, enabled: bool, interval_minutes: int) -> dict:
    _upsert_setting(db, SETTING_SCHEDULE_ENABLED, "true" if enabled else "false")
    _upsert_setting(db, SETTING_INTERVAL_MINUTES, str(interval_minutes))
    db.commit()
    return get_probe_schedule(db)


async def ping_endpoint(base_url: str) -> int | None:
    if not base_url:
        return None
    parts = urlsplit(base_url)
    target = f"{parts.scheme}://{parts.netloc}/" if parts.scheme and parts.netloc else base_url
    start = time.monotonic()
    try:
        async with asyncio.timeout(6), httpx.AsyncClient(timeout=5, follow_redirects=False) as client:
            await client.head(target)
        return max(1, round((time.monotonic() - start) * 1000))
    except (TimeoutError, httpx.HTTPError, ValueError):
        return None


async def probe_text_model(base_url: str, api_key: str, model_id: str) -> tuple[int, int | None, str | None]:
    ping_ms = await ping_endpoint(base_url)
    start = time.monotonic()
    error: str | None = None
    try:
        async with asyncio.timeout(30), httpx.AsyncClient(timeout=25, follow_redirects=False) as client:
            result = await client.post(
                f"{base_url.rstrip('/')}/chat/completions",
                headers={"Authorization": f"Bearer {api_key}"},
                json={
                    "model": model_id,
                    "messages": [{"role": "user", "content": "Reply only OK."}],
                    "max_tokens": 64,
                },
            )
            result.raise_for_status()
            if not result.json()["choices"][0]["message"]["content"].strip():
                error = "未返回文本"
    except (TimeoutError, httpx.TimeoutException):
        error = "响应超时"
    except httpx.HTTPStatusError as exc:
        error = f"供应商返回 HTTP {exc.response.status_code}"
    except (httpx.HTTPError, KeyError, ValueError, IndexError, TypeError, AttributeError):
        error = "连接失败或响应格式异常"
    elapsed_ms = max(1, round((time.monotonic() - start) * 1000))
    return elapsed_ms, ping_ms, error


def list_text_probe_targets(db, worker) -> list[dict]:
    specs = effective_provider_specs(db, worker)
    targets: list[dict] = []
    seen: set[tuple[str, str]] = set()

    for row in db.scalars(
        select(ProviderCatalog)
        .where(ProviderCatalog.enabled.is_(True))
        .order_by(ProviderCatalog.provider_key, ProviderCatalog.model_id)
    ):
        spec = specs.get(row.provider_key)
        if not spec or spec["modality"] != "text":
            continue
        pair = (row.provider_key, row.model_id)
        if pair in seen:
            continue
        seen.add(pair)
        targets.append({
            "provider_key": row.provider_key,
            "provider_name": spec["name"],
            "provider_host": spec["host"],
            "base_url": spec["base_url"],
            "api_key": spec["api_key"],
            "ready": spec["ready"],
            "model_id": row.model_id,
            "vendor_group": row.vendor_group or classify_vendor(row.model_id),
        })

    if not targets:
        settings = active_settings(db)
        base = defaults(worker)
        chat_model = assignment(settings, "chat", base["chat"])
        spec = resolve_slot_spec(db, specs, settings, "chat", "text")
        if chat_model:
            targets.append({
                "provider_key": spec["key"],
                "provider_name": spec["name"],
                "provider_host": spec["host"],
                "base_url": spec["base_url"],
                "api_key": spec["api_key"],
                "ready": spec["ready"],
                "model_id": chat_model,
                "vendor_group": classify_vendor(chat_model),
            })

    return targets


def build_probe_board(db, worker, days: int = 7) -> dict:
    if days not in ALLOWED_WINDOWS:
        days = 7
    cutoff = now() - timedelta(days=days)
    targets = list_text_probe_targets(db, worker)
    schedule = get_probe_schedule(db)

    rows = db.scalars(
        select(ModelProbe)
        .where(ModelProbe.created_at >= cutoff)
        .order_by(ModelProbe.id.asc())
    ).all()

    by_pair: dict[tuple[str, str], list[ModelProbe]] = {}
    for row in rows:
        key = (row.provider_key or "text", row.model)
        by_pair.setdefault(key, []).append(row)

    cards = []
    for target in targets:
        pair = (target["provider_key"], target["model_id"])
        samples = by_pair.get(pair, [])
        total = len(samples)
        ok_samples = [s for s in samples if not s.error]
        availability = round(len(ok_samples) / total * 100, 2) if total else None
        latest = samples[-1] if samples else None
        ok_times = sorted(s.elapsed_ms for s in ok_samples)
        median_ms = (
            round((ok_times[(len(ok_times) - 1) // 2] + ok_times[len(ok_times) // 2]) / 2)
            if ok_times
            else None
        )
        ping_samples = [s.ping_ms for s in samples if s.ping_ms is not None]
        latest_ping_ms = ping_samples[-1] if ping_samples else None

        if latest is None:
            status = "idle"
        elif latest.error:
            status = "down"
        elif latest.elapsed_ms >= SLOW_THRESHOLD_MS or (availability is not None and availability < 95):
            status = "degraded"
        else:
            status = "healthy"

        recent_ticks = []
        for s in samples[-60:]:
            tick_status = "error" if s.error else ("slow" if s.elapsed_ms >= SLOW_THRESHOLD_MS else "ok")
            recent_ticks.append({
                "id": s.id,
                "status": tick_status,
                "elapsed_ms": s.elapsed_ms,
                "ping_ms": s.ping_ms,
                "error": s.error,
                "created_at": timestamp(s.created_at),
            })

        cards.append({
            "provider_key": target["provider_key"],
            "provider_name": target["provider_name"],
            "provider_host": target["provider_host"],
            "ready": target["ready"],
            "model_id": target["model_id"],
            "vendor_group": target["vendor_group"],
            "status": status,
            "latest_ms": latest.elapsed_ms if latest and not latest.error else None,
            "median_ms": median_ms,
            "ping_ms": latest_ping_ms,
            "availability": availability,
            "total_count": total,
            "success_count": len(ok_samples),
            "last_error": latest.error if latest else None,
            "last_checked_at": timestamp(latest.created_at) if latest else None,
            "ticks": recent_ticks,
        })

    statuses = {card["status"] for card in cards}
    if "down" in statuses:
        overall = "down"
    elif "degraded" in statuses:
        overall = "degraded"
    elif "healthy" in statuses:
        overall = "healthy"
    else:
        overall = "idle"

    return {
        "days": days,
        "overall_status": overall,
        "schedule": schedule,
        "cards": cards,
    }


async def run_batch_probes(worker, *, admin_id: str | None = None) -> list[dict]:
    def _load():
        with worker.sessions() as db:
            return [t for t in list_text_probe_targets(db, worker) if t["ready"]]

    targets = await asyncio.to_thread(_load)
    if not targets:
        return []

    sem = asyncio.Semaphore(3)

    async def _one(target: dict) -> dict:
        async with sem:
            elapsed_ms, ping_ms, error = await probe_text_model(
                target["base_url"], target["api_key"], target["model_id"]
            )
            return {
                "provider_key": target["provider_key"],
                "model_id": target["model_id"],
                "elapsed_ms": elapsed_ms,
                "ping_ms": ping_ms,
                "error": error,
            }

    results = await asyncio.gather(*(_one(t) for t in targets))

    def _save():
        with worker.sessions.begin() as db:
            for item in results:
                db.add(ModelProbe(
                    provider_key=item["provider_key"],
                    model=item["model_id"],
                    elapsed_ms=item["elapsed_ms"],
                    ping_ms=item["ping_ms"],
                    error=item["error"],
                    admin_id=admin_id,
                ))
            if admin_id is None:
                _upsert_setting(db, SETTING_LAST_RUN_AT, timestamp(now()))

    await asyncio.to_thread(_save)
    return results


async def probe_scheduler_loop(worker):
    """Optional low-frequency background probe loop (disabled by default)."""
    while True:
        await asyncio.sleep(30)
        try:
            def _check_due():
                with worker.sessions() as db:
                    schedule = get_probe_schedule(db)
                    if not schedule["enabled"]:
                        return False
                    last = schedule["last_run_at"]
                    if not last:
                        return True
                    try:
                        last_dt = datetime.fromisoformat(last.replace("Z", "+00:00")).replace(tzinfo=None)
                    except ValueError:
                        return True
                    return now() - last_dt >= timedelta(minutes=schedule["interval_minutes"])

            due = await asyncio.to_thread(_check_due)
            if due:
                await run_batch_probes(worker, admin_id=None)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Scheduled model probe loop failed")
