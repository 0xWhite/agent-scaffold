import io
import json
import zipfile

from alembic import command
from fastapi.testclient import TestClient

from tests.test_workflow import login, run
from zomeli.agent_tools import ToolCallItem, ToolTurnResult
from zomeli.auth import create_admin, create_user
from zomeli.main import create_app
from zomeli.providers import Model
from zomeli.schema import migration_config


def _setup(tmp_path, monkeypatch, **kwargs):
    url = f"sqlite:///{tmp_path / 'skills.sqlite3'}"
    monkeypatch.setenv("ZOMELI_DATABASE_URL", url)
    command.upgrade(migration_config(), "head")
    app = create_app(url=url, background=False, **kwargs)
    with app.state.sessions.begin() as db:
        create_user(db, "alice@example.com", "a-secure-password", points=20)
        create_user(db, "bob@example.com", "a-secure-password", points=20)
        create_admin(db, "admin@example.com", "a-secure-password")
    return app


def test_skills_crud_and_isolation(tmp_path, monkeypatch):
    app = _setup(tmp_path, monkeypatch)
    with TestClient(app) as admin_client, TestClient(app) as alice, TestClient(app) as bob:
        login(admin_client, "admin", scope="admin")
        login(alice, "alice")
        login(bob, "bob")

        caps = alice.get("/api/capabilities").json()
        assert "skills" in caps["modules"]
        assert caps["details"]["skills"]["builtin_count"] == 0
        assert alice.get("/api/skills").json() == []
        admin_list_initial = admin_client.get("/api/admin/skills")
        assert admin_list_initial.status_code == 200
        assert admin_list_initial.json() == []

        # Admin creates a global skill
        res = admin_client.post(
            "/api/admin/skills",
            json={
                "key": "structured-report",
                "name": "结构化报告规范",
                "category": "通用",
                "description": "按结论、依据与行动项输出",
                "content": "# 报告规范\n必须写清结论、关键依据与下一步行动。",
            },
        )
        assert res.status_code == 201
        global_skill = res.json()
        assert global_skill["scope"] == "global"

        # Alice creates a personal skill
        res = alice.post(
            "/api/skills",
            json={
                "name": "我的极简风",
                "category": "风格",
                "description": "短句留白",
                "content": "每段不超过两行。",
            },
        )
        assert res.status_code == 201
        personal = res.json()
        assert personal["scope"] == "personal"
        assert personal["readonly"] is False

        # Alice sees global + own personal; Bob does not see Alice's personal skill
        alice_ids = {item["id"] for item in alice.get("/api/skills").json()}
        bob_ids = {item["id"] for item in bob.get("/api/skills").json()}
        assert global_skill["id"] in alice_ids
        assert personal["id"] in alice_ids
        assert global_skill["id"] in bob_ids
        assert personal["id"] not in bob_ids

        # Bob cannot edit or delete Alice's skill
        assert bob.patch(f"/api/skills/{personal['id']}", json={"name": "hack"}).status_code == 404
        assert bob.delete(f"/api/skills/{personal['id']}").status_code == 404

        # Alice can update and delete her own skill
        upd = alice.patch(f"/api/skills/{personal['id']}", json={"name": "极简风 V2"})
        assert upd.status_code == 200
        assert upd.json()["name"] == "极简风 V2"
        assert alice.delete(f"/api/skills/{personal['id']}").status_code == 204


