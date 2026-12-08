"""Skill package (.md / .zip) parser, exporter, and AI skill draft generator."""
from __future__ import annotations

import io
import json
import mimetypes
import posixpath
import re
import zipfile
from typing import Any

from fastapi import HTTPException

MAX_UPLOAD_BYTES = 5 * 1024 * 1024  # 5 MB
MAX_FILES_PER_SKILL = 40
MAX_SINGLE_FILE_BYTES = 200 * 1024  # 200 KB per text file
MAX_MAIN_CONTENT_CHARS = 20_000

_FRONTMATTER_RE = re.compile(r"\A---\s*\r?\n(.*?)\r?\n---\s*(?:\r?\n|$)", re.DOTALL)
_HEADING_RE = re.compile(r"^\s*#\s+(.+?)\s*$", re.MULTILINE)
_SLUG_RE = re.compile(r"[^a-zA-Z0-9_-]+")
_ALLOWED_TEXT_EXTS = {
    ".md", ".markdown", ".txt", ".json", ".yaml", ".yml", ".csv", ".tsv",
    ".xml", ".html", ".htm", ".toml", ".ini", ".cfg", ".py", ".js", ".ts",
    ".tsx", ".jsx", ".sh", ".sql", ".css", ".prompt",
}


def parse_frontmatter(raw: str) -> tuple[dict[str, str], str]:
    """Parse lightweight YAML frontmatter key: value pairs and return (meta, body)."""
    match = _FRONTMATTER_RE.match(raw)
    if not match:
        return {}, raw.strip()
    meta: dict[str, str] = {}
    for line in match.group(1).splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or ":" not in stripped:
            continue
        k, v = stripped.split(":", 1)
        key = k.strip().lower()
        val = v.strip().strip('"').strip("'").strip()
        if key and val:
            meta[key] = val
    body = raw[match.end() :].strip()
    return meta, body


def _infer_name(meta: dict[str, str], body: str, fallback: str) -> str:
    if meta.get("name"):
        return meta["name"][:80]
    heading = _HEADING_RE.search(body)
    if heading:
        return heading.group(1).strip()[:80]
    stem = posixpath.basename(fallback).rsplit(".", 1)[0].strip()
    return (stem or "未命名技能")[:80]


def _infer_description(meta: dict[str, str], body: str) -> str:
    if meta.get("description"):
        return meta["description"][:300]
    for line in body.splitlines():
        s = line.strip()
        if not s or s.startswith("#") or s.startswith("```") or s.startswith("---"):
            continue
        return s[:300]
    return ""


def _safe_rel_path(name: str) -> str | None:
    cleaned = name.replace("\\", "/").lstrip("/")
    norm = posixpath.normpath(cleaned)
    if norm in {"", "."} or norm.startswith("../") or "/../" in f"/{norm}" or norm.startswith("/"):
        return None
    parts = norm.split("/")
    if any(p in {"__MACOSX", ".DS_Store"} or p.startswith("._") for p in parts):
        return None
    return norm


def parse_single_markdown(filename: str, data: bytes) -> dict[str, Any]:
    if len(data) > MAX_SINGLE_FILE_BYTES:
        raise HTTPException(413, "单个 Markdown 文件不能超过 200 KB")
    try:
        raw = data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise HTTPException(422, "文件必须是 UTF-8 编码的文本/Markdown") from exc
    meta, body = parse_frontmatter(raw)
    if not body:
        raise HTTPException(422, "技能正文不能为空")
    return {
        "name": _infer_name(meta, body, filename),
        "description": _infer_description(meta, body),
        "category": (meta.get("category") or "通用")[:40],
        "content": body[:MAX_MAIN_CONTENT_CHARS],
        "files": [],
        "skipped_files": 0,
    }


def parse_zip_package(filename: str, data: bytes) -> dict[str, Any]:
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "技能压缩包大小不能超过 5 MB")
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as exc:
        raise HTTPException(422, "无法解析 ZIP 压缩包，请检查文件格式") from exc

    raw_entries: list[tuple[str, bytes]] = []
    with zf:
        infos = [info for info in zf.infolist() if not info.is_dir()]
        if not infos:
            raise HTTPException(422, "压缩包为空")
        if len(infos) > 120:
            raise HTTPException(422, "压缩包内文件过多（最多 120 个条目）")
        for info in infos:
            rel = _safe_rel_path(info.filename)
            if rel is None:
                continue
            if info.file_size > MAX_SINGLE_FILE_BYTES:
                continue
            raw_entries.append((rel, zf.read(info)))

    if not raw_entries:
        raise HTTPException(422, "压缩包内没有可读取的有效文件")

    # Strip common single root folder if all entries share one (e.g. my-skill/SKILL.md -> SKILL.md)
    first_parts = {path.split("/", 1)[0] for path in (p for p, _ in raw_entries) if "/" in path}
    has_root_file = any("/" not in p for p, _ in raw_entries)
    if not has_root_file and len(first_parts) == 1:
        prefix = next(iter(first_parts)) + "/"
        raw_entries = [(p[len(prefix) :], blob) for p, blob in raw_entries]

    # Locate SKILL.md (preferred) or first root .md file
    main_idx: int | None = None
    for idx, (path, _) in enumerate(raw_entries):
        if path.lower() == "skill.md":
            main_idx = idx
            break
    if main_idx is None:
        for idx, (path, _) in enumerate(raw_entries):
            if "/" not in path and path.lower().endswith(".md"):
                main_idx = idx
                break
    if main_idx is None:
        raise HTTPException(422, "技能包根目录缺少 SKILL.md（或主 .md 说明文件）")

    main_path, main_blob = raw_entries[main_idx]
    parsed = parse_single_markdown(filename or main_path, main_blob)

    bundled_files: list[dict[str, Any]] = []
    skipped = 0
    for idx, (path, blob) in enumerate(raw_entries):
        if idx == main_idx:
            continue
        ext = posixpath.splitext(path)[1].lower()
        if ext and ext not in _ALLOWED_TEXT_EXTS:
            skipped += 1
            continue
        if len(bundled_files) >= MAX_FILES_PER_SKILL:
            skipped += 1
            continue
        try:
            text = blob.decode("utf-8-sig")
        except UnicodeDecodeError:
            skipped += 1
            continue
        if "\x00" in text:
            skipped += 1
            continue
        mime = mimetypes.guess_type(path)[0] or ("text/markdown" if ext == ".md" else "text/plain")
        bundled_files.append({
            "path": path[:260],
            "mime": mime[:80],
            "size": len(blob),
            "content": text,
        })

    parsed["files"] = bundled_files
    parsed["skipped_files"] = skipped
    return parsed


