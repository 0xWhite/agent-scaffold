"""OpenAI-compatible embedding client and hybrid (dense + CJK lexical) retrieval."""
from __future__ import annotations

import logging
import math
import os
import re
from typing import Any

import httpx
from sqlalchemy import and_, exists, or_, select

from ...db import RagChunk, RagDocument, RagDocumentGrant

logger = logging.getLogger(__name__)
_WORD_RE = re.compile(r"[a-z0-9]+|[\u4e00-\u9fff]+")


def _tokenize(text: str) -> set[str]:
    """Produce English words + CJK character bigrams/unigrams for robust bilingual matching."""
    lowered = text.lower()
    tokens: set[str] = set()
    for match in _WORD_RE.findall(lowered):
        if match.isascii():
            if len(match) >= 2:
                tokens.add(match)
        else:
            if len(match) == 1:
                tokens.add(match)
            else:
                for i in range(len(match) - 1):
                    tokens.add(match[i : i + 2])
                if len(match) <= 4:
                    tokens.add(match)
    return tokens


def _lexical_score(query: str, content: str) -> float:
    q_tokens = _tokenize(query)
    if not q_tokens:
        return 0.0
    c_tokens = _tokenize(content)
    if not c_tokens:
        return 0.0
    overlap = len(q_tokens & c_tokens)
    base = overlap / len(q_tokens)
    # Exact substring boost
    q_clean = query.strip().lower()
    boost = 0.25 if len(q_clean) >= 2 and q_clean in content.lower() else 0.0
    return min(1.0, base + boost)


def _cosine_similarity(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b, strict=False))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return max(0.0, dot / (na * nb))


