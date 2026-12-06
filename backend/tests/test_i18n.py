from alembic import command
from fastapi.testclient import TestClient

from zomeli.auth import create_user
from zomeli.i18n import parse_accept_language, translate_error, translate_progress
from zomeli.main import create_app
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
    assert translate_progress("正在查找参考笔记", "en") == "Searching reference notes…"
    assert translate_progress("正在检索小红书参考：通勤水杯", "en") == "Searching reference notes: 通勤水杯"
    assert translate_progress("正在生成 3 张连续故事套图", "en") == "Generating 3-slide cover series…"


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
