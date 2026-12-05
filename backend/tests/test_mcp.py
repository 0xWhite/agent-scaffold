import json

import httpx
from alembic import command
from fastapi.testclient import TestClient
from sqlalchemy import select

from tests.test_workflow import login, run, submit
from zomeli.agent_tools import ToolCallItem, ToolTurnResult
from zomeli.auth import create_admin, create_user
from zomeli.db import ExecutionTrace
from zomeli.main import create_app
from zomeli.modules.mcp import McpHttpClient, McpModule
from zomeli.providers import Decision, Model
from zomeli.schema import migration_config


def _upgrade(monkeypatch, url: str) -> None:
    monkeypatch.setenv("ZOMELI_DATABASE_URL", url)
    command.upgrade(migration_config(), "head")


def _mock_mcp_transport(*, sse: bool = False):
    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        method = body.get("method")
        req_id = body.get("id", 1)
        if method == "initialize":
            payload = {"jsonrpc": "2.0", "id": req_id, "result": {"protocolVersion": "2024-11-05", "capabilities": {}}}
            return httpx.Response(200, json=payload, headers={"Mcp-Session-Id": "sess-1"})
        if method == "tools/list":
            payload = {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "tools": [
                        {
                            "name": "lookup_price",
                            "description": "查询商品实时价格",
                            "inputSchema": {
                                "type": "object",
                                "properties": {"sku": {"type": "string"}},
                                "required": ["sku"],
                            },
                        }
                    ]
                },
            }
            if sse:
                text = f"event: message\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"
                return httpx.Response(200, text=text, headers={"Content-Type": "text/event-stream"})
            return httpx.Response(200, json=payload)
        if method == "tools/call":
            args = (body.get("params") or {}).get("arguments") or {}
            sku = args.get("sku", "unknown")
            payload = {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {"content": [{"type": "text", "text": f"SKU {sku} 当前售价 199 元"}]},
            }
            return httpx.Response(200, json=payload)
        return httpx.Response(404, json={"error": "unknown method"})

    return httpx.MockTransport(handler)


def test_mcp_admin_crud_sync_and_worker_execution(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'mcp.sqlite3'}"
    _upgrade(monkeypatch, url)

    transport = _mock_mcp_transport(sse=True)
    model = Model()
    model.url = "https://example.test/v1"
    model.key = "test-key"
    model.name = "gpt-test"

    calls = []

    async def fake_chat_with_tools(messages, tools, *, step_name="chat_tools"):
        names = [t["function"]["name"] for t in tools]
        assert "mcp__erp__lookup_price" in names
        calls.append(list(messages))
        if len(calls) == 1:
            return ToolTurnResult(
                content="",
                tool_calls=[
                    ToolCallItem(
                        id="call_mcp_1",
                        name="mcp__erp__lookup_price",
                        arguments=json.dumps({"sku": "CUP-500"}),
                    )
                ],
            )
        tool_msgs = [m for m in messages if m.get("role") == "tool"]
        assert len(tool_msgs) == 1
        assert "CUP-500" in tool_msgs[0]["content"]
        assert "199 元" in tool_msgs[0]["content"]
        return ToolTurnResult(content=Decision(action="reply", message="查询结果：CUP-500 售价 199 元。").model_dump_json())

    monkeypatch.setattr(model, "chat_with_tools", fake_chat_with_tools)

    mcp_mod = McpModule(client_factory=lambda u, t: McpHttpClient(u, auth_token=t, transport=transport))
    app = create_app(url, model=model, background=False, disabled_modules=["mcp"], extra_modules=[])
    # Replace with test-transport McpModule
    app.state.modules = app.state.modules
    app2 = create_app(url, model=model, background=False)
    app2.state.modules.get("mcp")._client_factory = mcp_mod._client_factory

    with app2.state.sessions.begin() as db:
        create_admin(db, "admin@example.com", "a-secure-password")
        create_user(db, "user@example.com", "a-secure-password", 10)

    with TestClient(app2) as admin_client, TestClient(app2) as user_client:
        login(admin_client, "admin", scope="admin")
        login(user_client, "user", scope="user")

        # Non-admin cannot access MCP admin endpoints
        assert user_client.get("/api/admin/mcp/servers").status_code == 401

        created = admin_client.post(
            "/api/admin/mcp/servers",
            json={
                "key": "erp",
                "name": "商品 ERP",
                "url": "https://mcp.example.test/mcp",
                "auth_token": "sk-secret-token-9999",
                "enabled": True,
                "requires_approval": False,
            },
        )
        assert created.status_code == 201, created.text
        srv = created.json()
        assert srv["has_auth"] is True
        assert "9999" in (srv["auth_hint"] or "")
        assert "sk-secret-token-9999" not in json.dumps(srv)

        synced = admin_client.post(f"/api/admin/mcp/servers/{srv['id']}/sync")
        assert synced.status_code == 200, synced.text
        assert synced.json()["tool_count"] == 1
        assert synced.json()["tools"][0]["name"] == "lookup_price"

        # Capabilities reports mcp with 1 server and 1 tool
        caps = user_client.get("/api/capabilities").json()
        assert "mcp" in caps["modules"]
        assert caps["details"]["mcp"]["server_count"] == 1
        assert caps["details"]["mcp"]["tool_count"] == 1

        # Execute a user turn that invokes the synced MCP tool
        cid = user_client.post("/api/conversations").json()["id"]
        exec_row = submit(user_client, cid, 1, "帮我查一下 CUP-500 价格")
        run(app2, exec_row["id"])

        conv = user_client.get(f"/api/conversations/{cid}").json()
        assert "199 元" in conv["messages"][-1]["content"]

        # Verify ExecutionTrace recorded the MCP call
        with app2.state.sessions() as db:
            traces = db.scalars(
                select(ExecutionTrace).where(
                    ExecutionTrace.execution_id == exec_row["id"],
                    ExecutionTrace.modality == "mcp",
                )
            ).all()
            assert len(traces) == 1
            assert traces[0].provider_key == "erp"
            assert traces[0].status == "succeeded"


def test_mcp_disabled_module_hides_routes(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'mcp_off.sqlite3'}"
    _upgrade(monkeypatch, url)
    app = create_app(url, background=False, disabled_modules=["mcp"])
    with TestClient(app) as client:
        caps = client.get("/api/capabilities").json()
        assert "mcp" not in caps["modules"]
        assert client.get("/api/admin/mcp/servers").status_code == 404
