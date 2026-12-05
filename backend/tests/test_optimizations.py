import asyncio
import io
from contextlib import suppress
from datetime import timedelta

import pytest
from fastapi import HTTPException
from PIL import Image
from sqlalchemy import select

from tests.test_workflow import workflow  # noqa: F401
from zomeli.auth import LoginRateLimiter, create_user, purge_expired_logins
from zomeli.db import Login, now
from zomeli.main import file_suffix, safe_filename
from zomeli.providers import Decision
from zomeli.worker import Worker


def _png_bytes():
    buf = io.BytesIO()
    Image.new("RGB", (64, 64), (10, 120, 220)).save(buf, "PNG")
    return buf.getvalue()


def test_safe_filename_and_suffix():
    assert safe_filename("../../etc/passwd.txt", "附件") == "passwd.txt"
    assert file_suffix("pdf") == ""
    assert file_suffix("report.PDF") == "pdf"


def test_login_rate_limiter_blocks_after_threshold():
    limiter = LoginRateLimiter(max_attempts=2, window_seconds=60)
    limiter.check("user:127.0.0.1:a@b.test")
    limiter.check("user:127.0.0.1:a@b.test")
    with pytest.raises(HTTPException) as exc:
        limiter.check("user:127.0.0.1:a@b.test")
    assert exc.value.status_code == 429


def test_thumbnail_etag_returns_304(workflow):  # noqa: F811
    _app, client = workflow
    cid = client.post("/api/conversations").json()["id"]
    uploaded = client.post(
        f"/api/conversations/{cid}/attachments",
        files={"file": ("sample.png", _png_bytes(), "image/png")},
    )
    assert uploaded.status_code == 201
    asset_id = uploaded.json()["id"]
    first = client.get(f"/api/assets/{asset_id}?thumbnail=true")
    assert first.status_code == 200
    assert first.headers["content-type"] == "image/webp"
    assert "max-age=3600" in first.headers["cache-control"]
    etag = first.headers["etag"]
    second = client.get(f"/api/assets/{asset_id}?thumbnail=true", headers={"If-None-Match": etag})
    assert second.status_code == 304
    assert client.get(f"/api/admin/assets/{asset_id}").status_code == 401
    assert client.post(
        "/api/auth/admin/login", json={"email": "admin@example.com", "password": "a-secure-password"}
    ).status_code == 200
    admin_thumb = client.get(f"/api/admin/assets/{asset_id}?thumbnail=true")
    assert admin_thumb.status_code == 200
    assert admin_thumb.headers["content-type"] == "image/webp"
    admin_full = client.get(f"/api/admin/assets/{asset_id}")
    assert admin_full.status_code == 200
    assert admin_full.headers["content-type"] == "image/png"


def test_purge_expired_logins_removes_only_expired(workflow):  # noqa: F811
    app, _client = workflow
    with app.state.sessions.begin() as db:
        user = create_user(db, "purge@example.test", "purge-password-1")
        db.add(Login(token_hash="expired-hash", user_id=user.id, scope="user", expires=now() - timedelta(minutes=1)))
        db.add(Login(token_hash="active-hash", user_id=user.id, scope="user", expires=now() + timedelta(days=1)))
    with app.state.sessions.begin() as db:
        removed = purge_expired_logins(db)
        assert removed >= 1
        assert db.get(Login, "expired-hash") is None
        assert db.get(Login, "active-hash") is not None


def test_worker_runs_multiple_executions_concurrently(workflow):  # noqa: F811
    app, client = workflow
    c1 = client.post("/api/conversations").json()["id"]
    c2 = client.post("/api/conversations").json()["id"]
    e1 = client.post(f"/api/conversations/{c1}/executions", json={"request_id": "1" * 16, "text": "任务一"}).json()["id"]
    e2 = client.post(f"/api/conversations/{c2}/executions", json={"request_id": "2" * 16, "text": "任务二"}).json()["id"]

    async def run_both():
        started = 0
        both_started = asyncio.Event()

        async def concurrent_model(_ctx, *, research=False):
            nonlocal started
            started += 1
            if started >= 2:
                both_started.set()
            await asyncio.wait_for(both_started.wait(), timeout=2.0)
            return Decision(action="reply", message="并发完成")

        worker = Worker(app.state.sessions, concurrent_model, concurrency=2)
        loop_task = asyncio.create_task(worker.loop())
        try:
            await asyncio.wait_for(both_started.wait(), timeout=3.0)
            for _ in range(40):
                await asyncio.sleep(0.05)
                with app.state.sessions() as db:
                    from zomeli.db import Execution
                    statuses = set(db.scalars(select(Execution.status).where(Execution.id.in_([e1, e2]))))
                if statuses == {"succeeded"}:
                    break
            assert statuses == {"succeeded"}
        finally:
            loop_task.cancel()
            with suppress(asyncio.CancelledError):
                await loop_task

    asyncio.run(run_both())


