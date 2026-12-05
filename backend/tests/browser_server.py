"""Local-only browser acceptance fixture; never calls external providers."""

import asyncio
import os
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory

import uvicorn
from alembic import command

from zomeli.acceptance import BRIEF, CHANGE_DIRECTION, COVERS, IDEAS, KICKOFF, NUMBERED_DRAFT, RESEARCH, SHORTEN_TITLE
from zomeli.auth import create_admin, create_user
from zomeli.main import create_app
from zomeli.providers import Decision, IdeaReply, ProviderError, ResearchSynthesis
from zomeli.schema import migration_config
from zomeli.videos import VideoStatus

from .test_workflow import SampleModel, png, sample_images, sample_research


class BrowserModel(SampleModel):
    fail_next_draft = True

    async def __call__(self, context, *, research=False):
        if context["text"] == "慢速调研用于断线验收":
            if research:
                await asyncio.sleep(20 if os.getenv("ZOMELI_BROWSER_LONG_STREAM") == "true" else 6)
                return ResearchSynthesis(action="reply", angles=["通勤随身"])
            return Decision(action="research", query="断线验收")
        if research and context["text"] == RESEARCH and os.getenv("ZOMELI_BROWSER_LONG_STREAM") == "true":
            await asyncio.sleep(20)
        await asyncio.sleep(0.8)
        if context["text"] == "测试失败后重试写稿":
            if self.fail_next_draft:
                self.fail_next_draft = False
                raise ProviderError("写稿服务暂时不可用")
            return Decision(action="draft", title="重试后的稿件", body="已重新生成正文。")
        if context["text"] == "帮我写一篇小红书笔记。":
            return Decision(action="reply", message="这次想写什么商品？可以告诉我它的特点。")
        if context["text"] == "是一个 500 毫升通勤水杯，杯盖可以拆下来洗。":
            assert any("想写什么商品" in item["content"] for item in context["history"])
            return Decision(action="draft", title="通勤水杯的三个细节", body="正文保持不变。杯盖可拆卸。")
        if context["text"] == "另外写一篇，讲回家清洗。":
            return Decision(action="draft", title="回家三步把杯盖洗干净", body="先把杯盖拆下来，再冲洗并晾干。")
        if context["text"] == "基于素材写一篇笔记":
            assert any("先把杯盖拆下来" in item["text"] for item in context["materials"])
            return Decision(action="draft", title="复用素材成功", body="演示拆洗杯盖。")
        if context["text"] == "生成一张蓝色水杯产品图":
            return Decision(action="image", prompt="蓝色水杯产品图")
        if context["text"] == "让上一张图动起来，镜头慢慢推近":
            return Decision(action="video", prompt="镜头慢慢推近", media_reference="latest_image")
        if context["text"] == KICKOFF:
            assert not context["materials"]
            return Decision(action="reply", message="这次要推的是什么新品？")
        if context["text"] == IDEAS:
            assert any(item["text"] == BRIEF for item in context["materials"])
            return IdeaReply.numbered(["容量：展示规格", "清洗：演示拆洗", "价格：公布定价"])
        if context["text"] == NUMBERED_DRAFT:
            assert context["selected_idea"] == "清洗：演示拆洗"
            return Decision(action="draft", title="通勤水杯的杯盖如何清洗", body="杯盖可以整个拆下清洗。")
        if context["text"] == SHORTEN_TITLE:
            assert context["target"]["field"] == "title"
            return Decision(action="edit", title="杯盖拆洗")
        if context["text"] == CHANGE_DIRECTION:
            assert any(item["text"] == BRIEF for item in context["materials"])
            return Decision(action="draft", title="下班回家怎么洗杯子？", body="这款 500 毫升水杯，杯盖可以完全拆下清洗，定价 59 元。")
        if context["text"] == "我下周要推新品，帮我做点小红书内容":
            assert any("可拆卸" in item["text"] for item in context["materials"])
            return IdeaReply.numbered(["清洗：演示拆洗", "通勤：从早晨出门写起", "收纳：从放置位置写起"])
        if context["text"] == "按第二个写":
            assert context["selected_idea"] == "通勤：从早晨出门写起"
        if not research and context["text"] == "看看同类新品怎么讲，给我一个不同的切入点":
            return Decision(action="research", query="通勤水杯")
        if not research and context["text"] == "查一个没有样本的水杯关键词":
            return Decision(action="research", query="无样本验收")
        if not research and context["text"] == COVERS:
            return Decision(action="covers", prompt="一款杯子的封面")
        if context["text"] == "按这个角度写一篇笔记":
            target = context["target"]
            assert target["field"] == "angle"
            assert any("可拆卸" in item["text"] or item["text"] == BRIEF for item in context["materials"])
            if context["selected_angle"]["query"] == "无样本验收":
                assert context["selected_angle"]["evidence"] == context["selected_angle"]["sources"] == []
                return Decision(action="draft", title="介绍可拆卸杯盖", body="这款新品的杯盖可拆卸。")
            assert context["selected_angle"]["angle"] == "通勤随身"
            assert [source["id"] for source in context["selected_angle"]["sources"]] == ["x"]
            return Decision(action="draft", title="把水杯带进通勤日常", body="样本提示便携是一个角度。")
        return await super().__call__(context, research=research)


