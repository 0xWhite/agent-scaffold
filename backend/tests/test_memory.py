import json

from alembic import command
from fastapi.testclient import TestClient

from tests.test_workflow import login, run
from zomeli.agent_tools import ToolCallItem, ToolTurnResult
from zomeli.auth import create_admin, create_user
from zomeli.main import create_app
from zomeli.providers import Model
from zomeli.schema import migration_config


def _setup(tmp_path, monkeypatch, **kwargs):
    url = f"sqlite:///{tmp_path / 'memory.sqlite3'}"
    monkeypatch.setenv("ZOMELI_DATABASE_URL", url)
    command.upgrade(migration_config(), "head")
    app = create_app(url=url, background=False, **kwargs)
    with app.state.sessions.begin() as db:
        create_user(db, "alice@example.com", "a-secure-password", points=20)
        create_user(db, "bob@example.com", "a-secure-password", points=20)
    return app


def test_memory_crud_dedup_and_isolation(tmp_path, monkeypatch):
    app = _setup(tmp_path, monkeypatch)
    with TestClient(app) as alice, TestClient(app) as bob:
        login(alice, "alice")
        login(bob, "bob")

        caps = alice.get("/api/capabilities").json()
        assert "memory" in caps["modules"]

        r1 = alice.post("/api/memories", json={"category": "profile", "content": "我是一名产品经理，偏好简洁分点回复"})
        assert r1.status_code == 201
        mem = r1.json()
        assert mem["source"] == "manual"

        # Deduplication: posting identical normalized content updates rather than duplicating
        r2 = alice.post("/api/memories", json={"category": "profile", "content": "  我是一名产品经理，偏好简洁分点回复  "})
        assert r2.status_code == 201
        assert r2.json()["id"] == mem["id"]
        assert len(alice.get("/api/memories").json()) == 1

        # User isolation
        assert bob.get("/api/memories").json() == []
        assert bob.patch(f"/api/memories/{mem['id']}", json={"enabled": False}).status_code == 404
        assert bob.delete(f"/api/memories/{mem['id']}").status_code == 404

        # Update & delete
        upd = alice.patch(f"/api/memories/{mem['id']}", json={"enabled": False})
        assert upd.status_code == 200
        assert upd.json()["enabled"] is False
        assert alice.delete(f"/api/memories/{mem['id']}").status_code == 204
        assert alice.get("/api/memories").json() == []


def test_memory_prompt_injection_tools_and_post_turn_extraction(tmp_path, monkeypatch):
    seen_system_prompts: list[str] = []
    calls: list[int] = []

    class _MemoryProbeModel(Model):
        def __init__(self):
            super().__init__()
            self.url = "https://mock.example/v1"
            self.key = "mock-key"
            self.name = "mock-model"

        async def chat_with_tools(self, messages, tools, *, step_name="chat_tools"):
            if step_name != "chat_tools":
                return ToolTurnResult(content='{"items": []}')
            calls.append(1)
            if messages and messages[0]["role"] == "system":
                seen_system_prompts.append(messages[0]["content"])
            if len(calls) == 1:
                return ToolTurnResult(
                    content="",
                    tool_calls=[
                        ToolCallItem(
                            id="call_mem_save",
                            name="save_memory",
                            arguments=json.dumps({
                                "category": "fact",
                                "content": "常用工作语言为中文，输出文档优先使用 Markdown",
                            }),
                        )
                    ],
                )
            return ToolTurnResult(content="已记住你的品牌和产品信息。")

    app = _setup(tmp_path, monkeypatch, model=_MemoryProbeModel())
    with TestClient(app) as client:
        login(client, "alice")
        # Pre-seed a manual memory to verify prompt injection
        client.post("/api/memories", json={"category": "preference", "content": "不要使用感叹号堆砌"})

        conv_id = client.post("/api/conversations").json()["id"]
        res = client.post(
            f"/api/conversations/{conv_id}/executions",
            json={
                "request_id": "req-mem-001",
                "text": "请记住：我的工作目录都在 macOS 上，以后都用分点总结。",
                "attachment_ids": [],
            },
        )
        assert res.status_code == 202
        run(app, res.json()["id"])

        assert len(calls) == 2
        assert any("不要使用感叹号堆砌" in p for p in seen_system_prompts)

        memories = client.get("/api/memories").json()
        contents = [m["content"] for m in memories]
        assert any("Markdown" in c for c in contents)
        assert any("macOS" in c for c in contents)


def test_memory_module_can_be_disabled(tmp_path, monkeypatch):
    app = _setup(tmp_path, monkeypatch, disabled_modules=["memory"])
    with TestClient(app) as client:
        login(client, "alice")
        assert "memory" not in client.get("/api/capabilities").json()["modules"]
        assert client.get("/api/memories").status_code == 404


