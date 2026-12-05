import asyncio
import base64
import io
import json

import httpx
import pytest
from PIL import Image

from zomeli.images import CoverImages
from zomeli.providers import ProviderError


def image_bytes():
    output = io.BytesIO()
    Image.new("RGB", (8, 12)).save(output, "PNG")
    return output.getvalue()


def service(monkeypatch, handler):
    client = httpx.AsyncClient
    monkeypatch.setattr(
        "zomeli.images.httpx.AsyncClient", lambda **kw: client(**kw, transport=httpx.MockTransport(handler))
    )
    return CoverImages("test-key", "https://images.example/v1", "test-model", {"cdn.example"})


def test_generation_validates_images_and_never_downloads_from_unlisted_hosts(monkeypatch):
    blob = image_bytes()
    requests = []

    def handler(request):
        requests.append(request)
        if request.method == "GET":
            assert request.url.host == "cdn.example"
            assert "authorization" not in request.headers
            return httpx.Response(200, content=blob)
        assert request.url.path == "/v1/images/generations"
        assert request.headers["authorization"] == "Bearer test-key"
        assert json.loads(request.content)["n"] == 3
        return httpx.Response(
            200,
            json={
                "data": [
                    {"url": "https://localhost/secret"},
                    {"url": "https://cdn.example/image"},
                    {"b64_json": base64.b64encode(blob).decode()},
                ]
            },
        )

    assert asyncio.run(service(monkeypatch, handler)("封面", None)) == [(blob, "image/png")] * 2
    assert len(requests) == 2


def test_edit_sends_only_selected_image_and_does_not_resubmit_failed_request(monkeypatch):
    blob = image_bytes()
    calls = 0

    def handler(request):
        nonlocal calls
        calls += 1
        assert request.url.path == "/v1/images/edits"
        assert request.headers["content-type"].startswith("multipart/form-data")
        assert b'name="image"' in request.content and request.content.count(blob) == 1
        return httpx.Response(503)

    with pytest.raises(ProviderError, match="未自动重试"):
        asyncio.run(service(monkeypatch, handler)("换背景", (blob, "image/png")))
    assert calls == 1


def test_chat_image_requests_one_image_with_selected_aspect_ratio(monkeypatch):
    blob = image_bytes()

    def handler(request):
        fields = json.loads(request.content)
        assert request.url.path.endswith("/images/generations")
        assert fields["n"] == 1 and fields["size"] == "1024x576"
        return httpx.Response(200, json={"data": [{"b64_json": base64.b64encode(blob).decode()}]})

    assert asyncio.run(service(monkeypatch, handler).generate("横版图片", None, "16:9")) == [(blob, "image/png")]