async def browser_research(query):
    if query == "无样本验收":
        return {"query": query, "sources": [], "limitation": "本次检索未返回可核对的笔记"}
    return await sample_research(query)


class BrowserImages:
    async def __call__(self, prompt, reference):
        if not reference and os.getenv("ZOMELI_BROWSER_LONG_STREAM") == "true":
            await asyncio.sleep(2)
        return await sample_images(prompt, reference)

    async def generate(self, prompt, reference, ratio):
        return [png("blue")]


class BrowserVideos:
    async def cancel_if_queued(self, key):
        pass

    def check_runtime(self):
        if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
            raise ProviderError("浏览器验收需要 FFmpeg 和 FFprobe")

    async def create(self, prompt, reference, **_options):
        assert reference == png("blue")
        return "cgt-browser-fixture"

    async def poll(self, key):
        assert key == "cgt-browser-fixture"
        return VideoStatus("succeeded", "fixture")

    async def download(self, value):
        assert value == "fixture"
        with TemporaryDirectory() as folder:
            path = Path(folder) / "test.mp4"
            command = await asyncio.create_subprocess_exec(
                "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=48x64:d=2",
                "-threads", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p", str(path),
            )
            if await command.wait():
                raise ProviderError("无法生成验收视频")
            return path.read_bytes()


def main():
    os.environ.update(
        ZOMELI_ALLOWED_ORIGINS=os.getenv("ZOMELI_BROWSER_ORIGINS", "http://127.0.0.1:3310,http://127.0.0.1:3311"),
        ZOMELI_COOKIE_SECURE=os.getenv("ZOMELI_COOKIE_SECURE", "false"),
        ZOMELI_TURN_POINTS="2",
    )
    with TemporaryDirectory(prefix="zomeli-browser-") as directory:
        url = f"sqlite:///{Path(directory) / 'test.sqlite3'}"
        os.environ["ZOMELI_DATABASE_URL"] = url
        command.upgrade(migration_config(), "head")
        app = create_app(url, BrowserModel(), browser_research, BrowserImages(), videos=BrowserVideos())
        with app.state.sessions.begin() as db:
            for email, role, points in (
                ("creator@example.test", "user", 20),
                ("mobile@example.test", "user", 20),
                ("fallback@example.test", "user", 20),
                ("reconnect@example.test", "user", 20),
                ("retry@example.test", "user", 20),
                ("acceptance@example.test", "user", 20),
                ("creator-desktop@example.test", "user", 20),
                ("creator-phone@example.test", "user", 20),
                ("about@example.test", "user", 0),
                ("package@example.test", "user", 10),
                ("library@example.test", "user", 20),
                ("library-mobile@example.test", "user", 20),
                ("message-actions@example.test", "user", 20),
                ("chat-stop@example.test", "user", 20),
                ("chat-media@example.test", "user", 20),
                ("admin@example.test", "admin", 0),
            ):
                if role == "admin":
                    create_admin(db, email, "fixture-password")
                else:
                    create_user(db, email, "fixture-password", points)
        uvicorn.run(app, host="127.0.0.1", port=int(os.getenv("ZOMELI_BROWSER_PORT", "9310")))


if __name__ == "__main__":
    main()
