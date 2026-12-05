import shutil
import subprocess

import pytest
from alembic import command
from sqlalchemy import select

from tests.test_workflow import login, run, submit, workflow  # noqa: F401 - shared fixture
from zomeli.db import Artifact, Asset
from zomeli.schema import migration_config
from zomeli.store import new_artifact, write_revision


def test_history_is_scoped_and_traces_generated_images(workflow):  # noqa: F811 - pytest injects fixture
    app, client = workflow
    cid = client.post("/api/conversations").json()["id"]
    uploaded = client.post(f"/api/conversations/{cid}/attachments", files={"file": ("ideas.txt", b"ideas")}).json()
    run(app, submit(client, cid, "cover", "写封面")["id"])
    base = "/api/library/history"
    images = client.get(base, params={"kind": "image", "limit": 2}).json()
    assert len(images["items"]) == 2 and images["next_offset"] == 2
    tail = client.get(base, params={"kind": "image", "offset": 2}).json()
    assert len(tail["items"]) == 1 and tail["next_offset"] is None
    key = tail["items"][0]["id"]
    item = client.get(f"{base}/image/{key}").json()
    assert item["request"] == "写封面" and item["conversation"]["id"] == cid
    assert client.get(item["preview_url"]).headers["content-type"] == "image/png"
    assert client.get(item["poster_url"]).headers["content-type"] == "image/webp"
    assert client.get(f"{base}/image/{uploaded['id']}").status_code == 404
    assert not client.get(base, params={"kind": "image", "after": "2999-01-01T00:00:00Z"}).json()["items"]
    assert not client.get(base, params={"kind": "video"}).json()["items"]
    client.cookies.clear()
    login(client, "second")
    assert not client.get(base, params={"kind": "image"}).json()["items"]
    assert client.get(f"{base}/image/{key}").status_code == 404


def test_history_keeps_one_note_and_can_open_an_old_version(workflow):  # noqa: F811
    app, client = workflow
    cid = client.post("/api/conversations").json()["id"]
    with app.state.sessions.begin() as db:
        note = new_artifact(db, cid, "draft", {"title": "通勤笔记", "body": "初稿"})
        new_artifact(db, cid, "research", {"title": "调研"})
        write_revision(db, db.get(Artifact, note["id"]), 1, {"title": "通勤笔记改版", "body": "二稿"}, "user")
    base = "/api/library/history"
    result = client.get(base, params={"kind": "note", "q": "笔记"}).json()
    assert [(item["name"], item["version"]) for item in result["items"]] == [("通勤笔记改版", 2)]
    detail = client.get(f"{base}/note/{note['id']}", params={"version": 1}).json()
    assert detail["body"] == "初稿" and [item["version"] for item in detail["versions"]] == [2, 1]
    saved = client.post(f"{base}/note/{note['id']}/save", json={"version": 1}).json()
    assert saved["body"] == "初稿"
    assert client.get(f"{base}/note/{note['id']}?version=1").json()["saved"]
    assert not client.get(f"{base}/note/{note['id']}?version=2").json()["saved"]
    assert client.post(f"{base}/note/{note['id']}/save", json={"version": 1}).json()["id"] == saved["id"]
    assert client.post(f"{base}/note/{note['id']}/save", json={"version": 2}).json()["id"] != saved["id"]


def test_materials_are_private_and_chat_snapshots_survive_removal(workflow):  # noqa: F811
    app, client = workflow
    base = "/api/library/materials"
    source = client.post("/api/conversations").json()["id"]
    run(app, submit(client, source, "generated", "写封面")["id"])
    original = client.get("/api/library/history?kind=image").json()["items"][0]
    image = client.post(f"/api/library/history/image/{original['id']}/save", json={}).json()
    note = client.post(f"{base}/upload?kind=note", files={"file": ("产品资料.md", "杯盖可拆卸。".encode())}).json()
    assert note["name"] == "产品资料"
    dest = client.post("/api/conversations").json()["id"]
    url = f"/api/conversations/{dest}/materials"
    refs = [client.post(f"{url}/{item['id']}").json() for item in (note, image)]
    assert client.post(f"{url}/{note['id']}").json() == refs[0]
    run(app, submit(client, dest, "ideas", "先想几个方向")["id"])
    run(app, submit(client, dest, "with-materials", "按第二个写", attachment_ids=[ref["id"] for ref in refs])["id"])
    assert client.delete(f"{base}/{image['id']}").status_code == 204
    assert client.get(f"{base}/{image['id']}/file").status_code == 404
    assert client.get(original["preview_url"]).status_code == 200
    assert client.get(f"/api/assets/{refs[1]['id']}").status_code == 200
    assert client.get(f"/api/conversations/{dest}").json()["artifacts"][0]["kind"] == "draft"
    client.cookies.clear()
    login(client, "second")
    second = client.post("/api/conversations").json()["id"]
    assert client.get(f"{base}/{note['id']}").status_code == 404
    assert client.get(f"{base}?kind=note").json()["items"] == []
    assert client.delete(f"{base}/{note['id']}").status_code == 404
    assert client.post(f"/api/conversations/{second}/materials/{note['id']}").status_code == 404
    assert client.post(f"/api/library/history/image/{original['id']}/save", json={}).status_code == 404


