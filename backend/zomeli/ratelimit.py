"""Thread-safe in-memory sliding-window rate limiter for API endpoints."""
import math
import threading
import time
from collections import defaultdict, deque

from fastapi import HTTPException


class SlidingWindowRateLimiter:
    """In-memory sliding-window rate limiter keyed by client IP or user ID."""

    def __init__(
        self,
        max_attempts: int = 30,
        window_seconds: int = 60,
        message: str = "请求过于频繁，请稍后再试",
    ):
        self.max_attempts = max_attempts
        self.window_seconds = window_seconds
        self.message = message
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = defaultdict(deque)

    def check(self, key: str) -> None:
        if self.max_attempts <= 0:
            return
        now_ts = time.monotonic()
        cutoff = now_ts - self.window_seconds
        with self._lock:
            bucket = self._buckets[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= self.max_attempts:
                retry_after = max(1, math.ceil(self.window_seconds - (now_ts - bucket[0])))
                raise HTTPException(
                    429,
                    self.message,
                    headers={"Retry-After": str(retry_after)},
                )
            bucket.append(now_ts)
            if len(self._buckets) > 4096:
                stale = [k for k, q in self._buckets.items() if not q or q[-1] <= cutoff]
                for k in stale:
                    self._buckets.pop(k, None)
