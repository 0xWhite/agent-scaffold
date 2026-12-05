"""Execution-level observability: per-call traces, token usage, cost estimation, and streaming deltas."""
import contextvars
import json
import logging
import threading
from collections.abc import Callable
from contextlib import contextmanager, suppress

from .common import timestamp
from .db import ExecutionTrace, now
from .pricing import book_of
from .pricing import latest as latest_pricing

logger = logging.getLogger(__name__)
PREVIEW_MAX = 4000

_current_tracer: contextvars.ContextVar["ExecutionTracer | None"] = contextvars.ContextVar(
    "zomeli_execution_tracer",
    default=None,
)


def current_tracer() -> "ExecutionTracer | None":
    return _current_tracer.get()


def _truncate(value: str | dict | list | None, limit: int = PREVIEW_MAX) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        try:
            value = json.dumps(value, ensure_ascii=False)
        except (TypeError, ValueError):
            value = str(value)
    text = value.strip()
    if not text:
        return None
    if len(text) > limit:
        return text[: limit - 1] + "…"
    return text


def estimate_points(
    db,
    *,
    modality: str,
    model: str,
    prompt_tokens: int = 0,
    completion_tokens: int = 0,
    unit_count: int = 0,
) -> float | None:
    """Estimate credit points for a single provider call from the latest published rate card."""
    if not model:
        return None
    event = latest_pricing(db, published=True)
    if event is None:
        return None
    return book_of(event).estimate_call(
        modality=modality,
        target=model,
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        unit_count=unit_count,
    )


class ExecutionTracer:
    """Thread-safe per-execution tracer that persists step traces and forwards live stream deltas."""

    def __init__(
        self,
        sessions,
        execution_id: str,
        *,
        stream_emitter: Callable[[str, str], None] | None = None,
    ):
        self.sessions = sessions
        self.execution_id = execution_id
        self._stream_emitter = stream_emitter
        self._lock = threading.Lock()
        self._seq = 0

    def emit_delta(self, text: str, channel: str = "content") -> None:
        if text and self._stream_emitter is not None:
            with suppress(Exception):
                self._stream_emitter(channel, text)

    def record(
        self,
        *,
        step: str,
        modality: str,
        provider_key: str = "",
        model: str = "",
        status: str = "succeeded",
        elapsed_ms: int = 0,
        prompt_tokens: int = 0,
        completion_tokens: int = 0,
        cached_tokens: int = 0,
        total_tokens: int | None = None,
        unit_count: int = 0,
        fallback_from: str | None = None,
        request_preview: str | dict | list | None = None,
        response_preview: str | dict | list | None = None,
        error: str | None = None,
    ) -> None:
        with self._lock:
            self._seq += 1
            seq = self._seq
        prompt_t = max(0, int(prompt_tokens or 0))
        completion_t = max(0, int(completion_tokens or 0))
        cached_t = max(0, int(cached_tokens or 0))
        total_t = max(0, int(total_tokens if total_tokens is not None else prompt_t + completion_t))
        try:
            with self.sessions.begin() as db:
                est = (
                    estimate_points(
                        db,
                        modality=modality,
                        model=model,
                        prompt_tokens=prompt_t,
                        completion_tokens=completion_t,
                        unit_count=unit_count,
                    )
                    if status in {"succeeded", "fallback"}
                    else None
                )
                db.add(
                    ExecutionTrace(
                        execution_id=self.execution_id,
                        seq=seq,
                        step=step[:48],
                        modality=modality[:16],
                        provider_key=(provider_key or "")[:48],
                        model=(model or "")[:200],
                        status=status[:16],
                        elapsed_ms=max(0, int(elapsed_ms)),
                        prompt_tokens=prompt_t,
                        completion_tokens=completion_t,
                        cached_tokens=cached_t,
                        total_tokens=total_t,
                        unit_count=max(0, int(unit_count or 0)),
                        estimated_points=est,
                        fallback_from=fallback_from[:120] if fallback_from else None,
                        request_preview=_truncate(request_preview),
                        response_preview=_truncate(response_preview),
                        error=error[:300] if error else None,
                        created_at=now(),
                    )
                )
        except Exception:  # noqa: BLE001 - Observability persistence must never fail user execution.
            logger.warning("Failed to record execution trace (%s step=%s)", self.execution_id, step, exc_info=True)


@contextmanager
def bind_tracer(tracer: ExecutionTracer | None):
    token = _current_tracer.set(tracer)
    try:
        yield tracer
    finally:
        _current_tracer.reset(token)


def trace_json(row: ExecutionTrace) -> dict:
    return {
        "id": row.id,
        "seq": row.seq,
        "step": row.step,
        "modality": row.modality,
        "provider_key": row.provider_key,
        "model": row.model,
        "status": row.status,
        "elapsed_ms": row.elapsed_ms,
        "prompt_tokens": row.prompt_tokens,
        "completion_tokens": row.completion_tokens,
        "cached_tokens": row.cached_tokens,
        "total_tokens": row.total_tokens,
        "unit_count": row.unit_count,
        "estimated_points": row.estimated_points,
        "fallback_from": row.fallback_from,
        "request_preview": row.request_preview,
        "response_preview": row.response_preview,
        "error": row.error,
        "created_at": timestamp(row.created_at),
    }


def summarize_traces(traces: list[ExecutionTrace]) -> dict:
    est_values = [row.estimated_points for row in traces if row.estimated_points is not None]
    return {
        "calls": len(traces),
        "prompt_tokens": sum(row.prompt_tokens for row in traces),
        "completion_tokens": sum(row.completion_tokens for row in traces),
        "cached_tokens": sum(row.cached_tokens for row in traces),
        "total_tokens": sum(row.total_tokens for row in traces),
        "total_elapsed_ms": sum(row.elapsed_ms for row in traces),
        "estimated_points": round(sum(est_values), 4) if est_values else None,
        "fallback_count": sum(1 for row in traces if row.fallback_from),
    }
