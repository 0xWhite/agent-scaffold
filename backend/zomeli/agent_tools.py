from __future__ import annotations

import inspect
import json
import re
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any, Literal

from pydantic import BaseModel, Field, ValidationError, model_validator

_SLIDE_MARKER_RE = re.compile(
    r"(?:^|[\n。！？!?；;]\s*)"
    r"(?P<label>"
    r"(?:候选|方案|版本|分镜|镜头|步骤|图|第)\s*[一二三四五1-5]\s*(?:张|页|图|步|个)?"
    r"|封面|总结|结尾|对比总结|细节特写|使用场景"
    r")"
    r"\s*[：:]\s*"
)


def _extract_slides_from_prompt(prompt: str, max_count: int) -> tuple[str, list[dict[str, str]]]:
    matches = list(_SLIDE_MARKER_RE.finditer(prompt or ""))
    if len(matches) < 2:
        return "", []
    preamble = (prompt[: matches[0].start()] or "").strip(" \t\r\n。；;")
    extracted: list[dict[str, str]] = []
    for idx, match in enumerate(matches[:max_count]):
        body_start = match.end()
        body_end = matches[idx + 1].start() if idx + 1 < len(matches) else len(prompt)
        body = (prompt[body_start:body_end] or "").strip()
        if not body:
            continue
        label = re.sub(r"\s+", "", match.group("label"))[:24]
        extracted.append({"label": label, "prompt": body[:1500]})
    return preamble[:1000], extracted


class SearchNotesArgs(BaseModel):
    query: str = Field(min_length=1, max_length=180, description="小红书检索关键词，简洁明确")


class GenerateImageArgs(BaseModel):
    title: str = Field(
        default="",
        max_length=60,
        description="简短的中文画面标题（4~16字，概括核心主体与场景，用作默认文件名与成果标题，如「奶油风书桌晨光实拍」）",
    )
    prompt: str = Field(min_length=1, max_length=4000, description="详细的中文或英文生图提示词，包含主体、构图、光线与风格")
    count: int = Field(default=1, ge=1, le=5, description="生成张数，1 到 5 张，默认 1 张")
    media_ratio: Literal["9:16", "16:9", "1:1", "3:4", "4:3"] | None = Field(
        default=None, description="画面比例，默认 3:4；竖屏可选 9:16，横屏可选 16:9，方形可选 1:1"
    )
    media_reference: Literal["attachment", "latest_image"] | None = Field(
        default=None, description="参考图来源：用户刚上传了附件参考图填 attachment，基于上一张生成图微调填 latest_image，否则不填"
    )


class CoverSlideItem(BaseModel):
    label: str = Field(min_length=1, max_length=24, description="该页标签，如 封面、步骤一、步骤二、对比总结")
    prompt: str = Field(min_length=1, max_length=1500, description="该页的具体画面内容与构图描述")


class GenerateCoversArgs(BaseModel):
    title: str = Field(
        default="",
        max_length=60,
        description="简短的中文套图/封面主题标题（4~16字，用作默认文件名与成果标题，如「通勤水杯测评套图」）",
    )
    prompt: str = Field(min_length=1, max_length=4000, description="套图/封面的整体主题简述（series 模式下不要把多张分镜混写在这里，请逐页填入 slides）")
    mode: Literal["series", "candidates"] = Field(
        default="series",
        description="series 为有故事连续性的图文套图（封面→步骤一→步骤二…）；candidates 为同主题多版封面候选",
    )
    count: int = Field(default=3, ge=1, le=5, description="生成张数，1 到 5 张，默认 3 张")
    style_guide: str = Field(
        default="",
        max_length=1000,
        description="整套图的统一视觉风格锚定（色调、光线、材质、拍摄视角与主体一致性；series 模式必填）",
    )
    slides: list[CoverSlideItem] = Field(
        default_factory=list,
        max_length=5,
        description="连续套图每页的独立分镜（series 模式下必填，长度须等于 count，且每页 prompt 必须互不相同、逐页推进）",
    )
    media_ratio: Literal["3:4", "9:16", "1:1", "4:3", "16:9"] | None = Field(
        default="3:4", description="套图画幅比例，小红书默认 3:4"
    )

    @model_validator(mode="after")
    def _validate_series_slides(self) -> GenerateCoversArgs:
        if self.mode != "series" or self.count <= 1:
            return self
        if not self.slides:
            preamble, extracted = _extract_slides_from_prompt(self.prompt, self.count)
            if len(extracted) >= 2:
                self.slides = [CoverSlideItem(**item) for item in extracted]
                if not self.style_guide.strip() and preamble:
                    self.style_guide = preamble
                if len(self.slides) < self.count:
                    self.count = len(self.slides)
        if len(self.slides) < self.count:
            raise ValueError(
                f"mode='series' 需要为 {self.count} 张套图分别提供独立的 slides 分镜（当前仅 {len(self.slides)} 页），"
                "请补充 style_guide 和每页不同的 slides[i].prompt 后重试。"
            )
        normalized = [re.sub(r"\s+", "", s.prompt) for s in self.slides[: self.count]]
        if len(set(normalized)) < len(normalized):
            raise ValueError(
                "mode='series' 中每页 slides 的 prompt 不能重复，请为每一页分别写出不同的场景、构图或推进步骤后重试。"
            )
        return self


