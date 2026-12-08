import asyncio
import io
from datetime import timedelta

import pytest
from alembic import command
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import delete, select

from zomeli.auth import create_admin, create_user
from zomeli.db import ExecutionEvent, PackageGrant, User, now
from zomeli.main import create_app
from zomeli.providers import (
    Decision,
    DraftAudit,
    DraftOutput,
    IdeasOutput,
    Model,
    NoteQuote,
    ProviderError,
    ResearchSynthesis,
)
from zomeli.schema import migration_config


class SampleModel:
    configured_name = "gpt-6.2-sol"

    async def __call__(self, context, *, research=False):
        text = context["text"]
        if research:
            portable = NoteQuote(source_id="x", quote="通勤包里随手带上")
            cleaning = NoteQuote(source_id="y", quote="拆下杯盖清洗")
            wrong_note = NoteQuote(source_id="y", quote=portable.quote)
            missing_note = NoteQuote(source_id="unknown", quote=portable.quote)
            altered = NoteQuote(source_id="x", quote="实测可以进洗碗机")
            return ResearchSynthesis(
                action="reply",
                angles=["通勤随身", "拆洗演示", "公布已知定价"],
                observations=[wrong_note, missing_note, altered, portable, portable],
                angle_evidence=[[wrong_note, missing_note, altered, portable, portable], [cleaning]],
            )
        if text == "按这个角度写一篇笔记":
            assert context["target"]["field"] == "angle"
            assert context["selected_angle"]["angle"] == "拆洗演示"
            assert [source["id"] for source in context["selected_angle"]["sources"]] == ["y"]
            assert context["selected_angle"]["evidence"] == [{"source_id": "y", "quote": "拆下杯盖清洗"}]
            assert not any(item.get("sources") for item in context["artifacts"])
            assert any("可拆卸" in item["text"] for item in context["materials"])
            return Decision(action="draft", title="拆杯盖的日常", body="展示可以取下的杯盖。")
        if text == "失败":
            raise ProviderError("模型响应失败，请重试")
        if text == "查参考":
            return Decision(action="research", query="通勤水杯")
        if text == "写封面":
            return Decision(action="covers", prompt="一款杯子的封面")
        if "背景" in text:
            return Decision(action="edit_cover", prompt="将背景调整为米白色")
        if text == "短一点":
            return Decision(action="edit", title="通勤杯", body="这段不应覆盖正文")
        if text == "按第二个写":
            assert any("可拆卸" in item["text"] for item in context["materials"])
            assert context.get("selected_idea") or any("三个方向" in item["content"] for item in context["history"])
            return Decision(action="draft", title="通勤水杯的三个细节", body="正文保持不变。杯盖可拆卸。")
        return Decision(action="reply", message="三个方向分别是清洗、通勤和收纳。")


def png(color):
    output = io.BytesIO()
    Image.new("RGB", (8, 12), color).save(output, "PNG")
    return output.getvalue(), "image/png"


async def sample_images(prompt, reference):
    if reference:
        assert reference == png("blue")
        return [png("white")]
    return [png("red"), png("blue"), png("green")]


async def sample_research(query):
    return {
        "query": query,
        "sources": [
            {
                "id": "x", "title": "样本笔记", "excerpt": "通勤包里随手带上水杯。",
                "url": "https://www.xiaohongshu.com/explore/0123456789abcdef01234567",
            },
            {
                "id": "y", "title": "清洗笔记", "excerpt": "回家以后拆下杯盖清洗。",
                "url": "https://www.xiaohongshu.com/explore/1123456789abcdef01234567",
            },
        ],
        "limitation": "仅为检索返回的两条样本",
    }


@pytest.fixture
def workflow(tmp_path, monkeypatch):
    monkeypatch.setenv("ZOMELI_TURN_POINTS", "2")
    monkeypatch.delenv("ZOMELI_ALLOWED_ORIGINS", raising=False)
    url = f"sqlite:///{tmp_path / 'zomeli.sqlite3'}"
    monkeypatch.setenv("ZOMELI_DATABASE_URL", url)
    command.upgrade(migration_config(), "head")
    app = create_app(url, SampleModel(), sample_research, sample_images, background=False)
    with TestClient(app) as client:
        with app.state.sessions.begin() as db:
            create_user(db, "first@example.com", "a-secure-password", 20)
            create_user(db, "second@example.com", "a-secure-password")
            create_admin(db, "first@example.com", "admin-secure-password")
            create_admin(db, "admin@example.com", "a-secure-password")
        login(client, "first")
        yield app, client


def login(client, name, scope="user"):
    result = client.post(
        f"/api/auth/{scope}/login", json={"email": f"{name}@example.com", "password": "a-secure-password"}
    )
    assert result.status_code == 200, result.text


def submit(client, cid, sequence, text, **kwargs):
    response = client.post(
        f"/api/conversations/{cid}/executions", json={"text": text, "request_id": f"request-{sequence}", **kwargs}
    )
    assert response.status_code == 202, response.text
    return response.json()


def run(app, key):
    worker = app.state.worker
    assert worker.claim() == key
    asyncio.run(worker.process(key))


def test_product_info_is_available_at_zero_balance_without_queueing_or_charging(workflow):
    app, client = workflow
    client.cookies.clear()
    assert client.get("/api/about").status_code == 401
    login(client, "second")
    assert client.get("/api/about").json() == {"text_model": "GPT-6.2 Sol"}
    cid = client.post("/api/conversations").json()["id"]
    before = client.get("/api/points").json()
    question = "请问，你是什么模型？"
    info = submit(client, cid, "model", question)
    assert info["status"] == "succeeded" and info["price"] == 0
    assert submit(client, cid, "model", question)["id"] == info["id"]
    assert app.state.worker.claim() is None
    snapshot = client.get(f"/api/conversations/{cid}").json()
    assert len(snapshot["messages"]) == 2 and snapshot["artifacts"] == []
    assert snapshot["messages"][-1]["content"] == "我是 Agent Studio，通用 AI Agent 助手。当前配置的文本模型是 GPT-6.2 Sol，用于对话、深度分析与文档协作。"
    stream = client.get(f"/api/executions/{info['id']}/events").text
    assert '"charged": 0' in stream and '"status": "queued"' not in stream
    assert client.get("/api/points").json() == before == {"balance": 0, "price": 2, "entries": []}


