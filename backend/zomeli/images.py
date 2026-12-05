import asyncio
import base64
import io
import json
import logging
import os

import httpx
from PIL import Image

from .providers import ProviderError

logger = logging.getLogger(__name__)

MAX_IMAGE = 8_000_000
MAX_RESPONSE = 34_000_000
FORMATS = {"PNG": "image/png", "JPEG": "image/jpeg", "WEBP": "image/webp"}


async def read_limited(response, limit):
    response.raise_for_status()
    body = bytearray()
    async for chunk in response.aiter_bytes():
        if len(body) + len(chunk) > limit:
            raise ValueError("Response too large")
        body.extend(chunk)
    return bytes(body)


def verified_image(data):
    if not 0 < len(data) <= MAX_IMAGE:
        raise ValueError("Invalid image size")
    with Image.open(io.BytesIO(data), formats=list(FORMATS)) as image:
        if image.width * image.height > 20_000_000 or getattr(image, "is_animated", False):
            raise ValueError("Unsupported image dimensions or animation")
        image.verify()
        return data, FORMATS[image.format]


class CoverImages:
    def __init__(self, key, base, model, download_hosts):
        self.key = key
        self.base = base.rstrip("/")
        self.model = model
        self.download_hosts = download_hosts
        self._client_state = [None, None, None]  # [client, loop, factory]

    def _get_client(self):
        loop = asyncio.get_running_loop()
        factory = httpx.AsyncClient
        client, saved_loop, saved_factory = self._client_state
        if client is None or client.is_closed or saved_loop is not loop or saved_factory is not factory:
            client = factory(timeout=httpx.Timeout(600, connect=15), follow_redirects=False)
            self._client_state[:] = [client, loop, factory]
        return client

    async def aclose(self):
        client = self._client_state[0]
        self._client_state[:] = [None, None, None]
        if client is not None and not client.is_closed:
            await client.aclose()

    @classmethod
    def from_env(cls):
        key = os.getenv("ZOMELI_IMAGE_API_KEY", "").strip()
        base = os.getenv("ZOMELI_IMAGE_BASE_URL", "").strip()
        if not key or not base:
            return None
        hosts = {host.strip().lower() for host in os.getenv("ZOMELI_IMAGE_DOWNLOAD_HOSTS", "").split(",")}
        return cls(
            key,
            base,
            os.getenv("ZOMELI_IMAGE_MODEL_NAME", "gpt-image-1"),
            hosts - {""},
        )

    _RATIO_SIZES = {"9:16": "576x1024", "16:9": "1024x576", "3:4": "960x1280", "4:3": "1024x768", "1:1": "1024x1024"}

    async def __call__(self, prompt, reference, *, count=None, ratio=None):
        n = 1 if reference else max(1, min(5, int(count or 3)))
        size = self._RATIO_SIZES.get(ratio or "3:4", "960x1280")
        return await self._render(prompt, reference, n, size)

    async def generate(self, prompt, reference, ratio=None, *, count=1):
        sizes = {"9:16": "576x1024", "16:9": "1024x576", "3:4": "768x1024", "4:3": "1024x768", "1:1": "1024x1024"}
        n = max(1, min(5, int(count or 1)))
        return await self._render(prompt, reference, n, sizes.get(ratio, "1024x1024"))

    async def generate_series(self, slides: list[dict[str, str]], style_guide: str = "", reference=None, ratio=None):
        size = self._RATIO_SIZES.get(ratio or "3:4", "960x1280")
        style_prefix = f"【统一视觉风格】{style_guide.strip()}\n\n" if style_guide and style_guide.strip() else ""
        total = len(slides)

        async def _one(idx: int, slide: dict[str, str]):
            label = slide.get("label") or f"第 {idx + 1} 页"
            body = (slide.get("prompt") or "").strip()
            full_prompt = f"{style_prefix}【第 {idx + 1}/{total} 页 · {label}】{body}"
            batch = await self._render(full_prompt, reference, 1, size)
            return batch[0] if batch else None

        results = await asyncio.gather(*(_one(i, s) for i, s in enumerate(slides)))
        return [item for item in results if item is not None]

    async def _render(self, prompt, reference, count, size):
        if not prompt.strip():
            raise ProviderError("没有收到有效的画面描述")
        fields = {
            "model": self.model,
            "prompt": prompt,
            "n": count,
            "size": size,
            "output_format": "png",
        }
        headers = {"Authorization": f"Bearer {self.key}"}
        client = self._get_client()
        try:
            if reference:
                data, mime = await asyncio.to_thread(verified_image, reference[0])
                args = {"data": fields, "files": {"image": (f"reference.{mime.split('/')[1]}", data, mime)}}
            else:
                args = {"json": fields}
            endpoint = "edits" if reference else "generations"
            async with client.stream("POST", f"{self.base}/images/{endpoint}", headers=headers, **args) as response:
                payload = json.loads(await read_limited(response, MAX_RESPONSE))
            rows = payload.get("data") if isinstance(payload, dict) else None
            if not isinstance(rows, list):
                raise TypeError("Invalid image response")
        except (httpx.HTTPError, TypeError, ValueError, OSError, Image.DecompressionBombError) as exc:
            logger.warning("Image generation failed (model=%s): %s", self.model, exc)
            raise ProviderError("图片服务未返回有效结果；未自动重试") from None
        images = []
        for row in rows[: fields["n"]]:
            try:
                if not isinstance(row, dict):
                    continue
                if encoded := row.get("b64_json"):
                    if not isinstance(encoded, str) or len(encoded) > ((MAX_IMAGE + 2) // 3) * 4:
                        continue
                    data = base64.b64decode(encoded, validate=True)
                else:
                    if not isinstance(row.get("url"), str):
                        continue
                    url = httpx.URL(row["url"])
                    if (
                        url.scheme != "https"
                        or url.host not in self.download_hosts
                        or url.port is not None
                        or url.username
                        or url.password
                    ):
                        continue
                    async with client.stream("GET", url) as response:
                        data = await read_limited(response, MAX_IMAGE)
                images.append(await asyncio.to_thread(verified_image, data))
            except (httpx.HTTPError, httpx.InvalidURL, ValueError, OSError, Image.DecompressionBombError) as exc:
                logger.warning("Skipping invalid generated image item (model=%s): %s", self.model, exc)
                continue
        if not images:
            raise ProviderError("没有收到可保存的图片；未自动重试")
        return images