def test_skill_prompt_injection_and_dynamic_activation(tmp_path, monkeypatch):
    seen_system_prompts: list[str] = []
    calls: list[int] = []

    class _SkillProbeModel(Model):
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
                            id="call_skill_1",
                            name="activate_skill",
                            arguments=json.dumps({"skill_id": "polish-guide"}),
                        )
                    ],
                )
            tool_msg = next((m for m in reversed(messages) if m["role"] == "tool"), None)
            assert tool_msg is not None
            payload = json.loads(tool_msg["content"])
            assert payload["name"] == "精简润色规范"
            assert "短句" in payload["instructions"]
            return ToolTurnResult(content="已按技能规范润色完成。")

    model = _SkillProbeModel()
    app = _setup(tmp_path, monkeypatch, model=model)
    with TestClient(app) as admin_client, TestClient(app) as client:
        login(admin_client, "admin", scope="admin")
        s1 = admin_client.post(
            "/api/admin/skills",
            json={
                "key": "analysis-sop",
                "name": "多维分析规范",
                "category": "分析",
                "description": "按背景、结论、建议输出",
                "content": "必须分三个维度拆解并给出可执行结论。",
            },
        ).json()
        admin_client.post(
            "/api/admin/skills",
            json={
                "key": "polish-guide",
                "name": "精简润色规范",
                "category": "润色",
                "description": "短句清晰表达",
                "content": "优先使用短句和分点表达。",
            },
        )
        login(client, "alice")
        conv_id = client.post("/api/conversations").json()["id"]
        res = client.post(
            f"/api/conversations/{conv_id}/executions",
            json={
                "request_id": "req-skill-001",
                "text": "帮我梳理一份项目方案",
                "attachment_ids": [],
                "skill_ids": [s1["id"]],
            },
        )
        assert res.status_code == 202
        run(app, res.json()["id"])

        assert len(calls) == 2
        assert any("多维分析规范" in p and "可执行结论" in p for p in seen_system_prompts)
        conv = client.get(f"/api/conversations/{conv_id}").json()
        assert conv["messages"][-1]["content"] == "已按技能规范润色完成。"


def test_skill_module_can_be_disabled(tmp_path, monkeypatch):
    app = _setup(tmp_path, monkeypatch, disabled_modules=["skills"])
    with TestClient(app) as client:
        login(client, "alice")
        caps = client.get("/api/capabilities").json()
        assert "skills" not in caps["modules"]
        assert client.get("/api/skills").status_code == 404


