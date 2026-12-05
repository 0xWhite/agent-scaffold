from datetime import datetime

from fastapi import APIRouter, File, HTTPException, Query, Request, UploadFile
from sqlalchemy import delete

from ..auth import principal
from ..common import file_suffix, safe_filename
from ..contracts import Id, MaterialNote, MaterialSave
from ..db import LibraryMaterial
from ..library import LibraryKind, history_detail, list_history
from ..library_materials import describe, get_material, list_materials, material_file, save_material
from ..library_thumbnails import make_thumbnail
from ..library_video import VIDEO_MAX, video_metadata
from ..storage import store_blob


def library_router(scoped_db, *, attachment_content):
    router = APIRouter(prefix="/api/library")
    uploaded_file = File()

    @router.get("/history")
    def history(
        request: Request, kind: LibraryKind, q: str = Query("", max_length=120),
        after: datetime | None = None, offset: int = Query(0, ge=0), limit: int = Query(30, ge=1, le=60),
        db=scoped_db,
    ):
        return list_history(db, principal(db, request).id, kind, q, after, offset, limit)

    @router.get("/history/{kind}/{key}")
    def history_item(kind: LibraryKind, key: Id, request: Request, version: int | None = Query(None, ge=1), db=scoped_db):
        return history_detail(db, principal(db, request).id, kind, key, version)

    @router.get("/materials")
    def materials(
        request: Request, kind: LibraryKind, q: str = Query("", max_length=120),
        after: datetime | None = None, offset: int = Query(0, ge=0), limit: int = Query(30, ge=1, le=60),
        db=scoped_db,
    ):
        return list_materials(db, principal(db, request).id, kind, q, after, offset, limit)

    @router.post("/materials/notes", status_code=201)
    def create_note(body: MaterialNote, request: Request, db=scoped_db):
        user = principal(db, request)
        item = LibraryMaterial(user_id=user.id, kind="note", mime="text/plain", **body.model_dump())
        db.add(item)
        db.commit()
        return describe(item, detail=True)

    @router.post("/materials/upload", status_code=201)
    def upload_material(kind: LibraryKind, request: Request, file: UploadFile = uploaded_file, db=scoped_db):
        user = principal(db, request)
        name = safe_filename(file.filename, "素材", 200)
        suffix = file_suffix(name)
        limit = {"note": 128_000, "image": 8_000_000, "video": VIDEO_MAX}[kind]
        data = file.file.read(limit + 1)
        if not data:
            raise HTTPException(422, "文件为空")
        if len(data) > limit:
            display_limit = {"note": "128 KB", "image": "8 MB", "video": "24 MB"}[kind]
            raise HTTPException(413, f"文件大小须在 {display_limit} 以内")
        if kind == "note":
            if suffix not in {"txt", "md"}:
                raise HTTPException(415, "支持 TXT 和 Markdown 笔记")
            try:
                text = data.decode("utf-8-sig").strip()
            except UnicodeDecodeError:
                raise HTTPException(422, "请上传 UTF-8 编码的笔记") from None
            if not text:
                raise HTTPException(422, "笔记正文为空")
            if len(text) > 32000:
                raise HTTPException(422, "笔记正文不能超过 32000 字符")
            fields = {"body": text, "mime": "text/plain"}
            name = name.rsplit(".", 1)[0] or "未命名笔记"
        elif kind == "image":
            if suffix not in {"jpg", "jpeg", "png", "webp"}:
                raise HTTPException(415, "支持 JPG、PNG 和 WebP 图片")
            mime, _ = attachment_content(name, data)
            stored_data, data_key = store_blob(data, content_type=mime, prefix="materials")
            stored_poster, poster_key = store_blob(make_thumbnail(data), content_type="image/webp", prefix="posters")
            fields = {"data": stored_data, "data_key": data_key, "mime": mime, "poster": stored_poster, "poster_key": poster_key}
        else:
            mime, duration, poster = video_metadata(data, suffix)
            stored_data, data_key = store_blob(data, content_type=mime, prefix="materials")
            stored_poster, poster_key = store_blob(poster, content_type="image/jpeg", prefix="posters")
            fields = {"data": stored_data, "data_key": data_key, "mime": mime, "duration": duration, "poster": stored_poster, "poster_key": poster_key}
        item = LibraryMaterial(user_id=user.id, kind=kind, name=name, **fields)
        db.add(item)
        db.commit()
        return describe(item, detail=True)

    @router.post("/history/{kind}/{key}/save")
    def save_history_item(kind: LibraryKind, key: Id, body: MaterialSave, request: Request, db=scoped_db):
        return save_material(db, principal(db, request).id, kind, key, body.version)

    @router.get("/materials/{key}")
    def material(key: Id, request: Request, db=scoped_db):
        return describe(get_material(db, principal(db, request).id, key), detail=True)

    @router.delete("/materials/{key}", status_code=204)
    def remove_material(key: Id, request: Request, db=scoped_db):
        user = principal(db, request)
        if not db.execute(delete(LibraryMaterial).where(
            LibraryMaterial.id == key, LibraryMaterial.user_id == user.id,
        )).rowcount:
            raise HTTPException(404, "找不到素材")
        db.commit()

    @router.get("/materials/{key}/file")
    def library_file(key: Id, request: Request, poster: bool = False, download: bool = False, db=scoped_db):
        return material_file(
            db, principal(db, request).id, key, poster=poster, download=download,
            range_header=request.headers.get("range"), if_none_match=request.headers.get("if-none-match"),
        )

    return router