class EditCoverArgs(BaseModel):
    title: str = Field(
        default="",
        max_length=60,
        description="可选，修改后的简短中文标题（4~16字）；留空则沿用原封面名称",
    )
    prompt: str = Field(min_length=1, max_length=4000, description="针对用户选中封面的定向修改指令")


class VideoClipItem(BaseModel):
    label: str = Field(min_length=1, max_length=32, description="分镜名称，如 镜头 1：开场吸睛")
    prompt: str = Field(min_length=1, max_length=2000, description="该条视频的画面、主体动作与运镜描述")
    video_seconds: int = Field(default=5, ge=4, le=15, description="该条视频时长（4 到 15 秒）")


class GenerateVideoArgs(BaseModel):
    title: str = Field(
        default="",
        max_length=60,
        description="简短的中文视频标题（4~16字，概括核心主体与动作，用作默认文件名与成果标题，如「蜜桃气泡水倒杯特写」）",
    )
    prompt: str = Field(min_length=1, max_length=4000, description="视频场景、主体动作、镜头运动与氛围描述")
    media_ratio: Literal["9:16", "16:9", "1:1", "3:4", "4:3"] | None = Field(
        default=None, description="视频画幅比例，默认竖屏 9:16"
    )
    media_reference: Literal["attachment", "latest_image"] | None = Field(
        default=None, description="图生视频参考图来源：用户上传的图片填 attachment，基于最近生成的图填 latest_image，文生视频不填"
    )
    video_seconds: int | None = Field(default=5, ge=4, le=15, description="视频时长（秒），4 到 15 秒，默认 5 秒")
    clips: list[VideoClipItem] = Field(
        default_factory=list,
        max_length=4,
        description="当用户一次要求多个视频时，拆出的多条分镜方案（用户将在确认卡里选择本次先生成哪一条）",
    )
    selected_clip_index: int = Field(default=0, ge=0, le=3, description="确认卡中用户选中本次先生成的分镜序号（从 0 开始）")


@dataclass
class ToolExecutionContext:
    """Runtime context passed to every tool handler during an agent execution turn."""

    execution_id: str
    user_id: str
    conversation_id: str
    worker: Any
    tracer: Any
    settings: dict[str, str]
    turn_content: str = ""
    progress: Callable[..., Awaitable[None]] | None = None
    extra: dict[str, Any] = field(default_factory=dict)

    async def emit_progress(self, label: str, **meta: Any) -> None:
        if self.progress is not None:
            await self.progress(label, **meta)


@dataclass
class ToolResult:
    """Standardized return value from any builtin, MCP, or module tool handler."""

    content: str | dict | list | None = None
    decision: Any | None = None
    research_data: dict | None = None

    def serialized_content(self, *, max_chars: int = 12000) -> str:
        if self.content is None:
            return "{}"
        text = self.content if isinstance(self.content, str) else json.dumps(self.content, ensure_ascii=False)
        return text[:max_chars]


ToolHandler = Callable[[Any, ToolExecutionContext], Awaitable[ToolResult] | ToolResult]


