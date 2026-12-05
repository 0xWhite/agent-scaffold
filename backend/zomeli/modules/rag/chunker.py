"""Document text extraction and paragraph-aware chunking for RAG."""
from __future__ import annotations

import io
import re

from fastapi import HTTPException
from pypdf import PdfReader

from ...common import file_suffix

MAX_RAG_BYTES = 16 * 1024 * 1024
MAX_RAG_CHARS = 300_000


def extract_document_text(filename: str, data: bytes) -> tuple[str, str]:
    """Return (mime, extracted_text) for TXT, MD, CSV, or PDF uploads."""
    if not data:
        raise HTTPException(422, "文件内容为空")
    if len(data) > MAX_RAG_BYTES:
        raise HTTPException(413, "知识库单文件不能超过 16 MB")
    suffix = file_suffix(filename)
    try:
        if suffix in {"txt", "md", "csv"}:
            text = data.decode("utf-8-sig").strip()
            if not text:
                raise HTTPException(422, "文档没有可索引的文本内容")
            mime = "text/markdown" if suffix == "md" else ("text/csv" if suffix == "csv" else "text/plain")
            return mime, text[:MAX_RAG_CHARS]
        if suffix == "pdf":
            reader = PdfReader(io.BytesIO(data))
            pages = [(page.extract_text() or "").strip() for page in reader.pages[:200]]
            text = "\n\n".join(p for p in pages if p).strip()
            if not text:
                raise HTTPException(422, "PDF 没有可提取的文本内容")
            return "application/pdf", text[:MAX_RAG_CHARS]
    except HTTPException:
        raise
    except Exception:  # noqa: BLE001
        raise HTTPException(422, "无法解析该文档，请检查文件格式") from None
    raise HTTPException(415, "知识库支持 TXT、Markdown、CSV 和 PDF 文档")


def chunk_text(text: str, *, chunk_size: int = 700, overlap: int = 100) -> list[str]:
    """Split text into overlapping chunks respecting paragraph boundaries."""
    cleaned = re.sub(r"\r\n?", "\n", text).strip()
    if not cleaned:
        return []
    if len(cleaned) <= chunk_size:
        return [cleaned]

    paragraphs = [p.strip() for p in re.split(r"\n{2,}", cleaned) if p.strip()]
    chunks: list[str] = []
    current = ""

    def _flush(buf: str) -> None:
        buf = buf.strip()
        if buf:
            chunks.append(buf)

    for para in paragraphs:
        if len(para) > chunk_size:
            if current:
                _flush(current)
                current = ""
            start = 0
            step = max(1, chunk_size - overlap)
            while start < len(para):
                piece = para[start : start + chunk_size].strip()
                if piece:
                    chunks.append(piece)
                start += step
            continue
        candidate = f"{current}\n\n{para}" if current else para
        if len(candidate) <= chunk_size:
            current = candidate
        else:
            _flush(current)
            tail = current[-overlap:].strip() if overlap > 0 and len(current) > overlap else ""
            current = f"{tail}\n\n{para}".strip() if tail and len(tail) + len(para) + 2 <= chunk_size else para

    if current:
        _flush(current)
    return chunks