def test_full_conversation_replay_patch_restore_and_billing(workflow):
    app, client = workflow
    cid = client.post("/api/conversations").json()["id"]
    attachment = client.post(
        f"/api/conversations/{cid}/attachments", files={"file": ("brief.txt", "杯盖可拆卸".encode())}
    ).json()
    first = submit(client, cid, 1, "想三个方向", attachment_ids=[attachment["id"]])
    assert submit(client, cid, 1, "想三个方向", attachment_ids=[attachment["id"]])["id"] == first["id"]
    run(app, first["id"])
    stream = client.get(f"/api/executions/{first['id']}/events")
    assert "三个方向" in stream.text
    assert "succeeded" in stream.text
    recorded = [int(line[4:]) for line in stream.text.splitlines() if line.startswith("id: ")]
    resumed = client.get(f"/api/executions/{first['id']}/events", headers={"last-event-id": str(recorded[-2])})
    assert "三个方向" not in resumed.text and "succeeded" in resumed.text
    draft_run = submit(client, cid, 2, "按第二个写")
    run(app, draft_run["id"])
    draft = client.get(f"/api/conversations/{cid}").json()["artifacts"][0]
    target = {"artifact_id": draft["id"], "version": 1, "field": "title"}
    title_run = submit(client, cid, 3, "短一点", target=target)
    run(app, title_run["id"])
    updated = client.get(f"/api/conversations/{cid}").json()["artifacts"][0]
    assert updated["data"] == {**draft["data"], "title": "通勤杯"}
    assert submit(client, cid, 3, "短一点", target=target)["id"] == title_run["id"]
    unloaded = client.patch(f"/api/artifacts/{draft['id']}", json={"version": 1, "title": "过期修改", "body": ""})
    assert unloaded.status_code == 409
    restored = client.post(f"/api/artifacts/{draft['id']}/restore", json={"version": 2, "restore_version": 1}).json()
    assert restored["version"] == 3 and restored["data"] == draft["data"]
    versions = client.get(f"/api/artifacts/{draft['id']}/versions").json()
    assert [item["version"] for item in versions] == [3, 2, 1]
    points = client.get("/api/points").json()
    assert points["balance"] == 14 and len(points["entries"]) == 4
    assert client.get("/api/admin/users").status_code == 401
    login(client, "second")
    for path in [
        f"conversations/{cid}",
        f"assets/{attachment['id']}",
        f"artifacts/{draft['id']}/versions",
        f"executions/{first['id']}/events",
    ]:
        assert client.get(f"/api/{path}").status_code == 404
    login(client, "admin", "admin")
    assert len(client.get("/api/admin/users").json()) == 2
    assert len(client.get("/api/admin/admins").json()) == 2
    ledger = client.get("/api/admin/ledger").json()
    assert len(ledger) == 4
    assert all(row["user_email"] == "first@example.com" for row in ledger)
    assert client.get("/api/admin/ledger", params={"q": "first@example.com"}).json() == ledger
    executions = client.get("/api/admin/executions").json()
    assert executions and all(row["user_email"] == "first@example.com" for row in executions)
    assert client.get("/api/admin/executions", params={"q": "first@example.com"}).json() == executions
    edit_detail = client.get(f"/api/admin/executions/{title_run['id']}").json()
    assert {key: edit_detail["input"]["target"][key] for key in target} == target
    assert edit_detail["input"]["target_revision"]["data"] == draft["data"]
    assert edit_detail["artifacts"] == [updated]


def test_admin_execution_detail_shows_original_input_and_linked_settlement(workflow):
    app, client = workflow
    cid = client.post("/api/conversations").json()["id"]
    attachment = client.post(
        f"/api/conversations/{cid}/attachments", files={"file": ("brief.txt", b"product brief")}
    ).json()
    text = "第一行\n\n" + "很长的内容" * 35
    first = submit(client, cid, 1, text, attachment_ids=[attachment["id"]])
    url = f"/api/admin/executions/{first['id']}"
    assert client.get(url).status_code == 401
    login(client, "admin", "admin")
    assert client.get(f"/api/admin/executions/{'a' * 32}").status_code == 404
    queued = client.get(url).json()
    assert queued["price"] == 2 and queued["charged_points"] is None and queued["ledger_id"] is None
    run(app, first["id"])
    second = submit(client, cid, 2, "失败")
    run(app, second["id"])
    page = client.get("/api/admin/executions", params={"q": first["id"]})
    listed, = page.json()
    assert "input" not in listed and "history" not in listed
    assert listed["input_preview"] == " ".join(text.split())[:120] + "…"
    response = client.get(url)
    assert response.headers["cache-control"] == "private, no-store"
    detail = response.json()
    assert detail["input"]["text"] == text
    assert detail["input"]["attachments"] == [{"id": attachment["id"], "name": "brief.txt", "mime": "text/plain"}]
    reply = "三个方向分别是清洗、通勤和收纳。"
    assert detail["history"] == [] and detail["replies"] == [reply]
    ledger = client.get("/api/admin/ledger", params={"execution_id": first["id"]}).json()
    assert len(ledger) == 1 and ledger[0]["amount"] == -2
    assert detail["charged_points"] == 2 and detail["ledger_id"] == ledger[0]["id"]
    failed = client.get(f"/api/admin/executions/{second['id']}").json()
    assert failed["status"] == "failed" and failed["price"] == 2
    assert failed["error"] and failed["charged_points"] == 0 and failed["ledger_id"] is None
    assert failed["history"] == [{"role": "user", "content": text}, {"role": "assistant", "content": reply}]
    assert client.get("/api/admin/ledger", params={"execution_id": second["id"]}).json() == []


def test_user_and_admin_accounts_are_separate_and_admins_are_managed_independently(workflow):
    _, client = workflow
    assert client.post("/api/auth/admin/login", json={
        "email": "first@example.com", "password": "admin-secure-password",
    }).status_code == 200
    assert client.get("/api/admin/users").json() == [
        {"id": client.get("/api/admin/users").json()[0]["id"], "email": "second@example.com", "role": "user", "balance": 0, "active": True, "package_name": None},
        {"id": client.get("/api/admin/users").json()[1]["id"], "email": "first@example.com", "role": "user", "balance": 20, "active": True, "package_name": None},
    ]
    created = client.post("/api/admin/admins", json={
        "email": "second@example.com", "password": "a-different-password",
    })
    assert created.status_code == 201
    assert "password" not in created.json() and "password_hash" not in created.json()
    assert len(client.get("/api/admin/users").json()) == 2
    assert len(client.get("/api/admin/admins").json()) == 3
    assert client.post("/api/auth/user/login", json={
        "email": "second@example.com", "password": "a-different-password",
    }).status_code == 401
    assert client.post("/api/auth/admin/login", json={
        "email": "second@example.com", "password": "a-secure-password",
    }).status_code == 401
    stopped = client.patch(f"/api/admin/admins/{created.json()['id']}", json={"active": False})
    assert stopped.status_code == 200 and stopped.json()["active"] is False
    assert client.post("/api/auth/admin/login", json={
        "email": "second@example.com", "password": "a-different-password",
    }).status_code == 401
    assert client.patch(f"/api/admin/admins/{client.get('/api/auth/admin/me').json()['id']}", json={
        "active": False,
    }).status_code == 409
    assert client.get("/api/admin/admins").status_code == 200


