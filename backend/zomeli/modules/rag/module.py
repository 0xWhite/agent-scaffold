"""Pluggable RAG (Knowledge Base) module: user & admin knowledge APIs + search_knowledge agent tool."""
from __future__ import annotations

import time
from typing import Annotated, Literal

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import delete, func, select

from ...agent_tools import ToolDef, ToolExecutionContext, ToolRegistry, ToolResult
from ...ai_settings import active_settings
from ...auth import principal
from ...common import safe_filename, timestamp
from ...db import AdminAccount, RagChunk, RagDocument, RagDocumentGrant, User, now
from ...provider_catalog import effective_provider_specs, resolve_slot_spec
from ..registry import AgentModule, ModuleContext, ToolBuildContext
from .chunker import chunk_text, extract_document_text
from .retriever import EmbeddingClient, hybrid_search


class RagTextCreate(BaseModel):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200_000)]


class RagTextUpdate(BaseModel):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)] | None = None
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200_000)] | None = None


class AdminRagTextCreate(RagTextCreate):
    scope: Literal["global", "restricted"] = "global"
    user_ids: list[str] = Field(default_factory=list, max_length=500)


class AdminRagUpdate(BaseModel):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)] | None = None
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200_000)] | None = None
    scope: Literal["global", "restricted"] | None = None
    user_ids: list[str] | None = Field(default=None, max_length=500)


class RagSearchRequest(BaseModel):
    query: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
    top_k: int = Field(default=5, ge=1, le=10)


class SearchKnowledgeArgs(BaseModel):
    query: str = Field(min_length=1, max_length=300, description="要在知识库中检索的关键词或问题")
    top_k: int = Field(default=5, ge=1, le=8, description="返回最相关的片段数量，默认 5")


def _doc_json(row: RagDocument, *, viewer_user_id: str | None = None) -> dict:
    readonly = viewer_user_id is not None and (row.scope != "personal" or row.user_id != viewer_user_id)
    return {
        "id": row.id,
        "scope": row.scope,
        "readonly": readonly,
        "title": row.title,
        "filename": row.filename,
        "mime": row.mime,
        "size": row.size,
        "status": row.status,
        "chunk_count": row.chunk_count,
        "embedding_model": row.embedding_model,
        "error": row.error,
        "created_at": timestamp(row.created_at),
        "updated_at": timestamp(row.updated_at),
    }


def _sync_grants(db, doc_id: str, user_ids: list[str]) -> list[dict]:
    cleaned = list(dict.fromkeys(uid.strip() for uid in user_ids if uid and uid.strip()))
    db.execute(delete(RagDocumentGrant).where(RagDocumentGrant.document_id == doc_id))
    if not cleaned:
        return []
    users = db.scalars(select(User).where(User.id.in_(cleaned))).all()
    at = now()
    for user in users:
        db.add(RagDocumentGrant(document_id=doc_id, user_id=user.id, created_at=at))
    return [{"id": u.id, "email": u.email} for u in users]


def _admin_doc_list_json(db, rows: list[RagDocument]) -> list[dict]:
    if not rows:
        return []
    doc_ids = [r.id for r in rows]
    owner_ids = {r.user_id for r in rows if r.user_id}
    admin_ids = {r.created_by_admin_id for r in rows if r.created_by_admin_id}

    owners = {u.id: u.email for u in db.scalars(select(User).where(User.id.in_(owner_ids))).all()} if owner_ids else {}
    admins = {
        a.id: a.email for a in db.scalars(select(AdminAccount).where(AdminAccount.id.in_(admin_ids))).all()
    } if admin_ids else {}

    grant_rows = db.execute(
        select(RagDocumentGrant.document_id, User.id, User.email)
        .join(User, User.id == RagDocumentGrant.user_id)
        .where(RagDocumentGrant.document_id.in_(doc_ids))
        .order_by(User.email.asc())
    ).all()
    grants_by_doc: dict[str, list[dict]] = {}
    for doc_id, uid, email in grant_rows:
        grants_by_doc.setdefault(doc_id, []).append({"id": uid, "email": email})

    result = []
    for row in rows:
        base = _doc_json(row)
        base.update(
            {
                "owner_user_id": row.user_id,
                "owner_email": owners.get(row.user_id) if row.user_id else None,
                "admin_email": admins.get(row.created_by_admin_id) if row.created_by_admin_id else None,
                "granted_users": grants_by_doc.get(row.id, []),
            }
        )
        result.append(base)
    return result


