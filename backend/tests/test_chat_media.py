import asyncio
import json
from datetime import timedelta

import httpx
import pytest
from sqlalchemy import select

from tests.test_workflow import login, png, run, submit, workflow  # noqa: F401 - shared fixture
from zomeli.db import Execution, Ledger, now
from zomeli.providers import Decision, ProviderError
from zomeli.videos import SeedanceVideos, VideoStatus
from zomeli.worker import Worker


def test_ark_request_poll_and_download_never_leak_credential():
    requests = []

    def handler(request):
        requests.append(request)
        if request.url.host.endswith("tos-cn-beijing.volces.com"):
            assert "authorization" not in request.headers
            return httpx.Response(200, content=b"video-bytes")
        assert request.headers["authorization"] == "Bearer fixture"
        if request.method == "POST":
            assert request.url.path == "/api/v3/contents/generations/tasks"
            payload = json.loads(request.content)
            assert (payload["duration"], payload["ratio"], payload["resolution"]) == (5, "9:16", "720p")
            assert payload["content"][1]["role"] == "first_frame"
            assert payload["content"][1]["image_url"]["url"].startswith("data:image/png;base64,")
            return httpx.Response(200, json={"id": "cgt-fixture"})
        assert request.url.path.endswith("/tasks/cgt-fixture")
        return httpx.Response(200, json={"status": "succeeded", "content": {
            "video_url": "https://ark-content-generation-cn-beijing.tos-cn-beijing.volces.com/file",
        }})

    service = SeedanceVideos("fixture", "https://ark.example/api/v3", "seedance", transport=httpx.MockTransport(handler))

    async def generate():
        task = await service.create("只移动镜头", png("red"), ratio="9:16", seconds=5)
        result = await service.poll(task)
        assert await service.download(result.url) == b"video-bytes"
        with pytest.raises(ProviderError):
            await service.download("https://localhost/secret")

    asyncio.run(generate())
    assert [request.method for request in requests] == ["POST", "GET", "GET"]


class FakeVideo:
    task = "cgt-fixture"

    def __init__(self):
        self.creates = 0
        self.polls = 0

    def check_runtime(self):
        pass

    async def create(self, prompt, reference, *, ratio, seconds):
        assert prompt and reference == png("red") and (ratio, seconds) == ("adaptive", 5)
        self.creates += 1
        return self.task

    async def poll(self, key):
        assert key == self.task
        self.polls += 1
        return VideoStatus("pending" if self.polls == 1 else "succeeded", "https://fixture.example/video")

    async def download(self, value):
        assert value == "https://fixture.example/video"
        return b"video-bytes"


class FakeImages:
    async def generate(self, prompt, reference, ratio):
        assert prompt and reference is None and ratio == "1:1"
        return [png("red")]


async def media_model(context):
    if context["text"] == "生成一张方形图片":
        return Decision(action="image", prompt="红色产品图", media_ratio="1:1")
    if context["text"] == "让上一张图动起来":
        return Decision(action="video", prompt="镜头推近", media_reference="latest_image")
    return Decision(action="reply", message="其他对话正常")