def test_admin_can_edit_user_info(workflow):
    _, client = workflow
    assert client.post("/api/auth/user/login", json={
        "email": "second@example.com", "password": "a-secure-password",
    }).status_code == 200
    assert client.get("/api/auth/user/me").status_code == 200
    assert client.post("/api/auth/admin/login", json={
        "email": "first@example.com", "password": "admin-secure-password",
    }).status_code == 200
    users = client.get("/api/admin/users").json()
    target = next(item for item in users if item["email"] == "second@example.com")

    # Reject duplicate email, invalid email, short password, missing user
    assert client.patch(f"/api/admin/users/{target['id']}", json={"email": "first@example.com"}).status_code == 409
    assert client.patch(f"/api/admin/users/{target['id']}", json={"email": "not-an-email"}).status_code == 422
    assert client.patch(f"/api/admin/users/{target['id']}", json={"password": "short"}).status_code == 422
    assert client.patch(f"/api/admin/users/{'0' * 32}", json={"active": False}).status_code == 404

    # Update email and reset password; existing user session must be invalidated
    updated = client.patch(f"/api/admin/users/{target['id']}", json={
        "email": "  Renamed@Example.Test ",
        "password": "new-secure-password",
    })
    assert updated.status_code == 200
    body = updated.json()
    assert body["email"] == "renamed@example.test" and body["active"] is True
    assert "password" not in body and "password_hash" not in body
    assert client.get("/api/auth/user/me").status_code == 401
    assert client.post("/api/auth/user/login", json={
        "email": "renamed@example.test", "password": "a-secure-password",
    }).status_code == 401
    assert client.post("/api/auth/user/login", json={
        "email": "renamed@example.test", "password": "new-secure-password",
    }).status_code == 200

    # Deactivate user; active session invalidated and login rejected
    disabled = client.patch(f"/api/admin/users/{target['id']}", json={"active": False})
    assert disabled.status_code == 200 and disabled.json()["active"] is False
    assert client.get("/api/auth/user/me").status_code == 401
    assert client.post("/api/auth/user/login", json={
        "email": "renamed@example.test", "password": "new-secure-password",
    }).status_code == 401

    # Re-enable user; login works again
    enabled = client.patch(f"/api/admin/users/{target['id']}", json={"active": True})
    assert enabled.status_code == 200 and enabled.json()["active"] is True
    assert client.post("/api/auth/user/login", json={
        "email": "renamed@example.test", "password": "new-secure-password",
    }).status_code == 200


def test_numbered_followup_uses_the_saved_direction_after_refresh(workflow, monkeypatch):
    app, client = workflow
    model = Model()
    model.url = model.key = model.name = "fixture"
    written_angles = []

    async def request(_instructions, payload, _images, *, output=Decision):
        if output is Decision:
            assert payload["text"].endswith("先给我三个方向。")
            return Decision(action="ideas")
        if output is IdeasOutput:
            return IdeasOutput(action="ideas", angles=["容量：500 毫升", "清洗：杯盖可拆卸", "价格：59 元"])
        if output is DraftOutput:
            written_angles.append(payload["angle"])
            assert any("杯盖可拆卸" in fact for fact in payload["facts_from_user"])
            assert all("你是什么模型" not in fact for fact in payload["facts_from_user"])
            return DraftOutput(action="draft", title="下班后怎么洗杯子？", body="杯盖可拆卸。")
        assert output is DraftAudit
        return DraftAudit(action="audit", unsupported_claims=[])

    monkeypatch.setattr(model, "request", request)
    app.state.worker.model = model
    cid = client.post("/api/conversations").json()["id"]
    idea_run = submit(client, cid, 1, "产品是通勤水杯，500 毫升，杯盖可拆卸，售价 59 元。先给我三个方向。")
    run(app, idea_run["id"])
    restored = client.get(f"/api/conversations/{cid}").json()
    assert restored["artifacts"] == []
    assert restored["messages"][-1]["content"].splitlines()[1] == "2. 清洗：杯盖可拆卸"
    invalid = submit(client, cid, 2, "按第六个写")
    run(app, invalid["id"])
    clarification = client.get(f"/api/conversations/{cid}").json()
    assert clarification["messages"][-1]["content"] == "刚才列了 3 个方向。你想选哪一个？"
    assert clarification["artifacts"] == [] and client.get("/api/points").json()["balance"] == 18
    assert submit(client, cid, "model", "你是什么模型？")["status"] == "succeeded"
    draft_run = submit(client, cid, 3, "请按第二个方向写一篇小红书笔记。")
    run(app, draft_run["id"])
    snapshot = client.get(f"/api/conversations/{cid}").json()
    assert snapshot["execution"]["status"] == "succeeded"
    assert written_angles == ["清洗：杯盖可拆卸"]
    assert snapshot["artifacts"][0]["data"]["body"] == "杯盖可拆卸。"


def test_research_and_selected_cover_revision(workflow):
    app, client = workflow
    cid = client.post("/api/conversations").json()["id"]
    research = submit(client, cid, 1, "查参考")
    run(app, research["id"])
    snapshot = client.get(f"/api/conversations/{cid}").json()
    assert snapshot["artifacts"][0]["data"]["sources"][0]["title"] == "样本笔记"
    image_run = submit(client, cid, 2, "写封面")
    run(app, image_run["id"])
    cover = client.get(f"/api/conversations/{cid}").json()["artifacts"][-1]
    photos = cover["data"]["images"]
    assert len(photos) == 3
    target = {"artifact_id": cover["id"], "version": 1, "field": "image", "item_id": photos[1]["id"]}
    change = submit(client, cid, 3, "换背景", target=target)
    run(app, change["id"])
    updated = client.get(f"/api/conversations/{cid}").json()["artifacts"][-1]["data"]["images"]
    assert updated[0] == photos[0] and updated[2] == photos[2] and updated[1]["id"] != photos[1]["id"]
    assert client.get(f"/api/assets/{updated[1]['id']}?download=true").content == png("white")[0]
    assert client.get(f"/api/assets/{photos[1]['id']}").content == png("blue")[0]


def test_reply_links_only_to_artifact_snapshots_from_its_execution(workflow):
    app, client = workflow
    cid = client.post("/api/conversations").json()["id"]
    first = submit(client, cid, 1, "写封面")
    run(app, first["id"])
    edit = submit(client, cid, 2, "用第二张封面，只换背景")
    run(app, edit["id"])
    old = submit(client, cid, 3, "写封面")
    run(app, old["id"])
    with app.state.sessions.begin() as db:
        db.execute(delete(ExecutionEvent).where(ExecutionEvent.execution_id == old["id"], ExecutionEvent.kind == "artifact"))
    snapshot = client.get(f"/api/conversations/{cid}").json()
    initial, revised, unlinked = [item["artifacts"] for item in snapshot["messages"] if item["role"] == "assistant"]
    assert len(initial) == len(revised) == 1 and unlinked == []
    assert initial[0]["id"] == revised[0]["id"]
    assert (initial[0]["version"], revised[0]["version"]) == (1, 2)
    assert initial[0]["data"]["images"][1] != revised[0]["data"]["images"][1]
    assert len(snapshot["artifacts"]) == 2 and snapshot["artifacts"][0] == revised[0]
    assert all(not item["artifacts"] for item in snapshot["messages"] if item["role"] == "user")