def test_memory_llm_auto_extraction_update_and_toggle(tmp_path, monkeypatch):
    target_id_holder: list[str] = []

    class _AutoExtractModel(Model):
        def __init__(self):
            super().__init__()
            self.url = "https://mock.example/v1"
            self.key = "mock-key"
            self.name = "mock-model"

        async def chat_with_tools(self, messages, tools, *, step_name="chat_tools"):
            if step_name == "memory_extract":
                return ToolTurnResult(
                    content=json.dumps(
                        {
                            "items": [
                                {
                                    "action": "update",
                                    "target_id": target_id_holder[0],
                                    "category": "preference",
                                    "content": "偏好极简分点回答，技术术语保留英文原文",
                                    "confidence": 0.92,
                                },
                                {
                                    "action": "add",
                                    "target_id": None,
                                    "category": "profile",
                                    "content": "主要负责 B 端 SaaS 产品研发",
                                    "confidence": 0.88,
                                },
                                {
                                    "action": "add",
                                    "target_id": None,
                                    "category": "fact",
                                    "content": "低置信度噪音不应保存",
                                    "confidence": 0.4,
                                },
                            ]
                        },
                        ensure_ascii=False,
                    )
                )
            return ToolTurnResult(content="好的，明白。")

    app = _setup(tmp_path, monkeypatch, model=_AutoExtractModel())
    with TestClient(app) as client:
        login(client, "alice")
        # Default auto_extract is True
        assert client.get("/api/memories/settings").json() == {"auto_extract": True}
        old = client.post("/api/memories", json={"category": "preference", "content": "偏好分点回答"}).json()
        target_id_holder.append(old["id"])

        conv_id = client.post("/api/conversations").json()["id"]
        r1 = client.post(
            f"/api/conversations/{conv_id}/executions",
            json={"request_id": "req-auto-mem-1", "text": "我平时做 B 端 SaaS，回答尽量极简分点且保留英文术语。", "attachment_ids": []},
        )
        assert r1.status_code == 202
        run(app, r1.json()["id"])

        mems = client.get("/api/memories").json()
        assert len(mems) == 2
        by_id = {m["id"]: m for m in mems}
        assert "英文原文" in by_id[old["id"]]["content"]
        assert any("B 端 SaaS" in m["content"] for m in mems)

        # Turn off auto_extract: subsequent turns should not add new memories
        assert client.patch("/api/memories/settings", json={"auto_extract": False}).json() == {"auto_extract": False}
        r2 = client.post(
            f"/api/conversations/{conv_id}/executions",
            json={"request_id": "req-auto-mem-2", "text": "请记住：以后只用表格回复。", "attachment_ids": []},
        )
        assert r2.status_code == 202
        run(app, r2.json()["id"])
        assert len(client.get("/api/memories").json()) == 2


def test_admin_memory_management(tmp_path, monkeypatch):
    app = _setup(tmp_path, monkeypatch)
    with app.state.sessions.begin() as db:
        create_admin(db, "admin@example.com", "admin-pass-123")
    with TestClient(app) as client:
        login(client, "alice")
        created = client.post("/api/memories", json={"category": "preference", "content": "喜欢极简风格文案"}).json()

        assert client.post(
            "/api/auth/admin/login",
            json={"email": "admin@example.com", "password": "admin-pass-123"},
        ).status_code == 200
        res = client.get("/api/admin/memories?q=alice")
        assert res.status_code == 200
        body = res.json()
        assert body["summary"]["total"] == 1
        assert body["summary"]["users_with_memories"] == 1
        assert len(body["items"]) == 1
        item = body["items"][0]
        assert item["id"] == created["id"]
        assert item["user_email"] == "alice@example.com"
        assert item["user_auto_extract"] is True

        # Toggle user's auto_extract setting from admin
        toggle = client.patch(f"/api/admin/memories/users/{item['user_id']}/settings", json={"auto_extract": False})
        assert toggle.status_code == 200
        assert toggle.json()["auto_extract"] is False

        # Edit memory from admin
        patched = client.patch(
            f"/api/admin/memories/{item['id']}",
            json={"category": "profile", "content": "偏好极简风格", "enabled": False},
        )
        assert patched.status_code == 200
        assert patched.json()["category"] == "profile"
        assert patched.json()["enabled"] is False
        assert patched.json()["user_auto_extract"] is False

        # Delete memory from admin
        assert client.delete(f"/api/admin/memories/{item['id']}").status_code == 204
        assert client.get("/api/admin/memories").json()["summary"]["total"] == 0


def test_memory_categories_crud_localization_and_guards(tmp_path, monkeypatch):
    app = _setup(tmp_path, monkeypatch)
    with app.state.sessions.begin() as db:
        create_admin(db, "admin@example.com", "admin-pass-123")
    with TestClient(app) as client:
        login(client, "alice")
        assert client.post(
            "/api/auth/admin/login",
            json={"email": "admin@example.com", "password": "admin-pass-123"},
        ).status_code == 200

        # Seeded 5 default categories exist and localize properly
        cats_en = client.get("/api/memory-categories", headers={"Accept-Language": "en"}).json()
        assert len(cats_en) == 5
        assert any(c["key"] == "preference" and c["label"] == "Preferences" for c in cats_en)

        # Admin creates custom category (auto-slugifies key from name_en)
        created = client.post(
            "/api/admin/memory-categories",
            json={"name": "品牌调性", "name_en": "Brand Voice", "sort_order": 5},
        )
        assert created.status_code == 201, created.text
        cat = created.json()
        assert cat["key"] == "brand_voice"

        # User can save a memory using the new custom category
        mem = client.post(
            "/api/memories",
            json={"category": "brand_voice", "content": "文案保持克制理性，不堆砌感叹号"},
        )
        assert mem.status_code == 201, mem.text
        mem_id = mem.json()["id"]

        # In-use category cannot be deleted
        assert client.delete(f"/api/admin/memory-categories/{cat['id']}").status_code == 409

        # System fallback 'other' cannot be deleted
        other = next(c for c in client.get("/api/admin/memory-categories").json() if c["key"] == "other")
        assert other["system"] is True
        assert client.delete(f"/api/admin/memory-categories/{other['id']}").status_code == 409

        # Rename custom category works
        renamed = client.patch(
            f"/api/admin/memory-categories/{cat['id']}",
            json={"name": "品牌风格", "name_en": "Brand Style"},
        )
        assert renamed.status_code == 200
        assert renamed.json()["name_en"] == "Brand Style"

        # After removing the memory, deleting custom category succeeds
        assert client.delete(f"/api/admin/memories/{mem_id}").status_code == 204
        assert client.delete(f"/api/admin/memory-categories/{cat['id']}").status_code == 204
