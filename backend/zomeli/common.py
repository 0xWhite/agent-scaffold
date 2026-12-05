import re
from datetime import datetime
from pathlib import Path
from urllib.parse import quote

from fastapi import HTTPException, Request, Response
from sqlalchemy import func

from .auth import principal
from .library_thumbnails import cached_media_response, thumbnail_response
from .library_video import byte_range
from .storage import current_storage, load_blob

_MEDIA_INVALID_CHARS_RE = re.compile(r'[\x00-\x1f\x7f/\\:*?"<>|]+')
_MEDIA_WHITESPACE_RE = re.compile(r"\s+")
_MEDIA_EXT_RE = re.compile(r"\.(?:png|jpe?g|webp|gif|mp4|mov|webm)\Z", re.IGNORECASE)
_MEDIA_BRACKET_PREFIX_RE = re.compile(r"^(?:【[^】]{1,24}】|\[[^\]]{1,24}\])\s*")
_MEDIA_SENTENCE_SPLIT_RE = re.compile(r"[。！？!?\n；;]+")
_MEDIA_CLAUSE_SPLIT_RE = re.compile(r"[，,、]+")
_MEDIA_EDGE_PUNCT = " \t\r\n.,;:!?，。；：！？、·•-_~`'\"“”‘’《》【】[]()（）"


def timestamp(value: datetime) -> str:
    return value.isoformat() + "Z"


def safe_filename(raw: str | None, fallback: str, max_length: int = 200) -> str:
    cleaned = Path((raw or "").replace("\x00", "")).name.strip()
    return (cleaned or fallback)[:max_length]


def sanitize_media_title(raw: str | None, *, fallback: str, max_length: int = 24) -> str:
    text = (raw or "").strip()
    if not text:
        return fallback
    text = _MEDIA_EXT_RE.sub("", text)
    text = _MEDIA_INVALID_CHARS_RE.sub(" ", text)
    text = _MEDIA_WHITESPACE_RE.sub(" ", text).strip(_MEDIA_EDGE_PUNCT)
    if not text:
        return fallback
    if len(text) > max_length:
        text = text[:max_length].rstrip(_MEDIA_EDGE_PUNCT)
    return text or fallback


def derive_media_title(*candidates: str | None, fallback: str, max_length: int = 24) -> str:
    for raw in candidates:
        if not raw or not isinstance(raw, str):
            continue
        text = raw.strip()
        while True:
            stripped = _MEDIA_BRACKET_PREFIX_RE.sub("", text, count=1).strip()
            if stripped == text:
                break
            text = stripped
        if not text:
            continue
        first_sentence = _MEDIA_SENTENCE_SPLIT_RE.split(text, maxsplit=1)[0].strip()
        if len(first_sentence) > max_length:
            clauses = [c.strip() for c in _MEDIA_CLAUSE_SPLIT_RE.split(first_sentence) if c.strip()]
            picked = ""
            for clause in clauses:
                joined = f"{picked}，{clause}" if picked else clause
                if len(joined) <= max_length:
                    picked = joined
                else:
                    if not picked:
                        picked = clause[:max_length]
                    break
            first_sentence = picked or first_sentence[:max_length]
        cleaned = sanitize_media_title(first_sentence, fallback="", max_length=max_length)
        if len(cleaned) >= 2:
            return cleaned
    return fallback


def build_media_filename(
    title: str,
    ext: str,
    *,
    suffix: str | None = None,
    fallback: str = "素材",
    max_stem_length: int = 36,
) -> str:
    clean_ext = re.sub(r"[^a-zA-Z0-9]+", "", (ext or "").lower()) or "bin"
    clean_suffix = ""
    if suffix:
        clean_suffix = _MEDIA_WHITESPACE_RE.sub(
            "",
            sanitize_media_title(suffix, fallback="", max_length=12),
        )
    max_title_len = max(6, max_stem_length - (len(clean_suffix) + 1 if clean_suffix else 0))
    clean_title = sanitize_media_title(title, fallback=fallback, max_length=max_title_len)
    stem = f"{clean_title}_{clean_suffix}" if clean_suffix and not clean_title.endswith(clean_suffix) else clean_title
    return f"{stem}.{clean_ext}"


