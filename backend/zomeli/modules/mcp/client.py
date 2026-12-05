"""Lightweight MCP Streamable HTTP / JSON-RPC 2.0 client."""
from __future__ import annotations

import json
from contextlib import suppress
from typing import Any

import httpx


class McpError(RuntimeError):
    """Raised when an MCP server returns an error or unreachable response."""


def _parse_jsonrpc_response(response: httpx.Response) -> dict[str, Any]:
    if response.status_code >= 400:
        detail = response.text.strip()[:240]
        raise McpError(f"MCP 服务返回 HTTP {response.status_code}: {detail}")
    content_type = (response.headers.get("content-type") or "").lower()
    if "text/event-stream" in content_type:
        last_payload: dict[str, Any] | None = None
        for raw_line in response.text.splitlines():
            line = raw_line.strip()
            if not line.startswith("data:"):
                continue
            data_str = line[5:].strip()
            if not data_str or data_str == "[DONE]":
                continue
            try:
                parsed = json.loads(data_str)
            except json.JSONDecodeError:
                continue
            if isinstance(parsed, dict) and ("result" in parsed or "error" in parsed):
                last_payload = parsed
        if last_payload is None:
            raise McpError("MCP SSE 响应中未找到有效 JSON-RPC 结果")
        payload = last_payload
    else:
        try:
            payload = response.json()
        except ValueError as exc:
            raise McpError(f"MCP 返回了无效 JSON：{exc}") from exc
        if not isinstance(payload, dict):
            raise McpError("MCP 返回格式无效")
    if "error" in payload and payload["error"] is not None:
        err = payload["error"]
        msg = err.get("message") if isinstance(err, dict) else str(err)
        raise McpError(f"MCP 错误：{msg}")
    return payload.get("result") if isinstance(payload.get("result"), dict) else {"value": payload.get("result")}


class McpHttpClient:
    """Async MCP client over Streamable HTTP (JSON-RPC 2.0 + optional SSE responses)."""

    def __init__(
        self,
        url: str,
        *,
        auth_token: str | None = None,
        timeout: float = 20.0,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.url = url.strip()
        self.auth_token = auth_token.strip() if auth_token else None
        self.timeout = timeout
        self._transport = transport
        self._session_id: str | None = None
        self._seq = 0

    def _headers(self) -> dict[str, str]:
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        }
        if self.auth_token:
            if ":" in self.auth_token and not self.auth_token.lower().startswith("bearer "):
                key, val = self.auth_token.split(":", 1)
                headers[key.strip()] = val.strip()
            elif self.auth_token.lower().startswith("bearer "):
                headers["Authorization"] = self.auth_token
            else:
                headers["Authorization"] = f"Bearer {self.auth_token}"
        if self._session_id:
            headers["Mcp-Session-Id"] = self._session_id
        return headers

    def _next_id(self) -> int:
        self._seq += 1
        return self._seq

    async def _rpc(self, client: httpx.AsyncClient, method: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        body: dict[str, Any] = {"jsonrpc": "2.0", "id": self._next_id(), "method": method}
        if params is not None:
            body["params"] = params
        try:
            response = await client.post(self.url, json=body, headers=self._headers())
        except httpx.HTTPError as exc:
            raise McpError(f"无法连接 MCP 服务：{exc}") from exc
        session_id = response.headers.get("mcp-session-id") or response.headers.get("Mcp-Session-Id")
        if session_id:
            self._session_id = session_id
        return _parse_jsonrpc_response(response)

    async def _initialize(self, client: httpx.AsyncClient) -> None:
        with suppress(McpError):
            await self._rpc(
                client,
                "initialize",
                {
                    "protocolVersion": "2024-11-05",
                    "capabilities": {},
                    "clientInfo": {"name": "zomeli-agent", "version": "0.1.0"},
                },
            )

    async def list_tools(self) -> list[dict[str, Any]]:
        async with httpx.AsyncClient(timeout=self.timeout, transport=self._transport) as client:
            await self._initialize(client)
            result = await self._rpc(client, "tools/list", {})
        raw_tools = result.get("tools") or []
        normalized: list[dict[str, Any]] = []
        for item in raw_tools:
            if not isinstance(item, dict) or not isinstance(item.get("name"), str):
                continue
            schema = item.get("inputSchema") or item.get("input_schema") or {"type": "object", "properties": {}}
            if not isinstance(schema, dict):
                schema = {"type": "object", "properties": {}}
            normalized.append(
                {
                    "name": item["name"].strip(),
                    "description": str(item.get("description") or "").strip()[:500],
                    "inputSchema": schema,
                }
            )
        return normalized

    async def call_tool(self, name: str, arguments: dict[str, Any] | None = None) -> dict[str, Any] | str:
        async with httpx.AsyncClient(timeout=self.timeout, transport=self._transport) as client:
            await self._initialize(client)
            result = await self._rpc(client, "tools/call", {"name": name, "arguments": arguments or {}})
        is_error = bool(result.get("isError"))
        content = result.get("content")
        if isinstance(content, list):
            parts: list[str] = []
            for block in content:
                if not isinstance(block, dict):
                    parts.append(str(block))
                elif block.get("type") == "text" and isinstance(block.get("text"), str):
                    parts.append(block["text"])
                else:
                    parts.append(json.dumps(block, ensure_ascii=False))
            text = "\n".join(p for p in parts if p).strip()
            if is_error:
                raise McpError(text or f"MCP 工具 {name} 返回错误")
            return text or json.dumps(result, ensure_ascii=False)
        if is_error:
            raise McpError(str(result))
        return result
