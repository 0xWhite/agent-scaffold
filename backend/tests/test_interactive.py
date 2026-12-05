import json

from alembic import command
from fastapi.testclient import TestClient

from tests.test_workflow import login, run
from zomeli.agent_tools import ToolCallItem, ToolTurnResult
from zomeli.auth import create_user
from zomeli.db import ExecutionEvent
from zomeli.main import create_app
from zomeli.modules.interactive import sanitize_html
from zomeli.providers import Model
from zomeli.schema import migration_config


def _setup(tmp_path, monkeypatch, **kwargs):
    url = f"sqlite:///{tmp_path / 'interactive.sqlite3'}"
    monkeypatch.setenv("ZOMELI_DATABASE_URL", url)
    command.upgrade(migration_config(), "head")
    app = create_app(url=url, background=False, **kwargs)
    with app.state.sessions.begin() as db:
        create_user(db, "alice@example.com", "a-secure-password", points=20)
    return app


def test_sanitize_html_strips_scripts_and_event_handlers():
    dirty = '<div onclick="alert(1)"><h3>对比</h3><script>evil()</script><a href="javascript:alert(2)">x</a><iframe src="https://x"></iframe></div>'
    clean = sanitize_html(dirty)
    assert "<script" not in clean.lower()
    assert "<iframe" not in clean.lower()
    assert "onclick" not in clean.lower()
    assert "javascript:" not in clean.lower()
    assert "<h3>对比</h3>" in clean


def test_interactive_todo_ask_user_input_and_html_card(tmp_path, monkeypatch):
    step_counter: list[int] = []

    class _InteractiveModel(Model):
        def __init__(self):
            super().__init__()
            self.url = "https://mock.example/v1"
            self.key = "mock-key"
            self.name = "mock-model"

        async def chat_with_tools(self, messages, tools, *, step_name="chat_tools"):
            step_counter.append(1)
            step = len(step_counter)
            if step == 1:
                return ToolTurnResult(
                    content="",
                    tool_calls=[
                        ToolCallItem(
                            id="call_todo_1",
                            name="create_todo_list",
                            arguments=json.dumps({
                                "title": "选题拆解步骤",
                                "items": [
                                    {"id": "1", "text": "确认目标人群", "status": "in_progress"},
                                    {"id": "2", "text": "输出对比表", "status": "pending"},
                                ],
                            }),
                        ),
                        ToolCallItem(
                            id="call_ask_1",
                            name="ask_user_input",
                            arguments=json.dumps({
                                "question": "这篇笔记优先面向哪类读者？",
                                "options": ["早八通勤党", "户外露营党"],
                                "allow_custom": True,
                                "multi_select": False,
                            }),
                        ),
                    ],
                )
            if step == 2:
                tool_msg = next((m for m in reversed(messages) if m["role"] == "tool"), None)
                assert tool_msg is not None
                answered = json.loads(tool_msg["content"])
                assert answered["answered"] is True
                assert answered["selected"] == ["早八通勤党"]
                return ToolTurnResult(
                    content="",
                    tool_calls=[
                        ToolCallItem(
                            id="call_ui_1",
                            name="render_interactive_ui",
                            arguments=json.dumps({
                                "title": "受众卖点对比",
                                "html": "<table><tr><th>维度</th><th>卖点</th></tr><tr><td>通勤</td><td>防漏可拆洗</td></tr></table>",
                            }),
                        )
                    ],
                )
            return ToolTurnResult(content="已按早八通勤党方向完成梳理。")

    app = _setup(tmp_path, monkeypatch, model=_InteractiveModel())
    with TestClient(app) as client:
        login(client, "alice")
        conv_id = client.post("/api/conversations").json()["id"]
        res = client.post(
            f"/api/conversations/{conv_id}/executions",
            json={"request_id": "req-inter-001", "text": "帮我拆解通勤水杯卖点", "attachment_ids": []},
        )
        assert res.status_code == 202
        exec_id = res.json()["id"]

        # Step 1 pauses at ask_user_input via HITL
        run(app, exec_id)
        conv = client.get(f"/api/conversations/{conv_id}").json()
        assert conv["execution"]["status"] == "waiting_approval"
        pending = conv["execution"]["pending_approval"]
        assert pending["tool_name"] == "ask_user_input"
        assert pending["arguments"]["options"] == ["早八通勤党", "户外露营党"]

        # User picks an option and resumes
        resolve_res = client.post(
            f"/api/executions/{exec_id}/approvals/{pending['id']}/resolve",
            json={
                "decision": "approve",
                "arguments": {
                    **pending["arguments"],
                    "selected": ["早八通勤党"],
                    "custom_text": "",
                },
            },
        )
        assert resolve_res.status_code == 200

        # Resume execution to completion
        run(app, exec_id)
        conv = client.get(f"/api/conversations/{conv_id}").json()
        last_msg = conv["messages"][-1]
        assert last_msg["content"] == "已按早八通勤党方向完成梳理。"
        assert last_msg["resolved_inputs"][0]["question"] == "这篇笔记优先面向哪类读者？"
        assert last_msg["resolved_inputs"][0]["selected"] == ["早八通勤党"]
        assert last_msg["todo_list"]["title"] == "选题拆解步骤"
        assert last_msg["interactive_cards"][0]["title"] == "受众卖点对比"
        assert len(last_msg["process_steps"]) >= 1

        # Verify todo_list and interactive_ui events were persisted
        with app.state.sessions() as db:
            events = db.query(ExecutionEvent).filter(ExecutionEvent.execution_id == exec_id).all()
            kinds = [e.kind for e in events]
            assert "todo_list" in kinds
            assert "interactive_ui" in kinds