@pytest.mark.skipif(not shutil.which("ffmpeg") or not shutil.which("ffprobe"), reason="FFmpeg is not installed")
def test_library_video_posters_and_seek_ranges(workflow, tmp_path):  # noqa: F811
    app, client = workflow
    path = tmp_path / "clip.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=64x48:d=2",
                    "-c:v", "libx264", "-pix_fmt", "yuv420p", str(path)], check=True, timeout=10)
    data = path.read_bytes()
    url = "/api/library/materials/upload?kind=video"
    assert client.post(url, files={"file": ("bad.mp4", b"not a video")}).status_code == 422
    response = client.post(url, files={"file": ("clip.mp4", data)})
    assert response.status_code == 201, response.text
    clip = response.json()
    assert clip["duration"] == 2
    assert client.get(clip["poster_url"]).headers["content-type"] == "image/jpeg"
    part = client.get(clip["preview_url"], headers={"Range": "bytes=10-24"})
    assert part.status_code == 206 and part.content == data[10:25]
    assert part.headers["content-range"] == f"bytes 10-24/{len(data)}"
    assert client.get(clip["preview_url"], headers={"Range": "bytes=-5"}).content == data[-5:]
    assert client.get(clip["preview_url"], headers={"Range": "bytes=999999-"}).status_code == 416
    cid = client.post("/api/conversations").json()["id"]
    chat = f"/api/conversations/{cid}"
    snapshot = client.post(f"{chat}/materials/{clip['id']}").json()
    upload = client.post(f"{chat}/attachments", files={"file": ("uploaded.mp4", data)}).json()
    note = client.post(f"{chat}/attachments", files={"file": ("notes.txt", b"notes")}).json()
    assert upload["mime"] == snapshot["mime"] == "video/mp4"
    assert client.delete(f"/api/library/materials/{clip['id']}").status_code == 204
    files = [upload, note, snapshot]
    execution = submit(client, cid, "mixed", "看看附件", attachment_ids=[f["id"] for f in files])
    assert app.state.worker.claim() == execution["id"]
    _, context = app.state.worker.context(execution["id"])
    assert len(context["images"]) == 2 and all(img.startswith("data:image/jpeg;") for img in context["images"])
    assert "仅提供首帧" in context["materials"][0]["text"]
    assert client.get(chat).json()["messages"][0]["attachments"] == files
    for file in (upload, snapshot):
        assert client.get(f"/api/assets/{file['id']}?thumbnail=true").headers["content-type"] == "image/jpeg"
    client.cookies.clear()
    login(client, "second")
    assert client.get(f"/api/assets/{upload['id']}?thumbnail=true").status_code == 404


def test_library_video_without_poster_omits_poster_url(workflow):  # noqa: F811
    from datetime import UTC, datetime

    from zomeli.db import Asset

    app, client = workflow
    cid = client.post("/api/conversations").json()["id"]
    with app.state.sessions() as db:
        asset = Asset(
            conversation_id=cid, use="generated", name="生成视频.mp4", mime="video/mp4",
            data=b"fake-mp4-bytes", duration=5, generated_at=datetime.now(UTC).replace(tzinfo=None),
        )
        db.add(asset)
        db.commit()
        asset_id = asset.id

    items = client.get("/api/library/history?kind=video").json()["items"]
    assert len(items) == 1
    assert items[0]["id"] == asset_id
    assert "poster_url" not in items[0]

    detail = client.get(f"/api/library/history/video/{asset_id}").json()
    assert "poster_url" not in detail

    saved = client.post(f"/api/library/history/video/{asset_id}/save", json={}).json()
    assert "poster_url" not in saved

    materials = client.get("/api/library/materials?kind=video").json()["items"]
    assert len(materials) == 1 and "poster_url" not in materials[0]
