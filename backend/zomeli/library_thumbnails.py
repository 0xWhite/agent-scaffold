import hashlib
from io import BytesIO

from fastapi import HTTPException, Response
from PIL import Image, ImageOps


def make_thumbnail(data: bytes) -> bytes:
    output = BytesIO()
    try:
        with Image.open(BytesIO(data), formats=["JPEG", "PNG", "WEBP"]) as source:
            if source.width * source.height > 20_000_000:
                raise HTTPException(422, "图片像素过大")
            image = ImageOps.exif_transpose(source)
            image.thumbnail((448, 448))
            image.save(output, "WEBP", quality=78, method=2)
    except HTTPException:
        raise
    except (OSError, ValueError, Image.DecompressionBombError):
        raise HTTPException(422, "无法读取图片预览") from None
    return output.getvalue()


def _etag_matches(header: str | None, etag: str) -> bool:
    if not header:
        return False
    return any(part.strip().lstrip("W/") == etag for part in header.split(","))


def cached_media_response(
    content: bytes,
    media_type: str,
    *,
    etag_seed: str | None = None,
    if_none_match: str | None = None,
) -> Response:
    digest = hashlib.sha256(etag_seed.encode() if etag_seed else content).hexdigest()[:24]
    etag = f'"{digest}"'
    headers = {
        "Cache-Control": "private, max-age=3600",
        "ETag": etag,
        "X-Content-Type-Options": "nosniff",
    }
    if _etag_matches(if_none_match, etag):
        return Response(status_code=304, headers=headers)
    return Response(content, media_type=media_type, headers=headers)


def thumbnail_response(data: bytes, *, etag_seed: str | None = None, if_none_match: str | None = None) -> Response:
    return cached_media_response(make_thumbnail(data), "image/webp", etag_seed=etag_seed, if_none_match=if_none_match)
