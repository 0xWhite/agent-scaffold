import asyncio
import json

from alembic import command
from fastapi import APIRouter
from fastapi.testclient import TestClient

from tests.test_workflow import login, run, submit
from zomeli.agent_tools import ToolCallItem, ToolDef, ToolExecutionContext, ToolRegistry, ToolResult, ToolTurnResult
from zomeli.auth import create_user
from zomeli.main import create_app
from zomeli.modules import AgentModule, ModuleContext, ModuleRegistry, ToolBuildContext
from zomeli.providers import Decision, Model
from zomeli.schema import migration_config


class _DemoEchoModule(AgentModule):
    name = "demo_echo"
    label = "示例回声模块"
    description = "用于验证可插拔模块路由与动态工具分发"
    default_enabled = True

    def register_routes(self, ctx: ModuleContext) -> None:
        router = APIRouter()

        @router.get("/api/demo-echo/ping")
        def ping():
            return {"ok": True, "module": self.name}

        ctx.app.include_router(router)

    def register_tools(self, registry: ToolRegistry, ctx: ToolBuildContext) -> None:
        async def _echo_handler(args: dict, exec_ctx: ToolExecutionContext) -> ToolResult:
            await exec_ctx.emit_progress("正在执行示例回声工具", tool_name="demo_echo")
            return ToolResult(content={"echoed": args.get("text", ""), "user_id": exec_ctx.user_id})

        registry.register(
            ToolDef(
                name="demo_echo",
                description="原样返回输入文本",
                parameters_schema={
                    "type": "object",
                    "properties": {"text": {"type": "string"}},
                    "required": ["text"],
                },
                handler=_echo_handler,
                source="demo",
            )
        )

    def describe(self, ctx: ModuleContext | None = None) -> dict:
        return {"version": "1"}


def test_module_registry_enable_disable_filters():
    reg = ModuleRegistry(enabled_modules=["alpha", "beta"], disabled_modules=["beta"])

    class Alpha(AgentModule):
        name = "alpha"
        default_enabled = False

    class Beta(AgentModule):
        name = "beta"
        default_enabled = True

    class Gamma(AgentModule):
        name = "gamma"
        default_enabled = True

    reg.register(Alpha())
    reg.register(Beta())
    reg.register(Gamma())

    assert reg.is_enabled("alpha") is True
    assert reg.is_enabled("beta") is False
    assert reg.is_enabled("gamma") is False
    caps = reg.capabilities()
    assert caps["modules"] == ["alpha"]
    assert {item["name"] for item in caps["available"]} == {"alpha", "beta", "gamma"}


def _upgrade(monkeypatch, url: str) -> None:
    monkeypatch.setenv("ZOMELI_DATABASE_URL", url)
    command.upgrade(migration_config(), "head")


def test_capabilities_endpoint_and_disabled_library_route(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'caps.sqlite3'}"
    _upgrade(monkeypatch, url)

    app = create_app(
        url,
        background=False,
        disabled_modules=["library"],
        extra_modules=[_DemoEchoModule()],
    )
    with TestClient(app) as client:
        res = client.get("/api/capabilities")
        assert res.status_code == 200
        body = res.json()
        assert "media" in body["modules"]
        assert "demo_echo" in body["modules"]
        assert "library" not in body["modules"]
        assert body["details"]["demo_echo"] == {"version": "1"}

        assert client.get("/api/demo-echo/ping").json() == {"ok": True, "module": "demo_echo"}
        assert client.get("/api/library/materials").status_code == 404


def test_dynamic_module_tool_dispatched_in_worker(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'tool_dispatch.sqlite3'}"
    _upgrade(monkeypatch, url)

    model = Model()
    model.url = "https://example.test/v1"
    model.key = "test-key"
    model.name = "gpt-test"

    calls = []

    async def fake_chat_with_tools(messages, tools, *, step_name="chat_tools"):
        tool_names = [t["function"]["name"] for t in tools]
        assert "demo_echo" in tool_names
        calls.append(list(messages))
        if len(calls) == 1:
            return ToolTurnResult(
                content="",
                tool_calls=[ToolCallItem(id="call_1", name="demo_echo", arguments=json.dumps({"text": "hello-module"}))],
            )
        tool_msgs = [m for m in messages if m.get("role") == "tool"]
        assert len(tool_msgs) == 1
        assert "hello-module" in tool_msgs[0]["content"]
        return ToolTurnResult(content=Decision(action="reply", message="模块工具返回成功").model_dump_json())

    monkeypatch.setattr(model, "chat_with_tools", fake_chat_with_tools)

    app = create_app(url, model=model, background=False, extra_modules=[_DemoEchoModule()])
    with app.state.sessions.begin() as db:
        create_user(db, "user@example.com", "a-secure-password", 10)

    with TestClient(app) as client:
        login(client, "user")
        cid = client.post("/api/conversations").json()["id"]
        exec_row = submit(client, cid, 1, "请调用回声工具")
        run(app, exec_row["id"])
        conv = client.get(f"/api/conversations/{cid}").json()
        assert conv["messages"][-1]["content"] == "模块工具返回成功"


def test_tool_registry_json_schema_and_execution():
    registry = ToolRegistry()

    async def add_handler(args: dict, _ctx: ToolExecutionContext) -> ToolResult:
        return ToolResult(content={"sum": args["a"] + args["b"]})

    registry.register(
        ToolDef(
            name="add_numbers",
            description="计算两数之和",
            parameters_schema={
                "type": "object",
                "properties": {"a": {"type": "integer"}, "b": {"type": "integer"}},
                "required": ["a", "b"],
            },
            handler=add_handler,
            source="mcp",
        )
    )
    openai_tools = registry.openai_tools()
    assert openai_tools[0]["function"]["name"] == "add_numbers"
    parsed = registry.parse_args("add_numbers", '{"a": 3, "b": 4}')
    assert parsed == {"a": 3, "b": 4}
    ctx = ToolExecutionContext(
        execution_id="exec1",
        user_id="user1",
        conversation_id="conv1",
        worker=None,
        tracer=None,
        settings={},
    )
    res = asyncio.run(registry.execute("add_numbers", parsed, ctx))
    assert json.loads(res.serialized_content()) == {"sum": 7}
