import asyncio

import httpx
import pytest
from alembic import command
from fastapi.testclient import TestClient

from zomeli.auth import create_admin, create_user
from zomeli.db import PricingEvent, ProviderCatalog, ProviderConnection
from zomeli.main import create_app
from zomeli.observability import ExecutionTracer, bind_tracer, estimate_points
from zomeli.provider_catalog import effective_provider_specs, resolve_slot_fallbacks
from zomeli.providers import Decision, Model, extract_json_stream_text
from zomeli.ratelimit import SlidingWindowRateLimiter
from zomeli.schema import migration_config
from zomeli.secrets import encrypt_secret
from zomeli.wakeup import WakeupHub


def upgrade_database(monkeypatch, url: str) -> None:
    monkeypatch.setenv("ZOMELI_DATABASE_URL", url)
    command.upgrade(migration_config(), "head")


def test_extract_json_stream_text_handles_escapes_and_partials():
    assert extract_json_stream_text('{"action":"reply","message":"你好') == "你好"
    assert extract_json_stream_text('{"action":"reply","message":"第一行\\n第二行\\"引号\\"') == '第一行\n第二行"引号"'
    assert extract_json_stream_text('{"action":"draft","body":"正文\\u4e2d\\u65') == "正文中"
    assert extract_json_stream_text('{"action":"draft","title":"标题","body":"完整正文"}') == "完整正文"
    assert extract_json_stream_text('{"action":"ideas"}') == ""


def test_sliding_window_rate_limiter_enforces_limit_and_retry_after():
    limiter = SlidingWindowRateLimiter(max_attempts=2, window_seconds=60, message="限流触发")
    limiter.check("u1")
    limiter.check("u1")
    with pytest.raises(Exception) as exc_info:
        limiter.check("u1")
    assert getattr(exc_info.value, "status_code", None) == 429
    assert int(exc_info.value.headers["Retry-After"]) >= 1
    # Different key is unaffected.
    limiter.check("u2")


def test_wakeup_hub_stream_delivers_ephemeral_deltas():
    hub = WakeupHub()

    async def run():
        async with hub.subscribe_stream("exec-1") as q:
            hub.publish_stream("exec-1", "reasoning_delta", {"text": "思考中"})
            hub.publish_stream("exec-1", "delta", {"text": "你好"})
            first = await asyncio.wait_for(q.get(), timeout=1.0)
            second = await asyncio.wait_for(q.get(), timeout=1.0)
            assert first == ("reasoning_delta", {"text": "思考中"})
            assert second == ("delta", {"text": "你好"})

    asyncio.run(run())