def test_cover_edit_by_chat_keeps_its_target_on_retry(workflow):
    app, client = workflow
    worker = app.state.worker
    cid = client.post("/api/conversations").json()["id"]
    run(app, submit(client, cid, 1, "写封面")["id"])
    original = client.get(f"/api/conversations/{cid}").json()["artifacts"][0]
    photos = original["data"]["images"]
    calls = []

    async def image_provider(prompt, reference):
        assert "保持主体、构图和文字不变" in prompt
        assert reference == png("blue")
        calls.append(reference)
        if len(calls) == 1:
            raise ProviderError("图片服务暂不可用")
        return await sample_images(prompt, reference)

    worker.images = image_provider
    text = "用第二张封面，只换背景"
    first = submit(client, cid, 2, text)
    run(app, first["id"])
    assert submit(client, cid, 2, text)["id"] == first["id"]
    assert client.get("/api/points").json()["balance"] == 18
    assert client.get(f"/api/conversations/{cid}").json()["execution"]["status"] == "failed"

    worker.images = sample_images
    run(app, submit(client, cid, 3, "写封面")["id"])
    worker.images = image_provider
    retry = client.post(f"/api/executions/{first['id']}/retry", json={"request_id": "cover-retry-1"})
    assert retry.status_code == 202, retry.text
    run(app, retry.json()["id"])
    snapshot = client.get(f"/api/conversations/{cid}").json()
    assert snapshot["messages"][-1]["input"]["target"] is None
    revised, other = snapshot["artifacts"]
    assert revised["id"] == original["id"] and revised["version"] == 2
    images = revised["data"]["images"]
    assert images[0] == photos[0] and images[2] == photos[2] and images[1] != photos[1]
    assert other["version"] == 1 and len(calls) == 2
    assert client.get("/api/points").json()["balance"] == 14


@pytest.mark.parametrize(("text", "groups", "selected", "message"), [
    ("只换背景", 0, False, "还没有封面"),
    ("只换背景", 1, False, "第几张"),
    ("改第 4 张封面的背景", 1, False, "第几张"),
    ("第二张别用，换背景", 1, False, "要改哪一张"),
    ("给第一张和第二张换背景", 1, False, "要改哪一张"),
    ("给第二张换背景", 1, True, "你选中的是第 1 张"),
    ("给第２张换背景", 2, False, "有多组封面"),
])
def test_unclear_cover_edit_does_not_call_provider_or_charge(workflow, text, groups, selected, message):
    app, client = workflow
    cid = client.post("/api/conversations").json()["id"]
    for index in range(groups):
        run(app, submit(client, cid, index + 1, "写封面")["id"])
    covers = client.get(f"/api/conversations/{cid}").json()["artifacts"]

    async def unexpected_call(*_):
        pytest.fail("Ambiguous edits must not call the image provider")

    app.state.worker.images = unexpected_call
    kwargs = {}
    if selected:
        kwargs["target"] = {
            "artifact_id": covers[0]["id"], "version": 1, "field": "image",
            "item_id": covers[0]["data"]["images"][0]["id"],
        }
    run(app, submit(client, cid, 3, text, **kwargs)["id"])
    snapshot = client.get(f"/api/conversations/{cid}").json()
    assert snapshot["execution"]["status"] == "succeeded"
    assert message in snapshot["messages"][-1]["content"]
    assert snapshot["artifacts"] == covers
    assert client.get("/api/points").json()["balance"] == 20 - 2 * groups


def test_rollback_retry_and_scope(workflow):
    app, client = workflow
    cid = client.post("/api/conversations").json()["id"]
    first = submit(client, cid, 1, "失败")
    run(app, first["id"])
    assert client.get("/api/points").json()["balance"] == 20
    body = {"request_id": "retry-test-1"}
    path = f"/api/executions/{first['id']}/retry"
    child = client.post(path, json=body).json()
    assert client.post(path, json=body).json()["id"] == child["id"]
    run(app, child["id"])
    assert len(client.get(f"/api/conversations/{cid}").json()["messages"]) == 1
    assert client.post("/api/conversations", headers={"origin": "https://invalid.example"}).status_code == 403
    login(client, "second")
    new_cid = client.post("/api/conversations").json()["id"]
    assert (
        client.post(
            f"/api/conversations/{new_cid}/executions", json={"request_id": "no-points", "text": "你好"}
        ).status_code
        == 402
    )
    with app.state.sessions() as db:
        assert all(user.reserved == 0 for user in db.scalars(select(User)))


def test_orphaned_execution_is_interrupted_and_retry_cannot_double_charge(workflow, monkeypatch):
    app, client = workflow
    cid = client.post("/api/conversations").json()["id"]
    first = submit(client, cid, 1, "想三个方向")
    assert app.state.worker.claim() == first["id"]
    monkeypatch.setattr("zomeli.worker.now", lambda: now() + timedelta(seconds=60))
    assert app.state.worker.claim() is None
    snapshot = client.get(f"/api/conversations/{cid}").json()
    assert snapshot["execution"]["status"] == "interrupted"
    assert client.get("/api/points").json()["balance"] == 20

    child = client.post(f"/api/executions/{first['id']}/retry", json={"request_id": "retry-orphan"}).json()
    run(app, child["id"])
    asyncio.run(app.state.worker.process(first["id"]))
    assert client.get(f"/api/conversations/{cid}").json()["execution"]["id"] == child["id"]
    points = client.get("/api/points").json()
    assert points["balance"] == 18
    assert [entry["execution_id"] for entry in points["entries"] if entry["amount"] < 0] == [child["id"]]


def test_selected_research_angle_uses_only_its_evidence_and_keeps_original_material(workflow):
    app, client = workflow
    cid = client.post("/api/conversations").json()["id"]
    attachment = client.post(
        f"/api/conversations/{cid}/attachments", files={"file": ("brief.txt", "杯盖可拆卸".encode())}
    ).json()
    research_run = submit(client, cid, 1, "查参考", attachment_ids=[attachment["id"]])
    run(app, research_run["id"])
    research = client.get(f"/api/conversations/{cid}").json()["artifacts"][0]
    assert research["data"]["angle_source_ids"] == [["x"], ["y"], []]
    assert research["data"]["sample_quotes"] == [{"source_id": "x", "quote": "通勤包里随手带上"}]
    assert research["data"]["angle_evidence"] == [
        research["data"]["sample_quotes"], [{"source_id": "y", "quote": "拆下杯盖清洗"}], [],
    ]
    target = {"artifact_id": research["id"], "version": 1, "field": "angle", "item_id": "1"}
    invalid = client.post(
        f"/api/conversations/{cid}/executions",
        json={
            "request_id": "invalid-angle",
            "text": "按这个写",
            "target": {**target, "item_id": "9"},
        },
    )
    assert invalid.status_code == 422
    draft = submit(client, cid, 2, "按这个角度写一篇笔记", target=target)
    run(app, draft["id"])
    results = client.get(f"/api/conversations/{cid}").json()["artifacts"]
    assert [item["data"]["title"] for item in results] == ["通勤水杯 · 研究", "拆杯盖的日常"]
    draft_artifact = results[-1]
    basis = draft_artifact["data"]["research_basis"]
    assert basis["artifact_id"] == research["id"] and basis["version"] == 1
    assert basis["angle"] == "拆洗演示"
    assert [source["id"] for source in basis["sources"]] == ["y"]
    assert basis["evidence"] == research["data"]["angle_evidence"][1]
    edited = client.patch(
        f"/api/artifacts/{draft_artifact['id']}", json={"title": "拆洗笔记", "body": "手工调整。", "version": 1}
    )
    assert edited.status_code == 200
    assert edited.json()["data"]["research_basis"] == basis


