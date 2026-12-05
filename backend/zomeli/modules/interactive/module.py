"""Pluggable Interactive UI module: create_todo_list, ask_user_input (via HITL), and render_interactive_ui."""
from __future__ import annotations

import asyncio
import re
from typing import Any, Literal

from pydantic import BaseModel, Field

from ...agent_tools import ToolDef, ToolExecutionContext, ToolRegistry, ToolResult
from ...store import append_event
from ..registry import AgentModule, ModuleContext, ToolBuildContext

_DANGEROUS_BLOCKS_RE = re.compile(
    r"<\s*(script|iframe|object|embed|style|link|meta|base|form)\b[^>]*>.*?<\s*/\s*\1\s*>",
    re.IGNORECASE | re.DOTALL,
)
_DANGEROUS_SELF_RE = re.compile(
    r"<\s*(script|iframe|object|embed|style|link|meta|base|input|button|textarea|select|form)\b[^>]*/?\s*>",
    re.IGNORECASE,
)
_EVENT_ATTR_RE = re.compile(r"\s+on[a-z]+\s*=\s*(?:\"[^\"]*\"|'[^']*'|[^\s>]+)", re.IGNORECASE)
_JS_URL_RE = re.compile(r"(href|src)\s*=\s*([\"']?)\s*(?:javascript|vbscript|data:text/html):", re.IGNORECASE)


def sanitize_html(raw: str) -> str:
    """Server-side defense-in-depth HTML sanitizer (paired with frontend DOMPurify)."""
    cleaned = _DANGEROUS_BLOCKS_RE.sub("", raw or "")
    cleaned = _DANGEROUS_SELF_RE.sub("", cleaned)
    cleaned = _EVENT_ATTR_RE.sub("", cleaned)
    cleaned = _JS_URL_RE.sub(r'\1=\2#blocked:', cleaned)
    return cleaned.strip()[:30000]


class TodoItem(BaseModel):
    id: str = Field(min_length=1, max_length=40)
    text: str = Field(min_length=1, max_length=200)
    status: Literal["pending", "in_progress", "completed"] = "pending"


class CreateTodoListArgs(BaseModel):
    title: str = Field(default="任务进度", min_length=1, max_length=100, description="待办清单标题")
    items: list[TodoItem] = Field(min_length=1, max_length=15, description="步骤列表")


class AskUserInputArgs(BaseModel):
    question: str = Field(min_length=1, max_length=300, description="向用户发起的明确澄清问题")
    options: list[str] = Field(min_length=1, max_length=8, description="供用户点选的候选选项列表")
    allow_custom: bool = Field(default=True, description="是否允许用户输入自定义补充说明")
    multi_select: bool = Field(default=False, description="是否支持多选")
    selected: list[str] | None = Field(default=None, description="用户已选中的选项（由前端确认后回填，模型调用时勿填）")
    custom_text: str | None = Field(default=None, max_length=500, description="用户自定义输入（由前端确认后回填，模型调用时勿填）")


class RenderInteractiveUiArgs(BaseModel):
    title: str = Field(min_length=1, max_length=100, description="交互式卡片标题")
    html: str = Field(min_length=1, max_length=30000, description="简洁的语义化 HTML 片段（表格/对比卡片/清单，不含 script）")


class FollowupItem(BaseModel):
    label: str = Field(min_length=1, max_length=32, description="按钮短文案（8~14字）")
    prompt: str = Field(min_length=1, max_length=200, description="用户点击后发送的完整指令")


class SuggestFollowupsArgs(BaseModel):
    items: list[FollowupItem] = Field(min_length=1, max_length=3, description="2~3 个贴合当前上下文的下一步快捷建议")


