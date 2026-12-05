"""Pluggable MCP module: admin management API + dynamic tool injection into ToolRegistry."""
from __future__ import annotations

import re
import time
from typing import Annotated

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import select

from ...agent_tools import ToolDef, ToolExecutionContext, ToolRegistry, ToolResult
from ...auth import principal
from ...common import timestamp
from ...db import McpServer, now
from ...secrets import decrypt_secret, encrypt_secret, mask_secret, validate_base_url
from ..registry import AgentModule, ModuleContext, ToolBuildContext
from .client import McpError, McpHttpClient

_KEY_RE = re.compile(r"^[a-z0-9_-]{2,40}$")
_SAFE_TOOL_RE = re.compile(r"[^a-zA-Z0-9_-]+")


class McpServerCreate(BaseModel):
    key: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=40)]
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    url: Annotated[str, StringConstraints(strip_whitespace=True, min_length=8, max_length=300)]
    auth_token: str | None = Field(default=None, max_length=1000)
    enabled: bool = True
    requires_approval: bool = False


class McpServerUpdate(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)] | None = None
    url: Annotated[str, StringConstraints(strip_whitespace=True, min_length=8, max_length=300)] | None = None
    auth_token: str | None = Field(default=None, max_length=1000)
    clear_auth: bool = False
    enabled: bool | None = None
    requires_approval: bool | None = None


def _server_json(row: McpServer) -> dict:
    tools = row.cached_tools if isinstance(row.cached_tools, list) else []
    return {
        "id": row.id,
        "key": row.key,
        "name": row.name,
        "url": row.url,
        "transport": row.transport,
        "has_auth": bool(row.auth_header_encrypted),
        "auth_hint": row.auth_hint,
        "enabled": row.enabled,
        "requires_approval": row.requires_approval,
        "tool_count": len(tools),
        "tools": tools,
        "last_synced_at": timestamp(row.last_synced_at) if row.last_synced_at else None,
        "last_error": row.last_error,
        "created_at": timestamp(row.created_at),
        "updated_at": timestamp(row.updated_at),
    }


def _safe_tool_name(server_key: str, remote_name: str) -> str:
    clean_remote = _SAFE_TOOL_RE.sub("_", remote_name).strip("_") or "tool"
    full = f"mcp__{server_key}__{clean_remote}"
    return full[:64]