def test_long_conversation_keeps_sent_original_materials_and_new_corrections(workflow):
    app, client = workflow
    with app.state.sessions.begin() as db:
        db.scalar(select(User).where(User.email == "first@example.com")).balance = 100
    cid = client.post("/api/conversations").json()["id"]
    path = f"/api/conversations/{cid}/attachments"
    original = client.post(path, files={"file": ("原始规格.txt", "杯盖可完全拆下清洗。".encode())}).json()
    correction = client.post(path, files={"file": ("补充规格.txt", "有白色和灰色两个版本。".encode())}).json()
    pending = client.post(path, files={"file": ("未发送.txt", "这是另一款产品。".encode())}).json()
    first = "产品是通勤水杯，容量 500 毫升，定价 59 元。"
    run(app, submit(client, cid, 1, first, attachment_ids=[original["id"]])["id"])
    for sequence in range(2, 22):
        run(app, submit(client, cid, sequence, f"第 {sequence} 次讨论语气")["id"])
    latest = "价格更正为 69 元，其他参数不变。"
    run(app, submit(client, cid, 22, latest, attachment_ids=[correction["id"]])["id"])
    for sequence in range(23, 37):
        run(app, submit(client, cid, sequence, f"第 {sequence} 次讨论结构")["id"])

    async def write_from_materials(context):
        assert not any(item["content"] in (first, latest) for item in context["history"])
        assert len(context["history"]) == 24
        assert context["facts_from_user"][0] == first
        assert context["facts_from_user"][6] == latest
        assert len(context["facts_from_user"]) == 19
        assert all("三个方向分别" not in text for text in context["facts_from_user"])
        assert [item["name"] for item in context["materials"]] == [original["name"], correction["name"]]
        assert all(item["name"] != pending["name"] for item in context["materials"])
        return Decision(action="draft", title="通勤水杯", body="500 毫升，杯盖可完全拆下清洗，69 元。")

    app.state.worker.model = write_from_materials
    run(app, submit(client, cid, 37, "换个方向，按之前的产品资料重新写")["id"])
    result = client.get(f"/api/conversations/{cid}").json()
    assert result["execution"]["status"] == "succeeded"
    assert result["artifacts"][0]["data"]["body"] == "500 毫升，杯盖可完全拆下清洗，69 元。"


@pytest.mark.parametrize("configured", [False, True])
def test_research_can_fall_back_and_draft_from_materials(workflow, configured):
    app, client = workflow
    worker = app.state.worker
    base_model = worker.model

    async def unavailable(query):
        raise ProviderError("数据源错误")

    async def model(context, *, research=False):
        if not research and context["text"] == "按这个写":
            assert context["selected_angle"]["angle"] == "公布已知定价"
            assert context["selected_angle"]["sources"] == context["selected_angle"]["evidence"] == []
            assert any("可拆卸" in item["text"] for item in context["materials"])
            return Decision(action="draft", title="介绍新品", body="杯盖可拆卸。")
        return await base_model(context, research=research)

    worker.research = unavailable if configured else None
    worker.model = model
    cid = client.post("/api/conversations").json()["id"]
    attachment = client.post(
        f"/api/conversations/{cid}/attachments", files={"file": ("brief.txt", "杯盖可拆卸".encode())}
    ).json()
    kickoff = submit(client, cid, 1, "想三个方向", attachment_ids=[attachment["id"]])
    run(app, kickoff["id"])
    research = submit(client, cid, 2, "查参考")
    run(app, research["id"])
    snapshot = client.get(f"/api/conversations/{cid}").json()
    result = snapshot["artifacts"][0]["data"]
    assert result["sources"] == result["sample_quotes"] == []
    assert result["angle_source_ids"] == result["angle_evidence"] == [[], [], []]
    assert "没有取得可核对的外部参考样本" in snapshot["messages"][-1]["content"]
    draft = submit(client, cid, 3, "按这个写", target={
        "artifact_id": snapshot["artifacts"][0]["id"], "version": 1, "field": "angle", "item_id": "2",
    })
    run(app, draft["id"])
    artifact = client.get(f"/api/conversations/{cid}").json()["artifacts"][-1]
    assert artifact["kind"] == "draft"
    assert artifact["data"]["research_basis"]["sources"] == []


def test_research_keeps_fetched_sources_when_the_model_cannot_summarize(workflow):
    app, client = workflow
    worker = app.state.worker
    base_model = worker.model

    async def model(context, *, research=False):
        if research:
            raise ProviderError("模型暂时不可用")
        return await base_model(context)

    worker.model = model
    cid = client.post("/api/conversations").json()["id"]
    run(app, submit(client, cid, 1, "查参考")["id"])
    snapshot = client.get(f"/api/conversations/{cid}").json()
    assert snapshot["execution"]["status"] == "succeeded"
    result = snapshot["artifacts"][0]["data"]
    assert [item["id"] for item in result["sources"]] == ["x", "y"]
    assert result["angles"] and result["angle_source_ids"] == [[]] and result["sample_quotes"] == []
    assert "角度整理未完成" in result["limitation"]
    assert "暂时无法整理角度" in snapshot["messages"][-1]["content"]
    assert client.get("/api/points").json()["balance"] == 20


def test_healthy_execution_renews_its_lease_without_duplicate_charge(workflow, monkeypatch):
    app, client = workflow
    cid = client.post("/api/conversations").json()["id"]
    execution = submit(client, cid, 1, "想三个方向")
    worker = app.state.worker
    clock = now()
    monkeypatch.setattr("zomeli.worker.now", lambda: clock)
    monkeypatch.setattr("zomeli.worker.HEARTBEAT_SECONDS", 0.01)
    assert worker.claim() == execution["id"]

    async def run_slow_model():
        nonlocal clock
        entered, release, renewed = asyncio.Event(), asyncio.Event(), asyncio.Event()
        model, renew = worker.model, worker.renew

        async def slow_model(context):
            entered.set()
            await release.wait()
            return await model(context)

        def observe_renewal(db, key):
            result = renew(db, key)
            if result:
                renewed.set()
            return result

        monkeypatch.setattr(worker, "model", slow_model)
        monkeypatch.setattr(worker, "renew", observe_renewal)
        task = asyncio.create_task(worker.process(execution["id"]))
        heartbeat = asyncio.create_task(worker.keep_alive(execution["id"], task))
        try:
            await asyncio.wait_for(entered.wait(), 1)
            clock += timedelta(seconds=30)
            await asyncio.wait_for(renewed.wait(), 1)
            clock += timedelta(seconds=30)
            assert worker.claim() is None
            release.set()
            await asyncio.wait_for(task, 1)
        finally:
            heartbeat.cancel()
            task.cancel()
            await asyncio.gather(heartbeat, task, return_exceptions=True)

    asyncio.run(run_slow_model())
    assert client.get(f"/api/conversations/{cid}").json()["execution"]["status"] == "succeeded"
    entries = client.get("/api/points").json()["entries"]
    assert [entry["execution_id"] for entry in entries if entry["amount"] < 0] == [execution["id"]]


