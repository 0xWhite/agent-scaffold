from alembic import command
from fastapi.testclient import TestClient

from zomeli.auth import create_admin, create_user
from zomeli.i18n import localize_event_data, parse_accept_language, translate_error, translate_progress
from zomeli.main import create_app
from zomeli.providers import Decision, DraftOutput, Model
from zomeli.schema import migration_config


def upgrade_database(monkeypatch, url: str) -> None:
    monkeypatch.setenv("ZOMELI_DATABASE_URL", url)
    command.upgrade(migration_config(), "head")


def test_accept_language_parsing():
    assert parse_accept_language(None) == "zh"
    assert parse_accept_language("zh-CN,zh;q=0.9,en;q=0.8") == "zh"
    assert parse_accept_language("en-US,en;q=0.9,zh-CN;q=0.5") == "en"
    assert parse_accept_language("en") == "en"
    assert parse_accept_language("fr-FR;q=0.9,en;q=0.8") == "en"


def test_error_and_progress_translations():
    assert translate_error("积分不足", "en") == "Insufficient credits."
    assert translate_error("积分不足", "zh") == "积分不足"
    assert translate_error("登录尝试过于频繁，请 30 秒后重试", "en") == "Too many login attempts. Please retry in 30s."
    assert translate_error("本次执行失败，请重试", "en") == "Execution failed. Please retry."
    assert translate_progress("正在思考…", "en") == "Thinking…"
    assert translate_progress("已收到请求", "en") == "Request received"
    assert translate_progress("等待你的选择：What angle should we pick?", "en") == "Waiting for your choice: What angle should we pick?"
    assert translate_progress("已提交你的选择", "en") == "Choice submitted"
    assert translate_progress("检索知识库（命中 3 条）", "en") == "Searched knowledge base (3 hits)"
    assert translate_progress("正在修改选中的封面", "en") == "Refining selected cover…"
    assert translate_progress("正在查找参考笔记", "en") == "Searching reference notes…"
    assert translate_progress("正在检索小红书参考：通勤水杯", "en") == "Searching reference notes: 通勤水杯"
    assert translate_progress("正在生成 3 张连续故事套图", "en") == "Generating 3-slide cover series…"

    localized = localize_event_data(
        "citations",
        {"items": [{"id": "1", "title": "来源 1", "source": "知识库", "excerpt": "abc"}]},
        "en",
    )
    assert localized["items"][0]["source"] == "Knowledge Base"
    assert localized["items"][0]["title"] == "Source 1"


def test_resolve_decision_injects_english_directive_for_draft():
    import asyncio

    captured_prompts: list[str] = []

    class FakeModel(Model):
        async def request(self, instructions, payload, images=(), *, output=Decision):
            captured_prompts.append(instructions)
            if output is DraftOutput:
                return DraftOutput(action="draft", title="Nail Salon Visit", body="My fresh manicure review.")
            return Decision(action="reply", message="ok")

        async def audit_draft(self, draft, evidence, images):
            return []

    model = FakeModel()
    model.url = "https://example.test"
    model.key = "k"
    model.name = "m"
    decision = asyncio.run(
        model.resolve_decision(
            Decision(action="draft", angle="Personal visit review"),
            {"locale": "en", "text": "Write a nail salon post", "history": [], "materials": []},
        )
    )
    assert decision.action == "draft"
    assert captured_prompts
    assert "[Language Preference" in captured_prompts[0]
    assert "English" in captured_prompts[0]


def test_http_error_and_conversation_title_follow_accept_language(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'i18n.sqlite3'}"
    upgrade_database(monkeypatch, url)
    app = create_app(url=url, background=False)
    with app.state.sessions.begin() as db:
        create_user(db, "en-user@example.com", "secret-pass-123", points=0)

    with TestClient(app) as client:
        # Unauthenticated request in English returns English error
        r_en = client.get("/api/conversations", headers={"Accept-Language": "en"})
        assert r_en.status_code == 401
        assert r_en.json()["detail"] == "Please sign in first."

        # Same request without Accept-Language stays Chinese
        r_zh = client.get("/api/conversations")
        assert r_zh.status_code == 401
        assert r_zh.json()["detail"] == "请先登录"

        # Sign in and create an English conversation
        assert client.post(
            "/api/auth/user/login",
            json={"email": "en-user@example.com", "password": "secret-pass-123"},
            headers={"Accept-Language": "en"},
        ).status_code == 200
        conv = client.post("/api/conversations", headers={"Accept-Language": "en"})
        assert conv.status_code == 201
        assert conv.json()["title"] == "New Chat"

        # Zero-balance execution returns English insufficient credits error
        cid = conv.json()["id"]
        submit = client.post(
            f"/api/conversations/{cid}/executions",
            json={"request_id": "req-en-1", "text": "Write a post", "attachment_ids": []},
            headers={"Accept-Language": "en"},
        )
        assert submit.status_code == 402
        assert submit.json()["detail"] == "Insufficient credits."


