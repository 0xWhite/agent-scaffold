from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from .common import media_file_response
from .db import Asset, LibraryMaterial
from .library import filtered, get_history_item, material_source_key, page, timestamp
from .library_thumbnails import cached_media_response, thumbnail_response
from .storage import load_blob, store_blob


def describe(row, *, detail=False):
    url = f"/api/library/materials/{row.id}/file"
    note = row.kind == "note"
    has_poster = row.has_poster if hasattr(row, "has_poster") else bool(getattr(row, "poster", None) or getattr(row, "poster_key", None))
    media = {"preview_url": url, **({"poster_url": f"{url}?poster=true"} if row.kind != "video" or has_poster else {})}
    return {
        "id": row.id, "kind": row.kind, "name": row.name, "created_at": timestamp(row.created_at),
        "source": "history" if row.source_key else "manual",
        **({"summary": row.body[:240]} if note else media),
        **({"duration": row.duration} if row.kind == "video" else {}),
        **(({"body": row.body} if note else {"download_url": f"{url}?download=true"}) if detail else {}),
    }


def get_material(db, user_id, key):
    has_poster = (LibraryMaterial.poster.is_not(None) | LibraryMaterial.poster_key.is_not(None)).label("has_poster")
    row = db.execute(select(
        LibraryMaterial.id, LibraryMaterial.kind, LibraryMaterial.name, LibraryMaterial.mime, LibraryMaterial.body,
        LibraryMaterial.duration, LibraryMaterial.source_key, LibraryMaterial.created_at, has_poster,
    ).where(LibraryMaterial.id == key, LibraryMaterial.user_id == user_id)).one_or_none()
    if not row:
        raise HTTPException(404, "找不到素材")
    return row


def list_materials(db, user_id, kind, search, after, offset, limit):
    m = LibraryMaterial
    has_poster = (m.poster.is_not(None) | m.poster_key.is_not(None)).label("has_poster")
    query = select(m.id, m.kind, m.name, func.substr(m.body, 1, 240).label("body"), m.duration, m.source_key,
                   m.created_at, has_poster).where(m.user_id == user_id, m.kind == kind)
    rows = [describe(row) for row in db.execute(filtered(query, m.name, m.created_at, m.id, search, after, offset, limit))]
    return page(rows, offset, limit)


def save_material(db, user_id, kind, key, version):
    item, revision = get_history_item(db, user_id, kind, key, version)
    source = material_source_key(kind, key, revision)
    existing = select(LibraryMaterial.id).where(LibraryMaterial.user_id == user_id, LibraryMaterial.source_key == source)
    saved = db.scalar(existing)
    if saved:
        return describe(get_material(db, user_id, saved), detail=True)
    if revision:
        fields = {"name": revision.data["title"], "body": revision.data["body"], "mime": "text/plain"}
    else:
        media = db.execute(select(Asset.data, Asset.data_key, Asset.poster, Asset.poster_key, Asset.duration).where(Asset.id == key)).one()
        fields = {"name": item.name, "mime": item.mime, **media._mapping}
    row = LibraryMaterial(user_id=user_id, kind=kind, source_key=source, **fields)
    db.add(row)
    try:
        db.commit()
        return describe(row, detail=True)
    except IntegrityError:
        db.rollback()
        saved = db.scalar(existing)
        if not saved:
            raise
        return describe(get_material(db, user_id, saved), detail=True)


def attach_material(db, user_id, conversation_id, key):
    item = get_material(db, user_id, key)
    query = select(Asset.id, Asset.name, Asset.mime).where(Asset.conversation_id == conversation_id, Asset.library_material_id == key)
    previous = db.execute(query).one_or_none()
    if previous:
        return dict(previous._mapping)
    if item.kind == "note":
        text = f"{item.name}\n\n{item.body}"
        stored_data, data_key = store_blob(text.encode("utf-8"), content_type="text/plain", prefix="assets")
        fields = {"text": text, "data": stored_data, "data_key": data_key}
    else:
        media = db.execute(select(
            LibraryMaterial.data, LibraryMaterial.data_key, LibraryMaterial.poster, LibraryMaterial.poster_key, LibraryMaterial.duration
        ).where(LibraryMaterial.id == key, LibraryMaterial.user_id == user_id)).one()
        if not media.data and not media.data_key:
            raise HTTPException(404, "找不到素材文件")
        fields = dict(media._mapping)
    asset = Asset(conversation_id=conversation_id, library_material_id=key, mime=item.mime, name=item.name, **fields)
    db.add(asset)
    try:
        db.commit()
        return {"id": asset.id, "name": asset.name, "mime": item.mime}
    except IntegrityError:
        db.rollback()
        previous = db.execute(query).one_or_none()
        if not previous:
            raise
        return dict(previous._mapping)


def material_file(db, user_id, key, *, poster, download, range_header, if_none_match=None):
    item = get_material(db, user_id, key)
    if item.kind == "note":
        raise HTTPException(404, "找不到素材文件")
    where = (LibraryMaterial.id == key, LibraryMaterial.user_id == user_id)
    data_key, poster_key = db.execute(select(LibraryMaterial.data_key, LibraryMaterial.poster_key).where(*where)).one()
    if poster:
        if item.kind == "video":
            data = load_blob(None if poster_key else db.scalar(select(LibraryMaterial.poster).where(*where)), poster_key)
            if not data:
                raise HTTPException(404, "找不到素材文件")
            return cached_media_response(data, "image/jpeg", etag_seed=f"mat-poster:{key}", if_none_match=if_none_match)
        poster_bytes = load_blob(None if poster_key else db.scalar(select(LibraryMaterial.poster).where(*where)), poster_key)
        if poster_bytes:
            return cached_media_response(poster_bytes, "image/webp", etag_seed=f"mat-thumb:{key}", if_none_match=if_none_match)
        data = load_blob(None if data_key else db.scalar(select(LibraryMaterial.data).where(*where)), data_key)
        if not data:
            raise HTTPException(404, "找不到素材文件")
        return thumbnail_response(data, etag_seed=f"mat-thumb:{key}", if_none_match=if_none_match)
    query = select(LibraryMaterial.data).where(*where)
    return media_file_response(
        db, query, LibraryMaterial.data,
        name=item.name, mime=item.mime, download=download,
        range_header=range_header, missing_detail="找不到素材文件",
        data_key=data_key,
    )