def test_unselected_title_edit_only_runs_when_the_draft_is_unambiguous(workflow, monkeypatch):
    app, client = workflow

    async def model(context):
        if context["text"] == "只把标题缩短":
            return Decision(action="edit", edit_field="title", title="短标题", body="不应覆盖正文")
        return Decision(action="draft", title=context["text"], body="原正文")

    monkeypatch.setattr(app.state.worker, "model", model)
    cid = client.post("/api/conversations").json()["id"]
    for sequence, text in enumerate(["第一份草稿", "只把标题缩短", "第二份草稿", "只把标题缩短"], start=1):
        execution = submit(client, cid, sequence, text)
        run(app, execution["id"])
    snapshot = client.get(f"/api/conversations/{cid}").json()
    first, second = snapshot["artifacts"]
    assert first["version"] == 2 and first["data"] == {"title": "短标题", "body": "原正文"}
    assert second["version"] == 1 and second["data"] == {"title": "第二份草稿", "body": "原正文"}
    assert snapshot["messages"][-1]["content"].startswith("你想改哪篇的哪一部分")


def test_unusable_research_result_with_sources_does_not_charge(workflow):
    app, client = workflow
    cid = client.post("/api/conversations").json()["id"]

    async def incomplete_model(context, *, research=False):
        if research:
            return ResearchSynthesis(action="reply", angles=[" "])
        return Decision(action="research", query="通勤水杯")

    app.state.worker.model = incomplete_model
    execution = submit(client, cid, 1, "查参考")
    run(app, execution["id"])
    snapshot = client.get(f"/api/conversations/{cid}").json()
    assert snapshot["execution"]["status"] == "failed"
    assert snapshot["execution"]["error"] == "模型没有整理出可用角度，请重试"
    assert snapshot["artifacts"] == []
    assert client.get("/api/points").json()["balance"] == 20


@pytest.mark.parametrize("text", ["短一点", "把标题缩短一些，正文一字不动。"])
def test_shortening_that_only_adds_spaces_preserves_title_and_points(workflow, monkeypatch, text):
    app, client = workflow

    async def model(context):
        if context["target"]:
            return Decision(action="edit", title="500ml 通勤杯", body="不应覆盖正文")
        return Decision(action="draft", title="500ml通勤杯", body="原正文")

    monkeypatch.setattr(app.state.worker, "model", model)
    cid = client.post("/api/conversations").json()["id"]
    initial = submit(client, cid, 1, "写完整笔记")
    run(app, initial["id"])
    draft = client.get(f"/api/conversations/{cid}").json()["artifacts"][0]
    shortening = submit(
        client, cid, 2, text,
        target={"artifact_id": draft["id"], "version": 1, "field": "title"},
    )
    run(app, shortening["id"])
    snapshot = client.get(f"/api/conversations/{cid}").json()
    assert snapshot["execution"]["status"] == "succeeded"
    assert snapshot["artifacts"] == [draft]
    assert snapshot["messages"][-1]["content"].startswith("这次没有缩短标题")
    assert client.get("/api/points").json()["balance"] == 18


def test_packages_are_admin_managed_and_keep_the_terms_promised_at_activation(workflow):
    _, client = workflow
    user_id = client.get("/api/auth/user/me").json()["id"]
    plans_url = "/api/admin/package-plans"
    user_url = f"/api/admin/users/{user_id}"
    original = {"name": "创作月包", "description": "选题、写稿和封面共用", "points": 15, "duration_days": 30}
    assert client.post(plans_url, json=original).status_code == 401
    assert client.get(f"{user_url}/quota").status_code == 401
    login(client, "admin", "admin")
    assert client.post(plans_url, json={**original, "points": 2.5}).status_code == 422
    reply = client.post(plans_url, json=original)
    assert reply.status_code == 201, reply.text
    plan = reply.json()
    assert client.get("/api/packages").json()["plans"] == [
        {k: v for k, v in plan.items() if k not in {"name_en", "description_en"}}
    ]
    activation = {"operation_id": "a" * 32, "plan_id": plan["id"], "note": "试用开通"}
    assert client.post(f"{user_url}/packages", json=activation).status_code == 204
    assert client.post(f"{user_url}/packages", json=activation).status_code == 204
    assert client.post(f"{user_url}/packages", json={**activation, "operation_id": "b" * 32}).status_code == 409
    assert client.put(f"{plans_url}/{plan['id']}", json={**original, "name": "新版本", "points": 25,
                                                        "duration_days": 60, "active": False}).status_code == 200
    snapshot = client.get("/api/packages").json()
    assert snapshot["plans"] == []
    assert snapshot["current"]["plan_name"] == original["name"]
    assert snapshot["current"]["available"] == 15
    assert snapshot["permanent_points"] == 20
    assert client.get("/api/points").json()["balance"] == 35
    assert client.get("/api/auth/user/me").json()["balance"] == 35
    assert client.get("/api/admin/users?q=first").json()[0]["package_name"] == original["name"]
    assert client.get(f"{user_url}/quota").json()["grants"] == [snapshot["current"]]
    ledger = [entry for entry in client.get("/api/admin/ledger?q=first").json() if entry["reason"] == "package_grant"]
    assert len(ledger) == 1
    assert (ledger[0]["amount"], ledger[0]["admin_email"], ledger[0]["note"]) == (15, "admin@example.com", "试用开通")
    client.cookies.clear()
    login(client, "admin", "admin")
    assert client.get("/api/packages").status_code == 401
    login(client, "second")
    assert client.get("/api/packages").json()["current"] is None
    second_id = client.get("/api/auth/user/me").json()["id"]
    assert client.post(f"/api/admin/users/{second_id}/packages", json={**activation, "operation_id": "d" * 32}).status_code == 404


def test_quota_reservations_prioritize_package_and_do_not_leak_across_expiry(workflow):
    app, client = workflow
    user_id = client.get("/api/auth/user/me").json()["id"]
    login(client, "admin", "admin")
    user_url = f"/api/admin/users/{user_id}"
    plan = client.post("/api/admin/package-plans", json={"name": "试用包", "points": 3, "duration_days": 1}).json()
    activation = {"operation_id": "a" * 32, "plan_id": plan["id"], "note": "试用"}
    assert client.post(f"{user_url}/packages", json=activation).status_code == 204
    adjustment = {"operation_id": "c" * 32, "amount": -19, "note": "校正历史余额"}
    assert client.post(f"{user_url}/quota", json=adjustment).status_code == 204
    assert client.post(f"{user_url}/quota", json=adjustment).status_code == 204
    assert client.post(f"{user_url}/quota", json={**adjustment, "amount": 2}).status_code == 409
    assert client.get("/api/packages").json()["permanent_points"] == 1
    cid = client.post("/api/conversations").json()["id"]
    run(app, submit(client, cid, "package-first", "给我几个方向")["id"])
    remaining = client.get("/api/packages").json()
    assert (remaining["current"]["available"], remaining["permanent_points"]) == (1, 1)
    failed = submit(client, cid, "package-fail", "失败")
    assert client.get("/api/points").json()["balance"] == 0
    remove = {**adjustment, "operation_id": "e" * 32, "amount": -1}
    assert client.post(f"{user_url}/quota", json=remove).status_code == 409
    run(app, failed["id"])
    assert client.get("/api/points").json()["balance"] == 2
    pending = submit(client, cid, "package-ends", "再给我几个方向")
    with app.state.sessions.begin() as db:
        db.get(PackageGrant, activation["operation_id"]).expires_at = now() - timedelta(seconds=1)
    assert client.get("/api/packages").json()["current"] is None
    assert client.post(f"{user_url}/packages", json={**activation, "operation_id": "f" * 32}).status_code == 204
    run(app, pending["id"])
    assert client.get("/api/points").json()["balance"] == 3
    with app.state.sessions() as db:
        expired = db.get(PackageGrant, activation["operation_id"])
        assert (expired.remaining, expired.reserved) == (0, 0)
    with app.state.sessions.begin() as db:
        db.get(PackageGrant, "f" * 32).expires_at = now() - timedelta(seconds=1)
    assert client.get("/api/points").json()["balance"] == 0
    assert client.post(f"/api/conversations/{cid}/executions", json={
        "request_id": "request-expired", "text": "再给我几个方向",
    }).status_code == 402