def test_media_workflow_polls_after_restart_and_indexes_assets(workflow, monkeypatch):  # noqa: F811
    app, client = workflow
    first = app.state.worker
    videos = FakeVideo()
    first.videos, first.images, first.model = videos, FakeImages(), media_model
    monkeypatch.setattr("zomeli.worker.video_metadata", lambda data, _suffix: ("video/mp4", 5, b"poster"))
    conversation = client.post("/api/conversations").json()["id"]
    run(app, submit(client, conversation, "test-image", "生成一张方形图片")["id"])
    task = submit(client, conversation, "test-video", "让上一张图动起来")["id"]
    run(app, task)
    assert client.get(f"/api/conversations/{conversation}").json()["execution"]["status"] == "queued"
    with app.state.sessions() as db:
        assert db.get(Execution, task).video_task_id == videos.task

    second = client.post("/api/conversations").json()["id"]
    run(app, submit(client, second, "other-chat", "另一个任务")["id"])

    app.state.worker = Worker(app.state.sessions, media_model, images=FakeImages(), videos=videos)
    with app.state.sessions.begin() as db:
        row = db.get(Execution, task)
        row.status = "running"
        row.updated_at = now() - timedelta(minutes=1)
    run(app, task)
    with app.state.sessions.begin() as db:
        db.get(Execution, task).video_poll_at = now()
    run(app, task)
    assert (videos.creates, videos.polls) == (1, 2)

    snapshot = client.get(f"/api/conversations/{conversation}").json()
    assert [item["kind"] for item in snapshot["artifacts"]] == ["image", "video"]
    assert snapshot["messages"][-1]["artifacts"][0]["kind"] == "video"
    with app.state.sessions() as db:
        assert len(db.scalars(select(Ledger).where(Ledger.execution_id == task)).all()) == 1

    history = "/api/library/history"
    image_entry, = client.get(f"{history}?kind=image").json()["items"]
    assert image_entry["name"] == "红色产品图.png"
    entry, = client.get(f"{history}?kind=video").json()["items"]
    assert entry["name"] == "镜头推近.mp4"
    assert entry["duration"] == 5
    detail = client.get(f"{history}/video/{entry['id']}").json()
    assert detail["request"] == "让上一张图动起来"
    assert client.get(entry["poster_url"]).content == b"poster"
    ranged = client.get(entry["preview_url"], headers={"Range": "bytes=0-4"})
    assert (ranged.status_code, ranged.content, ranged.headers["content-range"]) == (206, b"video", "bytes 0-4/11")
    saved = client.post(f"{history}/video/{entry['id']}/save", json={}).json()
    assert client.get(saved["poster_url"]).content == b"poster"
    client.cookies.clear()
    login(client, "second")
    assert client.get(entry["preview_url"]).status_code == 404
    assert client.get(f"{history}?kind=video").json()["items"] == []


def test_uncertain_submit_does_not_allow_repeat_post(workflow):  # noqa: F811
    app, client = workflow

    class Uncertain(FakeVideo):
        async def create(self, *_args, **_kwargs):
            raise ProviderError("视频请求结果未确认，为避免重复扣费未重发")

    async def route(_context):
        return Decision(action="video", prompt="镜头推近")

    app.state.worker.model, app.state.worker.videos = route, Uncertain()
    cid = client.post("/api/conversations").json()["id"]
    task = submit(client, cid, "video-uncertain", "生成一条视频")["id"]
    run(app, task)
    state = client.get(f"/api/conversations/{cid}").json()["execution"]
    assert state["status"] == "failed" and not state["retryable"]
    assert client.post(f"/api/executions/{task}/retry", json={"request_id": "retry-video"}).status_code == 409
    with app.state.sessions() as db:
        assert db.scalar(select(Ledger).where(Ledger.execution_id == task)) is None


@pytest.mark.parametrize('status,methods', [('queued', ['GET', 'DELETE']), ('running', ['GET']), ('succeeded', ['GET'])])
def test_video_stop_only_attempts_remote_cancellation_for_queued_tasks(status, methods):
    requests = []

    def handle(req):
        requests.append(req.method)
        assert req.url.path.endswith('/tasks/cgt-test')
        return httpx.Response(204) if req.method == 'DELETE' else httpx.Response(200, json={'status': status})

    provider = SeedanceVideos('fixture', 'https://ark.example/api/v3', 'fixture', transport=httpx.MockTransport(handle))
    asyncio.run(provider.cancel_if_queued('cgt-test'))
    assert requests == methods


