import hashlib
import logging
import os
import threading

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from .library_video import byte_range

logger = logging.getLogger(__name__)


class ObjectStorage:
    """S3-compatible content-addressed object storage (MinIO / OSS / S3)."""

    def __init__(self, endpoint: str, bucket: str, access_key: str, secret_key: str, region: str = "us-east-1"):
        self.endpoint = endpoint.rstrip("/")
        self.bucket = bucket
        self._bucket_ready = False
        self._lock = threading.Lock()
        self.client = boto3.client(
            "s3",
            endpoint_url=self.endpoint or None,
            aws_access_key_id=access_key,
            aws_secret_access_key=secret_key,
            region_name=region,
            config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
        )

    def ensure_bucket(self) -> None:
        if self._bucket_ready:
            return
        with self._lock:
            if self._bucket_ready:
                return
            try:
                self.client.head_bucket(Bucket=self.bucket)
            except ClientError:
                self.client.create_bucket(Bucket=self.bucket)
                logger.info("Created object storage bucket %s", self.bucket)
            self._bucket_ready = True

    def put_bytes(self, data: bytes, *, content_type: str = "application/octet-stream", prefix: str = "blobs") -> str:
        self.ensure_bucket()
        digest = hashlib.sha256(data).hexdigest()
        key = f"{prefix}/{digest[:2]}/{digest}"
        try:
            self.client.head_object(Bucket=self.bucket, Key=key)
            return key
        except ClientError:
            pass
        self.client.put_object(Bucket=self.bucket, Key=key, Body=data, ContentType=content_type)
        return key

    def get_bytes(self, key: str) -> bytes:
        response = self.client.get_object(Bucket=self.bucket, Key=key)
        return response["Body"].read()

    def get_range(self, key: str, range_header: str | None) -> tuple[bytes, int, tuple[int, int] | None]:
        if range_header and range_header.startswith("bytes="):
            head = self.client.head_object(Bucket=self.bucket, Key=key)
            size = int(head["ContentLength"])
            if not size:
                return b"", 0, None
            start, end = byte_range(range_header, size)
            response = self.client.get_object(Bucket=self.bucket, Key=key, Range=f"bytes={start}-{end}")
            return response["Body"].read(), size, (start, end)
        data = self.get_bytes(key)
        return data, len(data), None


_CACHE_LOCK = threading.Lock()
_CACHED_CFG: tuple[str, str, str, str, str] | None = None
_CACHED_STORAGE: ObjectStorage | None = None


def current_storage() -> ObjectStorage | None:
    global _CACHED_CFG, _CACHED_STORAGE
    endpoint = os.getenv("ZOMELI_S3_ENDPOINT", "").strip()
    bucket = os.getenv("ZOMELI_S3_BUCKET", "").strip()
    if not endpoint and not bucket:
        return None
    cfg = (
        endpoint,
        bucket or "zomeli-media",
        os.getenv("ZOMELI_S3_ACCESS_KEY", "zomeli").strip(),
        os.getenv("ZOMELI_S3_SECRET_KEY", "zomeli-dev-pass").strip(),
        os.getenv("ZOMELI_S3_REGION", "us-east-1").strip(),
    )
    with _CACHE_LOCK:
        if cfg != _CACHED_CFG or _CACHED_STORAGE is None:
            _CACHED_STORAGE = ObjectStorage(*cfg)
            _CACHED_CFG = cfg
        return _CACHED_STORAGE


def store_blob(data: bytes | None, *, content_type: str = "application/octet-stream", prefix: str = "blobs") -> tuple[bytes | None, str | None]:
    if data is None:
        return None, None
    storage = current_storage()
    if storage is None:
        return data, None
    return None, storage.put_bytes(data, content_type=content_type, prefix=prefix)


def load_blob(data: bytes | None, key: str | None) -> bytes | None:
    if key:
        storage = current_storage()
        if storage is None:
            return data
        return storage.get_bytes(key)
    return data