def test_object_storage_deduplicates_and_serves_from_minio(workflow, monkeypatch):  # noqa: F811
    import socket

    with socket.socket() as sock:
        sock.settimeout(0.3)
        if sock.connect_ex(("127.0.0.1", 9000)) != 0:
            pytest.skip("Local MinIO not running on 127.0.0.1:9000")

    monkeypatch.setenv("ZOMELI_S3_ENDPOINT", "http://127.0.0.1:9000")
    monkeypatch.setenv("ZOMELI_S3_BUCKET", "zomeli-media-test")
    monkeypatch.setenv("ZOMELI_S3_ACCESS_KEY", "zomeli")
    monkeypatch.setenv("ZOMELI_S3_SECRET_KEY", "zomeli-dev-pass")

    app, client = workflow
    cid = client.post("/api/conversations").json()["id"]
    png = _png_bytes()
    first = client.post(f"/api/conversations/{cid}/attachments", files={"file": ("a.png", png, "image/png")})
    second = client.post(f"/api/conversations/{cid}/attachments", files={"file": ("b.png", png, "image/png")})
    assert first.status_code == 201 and second.status_code == 201
    id1, id2 = first.json()["id"], second.json()["id"]

    from zomeli.db import Asset
    with app.state.sessions() as db:
        a1, a2 = db.get(Asset, id1), db.get(Asset, id2)
        assert a1.data is None and a2.data is None
        assert a1.data_key is not None and a1.data_key == a2.data_key
        assert a1.poster is None and a1.poster_key is not None

    resp_full = client.get(f"/api/assets/{id1}")
    assert resp_full.status_code == 200 and resp_full.content == png
    resp_thumb = client.get(f"/api/assets/{id1}?thumbnail=true")
    assert resp_thumb.status_code == 200 and resp_thumb.headers["content-type"] == "image/webp"