def test_media_title_and_filename_helpers():
    from zomeli.common import build_media_filename, derive_media_title

    assert derive_media_title("奶油风书桌晨光实拍", "ignored prompt", fallback="生成图片") == "奶油风书桌晨光实拍"
    assert derive_media_title("", "【封面】夏日蜜桃气泡水倒杯特写，柔和逆光，清新质感。第二句忽略", fallback="生成视频") == "夏日蜜桃气泡水倒杯特写，柔和逆光，清新质感"
    assert derive_media_title("a", "", fallback="生成图片") == "生成图片"
    assert build_media_filename("极简/通勤:水杯?.png", "png", fallback="生成图片") == "极简 通勤 水杯.png"
    assert build_media_filename("通勤水杯测评", "png", suffix="封面", fallback="封面") == "通勤水杯测评_封面.png"
    assert build_media_filename("通勤水杯测评封面", "png", suffix="封面", fallback="封面") == "通勤水杯测评封面.png"
    assert build_media_filename("蜜桃气泡水倒杯特写", "mp4", fallback="生成视频") == "蜜桃气泡水倒杯特写.mp4"


def test_media_tool_handlers_forward_title():
    from pydantic import ValidationError
    from zomeli.agent_tools import (
        CoverSlideItem,
        GenerateCoversArgs,
        GenerateImageArgs,
        GenerateVideoArgs,
        ToolExecutionContext,
        VideoClipItem,
        _handle_generate_covers,
        _handle_generate_image,
        _handle_generate_video,
    )

    ctx = ToolExecutionContext(
        execution_id="e1",
        user_id="u1",
        conversation_id="c1",
        worker=None,
        tracer=None,
        settings={},
        turn_content="好的，马上生成",
    )
    img_res = _handle_generate_image(GenerateImageArgs(title="夏日冰美式特写", prompt="冰美式咖啡"), ctx)
    assert img_res.decision.title == "夏日冰美式特写"

    cov_res = _handle_generate_covers(
        GenerateCoversArgs(
            title="通勤水杯测评套图",
            prompt="通勤水杯测评",
            count=2,
            style_guide="自然窗光实拍",
            slides=[
                CoverSlideItem(label="封面", prompt="水杯放在浅木办公桌上，自然光侧拍"),
                CoverSlideItem(label="细节", prompt="打开杯盖特写硅胶密封圈和直饮口"),
            ],
        ),
        ctx,
    )
    assert cov_res.decision.title == "通勤水杯测评套图"

    auto_split = GenerateCoversArgs(
        prompt=(
            "每张3:4竖构图，真实手机随手拍。"
            "候选一：美甲店桌边，刚做完的手搭在浅木桌上。"
            "候选二：离店后靠窗握着外带咖啡杯，侧面拍甲型长度。"
            "候选三：出门时单手拿帆布包，日光下近拍甲面配色。"
        ),
        count=3,
    )
    assert auto_split.style_guide == "每张3:4竖构图，真实手机随手拍"
    assert [s.label for s in auto_split.slides] == ["候选一", "候选二", "候选三"]
    assert len({s.prompt for s in auto_split.slides}) == 3

    with pytest.raises(ValidationError):
        GenerateCoversArgs(
            prompt="通勤水杯",
            count=2,
            slides=[
                CoverSlideItem(label="封面", prompt="完全一样的画面描述"),
                CoverSlideItem(label="步骤一", prompt="完全一样的画面描述"),
            ],
        )

    with pytest.raises(ValidationError):
        GenerateCoversArgs(prompt="没有拆分的单段描述", count=3)

    vid_res = _handle_generate_video(
        GenerateVideoArgs(
            title="蜜桃气泡水",
            prompt="气泡水展示",
            clips=[
                VideoClipItem(label="开场倒杯", prompt="慢镜头倒杯", video_seconds=5),
                VideoClipItem(label="气泡特写", prompt="微距气泡", video_seconds=5),
            ],
            selected_clip_index=1,
        ),
        ctx,
    )
    assert vid_res.decision.title == "蜜桃气泡水·气泡特写"
