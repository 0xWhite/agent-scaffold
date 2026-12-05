import asyncio
import base64
import json
import logging
import os
import re
import shutil
from dataclasses import dataclass

import httpx

from .images import read_limited, verified_image
from .providers import ProviderError

logger = logging.getLogger(__name__)

VIDEO_RESULT_MAX = 48_000_000
TASK_ID = re.compile(r"[a-zA-Z0-9_-]{1,120}\Z")
TOS_HOST = re.compile(r"[a-z0-9-]+\.tos(?:-s3)?-[a-z0-9-]+\.volces\.com\Z")


class VideoRejected(ProviderError):
    pass


class VideoPollUnavailable(ProviderError):
    pass


@dataclass(frozen=True)
class VideoStatus:
    state: str
    url: str | None = None
    duration: int | None = None


class SeedanceVideos:
    def __init__(self, key, base, model, download_hosts=(), *, transport=None):
        self.key = key
        self.base = base.rstrip("/")
        self.model = model
        self.download_hosts = frozenset(download_hosts)
        self.transport = transport
        self._client_state = [None, None, None]  # [client, loop, factory]

    def _get_client(self):
        loop = asyncio.get_running_loop()
        factory = httpx.AsyncClient
        client, saved_loop, saved_factory = self._client_state
        if client is None or client.is_closed or saved_loop is not loop or saved_factory is not factory:
            client = factory(timeout=45, transport=self.transport, follow_redirects=False)
            self._client_state[:] = [client, loop, factory]
        return client

    async def aclose(self):
        client = self._client_state[0]
        self._client_state[:] = [None, None, None]
        if client is not None and not client.is_closed:
            await client.aclose()

    @classmethod
    def from_env(cls):
        key = os.getenv("ZOMELI_VIDEO_API_KEY", "").strip()
        if not key:
            return None
        return cls(
            key, os.getenv("ZOMELI_VIDEO_BASE_URL", "https://ark.cn-beijing.volces.com/api/v3"),
            os.getenv("ZOMELI_VIDEO_MODEL_NAME", "doubao-seedance-2-0-fast-260128"),
            [host.strip().lower() for host in os.getenv("ZOMELI_VIDEO_DOWNLOAD_HOSTS", "").split(",") if host.strip()],
        )

    @staticmethod
    def check_runtime():
        if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
            logger.warning("ffmpeg/ffprobe not found on PATH; generated videos will skip local poster extraction")

    async def request(self, method, path="", **kwargs):
        client = self._get_client()
        async with client.stream(
            method, f"{self.base}/contents/generations/tasks{path}",
            headers={"Authorization": f"Bearer {self.key}"}, timeout=30, **kwargs,
        ) as response:
            raw = await read_limited(response, 256_000)
            payload = {} if method == "DELETE" and not raw else json.loads(raw)
        if not isinstance(payload, dict):
            raise TypeError("Invalid video response")
        return payload

    async def create(self, prompt, reference, *, ratio, seconds):
        content = [{"type": "text", "text": prompt}]
        if reference:
            data, mime = await asyncio.to_thread(verified_image, reference[0])
            content.append({"type": "image_url", "role": "first_frame", "image_url": {
                "url": f"data:{mime};base64,{base64.b64encode(data).decode()}",
            }})
        try:
            result = await self.request("POST", json={
                "model": self.model, "content": content, "duration": seconds, "ratio": ratio,
                "resolution": "720p", "watermark": False,
            })
        except httpx.HTTPStatusError as exc:
            logger.warning("Video create HTTP %s (model=%s): %s", exc.response.status_code, self.model, exc)
            if exc.response.status_code in {400, 401, 403, 404, 422, 429}:
                raise VideoRejected("视频请求被拒绝，请检查模型权限、额度或输入后重试") from None
            raise ProviderError("视频请求结果未确认，为避免重复扣费未重发") from None
        except (httpx.HTTPError, TypeError, ValueError) as exc:
            logger.warning("Video create error (model=%s): %s", self.model, exc)
            raise ProviderError("视频请求结果未确认，为避免重复扣费未重发") from None
        key = result.get("id") or result.get("task_id")
        if not isinstance(key, str) or not TASK_ID.fullmatch(key):
            raise ProviderError("视频服务未返回有效任务编号，为避免重复扣费未重发")
        return key

    async def cancel_if_queued(self, key):
        if not TASK_ID.fullmatch(key):
            return
        try:
            # DELETE also removes completed records; only request it for queued work.
            if (await self.request("GET", f"/{key}")).get("status") == "queued":
                await self.request("DELETE", f"/{key}")
        except (httpx.HTTPError, TypeError, ValueError):
            # Local cancellation is final even if the provider is unreachable.
            return

    async def poll(self, key):
        if not TASK_ID.fullmatch(key):
            raise ProviderError("视频任务编号无效")
        try:
            result = await self.request("GET", f"/{key}")
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code < 500 and exc.response.status_code not in {408, 429}:
                raise ProviderError("无法查询已提交的视频任务，请检查服务配置") from None
            raise VideoPollUnavailable from None
        except (httpx.HTTPError, TypeError, ValueError):
            raise VideoPollUnavailable from None
        status = result.get("status")
        if status in ("failed", "expired", "cancelled", "canceled"):
            return VideoStatus("failed")
        if status != "succeeded":
            return VideoStatus("pending")
        output = result.get("content")
        raw_duration = result.get("duration") or (output.get("duration") if isinstance(output, dict) else None)
        try:
            duration = max(1, round(float(raw_duration))) if raw_duration is not None else None
        except (TypeError, ValueError):
            duration = None
        return VideoStatus(
            "succeeded",
            output.get("video_url") if isinstance(output, dict) else None,
            duration=duration,
        )

    async def download(self, value):
        try:
            if not isinstance(value, str):
                raise TypeError("Missing video URL")
            url = httpx.URL(value)
            if (url.scheme != "https" or url.port is not None or url.username or url.password
                    or not (url.host in self.download_hosts or TOS_HOST.fullmatch(url.host))):
                raise ValueError("Untrusted download host")
            client = self._get_client()
            async with client.stream("GET", url, timeout=45) as response:
                return await read_limited(response, VIDEO_RESULT_MAX)
        except (httpx.HTTPError, httpx.InvalidURL, TypeError, ValueError) as exc:
            logger.warning("Video download failed: %s", exc)
            raise ProviderError("视频已生成，但暂时无法下载或文件超过 48 MB") from None