class EmbeddingClient:
    """Optional OpenAI-compatible /embeddings client."""

    def __init__(
        self,
        *,
        base_url: str | None = None,
        api_key: str | None = None,
        model: str | None = None,
        timeout: float = 20.0,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.model = (model if model is not None else os.getenv("ZOMELI_EMBEDDING_MODEL", "")).strip()
        self.base_url = (
            base_url
            if base_url is not None
            else (os.getenv("ZOMELI_EMBEDDING_BASE_URL", "") or os.getenv("ZOMELI_MODEL_BASE_URL", ""))
        ).strip().rstrip("/")
        self.api_key = (
            api_key
            if api_key is not None
            else (os.getenv("ZOMELI_EMBEDDING_API_KEY", "") or os.getenv("ZOMELI_MODEL_API_KEY", ""))
        ).strip()
        self.timeout = timeout
        self._transport = transport
        self.last_error: str | None = None

    @property
    def ready(self) -> bool:
        return bool(self.model and self.base_url and self.api_key and self.base_url.startswith(("http://", "https://")))

    async def _embed_multimodal(self, client: httpx.AsyncClient, texts: list[str]) -> list[list[float]] | None:
        """Volcengine Ark multimodal embedding API (/embeddings/multimodal, e.g. doubao-embedding-vision-*)."""
        base = self.base_url.removesuffix("/embeddings").removesuffix("/embeddings/multimodal")
        endpoint = f"{base}/embeddings/multimodal"
        headers = {"Authorization": f"Bearer {self.api_key}", "Content-Type": "application/json"}
        vectors: list[list[float]] = []
        for text in texts:
            resp = await client.post(
                endpoint,
                json={"model": self.model, "input": [{"type": "text", "text": text}]},
                headers=headers,
            )
            if resp.status_code >= 400:
                detail = resp.text[:240]
                try:
                    err_obj = resp.json().get("error")
                    if isinstance(err_obj, dict) and err_obj.get("message"):
                        detail = str(err_obj["message"])[:240]
                except ValueError:
                    pass
                self.last_error = f"HTTP {resp.status_code}: {detail}"
                logger.warning("Multimodal embedding endpoint returned %s: %s", resp.status_code, resp.text[:200])
                return None
            payload = resp.json()
            data = payload.get("data")
            vec = None
            if isinstance(data, dict) and isinstance(data.get("embedding"), list):
                vec = data["embedding"]
            elif isinstance(data, list) and data and isinstance(data[0], dict) and isinstance(data[0].get("embedding"), list):
                vec = data[0]["embedding"]
            if vec is None:
                self.last_error = "上游多模态向量接口未返回有效 embedding 数据"
                return None
            vectors.append(vec)
        return vectors

    async def embed(self, texts: list[str]) -> list[list[float]] | None:
        self.last_error = None
        if not self.ready or not texts:
            return None
        use_multimodal = "embedding-vision" in self.model.lower() or self.base_url.endswith("/embeddings/multimodal")
        endpoint = f"{self.base_url}/embeddings" if not self.base_url.endswith("/embeddings") else self.base_url
        headers = {"Authorization": f"Bearer {self.api_key}", "Content-Type": "application/json"}
        try:
            async with httpx.AsyncClient(timeout=self.timeout, transport=self._transport) as client:
                if use_multimodal:
                    return await self._embed_multimodal(client, texts)
                resp = await client.post(endpoint, json={"model": self.model, "input": texts}, headers=headers)
                if resp.status_code >= 400:
                    detail = resp.text[:240]
                    try:
                        err_obj = resp.json().get("error")
                        if isinstance(err_obj, dict) and err_obj.get("message"):
                            detail = str(err_obj["message"])[:240]
                    except ValueError:
                        pass
                    # Auto-fallback to Ark /embeddings/multimodal if standard /embeddings rejects a multimodal model.
                    if resp.status_code == 400 and "does not support this api" in detail.lower():
                        return await self._embed_multimodal(client, texts)
                    self.last_error = f"HTTP {resp.status_code}: {detail}"
                    logger.warning("Embedding endpoint returned %s: %s", resp.status_code, resp.text[:200])
                    return None
                data = resp.json().get("data") or []
                ordered = sorted(data, key=lambda item: item.get("index", 0))
                vectors = [item.get("embedding") for item in ordered if isinstance(item.get("embedding"), list)]
                if len(vectors) != len(texts):
                    self.last_error = "上游返回的向量数量与输入切片数量不匹配"
                    return None
                return vectors
        except Exception as exc:  # noqa: BLE001 - Fall back gracefully to lexical retrieval.
            self.last_error = str(exc)[:240]
            logger.warning("Embedding request failed; falling back to lexical search", exc_info=True)
            return None


def accessible_document_clause(user_id: str):
    """SQLAlchemy filter matching documents visible to user_id (personal, global, or granted restricted)."""
    granted = exists(
        select(RagDocumentGrant.id).where(
            RagDocumentGrant.document_id == RagDocument.id,
            RagDocumentGrant.user_id == user_id,
        )
    )
    return or_(
        and_(RagDocument.scope == "personal", RagDocument.user_id == user_id),
        RagDocument.scope == "global",
        and_(RagDocument.scope == "restricted", granted),
    )


async def hybrid_search(
    db,
    user_id: str,
    query: str,
    *,
    top_k: int = 5,
    embedder: EmbeddingClient | None = None,
) -> list[dict[str, Any]]:
    """Retrieve top-k matching chunks accessible by user_id using cosine similarity + lexical overlap."""
    rows = db.execute(
        select(RagChunk, RagDocument.title, RagDocument.scope)
        .join(RagDocument, RagDocument.id == RagChunk.document_id)
        .where(RagDocument.status == "ready", accessible_document_clause(user_id))
    ).all()
    if not rows:
        return []

    query_vec: list[float] | None = None
    has_vectors = any(isinstance(chunk.embedding, list) and chunk.embedding for chunk, _, _ in rows)
    if has_vectors and embedder is not None and embedder.ready:
        embedded = await embedder.embed([query])
        if embedded:
            query_vec = embedded[0]

    scored: list[tuple[float, RagChunk, str, str]] = []
    for chunk, title, scope in rows:
        lex = _lexical_score(query, chunk.content)
        if query_vec is not None and isinstance(chunk.embedding, list) and chunk.embedding:
            vec = _cosine_similarity(query_vec, chunk.embedding)
            score = 0.65 * vec + 0.35 * lex
        else:
            score = lex
        if score > 0.05:
            scored.append((score, chunk, title, scope))

    scored.sort(key=lambda item: item[0], reverse=True)
    results: list[dict[str, Any]] = []
    for score, chunk, title, scope in scored[: max(1, min(top_k, 10))]:
        results.append(
            {
                "document_id": chunk.document_id,
                "document_title": title,
                "scope": scope,
                "chunk_index": chunk.chunk_index,
                "score": round(score, 4),
                "content": chunk.content,
            }
        )
    return results
