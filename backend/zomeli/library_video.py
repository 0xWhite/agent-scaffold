import json
import math
import re
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi import HTTPException

VIDEO_MAX = 24_000_000


def video_metadata(data, suffix):
    formats = {"mp4": ("mov", {"h264"}, "video/mp4"), "webm": ("matroska", {"vp8", "vp9"}, "video/webm")}
    if suffix not in formats:
        raise HTTPException(415, "支持 H.264 MP4 和 VP8/VP9 WebM 视频")
    demuxer, codecs, mime = formats[suffix]
    if (suffix == "mp4" and data[4:8] != b"ftyp") or (suffix == "webm" and not data.startswith(b"\x1aE\xdf\xa3")):
        raise HTTPException(422, "文件内容与视频格式不符")
    with TemporaryDirectory(prefix="zomeli-video-") as folder:
        source = Path(folder) / f"source.{suffix}"
        source.write_bytes(data)
        opts = ["-protocol_whitelist", "file", "-f", demuxer, "-max_alloc", "64000000"]
        try:
            probe = subprocess.run([
                "ffprobe", "-v", "error", *opts, "-select_streams", "v:0", "-show_entries",
                "stream=codec_name,width,height:format=duration", "-of", "json", str(source),
            ], capture_output=True, check=True, timeout=8)
            meta = json.loads(probe.stdout)
            stream = meta["streams"][0]
            seconds = float(meta["format"]["duration"])
            if (stream["codec_name"] not in codecs or not 0 < seconds <= 300
                    or not 0 < stream["width"] * stream["height"] <= 3840 * 2160):
                raise HTTPException(422, "视频需使用支持的编码，时长不超过 5 分钟，分辨率不超过 4K")
            poster = subprocess.run([
                "ffmpeg", "-nostdin", "-v", "error", *opts, "-threads", "1", "-i", str(source),
                "-map", "0:v:0", "-an", "-frames:v", "1", "-filter_threads", "1", "-threads", "1",
                "-vf", "scale=640:640:force_original_aspect_ratio=decrease", "-c:v", "mjpeg",
                "-f", "image2pipe", "pipe:1",
            ], capture_output=True, check=True, timeout=12).stdout
            if not poster:
                raise ValueError("Missing video frame")
        except FileNotFoundError:
            raise HTTPException(503, "视频处理暂不可用，请联系管理员") from None
        except (subprocess.SubprocessError, ValueError, KeyError, TypeError, IndexError):
            raise HTTPException(422, "无法读取视频，请检查编码或文件是否完整") from None
    return mime, math.ceil(seconds), poster


def byte_range(header, size):
    if not header or not header.startswith("bytes="):
        return None
    value = re.fullmatch(r"bytes=([0-9]{0,20})-([0-9]{0,20})", header)
    if value:
        first, last = value.groups()
        if first:
            start, end = int(first), min(int(last), size - 1) if last else size - 1
            if start <= end:
                return start, end
        elif last and int(last) > 0 and size:
            return max(0, size - int(last)), size - 1
    raise HTTPException(416, headers={"Content-Range": f"bytes */{size}", "Accept-Ranges": "bytes"})
