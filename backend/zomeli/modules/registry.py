"""Pluggable module registry for optional agent capabilities (MCP, RAG, HITL, media, etc.)."""
from __future__ import annotations

import inspect
import logging
import os
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from fastapi import FastAPI

    from ..agent_tools import ToolRegistry

logger = logging.getLogger(__name__)


@dataclass
class ModuleContext:
    """Shared runtime context passed to optional modules during app setup and lifecycle."""

    app: FastAPI
    scoped_db: Any
    sessions: Any
    worker: Any
    extra: dict[str, Any] = field(default_factory=dict)


@dataclass
class ToolBuildContext:
    """Per-execution context passed when modules register dynamic tools for an agent turn."""

    execution_id: str
    user_id: str
    conversation_id: str
    sessions: Any
    worker: Any
    settings: dict[str, str] = field(default_factory=dict)
    payload: dict[str, Any] = field(default_factory=dict)
    user_text: str = ""
    extra: dict[str, Any] = field(default_factory=dict)


@dataclass
class ExecutionCompletedContext:
    """Post-execution context passed to modules after an agent turn completes."""

    execution_id: str
    user_id: str
    conversation_id: str
    user_text: str
    assistant_text: str
    sessions: Any
    worker: Any
    settings: dict[str, str] = field(default_factory=dict)
    text_model: Any = None


class AgentModule:
    """Base protocol for an optional, pluggable capability module."""

    name: str = ""
    label: str = ""
    description: str = ""
    default_enabled: bool = True

    def register_routes(self, ctx: ModuleContext) -> None:
        """Mount FastAPI routers onto ctx.app when this module is enabled."""

    def register_tools(self, registry: ToolRegistry, ctx: ToolBuildContext) -> Any:
        """Register agent tools (sync or async) into the per-turn ToolRegistry."""

    def build_prompt_context(self, ctx: ToolBuildContext) -> Any:
        """Optional hook returning prompt context snippet(s) injected into the turn system prompt."""
        return None

    def on_execution_completed(self, ctx: ExecutionCompletedContext) -> Any:
        """Optional hook called after an execution finishes successfully."""
        return None

    def startup(self, ctx: ModuleContext) -> Any:
        """Optional startup hook (sync or async) called inside FastAPI lifespan."""

    def shutdown(self, ctx: ModuleContext) -> Any:
        """Optional shutdown hook (sync or async) called inside FastAPI lifespan."""

    def describe(self, ctx: ModuleContext | None = None) -> dict[str, Any]:
        """Return optional capability metadata exposed via /api/capabilities."""
        return {}


def _parse_csv_env(env_name: str) -> set[str] | None:
    raw = os.getenv(env_name)
    if raw is None:
        return None
    cleaned = raw.strip()
    if not cleaned:
        return None
    if cleaned == "*":
        return {"*"}
    return {item.strip().lower() for item in cleaned.split(",") if item.strip()}


