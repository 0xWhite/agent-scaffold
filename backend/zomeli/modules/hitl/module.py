"""Pluggable Human-in-the-Loop (HITL) module: approval API for paused agent executions."""
from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select

from ...auth import principal
from ...common import timestamp
from ...db import ExecutionApproval, now
from ...i18n import request_locale, translate_progress
from ...store import append_event, get_execution
from ..registry import AgentModule, ModuleContext


class ApprovalResolution(BaseModel):
    decision: Literal["approve", "reject"]
    arguments: dict[str, Any] | None = None
    note: str | None = Field(default=None, max_length=300)


def approval_json(row: ExecutionApproval) -> dict[str, Any]:
    return {
        "id": row.id,
        "execution_id": row.execution_id,
        "tool_call_id": row.tool_call_id,
        "tool_name": row.tool_name,
        "tool_source": row.tool_source,
        "description": row.description,
        "arguments": row.arguments or {},
        "approved_arguments": row.approved_arguments,
        "status": row.status,
        "note": row.note,
        "created_at": timestamp(row.created_at),
        "resolved_at": timestamp(row.resolved_at) if row.resolved_at else None,
    }


class HitlModule(AgentModule):
    name = "hitl"
    label = "人工确认 (HITL)"
    description = "高危或外部工具执行前暂停并弹出确认卡片，支持批准、修改参数或拒绝"
    default_enabled = True

    def register_routes(self, ctx: ModuleContext) -> None:
        router = APIRouter()
        scoped_db = ctx.scoped_db
        worker = ctx.worker

        @router.get("/api/executions/{execution_id}/approvals")
        def list_approvals(execution_id: str, request: Request, db=scoped_db):
            user = principal(db, request)
            get_execution(db, execution_id, user.id)
            rows = db.scalars(
                select(ExecutionApproval)
                .where(ExecutionApproval.execution_id == execution_id, ExecutionApproval.user_id == user.id)
                .order_by(ExecutionApproval.created_at.asc(), ExecutionApproval.id.asc())
            ).all()
            return [approval_json(r) for r in rows]

        @router.post("/api/executions/{execution_id}/approvals/{approval_id}/resolve")
        def resolve_approval(
            execution_id: str,
            approval_id: str,
            body: ApprovalResolution,
            request: Request,
            db=scoped_db,
        ):
            user = principal(db, request)
            execution = get_execution(db, execution_id, user.id)
            approval = db.scalar(
                select(ExecutionApproval).where(
                    ExecutionApproval.id == approval_id,
                    ExecutionApproval.execution_id == execution_id,
                    ExecutionApproval.user_id == user.id,
                )
            )
            if approval is None:
                raise HTTPException(404, "找不到待确认操作")
            if approval.status != "pending":
                raise HTTPException(409, "该操作已被处理，请勿重复提交")
            if execution.status != "waiting_approval":
                raise HTTPException(409, "当前执行不在等待人工确认状态")

            at = now()
            approval.status = "approved" if body.decision == "approve" else "rejected"
            approval.approved_arguments = body.arguments if body.arguments is not None else approval.arguments
            approval.note = body.note.strip() if body.note else None
            approval.resolved_at = at

            resolved_args = approval.approved_arguments if isinstance(approval.approved_arguments, dict) else {}
            exec_locale = (
                "en"
                if (isinstance(execution.payload, dict) and execution.payload.get("locale") == "en")
                or request_locale(request) == "en"
                else "zh"
            )
            if approval.tool_name == "ask_user_input":
                resolved_label = "已提交你的选择" if body.decision == "approve" else "已跳过选项确认"
            elif approval.tool_name in {"generate_video", "generate_covers", "generate_image"}:
                resolved_label = "已确认生成参数" if body.decision == "approve" else "已取消生成"
            else:
                resolved_label = f"{'已批准' if body.decision == 'approve' else '已拒绝'}执行 {approval.tool_name}"
            append_event(
                db,
                execution.id,
                "approval_resolved",
                approval_id=approval.id,
                tool_name=approval.tool_name,
                decision=body.decision,
                label=translate_progress(resolved_label, exec_locale),
                **(
                    {
                        "question": str(resolved_args.get("question") or ""),
                        "selected": list(resolved_args.get("selected") or []),
                        "custom_text": str(resolved_args.get("custom_text") or ""),
                    }
                    if approval.tool_name == "ask_user_input"
                    else {}
                ),
            )
            execution.status = "queued"
            execution.updated_at = at
            db.commit()
            db.refresh(approval)

            if worker is not None and getattr(worker, "wakeup", None) is not None:
                worker.wakeup.notify_worker()
                worker.wakeup.notify_execution(execution.id)
            return approval_json(approval)

        ctx.app.include_router(router)

    def describe(self, ctx: ModuleContext | None = None) -> dict:
        return {"supports_edit_arguments": True}