def test_regenerate_only_selected_message_and_quote_immutable_answer(workflow):
    app, client = workflow
    cid = client.post('/api/conversations').json()['id']
    seen = []

    async def model(context):
        seen.append(context)
        return Decision(action='reply', message=f'回答 {len(seen)}')

    app.state.worker.model = model
    first = submit(client, cid, 'first', '第一问')['id']
    run(app, first)
    later = submit(client, cid, 'later', '第二问')['id']
    run(app, later)
    path = f'/api/conversations/{cid}'
    before = client.get(path).json()['messages']
    retry_path = f'/api/executions/{first}/regenerate'
    body = {'request_id': 'regen-first'}
    new = client.post(retry_path, json=body).json()['id']
    run(app, new)
    assert seen[-1]['text'] == '第一问' and not seen[-1]['history'] and not seen[-1]['facts_from_user']
    assert client.post(retry_path, json=body).json()['id'] == new
    assert client.post(retry_path, json={'request_id': 'regen-stale'}).status_code == 409
    after = client.get(path).json()['messages']
    assert [m['id'] for m in before] == [m['id'] for m in after]
    assert after[1]['content'] == '回答 3' and after[1]['execution_id'] == new and after[2:] == before[2:]
    file = client.post(f'{path}/attachments', files={'file': ('笔记.txt', b'notes', 'text/plain')}).json()
    quoted = submit(client, cid, 'quote', '解释一下', quote_execution_id=first, attachment_ids=[file['id']])['id']
    run(app, quoted)
    assert seen[-1]['quoted_answer']['text'] == '回答 1'
    assert client.get(path).json()['messages'][-2]['quote_preview'] == '回答 1'
    assert client.get(path).json()['messages'][-1]['input'] == {
        'text': '解释一下', 'attachments': [file], 'target': None, 'quote': {'execution': first, 'preview': '回答 1'},
    }
    assert after[1]['input']['text'] == '第一问' and after[3]['input']['text'] == '第二问'
    other = client.post('/api/conversations').json()['id']
    assert client.post(f'/api/conversations/{other}/executions', json={
        'request_id': 'cross-quote', 'text': '参考一下', 'quote_execution_id': new,
    }).status_code == 404
    async def fail(context):
        raise ProviderError('服务不可用')
    app.state.worker.model = fail
    balance = client.get('/api/points').json()['balance']
    child = client.post(f'/api/executions/{new}/regenerate', json={'request_id': 'regen-failed'}).json()['id']
    run(app, child)
    assert client.get(path).json()['messages'][1] == after[1]
    assert client.get('/api/points').json()['balance'] == balance
    app.state.worker.model = model
    retried = client.post(f'/api/executions/{child}/retry', json={'request_id': 'regen-retry'}).json()['id']
    run(app, retried)
    assert client.get(path).json()['messages'][1]['execution_id'] == retried


def test_quote_uses_draft_snapshot_and_free_regeneration_stays_free(workflow):
    app, client = workflow
    cid = client.post('/api/conversations').json()['id']
    free = submit(client, cid, 'free', '你是谁')['id']
    again = client.post(f'/api/executions/{free}/regenerate', json={'request_id': 'regen-free'}).json()
    assert again['price'] == 0 and again['status'] == 'succeeded'
    async def model(context):
        if context['text'] == '写一篇':
            return Decision(action='draft', title='初稿', body='旧正文')
        assert context['quoted_answer']['artifact']['body'] == '旧正文'
        return Decision(action='reply', message='已引用初稿')
    app.state.worker.model = model
    draft = submit(client, cid, 'draft', '写一篇')['id']
    run(app, draft)
    artifact = client.get(f'/api/conversations/{cid}').json()['artifacts'][0]
    assert client.patch(f"/api/artifacts/{artifact['id']}", json={'title':'改稿','body':'新正文','version':1}).status_code == 200
    run(app, submit(client, cid, 'quoted', '接着写', quote_execution_id=draft)['id'])
    assert client.get(f'/api/conversations/{cid}').json()['messages'][-1]['content'] == '已引用初稿'


def test_regenerating_a_targeted_edit_preserves_later_manual_versions(workflow):
    app, client = workflow
    cid = client.post('/api/conversations').json()['id']

    async def model(context):
        if not context['target']:
            return Decision(action='draft', title='最初的标题', body='最初的正文')
        assert context['artifacts'][0]['title'] == '最初的标题'
        return Decision(action='edit', title='新标题')

    app.state.worker.model = model
    run(app, submit(client, cid, 'create', '写稿')['id'])
    path = f'/api/conversations/{cid}'
    artifact_id = client.get(path).json()['artifacts'][0]['id']
    edit = submit(client, cid, 'edit', '换个标题', target={'artifact_id': artifact_id, 'version': 1, 'field': 'title'})['id']
    run(app, edit)
    assert client.patch(f'/api/artifacts/{artifact_id}', json={'title': '手动标题', 'body': '手动正文', 'version': 2}).status_code == 200
    new = client.post(f'/api/executions/{edit}/regenerate', json={'request_id': 'replay-edit'}).json()['id']
    run(app, new)
    snapshot = client.get(path).json()
    assert snapshot['execution']['status'] == 'succeeded'
    assert snapshot['messages'][-1]['input']['target']['version'] == 1
    original, replacement = snapshot['artifacts']
    assert original['version'] == 3 and original['data']['title'] == '手动标题'
    assert replacement['data'] == {'title': '新标题', 'body': '最初的正文'}
    assert snapshot['messages'][-1]['artifacts'][0]['id'] == replacement['id']
    before = snapshot['messages']
    resend_path = f'/api/executions/{new}/regenerate?append=true'
    body = {'request_id': 'append-edit'}
    resent = client.post(resend_path, json=body).json()['id']
    run(app, resent)
    assert client.post(resend_path, json=body).json()['id'] == resent
    messages = client.get(path).json()['messages']
    assert messages[:-2] == before
    assert messages[-2]['content'] == '换个标题' and messages[-1]['execution_id'] == resent
    assert messages[-1]['input']['target']['version'] == 1



def test_stop_is_owner_only_idempotent_and_releases_queue(workflow):
    app, client = workflow
    cid = client.post('/api/conversations').json()['id']
    queued = submit(client, cid, 'cancel', '排队任务')['id']
    url = f'/api/executions/{queued}/stop'
    login(client, 'second')
    assert client.post(url).status_code == 404
    login(client, 'first')
    for _ in range(2):
        assert client.post(url).json()['status'] == 'cancelled'
    assert app.state.worker.claim() is None
    assert client.get('/api/points').json()['balance'] == 20
    assert client.get(f'/api/executions/{queued}/events').text.count('"status": "cancelled"') == 1
    following = submit(client, cid, 'following', '下一条')['id']
    run(app, following)
    assert client.post(f'/api/executions/{following}/stop').json()['status'] == 'succeeded'
    assert client.get('/api/points').json()['balance'] == 18


