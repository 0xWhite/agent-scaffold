import json

from alembic import command
from fastapi.testclient import TestClient

from tests.test_workflow import login, run, submit
from zomeli.agent_tools import ToolCallItem, ToolDef, ToolExecutionContext, ToolRegistry, ToolResult, ToolTurnResult
from zomeli.auth import create_user
from zomeli.main import create_app
from zomeli.modules import AgentModule, ToolBuildContext
from zomeli.providers import Decision, Model
from zomeli.schema import migration_config


def _upgrade(monkeypatch, url: str) -> None:
    monkeypatch.setenv("ZOMELI_DATABASE_URL", url)
    command.upgrade(migration_config(), "head")


class _RiskyEmailModule(AgentModule):
    name = "risky_email"
    label = "示例发信模块"
    default_enabled = True

    def __init__(self) -> None:
        self.sent_calls: list[dict] = []

    def register_tools(self, registry: ToolRegistry, ctx: ToolBuildContext) -> None:
        async def _send_email(args: dict, _exec_ctx: ToolExecutionContext) -> ToolResult:
            self.sent_calls.append(dict(args))
            return ToolResult(content={"sent": True, "to": args.get("to"), "subject": args.get("subject")})

        registry.register(
            ToolDef(
                name="send_email",
                description="发送外部邮件（高危操作，需人工确认）",
                parameters_schema={
                    "type": "object",
                    "properties": {"to": {"type": "string"}, "subject": {"type": "string"}},
                    "required": ["to", "subject"],
                },
                handler=_send_email,
                requires_approval=True,
                source="demo",
            )
        )


def test_hitl_pause_approve_with_edited_args_and_resume(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'hitl_approve.sqlite3'}"
    _upgrade(monkeypatch, url)

    risky = _RiskyEmailModule()
    model = Model()
    model.url = "https://example.test/v1"
    model.key = "test-key"
    model.name = "gpt-test"

    calls = []

    async def fake_chat_with_tools(messages, tools, *, step_name="chat_tools"):
        calls.append(list(messages))
        if len(calls) == 1:
            return ToolTurnResult(
                content="",
                tool_calls=[
                    ToolCallItem(
                        id="call_email_1",
                        name="send_email",
                        arguments=json.dumps({"to": "old@example.com", "subject": "周报"}),
                    )
                ],
            )
        tool_msgs = [m for m in messages if m.get("role") == "tool"]
        assert len(tool_msgs) == 1
        assert "edited@example.com" in tool_msgs[0]["content"]
        return ToolTurnResult(content=Decision(action="reply", message="邮件已发送至 edited@example.com。").model_dump_json())

    monkeypatch.setattr(model, "chat_with_tools", fake_chat_with_tools)

    app = create_app(url, model=model, background=False, extra_modules=[risky])
    with app.state.sessions.begin() as db:
        create_user(db, "user@example.com", "a-secure-password", 10)

    with TestClient(app) as client:
        login(client, "user")
        cid = client.post("/api/conversations").json()["id"]
        exec_row = submit(client, cid, 1, "帮我发一封周报邮件")

        # First worker pass pauses for approval
        run(app, exec_row["id"])
        assert risky.sent_calls == []

        conv = client.get(f"/api/conversations/{cid}").json()
        assert conv["execution"]["status"] == "waiting_approval"
        pending = conv["execution"]["pending_approval"]
        assert pending is not None
        assert pending["tool_name"] == "send_email"
        assert pending["arguments"]["to"] == "old@example.com"

        # User approves with edited recipient
        resolved = client.post(
            f"/api/executions/{exec_row['id']}/approvals/{pending['id']}/resolve",
            json={"decision": "approve", "arguments": {"to": "edited@example.com", "subject": "周报"}},
        )
        assert resolved.status_code == 200, resolved.text
        assert resolved.json()["status"] == "approved"

        # Worker resumes from checkpoint, executes with edited args, and finishes
        run(app, exec_row["id"])
        assert risky.sent_calls == [{"to": "edited@example.com", "subject": "周报"}]
        final_conv = client.get(f"/api/conversations/{cid}").json()
        assert final_conv["execution"]["status"] == "succeeded"
        assert "edited@example.com" in final_conv["messages"][-1]["content"]


def test_hitl_reject_prevents_tool_execution(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'hitl_reject.sqlite3'}"
    _upgrade(monkeypatch, url)

    risky = _RiskyEmailModule()
    model = Model()
    model.url = "https://example.test/v1"
    model.key = "test-key"
    model.name = "gpt-test"

    calls = []

    async def fake_chat_with_tools(messages, tools, *, step_name="chat_tools"):
        calls.append(list(messages))
        if len(calls) == 1:
            return ToolTurnResult(
                content="",
                tool_calls=[
                    ToolCallItem(
                        id="call_email_2",
                        name="send_email",
                        arguments=json.dumps({"to": "boss@example.com", "subject": "辞职信"}),
                    )
                ],
            )
        tool_msgs = [m for m in messages if m.get("role") == "tool"]
        assert len(tool_msgs) == 1
        assert "rejected_by_user" in tool_msgs[0]["content"]
        return ToolTurnResult(content=Decision(action="reply", message="好的，已取消发送邮件。").model_dump_json())

    monkeypatch.setattr(model, "chat_with_tools", fake_chat_with_tools)

    app = create_app(url, model=model, background=False, extra_modules=[risky])
    with app.state.sessions.begin() as db:
        create_user(db, "user@example.com", "a-secure-password", 10)

    with TestClient(app) as client:
        login(client, "user")
        cid = client.post("/api/conversations").json()["id"]
        exec_row = submit(client, cid, 1, "发邮件")

        run(app, exec_row["id"])
        pending = client.get(f"/api/executions/{exec_row['id']}/approvals").json()[0]
        res = client.post(
            f"/api/executions/{exec_row['id']}/approvals/{pending['id']}/resolve",
            json={"decision": "reject", "note": "收件人不对"},
        )
        assert res.status_code == 200
        assert res.json()["status"] == "rejected"

        run(app, exec_row["id"])
        assert risky.sent_calls == []
        final_conv = client.get(f"/api/conversations/{cid}").json()
        assert final_conv["execution"]["status"] == "succeeded"
        assert "取消发送" in final_conv["messages"][-1]["content"]


def test_hitl_disabled_module_hides_routes(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'hitl_off.sqlite3'}"
    _upgrade(monkeypatch, url)
    app = create_app(url, background=False, disabled_modules=["hitl"])
    with TestClient(app) as client:
        caps = client.get("/api/capabilities").json()
        assert "hitl" not in caps["modules"]
        assert client.get("/api/executions/abc/approvals").status_code == 404