@dataclass(frozen=True)
class ToolDef:
    name: str
    description: str
    parameters_model: type[BaseModel] | None = None
    parameters_schema: dict[str, Any] | None = None
    handler: ToolHandler | None = None
    is_heavy_media: bool = False
    requires_approval: bool = False
    max_calls_per_turn: int | None = None
    source: str = "builtin"
    deferred: bool = False
    tags: tuple[str, ...] = ()
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_openai_tool(self) -> dict:
        if self.parameters_model is not None:
            schema = self.parameters_model.model_json_schema()
            schema.pop("title", None)
        elif self.parameters_schema is not None:
            schema = dict(self.parameters_schema)
            schema.setdefault("type", "object")
            schema.setdefault("properties", {})
        else:
            schema = {"type": "object", "properties": {}}
        return {
            "type": "function",
            "function": {
                "name": self.name,
                "description": self.description,
                "parameters": schema,
            },
        }


@dataclass
class ToolCallItem:
    id: str
    name: str
    arguments: str


@dataclass
class ToolTurnResult:
    content: str = ""
    tool_calls: list[ToolCallItem] = field(default_factory=list)
    unsupported_tools: bool = False


class ToolRegistry:
    def __init__(self) -> None:
        self._tools: dict[str, ToolDef] = {}
        self._active_deferred: set[str] = set()

    def register(self, tool: ToolDef) -> None:
        self._tools[tool.name] = tool

    def unregister(self, name: str) -> None:
        self._tools.pop(name, None)
        self._active_deferred.discard(name)

    def get(self, name: str) -> ToolDef | None:
        return self._tools.get(name)

    def list_tools(self) -> list[ToolDef]:
        return list(self._tools.values())

    def mark_deferred(self, name: str, deferred: bool = True) -> None:
        tool = self._tools.get(name)
        if tool is None or tool.deferred == deferred:
            return
        from dataclasses import replace

        self._tools[name] = replace(tool, deferred=deferred)

    def deferred_tools(self) -> list[ToolDef]:
        return [tool for tool in self._tools.values() if tool.deferred]

    def activate_tool(self, name: str) -> bool:
        tool = self._tools.get(name)
        if tool is None:
            return False
        if tool.deferred:
            self._active_deferred.add(name)
        return True

    def active_deferred_names(self) -> list[str]:
        return sorted(self._active_deferred)

    def restore_active_deferred(self, names: list[str] | tuple[str, ...]) -> None:
        for name in names:
            if name in self._tools:
                self._active_deferred.add(name)

    def search_deferred(self, query: str, *, limit: int = 8) -> list[ToolDef]:
        candidates = self.deferred_tools()
        if not candidates:
            return []
        terms = [t for t in query.lower().replace(",", " ").replace("，", " ").split() if t]
        if not terms:
            return candidates[:limit]
        scored: list[tuple[int, int, ToolDef]] = []
        for idx, tool in enumerate(candidates):
            haystack = " ".join([
                tool.name.lower(),
                tool.description.lower(),
                tool.source.lower(),
                " ".join(t.lower() for t in tool.tags),
                str(tool.metadata.get("server_name", "")).lower(),
                str(tool.metadata.get("remote_name", "")).lower(),
            ])
            score = 0
            for term in terms:
                if term in tool.name.lower():
                    score += 5
                if term in haystack:
                    score += 2
            if score > 0:
                scored.append((score, -idx, tool))
        scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
        return [item[2] for item in scored[:limit]]

    def openai_tools(self, *, include_deferred: bool = False) -> list[dict]:
        return [
            tool.to_openai_tool()
            for tool in self._tools.values()
            if include_deferred or not tool.deferred or tool.name in self._active_deferred
        ]

    def parse_args(self, name: str, raw_arguments: str) -> Any:
        tool = self._tools.get(name)
        if tool is None:
            raise ValueError(f"Unknown tool: {name}")
        data = json.loads(raw_arguments or "{}")
        if not isinstance(data, dict):
            raise ValueError(f"Tool arguments for {name} must be a JSON object")
        if tool.parameters_model is None:
            return data
        try:
            return tool.parameters_model.model_validate(data)
        except ValidationError as exc:
            raise ValueError(f"Invalid arguments for {name}: {exc}") from exc

    async def execute(self, name: str, args: Any, ctx: ToolExecutionContext) -> ToolResult:
        tool = self._tools.get(name)
        if tool is None:
            raise ValueError(f"Unknown tool: {name}")
        if tool.handler is None:
            raise ValueError(f"Tool {name} has no registered handler")
        result = tool.handler(args, ctx)
        if inspect.isawaitable(result):
            result = await result
        if isinstance(result, ToolResult):
            return result
        return ToolResult(content=result)