def parse_uploaded_skill(filename: str, data: bytes) -> dict[str, Any]:
    lower = (filename or "").lower()
    if lower.endswith(".zip"):
        return parse_zip_package(filename, data)
    if lower.endswith((".md", ".markdown", ".txt")):
        return parse_single_markdown(filename, data)
    raise HTTPException(422, "仅支持导入 .md、.txt 或 .zip 技能包")


def export_skill_package(skill: dict[str, Any], files: list[dict[str, Any]]) -> tuple[bytes, str, str]:
    slug = _SLUG_RE.sub("-", (skill.get("key") or skill.get("name") or "skill")).strip("-") or "skill"
    frontmatter_lines = [
        "---",
        f"name: {skill['name']}",
        f"description: {skill.get('description') or ''}",
        f"category: {skill.get('category') or '通用'}",
        "---",
        "",
    ]
    md_text = "\n".join(frontmatter_lines) + (skill.get("content") or "")
    md_bytes = md_text.encode("utf-8")

    if not files:
        return md_bytes, "text/markdown; charset=utf-8", f"{slug}.md"

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("SKILL.md", md_bytes)
        for item in files:
            safe = _safe_rel_path(item["path"])
            if safe and safe.lower() != "skill.md":
                zf.writestr(safe, (item.get("content") or "").encode("utf-8"))
    return buf.getvalue(), "application/zip", f"{slug}.zip"


async def generate_skill_draft(text_model: Any, prompt_text: str) -> dict[str, str]:
    """Use the configured text model to summarize a plain-language request into a structured Skill."""
    cleaned = prompt_text.strip()
    if (
        text_model is not None
        and getattr(text_model, "url", None)
        and getattr(text_model, "key", None)
        and str(getattr(text_model, "url", "")).startswith(("http://", "https://"))
        and hasattr(text_model, "chat_with_tools")
    ):
        system = (
            "你是一个专业的 Agent Skill 编排助手。请将用户的需求或资料整理为一个结构化的通用 Skill 技能包。\n"
            "必须严格输出合法 JSON（不要附加 Markdown 代码块），字段如下：\n"
            '{"name": "简短中文技能名称（<=20字）", "name_en": "Concise English skill name (<=40 chars)", '
            '"category": "简短中文分类（<=10字）", "category_en": "Concise English category (<=20 chars)", '
            '"description": "一句话中文说明适用场景（<=120字）", "description_en": "One-sentence English description (<=160 chars)", '
            '"content": "结构化 Markdown 执行规范（包含目标、执行步骤、约束边界、输出格式）"}'
        )
        try:
            turn = await text_model.chat_with_tools(
                [
                    {"role": "system", "content": system},
                    {"role": "user", "content": cleaned[:6000]},
                ],
                [],
                step_name="skill_generate",
            )
            raw = (turn.content or "").strip()
            if raw.startswith("```"):
                raw = re.sub(r"^```[a-zA-Z]*\s*|\s*```$", "", raw).strip()
            parsed = json.loads(raw)
            if isinstance(parsed, dict) and parsed.get("name") and parsed.get("content"):
                return {
                    "name": str(parsed["name"]).strip()[:80],
                    "name_en": str(parsed.get("name_en") or "").strip()[:80],
                    "category": str(parsed.get("category") or "通用").strip()[:40],
                    "category_en": str(parsed.get("category_en") or "").strip()[:40],
                    "description": str(parsed.get("description") or "").strip()[:300],
                    "description_en": str(parsed.get("description_en") or "").strip()[:300],
                    "content": str(parsed["content"]).strip()[:MAX_MAIN_CONTENT_CHARS],
                }
        except Exception:  # noqa: BLE001 - Fall back gracefully when model output is non-JSON or unavailable.
            pass

    # Deterministic fallback when no LLM is configured or model returned non-JSON
    first_line = next((line.strip() for line in cleaned.splitlines() if line.strip()), "自定义技能")
    title = first_line.lstrip("# ").strip()[:24] or "自定义技能"
    return {
        "name": title,
        "name_en": "",
        "category": "通用",
        "category_en": "General",
        "description": cleaned.replace("\n", " ")[:120],
        "description_en": "",
        "content": f"# {title}\n\n## 目标与规则\n{cleaned[:MAX_MAIN_CONTENT_CHARS]}\n",
    }