def file_suffix(name: str) -> str:
    return Path(name).suffix.lstrip(".").lower()


def authorize_admin(db, request: Request, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    return principal(db, request, "admin")


def asset_file_response(
    db,
    asset_query,
    data_column,
    poster_column,
    *,
    key: str,
    item,
    download: bool,
    thumbnail: bool,
    range_header: str | None,
    if_none_match: str | None,
    etag_prefix: str = "asset",
    data_key_column=None,
    poster_key_column=None,
) -> Response:
    data_query = asset_query.with_only_columns(data_column)
    data_key = db.scalar(asset_query.with_only_columns(data_key_column)) if data_key_column is not None else None
    poster_key = db.scalar(asset_query.with_only_columns(poster_key_column)) if poster_key_column is not None else None
    video = item.mime.startswith("video/")
    if thumbnail and not download:
        if video:
            poster = load_blob(
                None if poster_key else db.scalar(asset_query.with_only_columns(poster_column)),
                poster_key,
            )
            if not poster:
                raise HTTPException(404, "找不到视频封面")
            return cached_media_response(
                poster, "image/jpeg", etag_seed=f"{etag_prefix}-poster:{key}", if_none_match=if_none_match
            )
        if not item.mime.startswith("image/"):
            raise HTTPException(404, "找不到图片预览")
        poster = load_blob(
            None if poster_key else db.scalar(asset_query.with_only_columns(poster_column)),
            poster_key,
        )
        if poster:
            return cached_media_response(
                poster, "image/webp", etag_seed=f"{etag_prefix}-thumb:{key}", if_none_match=if_none_match
            )
        data = load_blob(None if data_key else db.scalar(data_query), data_key)
        if not data:
            raise HTTPException(404, "找不到图片预览")
        return thumbnail_response(data, etag_seed=f"{etag_prefix}-thumb:{key}", if_none_match=if_none_match)
    return media_file_response(
        db, data_query, data_column,
        name=item.name, mime=item.mime, download=download,
        range_header=range_header, data_key=data_key,
    )


def media_file_response(
    db,
    data_query,
    data_column,
    *,
    name: str,
    mime: str,
    download: bool,
    range_header: str | None,
    missing_detail: str = "找不到文件",
    data_key: str | None = None,
) -> Response:
    video = mime.startswith("video/")
    headers = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}
    disposition = "attachment" if download or not (video or mime.startswith("image/")) else "inline"
    headers["Content-Disposition"] = f"{disposition}; filename*=UTF-8''{quote(name, safe='')}"
    status = 200
    if data_key and (storage := current_storage()) is not None:
        if video:
            headers["Accept-Ranges"] = "bytes"
            data, size, span = storage.get_range(data_key, range_header)
            if not size:
                raise HTTPException(404, missing_detail)
            if span is not None:
                headers["Content-Range"] = f"bytes {span[0]}-{span[1]}/{size}"
                status = 206
            return Response(data, status_code=status, media_type=mime, headers=headers)
        data = storage.get_bytes(data_key)
        return Response(data, status_code=status, media_type=mime, headers=headers)
    if video:
        headers["Accept-Ranges"] = "bytes"
        if range_header and range_header.startswith("bytes="):
            length_fn = func.octet_length if db.bind and db.bind.dialect.name == "postgresql" else func.length
            size = db.scalar(data_query.with_only_columns(length_fn(data_column)))
            if not size:
                raise HTTPException(404, missing_detail)
            start, end = byte_range(range_header, size)
            data_query = data_query.with_only_columns(func.substr(data_column, start + 1, end - start + 1))
            headers["Content-Range"] = f"bytes {start}-{end}/{size}"
            status = 206
    data = db.scalar(data_query)
    if data is None:
        raise HTTPException(404, missing_detail)
    return Response(data, status_code=status, media_type=mime, headers=headers)