async def _handle_search_notes(args: SearchNotesArgs, ctx: ToolExecutionContext) -> ToolResult:
    from .providers import ProviderError

    query = args.query.strip()
    await ctx.emit_progress(f"正在检索小红书参考：{query[:24]}", tool_name="search_notes")
    research = getattr(ctx.worker, "research", None)
    if research:
        provider_key = getattr(research, "provider_key", "note_search")
        started = time.monotonic()
        try:
            research_data = await research(query)
            if ctx.tracer is not None:
                ctx.tracer.record(
                    step="tool:search_notes",
                    modality="research",
                    provider_key=provider_key,
                    model="search_notes",
                    status="succeeded",
                    elapsed_ms=int((time.monotonic() - started) * 1000),
                    unit_count=len(research_data.get("sources") or []),
                    request_preview=query,
                    response_preview=f"sources={len(research_data.get('sources') or [])}",
                )
        except ProviderError as exc:
            if ctx.tracer is not None:
                ctx.tracer.record(
                    step="tool:search_notes",
                    modality="research",
                    provider_key=provider_key,
                    model="search_notes",
                    status="failed",
                    elapsed_ms=int((time.monotonic() - started) * 1000),
                    request_preview=query,
                    error=str(exc),
                )
            research_data = {"query": query, "sources": [], "limitation": "小红书检索暂不可用"}
    else:
        research_data = {"query": query, "sources": [], "limitation": "小红书数据源尚未配置"}
    return ToolResult(content=research_data, research_data=research_data)


def _handle_generate_image(args: GenerateImageArgs, ctx: ToolExecutionContext) -> ToolResult:
    from .providers import Decision

    return ToolResult(
        decision=Decision(
            action="image",
            title=args.title.strip(),
            prompt=args.prompt,
            media_ratio=args.media_ratio,
            media_reference=args.media_reference,
            media_count=args.count,
            message=ctx.turn_content.strip(),
        )
    )


def _handle_generate_covers(args: GenerateCoversArgs, ctx: ToolExecutionContext) -> ToolResult:
    from .providers import Decision

    slides = [{"label": s.label, "prompt": s.prompt} for s in args.slides[: args.count]]
    return ToolResult(
        decision=Decision(
            action="covers",
            title=args.title.strip(),
            prompt=args.prompt,
            media_ratio=args.media_ratio or "3:4",
            media_count=args.count,
            cover_mode=args.mode,
            cover_style=args.style_guide,
            cover_slides=slides,
            message=ctx.turn_content.strip(),
        )
    )


def _handle_edit_cover(args: EditCoverArgs, ctx: ToolExecutionContext) -> ToolResult:
    from .providers import Decision

    return ToolResult(
        decision=Decision(
            action="edit_cover",
            title=args.title.strip(),
            prompt=args.prompt,
            message=ctx.turn_content.strip(),
        )
    )


def _handle_generate_video(args: GenerateVideoArgs, ctx: ToolExecutionContext) -> ToolResult:
    from .providers import Decision

    prompt = args.prompt
    seconds = args.video_seconds
    title = args.title.strip()
    next_clips: list[dict] = []
    if args.clips:
        idx = min(max(0, args.selected_clip_index), len(args.clips) - 1)
        chosen = args.clips[idx]
        prompt = chosen.prompt or prompt
        seconds = chosen.video_seconds or seconds
        clip_label = (chosen.label or "").strip()
        if clip_label:
            title = f"{title}·{clip_label}" if title and title not in clip_label else clip_label
        next_clips = [c.model_dump() for i, c in enumerate(args.clips) if i != idx]
    return ToolResult(
        decision=Decision(
            action="video",
            title=title,
            prompt=prompt,
            media_ratio=args.media_ratio,
            media_reference=args.media_reference,
            video_seconds=seconds,
            next_video_clips=next_clips,
            message=ctx.turn_content.strip(),
        )
    )