def test_provider_catalog_sync_and_project_models(workflow, monkeypatch):  # noqa: F811
    import httpx

    from zomeli.providers import Model

    app, client = workflow
    monkeypatch.setenv("ZOMELI_MODEL_BASE_URL", "https://ai.example.test/v1")
    monkeypatch.setenv("ZOMELI_MODEL_API_KEY", "test-key")
    monkeypatch.setenv("ZOMELI_MODEL_NAME", "gpt-6.2-sol")
    app.state.worker.model = Model()

    assert client.post(
        "/api/auth/admin/login", json={"email": "admin@example.com", "password": "a-secure-password"}
    ).status_code == 200

    providers = client.get("/api/admin/ai/providers").json()
    text_provider = next(p for p in providers if p["key"] == "text")
    assert text_provider["host"] == "ai.example.test" and text_provider["ready"] is True

    client_cls = httpx.AsyncClient

    def handler(request):
        assert request.url.path.endswith("/models")
        return httpx.Response(200, json={"data": [{"id": "claude-sonnet-4"}, {"id": "gpt-5.2"}, {"id": "deepseek-r1"}]})

    monkeypatch.setattr(
        "zomeli.provider_catalog.httpx.AsyncClient",
        lambda **kw: client_cls(**kw, transport=httpx.MockTransport(handler)),
    )

    synced = client.post("/api/admin/ai/providers/text/sync")
    assert synced.status_code == 200 and synced.json()["count"] == 3

    catalog = client.get("/api/admin/ai/catalog", params={"provider": "text"}).json()
    assert catalog["total"] == 3
    claude = next(item for item in catalog["items"] if item["model_id"] == "claude-sonnet-4")
    assert claude["vendor_group"] == "Anthropic" and claude["enabled"] is False

    enable = client.post("/api/admin/ai/catalog/project", json={"ids": [claude["id"]], "enabled": True})
    assert enable.status_code == 200 and enable.json()["updated"] == 1

    slots = client.get("/api/admin/ai/models").json()
    chat_slot = next(s for s in slots if s["key"] == "chat")
    assert chat_slot["project_models"] == ["claude-sonnet-4"]

    # Reject private IP / non-HTTPS external URLs (SSRF guard)
    assert client.put(
        "/api/admin/ai/providers/text/connection",
        json={"base_url": "http://169.254.169.254/latest", "api_key": "sk-bad-123456"},
    ).status_code == 422

    # Save encrypted DB connection override and confirm key is masked, never returned in plaintext
    saved = client.put(
        "/api/admin/ai/providers/text/connection",
        json={"base_url": "https://yunwu.example.test/v1/", "api_key": "sk-super-secret-9876"},
    )
    assert saved.status_code == 200
    updated_providers = client.get("/api/admin/ai/providers").json()
    text_after = next(p for p in updated_providers if p["key"] == "text")
    assert text_after["host"] == "yunwu.example.test"
    assert text_after["source"] == "admin"
    assert text_after["key_hint"] == "sk-****9876"
    assert "sk-super-secret-9876" not in str(text_after)

    # Reset back to env default
    assert client.delete("/api/admin/ai/providers/text/connection").status_code == 200
    reverted = next(p for p in client.get("/api/admin/ai/providers").json() if p["key"] == "text")
    assert reverted["host"] == "ai.example.test" and reverted["source"] == "env"

    # Multi-provider CRUD: create a second image provider, add model, route runtime to it, then delete
    created = client.post(
        "/api/admin/ai/providers",
        json={
            "modality": "image",
            "name": "备用生图站",
            "base_url": "https://img2.example.test/v1",
            "api_key": "sk-img2-secret-4321",
        },
    )
    assert created.status_code == 201
    extra_key = created.json()["key"]
    all_providers = client.get("/api/admin/ai/providers").json()
    extra = next(p for p in all_providers if p["key"] == extra_key)
    assert extra["modality"] == "image" and extra["name"] == "备用生图站" and extra["builtin"] is False

    added = client.post(
        "/api/admin/ai/catalog/manual",
        json={"provider_key": extra_key, "model_id": "flux-pro-2", "enabled": True},
    )
    assert added.status_code == 201
    img_slot = next(s for s in client.get("/api/admin/ai/models").json() if s["key"] == "image")
    assert any(o["model_id"] == "flux-pro-2" and o["provider_key"] == extra_key for o in img_slot["project_model_options"])

    assert client.put(
        "/api/admin/ai/models/image",
        json={"model": "flux-pro-2", "provider_key": extra_key, "revision": img_slot["revision"]},
    ).status_code == 200
    from zomeli.ai_settings import active_settings
    from zomeli.provider_catalog import runtime_providers
    app.state.worker.images = None
    with app.state.worker.sessions() as db:
        _, img_runtime, _ = runtime_providers(db, app.state.worker, active_settings(db))
        assert img_runtime is not None and img_runtime.base == "https://img2.example.test/v1"

    assert client.delete("/api/admin/ai/providers/text").status_code == 400
    assert client.delete(f"/api/admin/ai/providers/{extra_key}").status_code == 200
    assert all(p["key"] != extra_key for p in client.get("/api/admin/ai/providers").json())


def test_capability_filter_uses_metadata_and_id_rules():
    from zomeli.provider_catalog import matches_provider_capability

    # Structured metadata (e.g. Volcengine Ark)
    ark_video = {"id": "doubao-seedance-2-5-flash", "domain": "VideoGeneration", "modalities": {"output_modalities": ["video"]}}
    ark_llm = {"id": "kimi-k3-1-pro", "domain": "LLM", "modalities": {"output_modalities": ["text"]}}
    assert matches_provider_capability("video", ark_video["id"], ark_video) is True
    assert matches_provider_capability("video", ark_llm["id"], ark_llm) is False
    assert matches_provider_capability("text", ark_llm["id"], ark_llm) is True

    # Minimal metadata fallback (e.g. relay returning only id)
    assert matches_provider_capability("image", "gpt-image-2.5", {"id": "gpt-image-2.5"}) is True
    assert matches_provider_capability("image", "claude-sonnet-4-6", {"id": "claude-sonnet-4-6"}) is False
    assert matches_provider_capability("video", "doubao-seedance-2-0", {"id": "doubao-seedance-2-0"}) is True
    assert matches_provider_capability("video", "deepseek-v4-pro", {"id": "deepseek-v4-pro"}) is False
    assert matches_provider_capability("text", "gpt-image-2.5", {"id": "gpt-image-2.5"}) is False
    assert matches_provider_capability("text", "claude-sonnet-4-6", {"id": "claude-sonnet-4-6"}) is True


