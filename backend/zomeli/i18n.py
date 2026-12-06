"""Lightweight backend localization for user-facing errors, SSE progress labels, and agent replies."""
from __future__ import annotations

import re
from typing import Literal

from fastapi import Request

Locale = Literal["zh", "en"]

LANGUAGE_DIRECTIVE_EN = (
    "\n\n[Language Preference]\n"
    "The user's interface is currently set to English. "
    "Respond in the language used by the user's message; when ambiguous or for artifact titles, "
    "angles, summaries, and follow-up suggestions, write in natural, idiomatic English."
)

ERROR_EN: dict[str, str] = {
    # Auth & session
    "请先登录": "Please sign in first.",
    "登录状态已过期，请重新登录": "Session expired. Please sign in again.",
    "邮箱或密码错误": "Incorrect email or password.",
    "账号已停用": "This account has been disabled.",
    "权限不足": "Permission denied.",
    "找不到可用的用户账号": "Active user account not found.",
    "登录尝试过于频繁，请稍后再试": "Too many login attempts. Please try again later.",
    "提交任务过于频繁，请稍后再试": "Too many requests. Please slow down and try again.",
    # Points & quota
    "积分不足": "Insufficient credits.",
    # Conversations & executions
    "找不到对话": "Conversation not found.",
    "当前对话已有任务在执行": "A task is already running in this conversation.",
    "找不到执行记录": "Execution not found.",
    "当前执行不能重试": "This execution cannot be retried.",
    "已有视频请求已提交或状态未确认，不能重复提交": "A video job was already submitted or unconfirmed and cannot be resubmitted.",
    "只能重新生成已完成的回答": "Only completed replies can be regenerated.",
    "该请求标识已用于其他内容": "This request ID was already used for different content.",
    "一次只能引用一条回答或一个成果": "You can quote only one reply or select one artifact per turn.",
    "原回答已更新，请刷新后再试": "The original reply has changed. Please refresh and try again.",
    "找不到附件": "Attachment not found.",
    "找不到当前对话中的成果": "Artifact not found in this conversation.",
    "成果已更新，请重新选择": "This artifact has been updated. Please re-select it.",
    "找不到选中的研究角度": "Selected research angle not found.",
    "找不到选中的封面": "Selected cover image not found.",
    "找不到要引用的回答": "Quoted reply not found.",
    "找不到该确认请求": "Approval request not found.",
    "该确认请求已处理": "This approval request has already been resolved.",
    # Attachments & library
    "文件不能为空": "File cannot be empty.",
    "文件大小超过限制": "File exceeds the maximum allowed size.",
    "不支持的文件格式": "Unsupported file format.",
    "找不到素材": "Material not found.",
    "找不到资产": "Asset not found.",
    # RAG / Skills / Memory
    "找不到文档": "Document not found.",
    "找不到技能": "Skill not found.",
    "找不到该记忆": "Memory item not found.",
    "只能修改自己的技能": "You can only edit your own skills.",
    "最多同时启用 5 个技能": "You can enable up to 5 skills at once.",
    # Providers / runtime
    "模型服务尚未配置": "AI model service is not configured.",
    "生图服务尚未配置": "Image generation service is not configured.",
    "视频生成服务尚未配置": "Video generation service is not configured.",
}

ERROR_PATTERNS_EN: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"^登录尝试过于频繁，请\s*(\d+)\s*秒后重试$"), r"Too many login attempts. Please retry in \1s."),
    (re.compile(r"^提交任务过于频繁，请\s*(\d+)\s*秒后重试$"), r"Too many requests. Please retry in \1s."),
    (re.compile(r"^请求过于频繁，请\s*(\d+)\s*秒后重试$"), r"Too many requests. Please retry in \1s."),
)