class RagModule(AgentModule):
    name = "rag"
    label = "知识库 (RAG)"
    description = "长文档上传、切分、向量/混合检索，支持个人知识库与后台公共/授权知识库"
    default_enabled = True

    def __init__(self, *, embedder_factory=None) -> None:
        self._embedder_factory = embedder_factory
        self._worker = None

    def _resolve_embedder(self, db, worker=None) -> EmbeddingClient:
        if self._embedder_factory is not None:
            return self._embedder_factory()
        active_worker = worker or self._worker
        try:
            settings = active_settings(db)
            configured_model = (settings.get("model.embedding") or "").strip()
            if active_worker is not None:
                specs = effective_provider_specs(db, active_worker)
                spec = resolve_slot_spec(db, specs, settings, "embedding", "embedding")
                model_name = configured_model or (spec.get("default_model") or "")
                if spec and model_name and spec.get("base_url") and spec.get("api_key"):
                    return EmbeddingClient(
                        base_url=spec["base_url"],
                        api_key=spec["api_key"],
                        model=model_name,
                    )
        except Exception:  # noqa: BLE001 - Fall back to env EmbeddingClient safely.
            pass
        return EmbeddingClient()

    async def _index_document(
        self,
        db,
        *,
        user_id: str | None,
        scope: str = "personal",
        admin_id: str | None = None,
        grant_user_ids: list[str] | None = None,
        title: str,
        filename: str,
        mime: str,
        size: int,
        text: str,
    ) -> RagDocument:
        pieces = chunk_text(text)
        if not pieces:
            raise HTTPException(422, "文档切分后无有效文本")
        embedder = self._resolve_embedder(db)
        vectors: list[list[float]] | None = None
        if embedder.ready:
            all_vecs: list[list[float]] = []
            ok = True
            for i in range(0, len(pieces), 32):
                batch = await embedder.embed(pieces[i : i + 32])
                if batch is None:
                    ok = False
                    break
                all_vecs.extend(batch)
            if ok and len(all_vecs) == len(pieces):
                vectors = all_vecs

        doc = RagDocument(
            user_id=user_id,
            scope=scope,
            created_by_admin_id=admin_id,
            title=title[:200],
            filename=filename[:200],
            mime=mime[:80],
            size=size,
            status="ready",
            chunk_count=len(pieces),
            embedding_model=embedder.model if vectors is not None else None,
            created_at=now(),
            updated_at=now(),
        )
        db.add(doc)
        db.flush()

        for idx, piece in enumerate(pieces):
            db.add(
                RagChunk(
                    document_id=doc.id,
                    user_id=user_id,
                    chunk_index=idx,
                    content=piece,
                    token_estimate=max(1, len(piece) // 2),
                    embedding=vectors[idx] if vectors is not None else None,
                    created_at=now(),
                )
            )
        if scope == "restricted" and grant_user_ids:
            _sync_grants(db, doc.id, grant_user_ids)
        db.commit()
        db.refresh(doc)
        return doc

    async def _reindex_doc(self, db, doc: RagDocument, embedder: EmbeddingClient) -> bool:
        chunks = db.scalars(
            select(RagChunk).where(RagChunk.document_id == doc.id).order_by(RagChunk.chunk_index.asc())
        ).all()
        if not chunks:
            return True
        texts = [c.content for c in chunks]
        all_vecs: list[list[float]] = []
        for i in range(0, len(texts), 32):
            batch = await embedder.embed(texts[i : i + 32])
            if batch is None:
                return False
            all_vecs.extend(batch)
        if len(all_vecs) != len(chunks):
            return False
        for chunk, vec in zip(chunks, all_vecs, strict=False):
            chunk.embedding = vec
        doc.embedding_model = embedder.model
        doc.updated_at = now()
        return True

    async def _replace_content(self, db, doc: RagDocument, text: str) -> None:
        pieces = chunk_text(text)
        if not pieces:
            raise HTTPException(422, "文档切分后无有效文本")
        embedder = self._resolve_embedder(db)
        vectors: list[list[float]] | None = None
        if embedder.ready:
            all_vecs: list[list[float]] = []
            ok = True
            for i in range(0, len(pieces), 32):
                batch = await embedder.embed(pieces[i : i + 32])
                if batch is None:
                    ok = False
                    break
                all_vecs.extend(batch)
            if ok and len(all_vecs) == len(pieces):
                vectors = all_vecs

        db.execute(delete(RagChunk).where(RagChunk.document_id == doc.id))
        at = now()
        for idx, piece in enumerate(pieces):
            db.add(
                RagChunk(
                    document_id=doc.id,
                    user_id=doc.user_id,
                    chunk_index=idx,
                    content=piece,
                    token_estimate=max(1, len(piece) // 2),
                    embedding=vectors[idx] if vectors is not None else None,
                    created_at=at,
                )
            )
        doc.size = len(text.encode("utf-8"))
        doc.chunk_count = len(pieces)
        doc.embedding_model = embedder.model if vectors is not None else None
        doc.updated_at = at

    def register_routes(self, ctx: ModuleContext) -> None:
        self._worker = ctx.worker
        router = APIRouter()
        scoped_db = ctx.scoped_db
        uploaded_file = File()

        # ---------- User routes (personal documents only; shared/global docs are retrieved invisibly) ----------
        @router.get("/api/rag/documents")
        def list_documents(request: Request, db=scoped_db):
            user = principal(db, request)
            rows = db.scalars(
                select(RagDocument)
                .where(RagDocument.scope == "personal", RagDocument.user_id == user.id)
                .order_by(RagDocument.created_at.desc(), RagDocument.id.desc())
                .limit(200)
            ).all()
            return [_doc_json(r, viewer_user_id=user.id) for r in rows]

        @router.post("/api/rag/documents", status_code=201)
        async def upload_document(request: Request, file: UploadFile = uploaded_file, db=scoped_db):
            user = principal(db, request)
            filename = safe_filename(file.filename or "document.txt", "document.txt")
            data = await file.read()
            mime, text = extract_document_text(filename, data)
            title = filename.rsplit(".", 1)[0] or filename
            doc = await self._index_document(
                db,
                user_id=user.id,
                scope="personal",
                title=title,
                filename=filename,
                mime=mime,
                size=len(data),
                text=text,
            )
            return _doc_json(doc, viewer_user_id=user.id)

        @router.post("/api/rag/documents/text", status_code=201)
        async def create_text_document(body: RagTextCreate, request: Request, db=scoped_db):
            user = principal(db, request)
            raw_bytes = body.content.encode("utf-8")
            doc = await self._index_document(
                db,
                user_id=user.id,
                scope="personal",
                title=body.title,
                filename=f"{safe_filename(body.title, 'note')}.md",
                mime="text/markdown",
                size=len(raw_bytes),
                text=body.content,
            )
            return _doc_json(doc, viewer_user_id=user.id)

        @router.get("/api/rag/documents/{doc_id}")
        def get_document(doc_id: str, request: Request, db=scoped_db):
            user = principal(db, request)
            doc = db.scalar(
                select(RagDocument).where(
                    RagDocument.id == doc_id,
                    RagDocument.scope == "personal",
                    RagDocument.user_id == user.id,
                )
            )
            if doc is None:
                raise HTTPException(404, "知识库文档不存在")
            chunks = db.scalars(
                select(RagChunk)
                .where(RagChunk.document_id == doc.id)
                .order_by(RagChunk.chunk_index.asc())
                .limit(200)
            ).all()
            return {
                **_doc_json(doc, viewer_user_id=user.id),
                "editable": doc.mime != "application/pdf",
                "content": "\n\n".join(c.content for c in chunks),
                "chunks": [
                    {"chunk_index": c.chunk_index, "content": c.content, "token_estimate": c.token_estimate}
                    for c in chunks
                ],
            }

        @router.patch("/api/rag/documents/{doc_id}")
        async def update_document(doc_id: str, body: RagTextUpdate, request: Request, db=scoped_db):
            user = principal(db, request)
            doc = db.scalar(
                select(RagDocument).where(
                    RagDocument.id == doc_id,
                    RagDocument.scope == "personal",
                    RagDocument.user_id == user.id,
                )
            )
            if doc is None:
                raise HTTPException(404, "知识库文档不存在或无权编辑")
            if body.content is not None:
                if doc.mime == "application/pdf":
                    raise HTTPException(422, "PDF 文档不支持在线编辑正文，请重新上传新版文件")
                await self._replace_content(db, doc, body.content)
            if body.title is not None:
                doc.title = body.title
                doc.updated_at = now()
            db.commit()
            db.refresh(doc)
            return _doc_json(doc, viewer_user_id=user.id)

        @router.delete("/api/rag/documents/{doc_id}", status_code=204)
        def delete_document(doc_id: str, request: Request, db=scoped_db):
            user = principal(db, request)
            doc = db.scalar(
                select(RagDocument).where(
                    RagDocument.id == doc_id,
                    RagDocument.scope == "personal",
                    RagDocument.user_id == user.id,
                )
            )
            if doc is None:
                raise HTTPException(404, "知识库文档不存在或无权删除")
            db.execute(delete(RagChunk).where(RagChunk.document_id == doc.id))
            db.delete(doc)
            db.commit()

        @router.post("/api/rag/search")
        async def search_documents(body: RagSearchRequest, request: Request, db=scoped_db):
            user = principal(db, request)
            results = await hybrid_search(
                db,
                user.id,
                body.query,
                top_k=body.top_k,
                embedder=self._resolve_embedder(db),
            )
            return {"query": body.query, "results": results}

        # ---------- Admin routes (global / restricted shared knowledge management) ----------
        @router.get("/api/admin/rag/documents")
        def admin_list_documents(request: Request, scope: str | None = None, db=scoped_db):
            principal(db, request, "admin")
            stmt = select(RagDocument).order_by(RagDocument.created_at.desc(), RagDocument.id.desc()).limit(300)
            if scope in {"global", "restricted", "personal"}:
                stmt = stmt.where(RagDocument.scope == scope)
            rows = db.scalars(stmt).all()
            return _admin_doc_list_json(db, rows)

        @router.post("/api/admin/rag/documents", status_code=201)
        async def admin_upload_document(
            request: Request,
            file: UploadFile = uploaded_file,
            scope: str = Form("global"),
            user_ids: str = Form(""),
            db=scoped_db,
        ):
            admin = principal(db, request, "admin")
            if scope not in {"global", "restricted"}:
                raise HTTPException(422, "可见范围仅支持 global 或 restricted")
            filename = safe_filename(file.filename or "document.txt", "document.txt")
            data = await file.read()
            mime, text = extract_document_text(filename, data)
            title = filename.rsplit(".", 1)[0] or filename
            parsed_ids = [uid.strip() for uid in user_ids.split(",") if uid.strip()]
            doc = await self._index_document(
                db,
                user_id=None,
                scope=scope,
                admin_id=admin.id,
                grant_user_ids=parsed_ids if scope == "restricted" else None,
                title=title,
                filename=filename,
                mime=mime,
                size=len(data),
                text=text,
            )
            return _admin_doc_list_json(db, [doc])[0]

        @router.post("/api/admin/rag/documents/text", status_code=201)
        async def admin_create_text_document(body: AdminRagTextCreate, request: Request, db=scoped_db):
            admin = principal(db, request, "admin")
            raw_bytes = body.content.encode("utf-8")
            doc = await self._index_document(
                db,
                user_id=None,
                scope=body.scope,
                admin_id=admin.id,
                grant_user_ids=body.user_ids if body.scope == "restricted" else None,
                title=body.title,
                filename=f"{safe_filename(body.title, 'note')}.md",
                mime="text/markdown",
                size=len(raw_bytes),
                text=body.content,
            )
            return _admin_doc_list_json(db, [doc])[0]

        @router.get("/api/admin/rag/documents/{doc_id}")
        def admin_get_document(doc_id: str, request: Request, db=scoped_db):
            principal(db, request, "admin")
            doc = db.get(RagDocument, doc_id)
            if doc is None:
                raise HTTPException(404, "知识库文档不存在")
            chunks = db.scalars(
                select(RagChunk)
                .where(RagChunk.document_id == doc.id)
                .order_by(RagChunk.chunk_index.asc())
                .limit(200)
            ).all()
            return {
                **_admin_doc_list_json(db, [doc])[0],
                "editable": doc.mime != "application/pdf",
                "content": "\n\n".join(c.content for c in chunks),
                "chunks": [
                    {"chunk_index": c.chunk_index, "content": c.content, "token_estimate": c.token_estimate}
                    for c in chunks
                ],
            }

        @router.patch("/api/admin/rag/documents/{doc_id}")
        async def admin_update_document(doc_id: str, body: AdminRagUpdate, request: Request, db=scoped_db):
            principal(db, request, "admin")
            doc = db.get(RagDocument, doc_id)
            if doc is None:
                raise HTTPException(404, "知识库文档不存在")
            if doc.scope == "personal" and (body.scope is not None or body.user_ids is not None):
                raise HTTPException(422, "用户私有文档不能直接修改共享范围")
            if body.content is not None:
                if doc.mime == "application/pdf":
                    raise HTTPException(422, "PDF 文档不支持在线编辑正文，请重新上传新版文件")
                await self._replace_content(db, doc, body.content)
            if body.title is not None:
                doc.title = body.title
            if body.scope is not None:
                doc.scope = body.scope
                if body.scope == "global":
                    db.execute(delete(RagDocumentGrant).where(RagDocumentGrant.document_id == doc.id))
            if body.user_ids is not None and doc.scope == "restricted":
                _sync_grants(db, doc.id, body.user_ids)
            doc.updated_at = now()
            db.commit()
            db.refresh(doc)
            return _admin_doc_list_json(db, [doc])[0]

        @router.delete("/api/admin/rag/documents/{doc_id}", status_code=204)
        def admin_delete_document(doc_id: str, request: Request, db=scoped_db):
            principal(db, request, "admin")
            doc = db.get(RagDocument, doc_id)
            if doc is None:
                raise HTTPException(404, "知识库文档不存在")
            db.execute(delete(RagDocumentGrant).where(RagDocumentGrant.document_id == doc.id))
            db.execute(delete(RagChunk).where(RagChunk.document_id == doc.id))
            db.delete(doc)
            db.commit()

        @router.post("/api/admin/rag/documents/{doc_id}/reindex")
        async def admin_reindex_document(doc_id: str, request: Request, db=scoped_db):
            principal(db, request, "admin")
            doc = db.get(RagDocument, doc_id)
            if doc is None:
                raise HTTPException(404, "知识库文档不存在")
            embedder = self._resolve_embedder(db)
            if not embedder.ready:
                raise HTTPException(400, "尚未配置可用的知识库向量模型，请先在「AI 能力 → 模型配置」中设置")
            ok = await self._reindex_doc(db, doc, embedder)
            if not ok:
                reason = f"（{embedder.last_error}）" if embedder.last_error else ""
                raise HTTPException(502, f"向量化请求失败{reason}，请检查向量供应商连接与模型配置")
            db.commit()
            db.refresh(doc)
            return _admin_doc_list_json(db, [doc])[0]

        @router.post("/api/admin/rag/reindex-all")
        async def admin_reindex_all(request: Request, force: bool = False, db=scoped_db):
            principal(db, request, "admin")
            embedder = self._resolve_embedder(db)
            if not embedder.ready:
                raise HTTPException(400, "尚未配置可用的知识库向量模型，请先在「AI 能力 → 模型配置」中设置")
            stmt = select(RagDocument).where(RagDocument.status == "ready").order_by(RagDocument.created_at.desc())
            docs = db.scalars(stmt).all()
            targets = docs if force else [d for d in docs if d.embedding_model != embedder.model]
            succeeded = 0
            failed = 0
            for doc in targets:
                ok = await self._reindex_doc(db, doc, embedder)
                if ok:
                    succeeded += 1
                else:
                    failed += 1
            db.commit()
            return {
                "model": embedder.model,
                "total": len(targets),
                "succeeded": succeeded,
                "failed": failed,
            }

        ctx.app.include_router(router)

    def register_tools(self, registry: ToolRegistry, ctx: ToolBuildContext) -> None:
        async def _search_handler(args: SearchKnowledgeArgs, exec_ctx: ToolExecutionContext) -> ToolResult:
            query = args.query.strip()
            await exec_ctx.emit_progress(f"正在检索知识库：{query[:24]}", tool_name="search_knowledge")
            started = time.monotonic()
            with ctx.sessions() as db:
                results = await hybrid_search(
                    db,
                    exec_ctx.user_id,
                    query,
                    top_k=args.top_k,
                    embedder=self._resolve_embedder(db, ctx.worker),
                )
            if exec_ctx.tracer is not None:
                exec_ctx.tracer.record(
                    step="tool:search_knowledge",
                    modality="rag",
                    provider_key="rag",
                    status="succeeded",
                    elapsed_ms=int((time.monotonic() - started) * 1000),
                    unit_count=len(results),
                    request_preview=query,
                    response_preview=f"hits={len(results)}",
                )
            if not results:
                return ToolResult(content={"query": query, "results": [], "note": "知识库中未检索到相关内容"})
            return ToolResult(content={"query": query, "results": results})

        registry.register(
            ToolDef(
                name="search_knowledge",
                description="检索当前用户可访问的知识库（含个人文档、公共知识库与授权共享文档）。当用户询问品牌手册、产品资料、FAQ 或私有文档细节时调用。",
                parameters_model=SearchKnowledgeArgs,
                handler=_search_handler,
                max_calls_per_turn=3,
                source="rag",
            )
        )

    def describe(self, ctx: ModuleContext | None = None) -> dict:
        embedder = EmbeddingClient()
        doc_count = 0
        if ctx is not None and ctx.sessions is not None:
            try:
                with ctx.sessions() as db:
                    embedder = self._resolve_embedder(db, ctx.worker)
                    doc_count = db.scalar(select(func.count()).select_from(RagDocument)) or 0
            except Exception:  # noqa: BLE001
                doc_count = 0
        return {
            "embedding_ready": embedder.ready,
            "embedding_model": embedder.model or None,
            "document_count": doc_count,
        }