def test_skill_package_import_export_grants_and_read_file_tool(tmp_path, monkeypatch):
    calls: list[int] = []

    class _PackageModel(Model):
        def __init__(self):
            super().__init__()
            self.url = "https://mock.example/v1"
            self.key = "mock-key"
            self.name = "mock-model"

        async def chat_with_tools(self, messages, tools, *, step_name="chat_tools"):
            if step_name == "skill_generate":
                return ToolTurnResult(
                    content=json.dumps(
                        {
                            "name": "周报结构化助手",
                            "category": "效率",
                            "description": "按进展、风险与下周计划整理周报",
                            "content": "# 周报规范\n1. 核心进展\n2. 风险卡点\n3. 下周计划",
                        },
                        ensure_ascii=False,
                    )
                )
            if step_name != "chat_tools":
                return ToolTurnResult(content='{"items": []}')
            calls.append(1)
            if len(calls) == 1:
                return ToolTurnResult(
                    content="",
                    tool_calls=[
                        ToolCallItem(
                            id="call_read_file_1",
                            name="read_skill_file",
                            arguments=json.dumps({
                                "skill_id": skill_pkg_id[0],
                                "path": "references/checklist.md",
                            }),
                        )
                    ],
                )
            tool_msg = next((m for m in reversed(messages) if m["role"] == "tool"), None)
            assert tool_msg is not None
            payload = json.loads(tool_msg["content"])
            assert "检查项 A" in payload["content"]
            return ToolTurnResult(content="已按技能包参考清单核对完成。")

    skill_pkg_id: list[str] = []
    app = _setup(tmp_path, monkeypatch, model=_PackageModel())
    with TestClient(app) as admin_client, TestClient(app) as alice, TestClient(app) as bob:
        login(admin_client, "admin", scope="admin")
        login(alice, "alice")
        login(bob, "bob")

        # 1. Admin AI model slots include skill_generate & memory_extract and accept overrides
        slots = {s["key"]: s for s in admin_client.get("/api/admin/ai/models").json()}
        assert "skill_generate" in slots
        assert "memory_extract" in slots
        upd_slot = admin_client.put(
            "/api/admin/ai/models/skill_generate",
            json={"model": "custom-skill-model", "revision": slots["skill_generate"]["revision"]},
        )
        assert upd_slot.status_code == 200
        slots_after = {s["key"]: s for s in admin_client.get("/api/admin/ai/models").json()}
        assert slots_after["skill_generate"]["effective"] == "custom-skill-model"

        # 2. AI generate skill draft
        gen = alice.post("/api/skills/generate", json={"prompt": "帮我把每周五写周报的习惯整理成技能"})
        assert gen.status_code == 200
        assert gen.json()["name"] == "周报结构化助手"

        # 2. Import single .md skill with frontmatter
        md_bytes = b"---\nname: Frontmatter Skill\ncategory: Docs\ndescription: Single md test\n---\n# Guide\nAlways be concise."
        imp_md = alice.post("/api/skills/import", files={"file": ("SKILL.md", md_bytes, "text/markdown")})
        assert imp_md.status_code == 201
        md_skill = imp_md.json()
        assert md_skill["name"] == "Frontmatter Skill"
        assert md_skill["file_count"] == 0
        exp_md = alice.get(f"/api/skills/{md_skill['id']}/export")
        assert exp_md.status_code == 200
        assert "Always be concise." in exp_md.text

        # 3. Admin imports a .zip multi-file skill package restricted to Alice only
        alice_id = next(u["id"] for u in admin_client.get("/api/admin/users").json() if u["email"] == "alice@example.com")
        zbuf = io.BytesIO()
        with zipfile.ZipFile(zbuf, "w") as zf:
            zf.writestr("demo-pkg/SKILL.md", "---\nname: 审核技能包\ncategory: 审核\ndescription: 多文件测试\n---\n# 审核主流程\n先读 checklist。")
            zf.writestr("demo-pkg/references/checklist.md", "- 检查项 A：数据核对\n- 检查项 B：格式检查")
            zf.writestr("../escape.txt", "should be ignored")
        imp_zip = admin_client.post(
            "/api/admin/skills/import",
            data={"scope": "restricted", "user_ids": alice_id},
            files={"file": ("demo-pkg.zip", zbuf.getvalue(), "application/zip")},
        )
        assert imp_zip.status_code == 201
        pkg = imp_zip.json()
        skill_pkg_id.append(pkg["id"])
        assert pkg["scope"] == "restricted"
        assert pkg["file_count"] == 1
        assert len(pkg["granted_users"]) == 1

        # Alice sees restricted package and its files; Bob does not
        assert any(s["id"] == pkg["id"] for s in alice.get("/api/skills").json())
        assert not any(s["id"] == pkg["id"] for s in bob.get("/api/skills").json())
        files_res = alice.get(f"/api/skills/{pkg['id']}/files")
        assert files_res.status_code == 200
        assert [f["path"] for f in files_res.json()] == ["references/checklist.md"]
        assert bob.get(f"/api/skills/{pkg['id']}/files").status_code == 404

        # Export multi-file package returns valid .zip
        exp_zip = alice.get(f"/api/skills/{pkg['id']}/export")
        assert exp_zip.status_code == 200
        with zipfile.ZipFile(io.BytesIO(exp_zip.content)) as out_zf:
            assert set(out_zf.namelist()) == {"SKILL.md", "references/checklist.md"}

        # Agent uses read_skill_file on-demand during turn
        conv_id = alice.post("/api/conversations").json()["id"]
        sub = alice.post(
            f"/api/conversations/{conv_id}/executions",
            json={"request_id": "req-pkg-001", "text": "按审核技能包核对", "attachment_ids": [], "skill_ids": [pkg["id"]]},
        )
        assert sub.status_code == 202
        run(app, sub.json()["id"])
        assert len(calls) == 2
        assert alice.get(f"/api/conversations/{conv_id}").json()["messages"][-1]["content"] == "已按技能包参考清单核对完成。"