def register_zomeli_tools(registry: ToolRegistry, *, include_media: bool = True) -> ToolRegistry:
    registry.register(
        ToolDef(
            name="search_notes",
            description="检索小红书相关热门参考笔记与爆款角度。当用户要求调研、找参考、看近期热点时调用。",
            parameters_model=SearchNotesArgs,
            handler=_handle_search_notes,
            max_calls_per_turn=2,
            source="builtin",
        )
    )
    if include_media:
        registry.register(
            ToolDef(
                name="generate_image",
                description="调用生图工具生成图片（支持 1~5 张、文生图与图生图）。当用户要求画图、生成配图或生图时调用。",
                parameters_model=GenerateImageArgs,
                handler=_handle_generate_image,
                is_heavy_media=True,
                max_calls_per_turn=1,
                source="builtin",
                metadata={"interactive_kind": "media_confirm"},
            )
        )
        registry.register(
            ToolDef(
                name="generate_covers",
                description="为当前小红书笔记生成 1~5 张连贯故事套图（默认 mode='series'，规划 style_guide 与每页 slides 如封面/步骤一/步骤二）或多版封面候选（mode='candidates'）。",
                parameters_model=GenerateCoversArgs,
                handler=_handle_generate_covers,
                is_heavy_media=True,
                max_calls_per_turn=1,
                source="builtin",
                metadata={"interactive_kind": "media_confirm"},
            )
        )
        registry.register(
            ToolDef(
                name="edit_cover",
                description="基于用户选中的已有封面进行定向修改（换背景、调构图或改元素）。",
                parameters_model=EditCoverArgs,
                handler=_handle_edit_cover,
                is_heavy_media=True,
                max_calls_per_turn=1,
                source="builtin",
            )
        )
        registry.register(
            ToolDef(
                name="generate_video",
                description="提交异步视频生成任务（支持文生视频与图生视频）。若用户一次要求多个视频，在 clips 字段中拆出各条分镜供用户确认后逐条生成。",
                parameters_model=GenerateVideoArgs,
                handler=_handle_generate_video,
                is_heavy_media=True,
                requires_approval=True,
                max_calls_per_turn=1,
                source="builtin",
                metadata={"interactive_kind": "media_confirm"},
            )
        )
    return registry


def build_zomeli_registry(*, include_media: bool = True) -> ToolRegistry:
    return register_zomeli_tools(ToolRegistry(), include_media=include_media)


TOOL_CALLING_ADDENDUM = (
    "\n\n【工具调用规范】\n"
    "- 当用户需要调用已注册的工具（如检索参考笔记、知识库查询、外部 MCP 工具、生成图片/封面/视频）时，优先直接通过原生 tool_calls 调用对应工具，不要只口头描述。\n"
    "- 调用 generate_image / generate_covers / generate_video 时，在 title 字段填写 4~16 字与画面内容相关的简洁中文标题（如「奶油风书桌晨光实拍」「蜜桃气泡水倒杯特写」），作为默认文件名与成果标题，不要写「生成图片」「生成视频」这类泛称。\n"
    "- 调用 generate_covers 生成一组图时，默认使用 mode='series'（连续故事套图）：必须填写统一的 style_guide，并在 slides 数组中按 count 数量逐页给出互不相同的分镜（如「封面」「步骤一」「步骤二」「总结」），每页 slides[i].prompt 只写该页独有的画面与构图，严禁把多张图描述混写进 prompt 或在多页重复相同文本；仅在用户明确只要几版不同风格的单一封面候选时用 mode='candidates'。\n"
    "- 调用 generate_video 时，若用户一次要求生成多个视频，请在 clips 中拆出每条视频的分镜标题、画面描述与时长，让用户在确认卡片里选择先生成哪一条。\n"
    "- 支持多步协作：例如可以先调用检索类或外部工具拿到结果，再决定写稿、回复或调用其他工具。\n"
    "- 引用检索到的网页、报道或 PDF 文档链接时，一律使用 Markdown 超链接格式 `[网页标题或文档名](URL)`（例如 `[央视财经：东海县穿戴甲产业链报道](https://...)`），不要直接输出裸 URL。\n"
    "- 如果只是纯文本对话、给选题方向、撰写或修改笔记正文，则不要调用媒体工具，直接按原有 JSON 决策格式返回结果。"
)