def test_model_streaming_fallback_and_trace_recording(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'foundation.sqlite3'}"
    upgrade_database(monkeypatch, url)
    app = create_app(url=url, background=False)

    with app.state.sessions.begin() as db:
        user = create_user(db, "user@example.com", "user-secret-123", points=10)
        admin = create_admin(db, "admin@example.com", "admin-secret-123")
        # Publish a pricing book so estimate_points produces a numeric estimate.
        db.add(PricingEvent(
            revision=1,
            action="publish",
            version=1,
            book={
                "factors": {"usd_cny": "7.29", "text_k": "1.7", "video_k": "1.25", "points_cny": "287"},
                "text": [{
                    "model": "backup-model",
                    "tier": "default",
                    "minimum": 0,
                    "maximum": None,
                    "input_usd": "1.0",
                    "output_usd": "2.0",
                }],
                "image": [],
                "video": [],
            },
            admin_id=admin.id,
            actor=admin.email,
            note="init",
        ))
        # Seed a secondary ready text provider in DB for fallback resolution check.
        db.add(ProviderConnection(
            provider_key="text_backup",
            modality="text",
            name="Backup Provider",
            base_url="https://backup.example/v1",
            encrypted_key=encrypt_secret("backup-key"),
            key_hint="back***key",
        ))
        db.add(ProviderCatalog(
            provider_key="text_backup",
            model_id="backup-model",
            vendor_group="OpenAI",
            enabled=True,
        ))
        user_id = user.id

    with app.state.sessions() as db:
        specs = effective_provider_specs(db, app.state.worker)
        fallbacks = resolve_slot_fallbacks(db, specs, {}, "chat", "text", "text", "primary-model")
        assert len(fallbacks) == 1
        assert fallbacks[0]["provider_key"] == "text_backup"
        assert fallbacks[0]["model"] == "backup-model"
        est = estimate_points(db, modality="text", model="backup-model", prompt_tokens=1000, completion_tokens=500)
        assert est is not None and est > 0

    # Create a real conversation & execution so foreign key on execution_traces succeeds.
    with TestClient(app) as client:
        assert client.post("/api/auth/user/login", json={"email": "user@example.com", "password": "user-secret-123"}).status_code == 200
        assert client.post("/api/auth/admin/login", json={"email": "admin@example.com", "password": "admin-secret-123"}).status_code == 200
        conv_id = client.post("/api/conversations").json()["id"]
        exec_res = client.post(
            f"/api/conversations/{conv_id}/executions",
            json={"request_id": "req-trace-1", "text": "测试消息", "attachment_ids": []},
        )
        assert exec_res.status_code == 202
        exec_id = exec_res.json()["id"]

        # Configure Model with primary (fails 503) + fallback (streams SSE with reasoning + content + usage).
        model = Model()
        model.provider_key = "text"
        model.url = "https://primary.example/v1"
        model.key = "primary-key"
        model.name = "primary-model"
        model.max_retries = 0
        model.fallback_targets = fallbacks

        emitted: list[tuple[str, str]] = []

        def transport_handler(request: httpx.Request) -> httpx.Response:
            if request.url.host == "primary.example":
                return httpx.Response(503, json={"error": {"message": "overloaded"}})
            assert request.url.host == "backup.example"
            sse_body = "\n".join([
                'data: {"choices":[{"delta":{"reasoning_content":"先分析需求"}}]}',
                'data: {"choices":[{"delta":{"content":"{\\"action\\":\\"reply\\",\\"message\\":\\"你好"}}]}',
                'data: {"choices":[{"delta":{"content":"，世界\\"}"}}]}',
                'data: {"choices":[],"usage":{"prompt_tokens":120,"completion_tokens":40,"total_tokens":160,"prompt_tokens_details":{"cached_tokens":20}}}',
                "data: [DONE]",
                "",
            ])
            return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=sse_body.encode("utf-8"))

        orig_client = httpx.AsyncClient
        monkeypatch.setattr(
            "zomeli.providers.httpx.AsyncClient",
            lambda **options: orig_client(**options, transport=httpx.MockTransport(transport_handler)),
        )

        tracer = ExecutionTracer(
            app.state.sessions,
            exec_id,
            stream_emitter=lambda ch, txt: emitted.append((ch, txt)),
        )

        async def run_call():
            with bind_tracer(tracer):
                return await model.request("Return JSON", {"text": "测试"}, output=Decision)

        decision = asyncio.run(run_call())
        assert decision.action == "reply"
        assert decision.message == "你好，世界"
        assert any(ch == "reasoning" and "先分析需求" in txt for ch, txt in emitted)
        assert "".join(txt for ch, txt in emitted if ch == "content") == "你好，世界"

        # Verify Admin execution detail returns usage_summary & traces (failed primary + fallback succeeded).
        detail = client.get(f"/api/admin/executions/{exec_id}").json()
        assert detail["usage_summary"]["calls"] == 2
        assert detail["usage_summary"]["prompt_tokens"] == 120
        assert detail["usage_summary"]["completion_tokens"] == 40
        assert detail["usage_summary"]["cached_tokens"] == 20
        assert detail["usage_summary"]["total_tokens"] == 160
        assert detail["usage_summary"]["fallback_count"] == 1
        assert detail["usage_summary"]["estimated_points"] > 0
        assert len(detail["traces"]) == 2
        assert detail["traces"][0]["status"] == "failed"
        assert detail["traces"][0]["error"] == "HTTP 503"
        assert detail["traces"][1]["status"] == "fallback"
        assert detail["traces"][1]["fallback_from"] == "text:primary-model"

        # Verify Admin usage summary endpoint.
        summary = client.get("/api/admin/usage/summary?days=7").json()
        assert summary["summary"]["total_tokens"] == 160
        assert summary["summary"]["fallback_count"] == 1
        assert any(m["model"] == "backup-model" and m["total_tokens"] == 160 for m in summary["models"])

        # Verify Admin dashboard endpoint aggregates executions, traces, users, and AI slots.
        dash = client.get("/api/admin/dashboard?days=7")
        assert dash.status_code == 200
        body = dash.json()
        assert body["executions"]["total"] >= 1
        assert body["usage"]["total_tokens"] == 160
        assert body["usage"]["fallback_count"] == 1
        assert body["users"]["total"] == 1
        assert len(body["ai"]["slots"]) >= 4
        assert user_id


def test_submit_endpoint_rate_limit(tmp_path, monkeypatch):
    monkeypatch.setenv("ZOMELI_SUBMIT_RATE_LIMIT", "2")
    url = f"sqlite:///{tmp_path / 'ratelimit.sqlite3'}"
    upgrade_database(monkeypatch, url)
    app = create_app(url=url, background=False)
    with app.state.sessions.begin() as db:
        create_user(db, "rl@example.com", "user-secret-123", points=10)
    with TestClient(app) as client:
        assert client.post("/api/auth/user/login", json={"email": "rl@example.com", "password": "user-secret-123"}).status_code == 200
        conv_id = client.post("/api/conversations").json()["id"]
        assert client.post(f"/api/conversations/{conv_id}/executions", json={"request_id": "req-limit-1", "text": "a", "attachment_ids": []}).status_code == 202
        # Same request_id is idempotent, still hits limiter on 2nd call.
        assert client.post(f"/api/conversations/{conv_id}/executions", json={"request_id": "req-limit-1", "text": "a", "attachment_ids": []}).status_code == 202
        third = client.post(f"/api/conversations/{conv_id}/executions", json={"request_id": "req-limit-2", "text": "b", "attachment_ids": []})
        assert third.status_code == 429
        assert "Retry-After" in third.headers