class McpModule(AgentModule):
    name = "mcp"
    label = "MCP 外部工具"
    description = "接入标准 MCP Server（Streamable HTTP），将外部工具动态注入 Agent 工具箱"
    default_enabled = True

    def __init__(self, *, client_factory=None) -> None:
        self._client_factory = client_factory or (lambda url, token: McpHttpClient(url, auth_token=token))

    def _build_client(self, row: McpServer) -> McpHttpClient:
        token = decrypt_secret(row.auth_header_encrypted)
        return self._client_factory(row.url, token)

    def register_routes(self, ctx: ModuleContext) -> None:
        router = APIRouter()
        scoped_db = ctx.scoped_db

        @router.get("/api/admin/mcp/servers")
        def list_servers(request: Request, db=scoped_db):
            principal(db, request, "admin")
            rows = db.scalars(select(McpServer).order_by(McpServer.created_at.desc(), McpServer.id.desc())).all()
            return [_server_json(row) for row in rows]

        @router.post("/api/admin/mcp/servers", status_code=201)
        def create_server(body: McpServerCreate, request: Request, db=scoped_db):
            principal(db, request, "admin")
            key = body.key.lower()
            if not _KEY_RE.match(key):
                raise HTTPException(422, "标识仅支持 2-40 位小写字母、数字、连字符或下划线")
            existing = db.scalar(select(McpServer).where(McpServer.key == key))
            if existing is not None:
                raise HTTPException(409, f"MCP 标识 {key} 已存在")
            url = validate_base_url(body.url)
            token = (body.auth_token or "").strip()
            row = McpServer(
                key=key,
                name=body.name,
                url=url,
                auth_header_encrypted=encrypt_secret(token) if token else None,
                auth_hint=mask_secret(token) if token else None,
                enabled=body.enabled,
                requires_approval=body.requires_approval,
                cached_tools=[],
                created_at=now(),
                updated_at=now(),
            )
            db.add(row)
            db.commit()
            db.refresh(row)
            return _server_json(row)

        @router.patch("/api/admin/mcp/servers/{server_id}")
        def update_server(server_id: str, body: McpServerUpdate, request: Request, db=scoped_db):
            principal(db, request, "admin")
            row = db.get(McpServer, server_id)
            if row is None:
                raise HTTPException(404, "MCP 服务不存在")
            if body.name is not None:
                row.name = body.name
            if body.url is not None:
                row.url = validate_base_url(body.url)
            if body.clear_auth:
                row.auth_header_encrypted = None
                row.auth_hint = None
            elif body.auth_token is not None and body.auth_token.strip():
                token = body.auth_token.strip()
                row.auth_header_encrypted = encrypt_secret(token)
                row.auth_hint = mask_secret(token)
            if body.enabled is not None:
                row.enabled = body.enabled
            if body.requires_approval is not None:
                row.requires_approval = body.requires_approval
            row.updated_at = now()
            db.commit()
            db.refresh(row)
            return _server_json(row)

        @router.delete("/api/admin/mcp/servers/{server_id}", status_code=204)
        def delete_server(server_id: str, request: Request, db=scoped_db):
            principal(db, request, "admin")
            row = db.get(McpServer, server_id)
            if row is None:
                raise HTTPException(404, "MCP 服务不存在")
            db.delete(row)
            db.commit()

        @router.post("/api/admin/mcp/servers/{server_id}/sync")
        async def sync_server(server_id: str, request: Request, db=scoped_db):
            principal(db, request, "admin")
            row = db.get(McpServer, server_id)
            if row is None:
                raise HTTPException(404, "MCP 服务不存在")
            client = self._build_client(row)
            try:
                tools = await client.list_tools()
            except McpError as exc:
                row.last_error = str(exc)[:300]
                row.updated_at = now()
                db.commit()
                raise HTTPException(502, str(exc)) from None
            row.cached_tools = tools
            row.last_synced_at = now()
            row.last_error = None
            row.updated_at = now()
            db.commit()
            db.refresh(row)
            return _server_json(row)

        ctx.app.include_router(router)

    def register_tools(self, registry: ToolRegistry, ctx: ToolBuildContext) -> None:
        with ctx.sessions() as db:
            servers = db.scalars(select(McpServer).where(McpServer.enabled.is_(True))).all()
            snapshots = [
                {
                    "id": s.id,
                    "key": s.key,
                    "name": s.name,
                    "url": s.url,
                    "token": decrypt_secret(s.auth_header_encrypted),
                    "requires_approval": bool(s.requires_approval),
                    "tools": list(s.cached_tools or []),
                }
                for s in servers
            ]

        for srv in snapshots:
            for item in srv["tools"]:
                remote_name = item.get("name")
                if not isinstance(remote_name, str) or not remote_name:
                    continue
                exposed_name = _safe_tool_name(srv["key"], remote_name)
                schema = item.get("inputSchema") if isinstance(item.get("inputSchema"), dict) else {"type": "object", "properties": {}}
                desc = f"[{srv['name']}] {item.get('description') or remote_name}"

                def _make_handler(server_snap: dict, tool_remote_name: str, tool_exposed_name: str):
                    async def _handler(args: dict, exec_ctx: ToolExecutionContext) -> ToolResult:
                        await exec_ctx.emit_progress(
                            f"正在调用外部工具：{server_snap['name']} / {tool_remote_name}",
                            tool_name=tool_exposed_name,
                        )
                        client = self._client_factory(server_snap["url"], server_snap["token"])
                        started = time.monotonic()
                        try:
                            output = await client.call_tool(tool_remote_name, args if isinstance(args, dict) else {})
                            if exec_ctx.tracer is not None:
                                exec_ctx.tracer.record(
                                    step=f"mcp:{server_snap['key']}:{tool_remote_name}"[:48],
                                    modality="mcp",
                                    provider_key=server_snap["key"],
                                    status="succeeded",
                                    elapsed_ms=int((time.monotonic() - started) * 1000),
                                    request_preview=args,
                                    response_preview=output,
                                )
                            return ToolResult(content=output)
                        except McpError as exc:
                            if exec_ctx.tracer is not None:
                                exec_ctx.tracer.record(
                                    step=f"mcp:{server_snap['key']}:{tool_remote_name}"[:48],
                                    modality="mcp",
                                    provider_key=server_snap["key"],
                                    status="failed",
                                    elapsed_ms=int((time.monotonic() - started) * 1000),
                                    request_preview=args,
                                    error=str(exc),
                                )
                            return ToolResult(content={"error": str(exc)})

                    return _handler

                registry.register(
                    ToolDef(
                        name=exposed_name,
                        description=desc[:500],
                        parameters_schema=schema,
                        handler=_make_handler(srv, remote_name, exposed_name),
                        requires_approval=srv["requires_approval"],
                        max_calls_per_turn=3,
                        source="mcp",
                        metadata={
                            "server_id": srv["id"],
                            "server_key": srv["key"],
                            "server_name": srv["name"],
                            "remote_name": remote_name,
                        },
                    )
                )

    def describe(self, ctx: ModuleContext | None = None) -> dict:
        if ctx is None or ctx.sessions is None:
            return {"server_count": 0}
        try:
            with ctx.sessions() as db:
                rows = db.scalars(select(McpServer).where(McpServer.enabled.is_(True))).all()
                tool_count = sum(len(r.cached_tools or []) for r in rows)
                return {"server_count": len(rows), "tool_count": tool_count}
        except Exception:  # noqa: BLE001
            return {"server_count": 0, "tool_count": 0}