class ModuleRegistry:
    """Manages optional agent modules, feature flags, route mounting, and dynamic tool registration."""

    def __init__(
        self,
        *,
        enabled_modules: set[str] | list[str] | tuple[str, ...] | None = None,
        disabled_modules: set[str] | list[str] | tuple[str, ...] | None = None,
    ) -> None:
        self._modules: dict[str, AgentModule] = {}
        self._explicit_enabled: set[str] | None = (
            {m.strip().lower() for m in enabled_modules if m.strip()}
            if enabled_modules is not None
            else _parse_csv_env("ZOMELI_ENABLED_MODULES")
        )
        self._explicit_disabled: set[str] = (
            {m.strip().lower() for m in disabled_modules if m.strip()}
            if disabled_modules is not None
            else (_parse_csv_env("ZOMELI_DISABLED_MODULES") or set())
        )
        self._ctx: ModuleContext | None = None

    def register(self, module: AgentModule) -> AgentModule:
        key = module.name.strip().lower()
        if not key:
            raise ValueError("AgentModule must define a non-empty name")
        self._modules[key] = module
        return module

    def get(self, name: str) -> AgentModule | None:
        return self._modules.get(name.strip().lower())

    def is_enabled(self, name: str) -> bool:
        key = name.strip().lower()
        module = self._modules.get(key)
        if module is None:
            return False
        if key in self._explicit_disabled:
            return False
        if self._explicit_enabled is None or "*" in self._explicit_enabled:
            return bool(module.default_enabled)
        return key in self._explicit_enabled

    def enabled_modules(self) -> list[AgentModule]:
        return [mod for key, mod in self._modules.items() if self.is_enabled(key)]

    def mount_routes(self, ctx: ModuleContext) -> None:
        self._ctx = ctx
        for mod in self.enabled_modules():
            mod.register_routes(ctx)

    async def populate_tools(self, registry: ToolRegistry, ctx: ToolBuildContext) -> None:
        for mod in self.enabled_modules():
            try:
                result = mod.register_tools(registry, ctx)
                if inspect.isawaitable(result):
                    await result
            except Exception:  # noqa: BLE001 - A failing optional module must not break core agent turns.
                logger.warning("Module %s failed to register tools", mod.name, exc_info=True)

    async def collect_prompt_context(self, ctx: ToolBuildContext) -> list[str]:
        sections: list[str] = []
        for mod in self.enabled_modules():
            try:
                result = mod.build_prompt_context(ctx)
                if inspect.isawaitable(result):
                    result = await result
                if isinstance(result, str) and result.strip():
                    sections.append(result.strip())
                elif isinstance(result, (list, tuple)):
                    for item in result:
                        if isinstance(item, str) and item.strip():
                            sections.append(item.strip())
            except Exception:  # noqa: BLE001 - Optional prompt context must not break core turns.
                logger.warning("Module %s failed to build prompt context", mod.name, exc_info=True)
        return sections

    async def notify_execution_completed(self, ctx: ExecutionCompletedContext) -> None:
        for mod in self.enabled_modules():
            try:
                result = mod.on_execution_completed(ctx)
                if inspect.isawaitable(result):
                    await result
            except Exception:  # noqa: BLE001 - Post-execution hooks must never fail a completed turn.
                logger.warning("Module %s failed in on_execution_completed", mod.name, exc_info=True)

    async def startup(self, ctx: ModuleContext) -> None:
        self._ctx = ctx
        for mod in self.enabled_modules():
            try:
                result = mod.startup(ctx)
                if inspect.isawaitable(result):
                    await result
            except Exception:  # noqa: BLE001
                logger.warning("Module %s failed during startup", mod.name, exc_info=True)

    async def shutdown(self, ctx: ModuleContext) -> None:
        for mod in reversed(self.enabled_modules()):
            try:
                result = mod.shutdown(ctx)
                if inspect.isawaitable(result):
                    await result
            except Exception:  # noqa: BLE001
                logger.warning("Module %s failed during shutdown", mod.name, exc_info=True)

    def capabilities(self, ctx: ModuleContext | None = None) -> dict[str, Any]:
        target_ctx = ctx or self._ctx
        enabled_names: list[str] = []
        available: list[dict[str, Any]] = []
        details: dict[str, Any] = {}
        for key, mod in self._modules.items():
            enabled = self.is_enabled(key)
            if enabled:
                enabled_names.append(key)
                try:
                    info = mod.describe(target_ctx) or {}
                except Exception:  # noqa: BLE001
                    logger.warning("Module %s failed to describe capabilities", key, exc_info=True)
                    info = {}
                details[key] = info
            available.append(
                {
                    "name": key,
                    "label": mod.label or key,
                    "description": mod.description,
                    "enabled": enabled,
                }
            )
        return {
            "modules": enabled_names,
            "available": available,
            "details": details,
        }