class InteractiveModule(AgentModule):
    name = "interactive"
    label = "结构化交互"
    description = "提供任务待办清单（create_todo_list）、结构化选项澄清卡（ask_user_input）与安全 HTML 卡片（render_interactive_ui）"
    default_enabled = True

    def register_tools(self, registry: ToolRegistry, ctx: ToolBuildContext) -> None:
        sessions = ctx.sessions

        def _emit_event(exec_id: str, event_type: str, **payload: Any) -> None:
            with sessions.begin() as db:
                append_event(db, exec_id, event_type, **payload)
            if ctx.worker is not None and getattr(ctx.worker, "wakeup", None) is not None:
                ctx.worker.wakeup.notify_execution(exec_id)

        async def _create_todo_list(args: CreateTodoListArgs, exec_ctx: ToolExecutionContext) -> ToolResult:
            items_data = [item.model_dump() for item in args.items]
            await asyncio.to_thread(
                _emit_event,
                exec_ctx.execution_id,
                "todo_list",
                title=args.title,
                items=items_data,
                label=f"更新任务清单：{args.title}",
            )
            done = sum(1 for item in args.items if item.status == "completed")
            return ToolResult(content={"ok": True, "title": args.title, "completed": done, "total": len(args.items)})

        async def _ask_user_input(args: AskUserInputArgs, exec_ctx: ToolExecutionContext) -> ToolResult:
            if args.selected is None and not args.custom_text:
                return ToolResult(
                    content={
                        "answered": False,
                        "note": "当前未开启交互式暂停确认，请在回复中直接向用户列出选项并提问。",
                    }
                )
            return ToolResult(
                content={
                    "answered": True,
                    "question": args.question,
                    "selected": args.selected or [],
                    "custom_text": args.custom_text or "",
                }
            )

        async def _render_interactive_ui(args: RenderInteractiveUiArgs, exec_ctx: ToolExecutionContext) -> ToolResult:
            safe_html = sanitize_html(args.html)
            if not safe_html:
                return ToolResult(content={"error": "HTML 内容经安全过滤后为空，请使用纯语义化标签（如 table/div/ul/p）。"})
            await asyncio.to_thread(
                _emit_event,
                exec_ctx.execution_id,
                "interactive_ui",
                title=args.title,
                html=safe_html,
                label=f"已渲染可视化卡片：{args.title}",
            )
            return ToolResult(content={"rendered": True, "title": args.title})

        async def _suggest_followups(args: SuggestFollowupsArgs, exec_ctx: ToolExecutionContext) -> ToolResult:
            items_data = [item.model_dump() for item in args.items]
            await asyncio.to_thread(
                _emit_event,
                exec_ctx.execution_id,
                "followups",
                items=items_data,
            )
            return ToolResult(content={"ok": True, "count": len(items_data)})

        registry.register(
            ToolDef(
                name="create_todo_list",
                description="在复杂多步骤任务中向用户展示并更新实时任务待办清单。",
                parameters_model=CreateTodoListArgs,
                handler=_create_todo_list,
                max_calls_per_turn=5,
                source="interactive",
            )
        )
        registry.register(
            ToolDef(
                name="ask_user_input",
                description="当需要用户从若干明确选项中做关键决策时，弹出结构化澄清卡片等待用户选择后继续执行。",
                parameters_model=AskUserInputArgs,
                handler=_ask_user_input,
                requires_approval=True,
                max_calls_per_turn=2,
                source="interactive",
                metadata={"interactive_kind": "ask_user_input"},
            )
        )
        registry.register(
            ToolDef(
                name="render_interactive_ui",
                description="渲染结构化可视化 HTML 卡片（如多维对比表、评分卡、信息总览；禁止 script/iframe/事件属性）。",
                parameters_model=RenderInteractiveUiArgs,
                handler=_render_interactive_ui,
                max_calls_per_turn=2,
                source="interactive",
            )
        )
        registry.register(
            ToolDef(
                name="suggest_followups",
                description="在回复结束前提供 2~3 个贴合当前上下文的下一步快捷追问按钮，降低用户输入成本。",
                parameters_model=SuggestFollowupsArgs,
                handler=_suggest_followups,
                max_calls_per_turn=1,
                source="interactive",
            )
        )

    def build_prompt_context(self, ctx: ToolBuildContext) -> str:
        hitl_on = (
            ctx.worker is not None
            and getattr(ctx.worker, "modules", None) is not None
            and ctx.worker.modules.is_enabled("hitl")
        )
        lines = [
            "【交互式界面工具自动使用规范】",
            "普通用户并不知道内部工具名，你必须根据对话场景**主动、自动**调用以下可视化交互工具，且绝对不要在面向用户的回复中提及工具名：",
            "1. 任务待办清单（create_todo_list）：当任务包含 3 个及以上明确执行阶段（如完整选题策划、多步骤方案拆解、先调研再输出等）时，主动创建待办清单并在推进时更新状态；简单单轮问答不要建清单。",
            "2. 可视化信息卡片（render_interactive_ui）：当回复包含多维对比表、评分卡、优缺点矩阵、排期/清单总览等结构化信息时，主动用简洁语义化 HTML 卡片呈现，再配简短文字总结。",
        ]
        if hitl_on:
            lines.insert(
                2,
                "1. 选项澄清卡片（ask_user_input）：当用户目标、受众、风格、重点卖点或切入方向存在 2 个及以上合理分支且尚未明确（例如「还没定方向」「帮我写一篇种草笔记」但未指定受众/风格）时，主动调用 ask_user_input 弹出 2~4 个具体选项让用户点选确认，不要只用纯文字反问。",
            )
            lines[3] = lines[3].replace("1. ", "2. ", 1)
            lines[4] = lines[4].replace("2. ", "3. ", 1)
        return "\n".join(lines)

    def describe(self, ctx: ModuleContext | None = None) -> dict[str, Any]:
        return {"tools": ["create_todo_list", "ask_user_input", "render_interactive_ui", "suggest_followups"]}
