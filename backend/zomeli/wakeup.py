import asyncio
import threading
from collections import defaultdict
from contextlib import asynccontextmanager, suppress

STREAM_QUEUE_MAX = 256


class WakeupHub:
    """In-process thread-safe wakeup hub for worker polling, durable SSE wakeups, and ephemeral stream deltas."""

    def __init__(self):
        self._lock = threading.Lock()
        self._worker_loop: asyncio.AbstractEventLoop | None = None
        self._worker_event: asyncio.Event | None = None
        self._subscribers: dict[str, set[tuple[asyncio.AbstractEventLoop, asyncio.Event]]] = defaultdict(set)
        self._stream_subscribers: dict[str, set[tuple[asyncio.AbstractEventLoop, asyncio.Queue]]] = defaultdict(set)

    def bind_worker(self) -> asyncio.Event:
        loop = asyncio.get_running_loop()
        event = asyncio.Event()
        with self._lock:
            self._worker_loop = loop
            self._worker_event = event
        return event

    def notify_worker(self) -> None:
        with self._lock:
            loop, event = self._worker_loop, self._worker_event
        if loop is not None and event is not None and not loop.is_closed():
            loop.call_soon_threadsafe(event.set)

    def notify_execution(self, execution_id: str) -> None:
        with self._lock:
            listeners = list(self._subscribers.get(execution_id, ()))
        for loop, event in listeners:
            if not loop.is_closed():
                loop.call_soon_threadsafe(event.set)

    def publish_stream(self, execution_id: str, kind: str, data: dict) -> None:
        """Push an ephemeral streaming frame (e.g. delta / reasoning_delta) to live SSE subscribers."""
        with self._lock:
            queues = list(self._stream_subscribers.get(execution_id, ()))
            listeners = list(self._subscribers.get(execution_id, ()))
        if not queues and not listeners:
            return
        item = (kind, data)

        def _enqueue(q: asyncio.Queue) -> None:
            if q.full():
                with suppress(asyncio.QueueEmpty):
                    q.get_nowait()
            with suppress(asyncio.QueueFull):
                q.put_nowait(item)

        for loop, queue in queues:
            if not loop.is_closed():
                loop.call_soon_threadsafe(_enqueue, queue)
        for loop, event in listeners:
            if not loop.is_closed():
                loop.call_soon_threadsafe(event.set)

    @asynccontextmanager
    async def subscribe(self, execution_id: str):
        loop = asyncio.get_running_loop()
        event = asyncio.Event()
        entry = (loop, event)
        with self._lock:
            self._subscribers[execution_id].add(entry)
        try:
            yield event
        finally:
            with self._lock:
                group = self._subscribers.get(execution_id)
                if group is not None:
                    group.discard(entry)
                    if not group:
                        self._subscribers.pop(execution_id, None)

    @asynccontextmanager
    async def subscribe_stream(self, execution_id: str):
        loop = asyncio.get_running_loop()
        queue: asyncio.Queue[tuple[str, dict]] = asyncio.Queue(maxsize=STREAM_QUEUE_MAX)
        entry = (loop, queue)
        with self._lock:
            self._stream_subscribers[execution_id].add(entry)
        try:
            yield queue
        finally:
            with self._lock:
                group = self._stream_subscribers.get(execution_id)
                if group is not None:
                    group.discard(entry)
                    if not group:
                        self._stream_subscribers.pop(execution_id, None)
