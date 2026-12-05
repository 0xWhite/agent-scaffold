import json

from alembic import command
from fastapi.testclient import TestClient

from tests.test_workflow import login, run
from zomeli.agent_tools import ToolCallItem, ToolDef, ToolExecutionContext, ToolRegistry, ToolResult, ToolTurnResult
from zomeli.auth import create_admin, create_user
from zomeli.main import create_app
from zomeli.modules import AgentModule, ToolBuildContext
from zomeli.providers import Model
from zomeli.schema import migration_config


class _DeferredToolsModule(AgentModule):
    name = "demo_deferred"
    label = "延迟工具示例"
    default_enabled = True

    def register_tools(self, registry: ToolRegistry, ctx: ToolBuildContext) -> None:
        def _weather(args: dict, exec_ctx: ToolExecutionContext) -> ToolResult:
            return ToolResult(content={"city": args.get("city", ""), "temp": "22C"})

        def _stocks(args: dict, exec_ctx: ToolExecutionContext) -> ToolResult:
            return ToolResult(content={"symbol": args.get("symbol", ""), "price": 100})

        registry.register(
            ToolDef(
                name="ext_weather_query",
                description="查询指定城市的实时天气与温度预报",
                parameters_schema={
                    "type": "object",
                    "properties": {"city": {"type": "string"}},
                    "required": ["city"],
                },
                handler=_weather,
                source="external",
                deferred=True,
                tags=("weather", "天气"),
            )
        )
        registry.register(
            ToolDef(
                name="ext_stock_quote",
                description="查询股票行情与实时股价",
                parameters_schema={
                    "type": "object",
                    "properties": {"symbol": {"type": "string"}},
                    "required": ["symbol"],
                },
                handler=_stocks,
                source="external",
                deferred=True,
                tags=("finance", "股票"),
            )
        )


def _setup(tmp_path, monkeypatch, **kwargs):
    url = f"sqlite:///{tmp_path / 'discovery.sqlite3'}"
    monkeypatch.setenv("ZOMELI_DATABASE_URL", url)
    command.upgrade(migration_config(), "head")
    app = create_app(url=url, background=False, **kwargs)
    with app.state.sessions.begin() as db:
        create_user(db, "alice@example.com", "a-secure-password", points=20)
        create_admin(db, "admin@example.com", "a-secure-password")
    return app


def test_tool_search_defers_and_activates_schemas_on_demand(tmp_path, monkeypatch):
    seen_tool_names: list[set[str]] = []
    seen_system_prompts: list[str] = []

    class _DiscoveryModel(Model):
        def __init__(self):
            super().__init__()
            self.url = "https://mock.example/v1"
            self.key = "mock-key"
            self.name = "mock-model"

        async def chat_with_tools(self, messages, tools, *, step_name="chat_tools"):
            if step_name != "chat_tools":
                return ToolTurnResult(content='{"items": []}')
            names = {t["function"]["name"] for t in tools}
            seen_tool_names.append(names)
            if messages and messages[0]["role"] == "system":
                seen_system_prompts.append(messages[0]["content"])
            step = len(seen_tool_names)
            if step == 1:
                return ToolTurnResult(
                    content="",
                    tool_calls=[
                        ToolCallItem(
                            id="call_search_1",
                            name="tool_search",
                            arguments=json.dumps({"query": "天气 weather"}),
                        )
                    ],
                )
            if step == 2:
                return ToolTurnResult(
                    content="",
                    tool_calls=[
                        ToolCallItem(
                            id="call_weather_1",
                            name="ext_weather_query",
                            arguments=json.dumps({"city": "上海"}),
                        )
                    ],
                )
            return ToolTurnResult(content="上海当前 22C。")

    app = _setup(tmp_path, monkeypatch, model=_DiscoveryModel(), extra_modules=[_DeferredToolsModule()])
    with TestClient(app) as client, TestClient(app) as admin_client:
        login(client, "alice")
        login(admin_client, "admin", scope="admin")
        conv_id = client.post("/api/conversations").json()["id"]
        res = client.post(
            f"/api/conversations/{conv_id}/executions",
            json={"request_id": "req-disc-001", "text": "查一下上海天气", "attachment_ids": []},
        )
        assert res.status_code == 202
        exec_id = res.json()["id"]
        run(app, exec_id)

        assert len(seen_tool_names) == 3
        # Step 1: deferred tools are hidden; tool_search is present; catalog is in system prompt
        assert "tool_search" in seen_tool_names[0]
        assert "ext_weather_query" not in seen_tool_names[0]
        assert "ext_stock_quote" not in seen_tool_names[0]
        assert any("ext_weather_query" in p for p in seen_system_prompts)

        # Step 2: matched tool schema is now activated, unmatched tool remains hidden
        assert "ext_weather_query" in seen_tool_names[1]
        assert "ext_stock_quote" not in seen_tool_names[1]

        # Trace records tool_discovery
        detail = admin_client.get(f"/api/admin/executions/{exec_id}").json()
        assert any(t["step"] == "tool:tool_search" and "ext_weather_query" in (t["response_preview"] or "") for t in detail["traces"])


def test_tool_policy_all_exposes_deferred_tools_immediately(tmp_path, monkeypatch):
    seen_tool_names: list[set[str]] = []

    class _AllPolicyModel(Model):
        def __init__(self):
            super().__init__()
            self.url = "https://mock.example/v1"
            self.key = "mock-key"
            self.name = "mock-model"

        async def chat_with_tools(self, messages, tools, *, step_name="chat_tools"):
            if step_name != "chat_tools":
                return ToolTurnResult(content='{"items": []}')
            seen_tool_names.append({t["function"]["name"] for t in tools})
            return ToolTurnResult(content="ok")

    app = _setup(tmp_path, monkeypatch, model=_AllPolicyModel(), extra_modules=[_DeferredToolsModule()])
    with TestClient(app) as client:
        login(client, "alice")
        conv_id = client.post("/api/conversations").json()["id"]
        res = client.post(
            f"/api/conversations/{conv_id}/executions",
            json={"request_id": "req-disc-002", "text": "hi", "attachment_ids": [], "tool_policy": "all"},
        )
        assert res.status_code == 202
        run(app, res.json()["id"])

        assert len(seen_tool_names) == 1
        assert "ext_weather_query" in seen_tool_names[0]
        assert "ext_stock_quote" in seen_tool_names[0]