PROGRESS_EN: dict[str, str] = {
    "正在撰写笔记草稿": "Drafting post copy…",
    "正在整理创作方向": "Organizing content angles…",
    "正在查找参考笔记": "Searching reference notes…",
    "正在整理参考与内容角度": "Synthesizing references & angles…",
    "正在生成图片": "Generating image…",
    "正在生成封面候选": "Generating cover candidates…",
    "正在修改选中封面": "Refining selected cover…",
    "正在提交视频生成任务": "Submitting video job…",
    "正在生成视频": "Rendering video…",
    "正在保存视频": "Saving video asset…",
    "正在保存图片": "Saving image asset…",
    "正在检索知识库": "Searching knowledge base…",
    "正在写入长期记忆": "Saving long-term memory…",
    "正在读取技能文档": "Reading skill guidelines…",
    "正在等待你的确认": "Waiting for your confirmation…",
    "已确认，继续执行": "Confirmed — continuing…",
    "成果已更新。": "Artifact updated.",
    "已完成处理。": "Done.",
    "本轮工具调用步骤已达上限，请简化需求后重试。": "Reached the tool step limit for this turn. Please simplify your request and try again.",
    "任务已中断，可以重试": "Task was interrupted. You can retry.",
    "服务已停止，可以重试": "Service stopped. You can retry.",
    "视频提交结果未确认，为避免重复扣费未重发": "Video submission status was unconfirmed; skipped resend to avoid duplicate charges.",
}

PROGRESS_PATTERNS_EN: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"^正在检索小红书参考[：:]\s*(.+)$"), r"Searching reference notes: \1"),
    (re.compile(r"^正在生成\s*(\d+)\s*张(?:连续)?(?:故事)?套图(.*)$"), r"Generating \1-slide cover series…"),
    (re.compile(r"^正在生成\s*(\d+)\s*张封面候选(.*)$"), r"Generating \1 cover candidates…"),
    (re.compile(r"^正在生成\s*(\d+)\s*张图片(.*)$"), r"Generating \1 images…"),
    (re.compile(r"^正在渲染第\s*(\d+)\s*/\s*(\d+)\s*张(.*)$"), r"Rendering slide \1/\2…"),
    (re.compile(r"^正在调用工具[：:]\s*(.+)$"), r"Calling tool: \1"),
    (re.compile(r"^等待确认[：:]\s*(.+)$"), r"Awaiting confirmation: \1"),
    (re.compile(r"^已生成交互卡片[：:]\s*(.+)$"), r"Generated interactive card: \1"),
)


def parse_accept_language(header: str | None) -> Locale:
    if not header:
        return "zh"
    best_locale: Locale | None = None
    best_q = -1.0
    for raw in header.split(","):
        parts = raw.strip().split(";")
        tag = parts[0].strip().lower()
        if not tag:
            continue
        q = 1.0
        for param in parts[1:]:
            param = param.strip()
            if param.startswith("q="):
                try:
                    q = float(param[2:])
                except ValueError:
                    q = 0.0
        if q <= 0:
            continue
        loc: Locale | None = None
        if tag == "en" or tag.startswith("en-") or tag.startswith("en_"):
            loc = "en"
        elif tag == "zh" or tag.startswith("zh-") or tag.startswith("zh_"):
            loc = "zh"
        if loc is not None and q > best_q:
            best_q = q
            best_locale = loc
    return best_locale or "zh"


def request_locale(request: Request) -> Locale:
    header = request.headers.get("accept-language")
    if header:
        return parse_accept_language(header)
    cookie = (request.cookies.get("zomeli-locale") or "").strip().lower()
    if cookie == "en":
        return "en"
    return "zh"


def translate_error(detail: str, locale: Locale) -> str:
    if locale != "en" or not isinstance(detail, str):
        return detail
    if detail in ERROR_EN:
        return ERROR_EN[detail]
    for pattern, repl in ERROR_PATTERNS_EN:
        if pattern.match(detail):
            return pattern.sub(repl, detail)
    return detail


def translate_progress(label: str, locale: Locale) -> str:
    if locale != "en" or not isinstance(label, str):
        return label
    if label in PROGRESS_EN:
        return PROGRESS_EN[label]
    for pattern, repl in PROGRESS_PATTERNS_EN:
        if pattern.match(label):
            return pattern.sub(repl, label)
    return label


def language_instruction(locale: Locale) -> str:
    return LANGUAGE_DIRECTIVE_EN if locale == "en" else ""