def test_probe_board_batch_and_schedule(workflow, monkeypatch):  # noqa: F811
    import httpx

    from zomeli.providers import Model

    app, client = workflow
    monkeypatch.setenv("ZOMELI_MODEL_BASE_URL", "https://ai.example.test/v1")
    monkeypatch.setenv("ZOMELI_MODEL_API_KEY", "test-key")
    monkeypatch.setenv("ZOMELI_MODEL_NAME", "gpt-6.2-sol")
    app.state.worker.model = Model()

    assert client.post(
        "/api/auth/admin/login", json={"email": "admin@example.com", "password": "a-secure-password"}
    ).status_code == 200

    assert client.post(
        "/api/admin/ai/catalog/manual",
        json={"provider_key": "text", "model_id": "claude-sonnet-4-6", "enabled": True},
    ).status_code == 201

    board_before = client.get("/api/admin/ai/probes/board", params={"days": 7}).json()
    assert board_before["schedule"]["enabled"] is False
    assert board_before["schedule"]["interval_minutes"] == 30
    assert any(c["model_id"] == "claude-sonnet-4-6" and c["status"] == "idle" for c in board_before["cards"])

    client_cls = httpx.AsyncClient

    def handler(req):
        if req.method == "HEAD":
            return httpx.Response(200)
        return httpx.Response(200, json={"choices": [{"message": {"content": "OK"}}]})

    monkeypatch.setattr(
        "zomeli.model_probes.httpx.AsyncClient",
        lambda **kw: client_cls(**kw, transport=httpx.MockTransport(handler)),
    )

    batch = client.post("/api/admin/ai/probes/batch")
    assert batch.status_code == 201 and batch.json()["count"] >= 1

    board_after = client.get("/api/admin/ai/probes/board", params={"days": 7}).json()
    card = next(c for c in board_after["cards"] if c["model_id"] == "claude-sonnet-4-6")
    assert card["status"] == "healthy"
    assert card["availability"] == 100.0
    assert card["ping_ms"] is not None and card["latest_ms"] is not None
    assert len(card["ticks"]) == 1 and card["ticks"][0]["status"] == "ok"

    updated_sched = client.put(
        "/api/admin/ai/probes/schedule",
        json={"enabled": True, "interval_minutes": 15},
    ).json()
    assert updated_sched["enabled"] is True and updated_sched["interval_minutes"] == 15


def test_native_tool_calling_generate_image_and_progress_meta(workflow, monkeypatch):  # noqa: F811
    import json

    import httpx

    from zomeli.db import ExecutionEvent
    from zomeli.providers import Model

    app, client = workflow
    monkeypatch.setenv("ZOMELI_MODEL_BASE_URL", "https://ai.example.test/v1")
    monkeypatch.setenv("ZOMELI_MODEL_API_KEY", "test-key")
    monkeypatch.setenv("ZOMELI_MODEL_NAME", "gpt-6.2-sol")
    monkeypatch.setenv("ZOMELI_TOOL_CALLING", "true")
    app.state.worker.model = Model()

    image_calls = []

    class FakeImageProvider:
        model = "gpt-image-2.6"

        async def generate(self, prompt, reference=None, ratio=None):
            image_calls.append((prompt, ratio))
            return [(b"\x89PNG\r\n\x1a\n" + b"\x00" * 64, "image/png")]

    app.state.worker.images = FakeImageProvider()
    monkeypatch.setattr("zomeli.worker.verified_image", lambda blob: (blob, "image/png"))

    seen_requests = []

    def handler(req):
        body = json.loads(req.content)
        seen_requests.append(body)
        assert "tools" in body and any(t["function"]["name"] == "generate_image" for t in body["tools"])
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "role": "assistant",
                            "content": "好的，马上为你生成这张咖啡海报图。",
                            "tool_calls": [
                                {
                                    "id": "call_img_1",
                                    "type": "function",
                                    "function": {
                                        "name": "generate_image",
                                        "arguments": json.dumps({"prompt": "阳光洒在拿铁咖啡杯上", "media_ratio": "3:4"}),
                                    },
                                }
                            ],
                        }
                    }
                ]
            },
        )

    client_cls = httpx.AsyncClient
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda **kw: client_cls(**kw, transport=httpx.MockTransport(handler)),
    )

    from tests.test_workflow import run, submit

    cid = client.post("/api/conversations").json()["id"]
    exec_id = submit(client, cid, "live", "帮我画一张拿铁咖啡图")["id"]
    run(app, exec_id)

    assert len(image_calls) == 1
    assert image_calls[0] == ("阳光洒在拿铁咖啡杯上", "3:4")
    with app.state.sessions() as db:
        from sqlalchemy import select

        events = db.scalars(
            select(ExecutionEvent).where(ExecutionEvent.execution_id == exec_id, ExecutionEvent.kind == "progress")
        ).all()
        assert any(
            e.data.get("media_kind") == "image"
            and e.data.get("media_ratio") == "3:4"
            and e.data.get("tool_name") == "generate_image"
            for e in events
        )
