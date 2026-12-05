"""Pluggable Tool Discovery module: deferred tool catalog + on-demand tool_search activation."""
from __future__ import annotations

import os
import time
from typing import Any

from pydantic import BaseModel, Field

from ...agent_tools import ToolDef, ToolExecutionContext, ToolRegistry, ToolResult
from ..registry import AgentModule, ModuleContext


class ToolSearchArgs(BaseModel):
    query: str = Field(min_length=1, max_length=180, description="按任务意图、工具名称或来源关键词搜索待加载工具")
    limit: int = Field(default=6, ge=1, le=12, description="最多激活并返回的工具数量")


def _default_threshold() -> int:
    try:
        return max(1, int(os.getenv("ZOMELI_TOOL_DISCOVERY_THRESHOLD", "6")))
    except ValueError:
        return 6


class ToolDiscoveryModule(AgentModule):
    name = "tool_discovery"
    label = "按需工具发现"
    description = "当外部工具较多或启用精选策略时，首轮仅暴露精简目录，通过 tool_search 按需加载完整工具 Schema 以节省 Token"
    default_enabled = True

    def __init__(self, *, threshold: int | None = None) -> None:
        self._threshold = threshold

    @property
    def threshold(self) -> int:
        return self._threshold if self._threshold is not None else _default_threshold()

    def prepare_registry(self, registry: ToolRegistry, *, policy: str = "auto") -> str | None:
        """Apply deferral policy to registry, register tool_search if needed, and return prompt catalog."""
        if policy == "all":
            return None

        mcp_tools = [t for t in registry.list_tools() if t.source == "mcp"]
        if policy == "curated" or len(mcp_tools) >= self.threshold:
            for tool in mcp_tools:
                registry.mark_deferred(tool.name, True)

        deferred = registry.deferred_tools()
        if not deferred:
            return None

        async def _handle_tool_search(args: ToolSearchArgs, exec_ctx: ToolExecutionContext) -> ToolResult:
            started = time.monotonic()
            matches = registry.search_deferred(args.query, limit=args.limit)
            activated: list[dict[str, str]] = []
            for tool in matches:
                registry.activate_tool(tool.name)
                activated.append({
                    "name": tool.name,
                    "source": tool.source,
                    "description": tool.description[:180],
                })
            if exec_ctx.tracer is not None:
                exec_ctx.tracer.record(
                    step="tool:tool_search",
                    modality="tool_discovery",
                    provider_key="tool_discovery",
                    status="succeeded",
                    elapsed_ms=int((time.monotonic() - started) * 1000),
                    unit_count=len(activated),
                    request_preview=args.query,
                    response_preview=", ".join(item["name"] for item in activated) or "no_match",
                )
            if activated:
                await exec_ctx.emit_progress(
                    f"已按需加载 {len(activated)} 个工具",
                    tool_name="tool_search",
                )
            return ToolResult(
                content={
                    "activated": activated,
                    "hint": "以上工具的完整参数 Schema 已在下一轮生效，可直接调用。" if activated else "未找到匹配工具，可换个关键词重试。",
                }
            )

        registry.register(
            ToolDef(
                name="tool_search",
                description="按关键词搜索并激活延迟加载的扩展工具（命中后下一轮即可直接调用这些工具）。",
                parameters_model=ToolSearchArgs,
                handler=_handle_tool_search,
                max_calls_per_turn=3,
                source="tool_discovery",
            )
        )

        lines = [
            f"- `{tool.name}`（{tool.source}）：{tool.description[:90]}"
            for tool in deferred[:24]
        ]
        more = f"\n（另有 {len(deferred) - 24} 个工具可通过 tool_search 检索）" if len(deferred) > 24 else ""
        return (
            "【可按需发现的扩展工具目录】如需使用以下工具，请先调用 `tool_search` 加载其完整参数定义：\n"
            + "\n".join(lines)
            + more
        )

    def describe(self, ctx: ModuleContext | None = None) -> dict[str, Any]:
        return {"threshold": self.threshold}