def test_bilingual_package_plans_and_skills(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'i18n_bilingual.sqlite3'}"
    upgrade_database(monkeypatch, url)
    app = create_app(url=url, background=False)
    with app.state.sessions.begin() as db:
        create_admin(db, "admin@example.com", "admin-pass-123")
        user = create_user(db, "creator@example.com", "user-pass-123", points=10)
        uid = user.id

    with TestClient(app) as client:
        assert client.post(
            "/api/auth/admin/login",
            json={"email": "admin@example.com", "password": "admin-pass-123"},
        ).status_code == 200

        plan_res = client.post(
            "/api/admin/package-plans",
            json={
                "name": "基础套餐",
                "name_en": "Basic Plan",
                "description": "适合初次探索 AI 创作",
                "description_en": "Great for getting started with AI content creation",
                "points": 1000,
                "duration_days": 30,
                "active": True,
            },
        )
        assert plan_res.status_code == 201
        plan_body = plan_res.json()
        assert plan_body["name"] == "基础套餐"
        assert plan_body["name_en"] == "Basic Plan"
        assert plan_body["description_en"] == "Great for getting started with AI content creation"

        assert client.post(
            f"/api/admin/users/{uid}/packages",
            json={"operation_id": "a" * 32, "plan_id": plan_body["id"], "note": "grant"},
        ).status_code == 204

        skill_res = client.post(
            "/api/admin/skills",
            json={
                "name": "爆款标题",
                "name_en": "Viral Headlines",
                "category": "文案",
                "category_en": "Copywriting",
                "description": "生成高点击率标题",
                "description_en": "Craft high-CTR headlines",
                "content": "# Headline Guide\nWrite punchy titles.",
                "scope": "global",
                "enabled": True,
            },
        )
        assert skill_res.status_code == 201
        assert skill_res.json()["name_en"] == "Viral Headlines"

        assert client.post(
            "/api/auth/user/login",
            json={"email": "creator@example.com", "password": "user-pass-123"},
        ).status_code == 200

        pkg_zh = client.get("/api/packages", headers={"Accept-Language": "zh"}).json()
        assert pkg_zh["plans"][0]["name"] == "基础套餐"
        assert pkg_zh["plans"][0]["description"] == "适合初次探索 AI 创作"
        assert pkg_zh["current"]["plan_name"] == "基础套餐"

        pkg_en = client.get("/api/packages", headers={"Accept-Language": "en"}).json()
        assert pkg_en["plans"][0]["name"] == "Basic Plan"
        assert pkg_en["plans"][0]["description"] == "Great for getting started with AI content creation"
        assert pkg_en["current"]["plan_name"] == "Basic Plan"

        skills_zh = client.get("/api/skills", headers={"Accept-Language": "zh"}).json()
        assert skills_zh[0]["name"] == "爆款标题"
        assert skills_zh[0]["category"] == "文案"
        assert skills_zh[0]["description"] == "生成高点击率标题"

        skills_en = client.get("/api/skills", headers={"Accept-Language": "en"}).json()
        assert skills_en[0]["name"] == "Viral Headlines"
        assert skills_en[0]["category"] == "Copywriting"
        assert skills_en[0]["description"] == "Craft high-CTR headlines"


def test_skill_categories_crud_and_admin_translate(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'i18n_cats.sqlite3'}"
    upgrade_database(monkeypatch, url)

    class StubTurn:
        content = '{"name": "Basic Plan", "description": "Ideal for starters"}'

    class StubModel(Model):
        async def chat_with_tools(self, messages, tools, *, step_name="chat_tools"):
            return StubTurn()

    stub = StubModel()
    stub.url = "https://example.test"
    stub.key = "secret"
    stub.name = "stub-model"

    app = create_app(url=url, model=stub, background=False)
    with app.state.sessions.begin() as db:
        create_admin(db, "admin@example.com", "admin-pass-123")
        create_user(db, "creator@example.com", "user-pass-123", points=10)

    with TestClient(app) as client:
        assert client.post(
            "/api/auth/admin/login",
            json={"email": "admin@example.com", "password": "admin-pass-123"},
        ).status_code == 200

        # Seeded defaults exist
        cats = client.get("/api/admin/skill-categories").json()
        assert any(c["name"] == "通用" and c["name_en"] == "General" for c in cats)

        # Create a custom category
        created = client.post(
            "/api/admin/skill-categories",
            json={"name": "种草", "name_en": "Product Seeding", "sort_order": 50},
        )
        assert created.status_code == 201
        cat_id = created.json()["id"]

        # Create a skill in this category
        sk = client.post(
            "/api/admin/skills",
            json={
                "name": "种草模板",
                "name_en": "Seeding Template",
                "category": "种草",
                "category_en": "Product Seeding",
                "description": "测试",
                "description_en": "Test",
                "content": "# Rule\nTest",
                "scope": "global",
                "enabled": True,
            },
        )
        assert sk.status_code == 201

        # Deleting a category in use returns 409
        assert client.delete(f"/api/admin/skill-categories/{cat_id}").status_code == 409

        # Renaming category cascades to existing skills
        upd = client.patch(
            f"/api/admin/skill-categories/{cat_id}",
            json={"name": "品牌种草", "name_en": "Brand Seeding"},
        )
        assert upd.status_code == 200
        assert upd.json()["skill_count"] == 1

        # Create an unused category and delete it cleanly
        unused = client.post(
            "/api/admin/skill-categories",
            json={"name": "临时分类", "name_en": "Temp", "sort_order": 99},
        ).json()
        assert client.delete(f"/api/admin/skill-categories/{unused['id']}").status_code == 204

        # Quick translate endpoint returns translated fields
        tr = client.post(
            "/api/admin/translate",
            json={"fields": {"name": "基础套餐", "description": "适合新手"}, "source_lang": "zh", "target_lang": "en"},
        )
        assert tr.status_code == 200
        assert tr.json()["translations"] == {"name": "Basic Plan", "description": "Ideal for starters"}

        # User-facing category list is localized and cascaded skill updated
        assert client.post(
            "/api/auth/user/login",
            json={"email": "creator@example.com", "password": "user-pass-123"},
        ).status_code == 200
        user_cats_en = client.get("/api/skill-categories", headers={"Accept-Language": "en"}).json()
        assert any(c["name"] == "品牌种草" and c["label"] == "Brand Seeding" for c in user_cats_en)
        user_skills_en = client.get("/api/skills", headers={"Accept-Language": "en"}).json()
        assert user_skills_en[0]["category"] == "Brand Seeding"