def test_retry_stopped_turn_uses_original_input_once(workflow):
    app, client = workflow
    cid = client.post('/api/conversations').json()['id']
    path = f'/api/conversations/{cid}'
    file = client.post(f'{path}/attachments', files={'file': ('brief.txt', b'original brief')}).json()
    original = submit(client, cid, 'original', '接着写', attachment_ids=[file['id']])['id']
    assert client.post(f'/api/executions/{original}/stop').json()['status'] == 'cancelled'
    retry = f'/api/executions/{original}/retry'
    body = {'request_id': 'retry-stopped'}
    response = client.post(retry, json=body)
    assert response.status_code == 202
    key = response.json()['id']
    assert key != original and client.post(retry, json=body).json()['id'] == key
    run(app, key)
    user_message, answer = client.get(path).json()['messages']
    assert user_message['execution_id'] == original and answer['execution_id'] == key
    assert answer['input']['text'] == '接着写' and answer['input']['attachments'][0]['id'] == file['id']
    assert client.get('/api/points').json()['balance'] == 18


def test_stop_cancels_inflight_provider_and_keeps_worker_alive(workflow):
    app, client = workflow
    cid = client.post('/api/conversations').json()['id']
    key = submit(client, cid, 'running', '慢速生成')['id']
    worker = app.state.worker

    async def exercise():
        entered, cancelled = asyncio.Event(), asyncio.Event()

        async def slow(context):
            entered.set()
            try:
                await asyncio.Event().wait()
            finally:
                cancelled.set()

        worker.model = slow
        loop = asyncio.create_task(worker.loop())
        try:
            await asyncio.wait_for(entered.wait(), 2)
            response = await asyncio.to_thread(client.post, f'/api/executions/{key}/stop')
            assert response.json()['status'] == 'cancelled'
            await asyncio.wait_for(cancelled.wait(), 2)
            assert not loop.done()
        finally:
            loop.cancel()
            await asyncio.gather(loop, return_exceptions=True)

    asyncio.run(exercise())
    snapshot = client.get(f'/api/conversations/{cid}').json()
    assert [m['role'] for m in snapshot['messages']] == ['user']
    assert snapshot['execution']['status'] == 'cancelled' and not snapshot['artifacts']
    assert client.get('/api/points').json()['balance'] == 20


def test_pricing_draft_publication_and_audit(workflow):
    _, client = workflow
    path = '/api/admin/pricing'
    assert client.get(path).status_code == 401  # signed in only as end user
    login(client, 'admin', 'admin')
    book = client.get(path).json()['book']
    assert book['settings'] == {'usd_cny': '7.20', 'points_per_cny': '100', 'default_markup': '1.5'}

    text = {
        'modality': 'text',
        'target': 'gpt-test',
        'spec': '标准',
        'unit': 'per_1m_tokens',
        'currency': 'USD',
        'pricing_mode': 'markup',
        'markup': None,
        'min_tokens': 0,
        'max_tokens': None,
        'input_cost': '2',
        'output_cost': '8',
        'unit_cost': '0',
        'fixed_input_points': None,
        'fixed_output_points': None,
        'fixed_points': None,
    }
    image = {
        'modality': 'image',
        'target': 'img-test',
        'spec': '2K · 高清',
        'unit': 'per_unit',
        'currency': 'CNY',
        'pricing_mode': 'fixed',
        'markup': None,
        'min_tokens': 0,
        'max_tokens': None,
        'input_cost': '0',
        'output_cost': '0',
        'unit_cost': '0.15',
        'fixed_input_points': None,
        'fixed_output_points': None,
        'fixed_points': '20',
    }
    video = {
        'modality': 'video',
        'target': 'vid-test',
        'spec': '720p · 含参考图',
        'unit': 'per_second',
        'currency': 'CNY',
        'pricing_mode': 'markup',
        'markup': '2',
        'min_tokens': 0,
        'max_tokens': None,
        'input_cost': '0',
        'output_cost': '0',
        'unit_cost': '0.5',
        'fixed_input_points': None,
        'fixed_output_points': None,
        'fixed_points': None,
    }
    tool = {
        'modality': 'tool',
        'target': 'search_notes',
        'spec': '按次调用',
        'unit': 'per_unit',
        'currency': 'CNY',
        'pricing_mode': 'fixed',
        'markup': None,
        'min_tokens': 0,
        'max_tokens': None,
        'input_cost': '0',
        'output_cost': '0',
        'unit_cost': '0.01',
        'fixed_input_points': None,
        'fixed_output_points': None,
        'fixed_points': '2',
    }
    book['rates'] = [text, image, video, tool]

    def save(revision):
        return client.put(path + '/draft', json={'revision': revision, 'book': book})

    def publish(revision):
        return client.post(path + '/publish', json={'revision': revision, 'note': '首次发布'})

    # Overlapping token range rejected
    book['rates'].append({**text, 'spec': '长上下文', 'min_tokens': 100})
    assert save(0).status_code == 422
    book['rates'].pop()
    # Duplicate (modality, target, spec) rejected
    book['rates'].append(dict(image))
    assert save(0).status_code == 422
    book['rates'].pop()

    draft = save(0).json()
    assert draft['draft'] and draft['version'] == 0
    # text: 2 USD * 7.20 * 1.5 * 100 = 2160; 8 USD * 7.20 * 1.5 * 100 = 8640
    assert draft['quotes'][0]['input_cny'] == '14.4'
    assert draft['quotes'][0]['input_points'] == '2160'
    assert draft['quotes'][0]['output_points'] == '8640'
    # image: fixed 20 points
    assert draft['quotes'][1]['unit_points'] == '20'
    # video: 0.5 CNY * 2 * 100 = 100 points/sec
    assert draft['quotes'][2]['unit_points'] == '100'
    # tool: fixed 2 points
    assert draft['quotes'][3]['unit_points'] == '2'

    assert client.get(path + '/events?published=true').json()['items'] == []
    assert publish(0).status_code == 409
    assert publish(1).json()['version'] == 1
    assert publish(2).status_code == 409

    book['rates'][1]['fixed_points'] = '30'
    assert save(2).json()['draft']
    assert save(2).status_code == 409
    assert client.get(path + '/events/2').json()['book']['rates'][1]['fixed_points'] == '20'
    diff = client.get(path + '/events/3').json()['changes']
    assert len(diff) == 1 and diff[0]['before']['fixed_points'] == '20' and diff[0]['after']['fixed_points'] == '30'

    result = client.post(path + '/discard', json={'revision': 3}).json()
    assert not result['draft'] and result['book']['rates'][1]['fixed_points'] == '20'
    events = client.get(path + '/events').json()['items']
    assert [e['action'] for e in events] == ['discard', 'save', 'publish', 'save']
    assert all(e['actor'] == 'admin@example.com' for e in events)
    assert client.get(path + '/events?published=true').json()['items'] == [events[2]]
