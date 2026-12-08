"""Lightweight backend localization for user-facing errors, SSE progress labels, and agent replies."""
from __future__ import annotations

import re
from typing import Literal

from fastapi import Request

Locale = Literal["zh", "en"]

LANGUAGE_DIRECTIVE_EN = (
    "\n\n[Language Preference — STRICT]\n"
    "The user's interface is set to English. "
    "Unless the user explicitly writes in Chinese or asks for Chinese output, "
    "you MUST write ALL user-facing outputs in natural, idiomatic English — "
    "including chat replies, clarifying questions, option labels, draft titles, draft bodies, "
    "research angles, artifact titles, and summaries. Never output Chinese copy when the user wrote in English."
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
    "封面已更新，请重新选择后发送": "This cover has been updated. Please re-select it and send again.",
    "找不到选中的研究角度": "Selected research angle not found.",
    "找不到选中的封面": "Selected cover image not found.",
    "找不到要引用的回答": "Quoted reply not found.",
    "找不到该确认请求": "Approval request not found.",
    "找不到待确认操作": "Approval request not found.",
    "该确认请求已处理": "This approval request has already been resolved.",
    "该操作已被处理，请勿重复提交": "This approval request has already been resolved.",
    "当前执行不在等待人工确认状态": "This execution is not awaiting confirmation.",
    "无效的事件位置": "Invalid event cursor.",
    # Execution / provider errors
    "本次执行失败，请重试": "Execution failed. Please retry.",
    "任务已中断，可以重试": "Task was interrupted. You can retry.",
    "服务已停止，可以重试": "Service stopped. You can retry.",
    "视频提交结果未确认，为避免重复扣费未重发": "Video submission status was unconfirmed; skipped resend to avoid duplicate charges.",
    "已提交视频任务，但视频服务配置不可用": "Video job was submitted, but video service configuration is unavailable.",
    "视频任务等待超时，为避免重复扣费未重发": "Video job timed out; skipped resend to avoid duplicate charges.",
    "视频请求被拒绝，请检查模型权限、额度或输入后重试": "Video request was rejected. Please check permissions, quota, or prompt and retry.",
    "视频生成未完成，可调整要求后重试": "Video generation did not complete. Please adjust your prompt and retry.",
    "模型未返回有效内容，请重试": "The model returned empty content. Please retry.",
    "模型没有返回完整草稿，请重试": "The model did not return a complete draft. Please retry.",
    "模型没有返回完整稿件，请重试": "The model did not return a complete draft. Please retry.",
    "模型没有返回可用的创作方向，请重试": "No usable content angles were returned. Please retry.",
    "模型没有返回检索关键词，请重试": "No search keywords were returned. Please retry.",
    "模型没有返回新标题，请重试": "No updated title was returned. Please retry.",
    "模型没有返回新的正文，请重试": "No updated body was returned. Please retry.",
    "模型没有按选区返回修改，请重试": "The model did not return a targeted edit. Please retry.",
    "模型没有整理出可用角度，请重试": "No usable research angles were returned. Please retry.",
    "本次没有返回选中封面的修改指令，请重试": "No cover edit instructions were returned. Please retry.",
    "模型没有返回封面修改指令，请重试": "No cover edit instructions were returned. Please retry.",
    "没有收到可用图片": "No usable image was returned.",
    "请选择一份草稿": "Please select a draft.",
    "请为这条消息添加一张参考图": "Please attach one reference image to this message.",
    "引用的回答有多张图，请选择一张作为附件": "The quoted reply has multiple images. Please attach the one you want to use.",
    "当前对话没有可用的生成图片，请添加一张参考图": "No generated image found in this conversation. Please attach a reference image.",
    "最近一次生成了多张图，请将其中一张添加为参考图": "The last generation produced multiple images. Please attach the one you want to use.",
    "无法读取参考图，请重新上传": "Could not read the reference image. Please upload it again.",
    "选区不再唯一，请重新选择要改的文字": "The selected excerpt is no longer unique. Please re-select the text.",
    "稿件仍含无法核实的内容，本次未保存且未扣积分，可以重试": "Draft contained unverified claims and was not saved (no credits charged). Please retry.",
    "稿件依据无法核实，本次未保存且未扣积分，可以重试": "Could not verify draft sources; not saved and no credits charged. Please retry.",
    "未能核实选题中的产品卖点，本次未扣积分，可以重试": "Could not verify product claims in the angles (no credits charged). Please retry.",
    # Attachments & library
    "文件不能为空": "File cannot be empty.",
    "文件为空": "File is empty.",
    "文件大小超过限制": "File exceeds the maximum allowed size.",
    "不支持的文件格式": "Unsupported file format.",
    "PDF 没有可读取的正文": "No readable text found in PDF.",
    "图片像素过大或不支持动图": "Image resolution is too large or animated images are not supported.",
    "无法读取附件": "Could not read attachment.",
    "支持 TXT、Markdown、CSV、PDF、常见图片和 MP4 / WebM 视频": "Supported formats: TXT, Markdown, CSV, PDF, common images, and MP4 / WebM videos.",
    "支持 TXT 和 Markdown 笔记": "Only TXT and Markdown notes are supported.",
    "请上传 UTF-8 编码的笔记": "Please upload a UTF-8 encoded note.",
    "笔记正文为空": "Note content is empty.",
    "笔记正文不能超过 32000 字符": "Note content cannot exceed 32,000 characters.",
    "支持 JPG、PNG 和 WebP 图片": "Only JPG, PNG, and WebP images are supported.",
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
    (re.compile(r"^文件大小须在\s*(.+)\s*以内$"), r"File size must be within \1."),
)

PROGRESS_EN: dict[str, str] = {
    "已收到请求": "Request received",
    "正在思考…": "Thinking…",
    "正在思考...": "Thinking…",
    "正在撰写笔记草稿": "Drafting post copy…",
    "正在整理创作方向": "Organizing content angles…",
    "正在查找参考笔记": "Searching reference notes…",
    "正在整理参考与内容角度": "Synthesizing references & angles…",
    "正在生成图片": "Generating image…",
    "正在生成封面候选": "Generating cover candidates…",
    "正在修改选中封面": "Refining selected cover…",
    "正在修改选中的封面": "Refining selected cover…",
    "正在提交视频生成任务": "Submitting video job…",
    "正在生成视频": "Rendering video…",
    "正在保存视频": "Saving video asset…",
    "正在保存视频到资产库": "Saving video to library…",
    "正在保存图片": "Saving image asset…",
    "正在检索知识库": "Searching knowledge base…",
    "正在写入长期记忆": "Saving long-term memory…",
    "已保存长期记忆": "Saved to long-term memory",
    "正在读取技能文档": "Reading skill guidelines…",
    "正在等待你的确认": "Waiting for your confirmation…",
    "请确认视频生成参数": "Confirm video generation settings",
    "请确认套图分镜与张数": "Confirm cover slides and count",
    "请确认批量生图参数": "Confirm batch image settings",
    "已确认，继续执行": "Confirmed — continuing…",
    "已提交你的选择": "Choice submitted",
    "已跳过选项确认": "Choice skipped",
    "已确认生成参数": "Generation settings confirmed",
    "已取消生成": "Generation cancelled",
    "检索知识库": "Searched knowledge base",
    "同步用户记忆": "Synced user memory",
    "读取技能规范": "Loaded skill guidelines",
    "检索参考资料": "Searched reference notes",
    "知识库": "Knowledge Base",
    "参考笔记": "Reference Notes",
    "成果已更新。": "Artifact updated.",
    "已完成处理。": "Done.",
    "本轮工具调用步骤已达上限，请简化需求后重试。": "Reached the tool step limit for this turn. Please simplify your request and try again.",
    "任务已中断，可以重试": "Task was interrupted. You can retry.",
    "服务已停止，可以重试": "Service stopped. You can retry.",
    "视频提交结果未确认，为避免重复扣费未重发": "Video submission status was unconfirmed; skipped resend to avoid duplicate charges.",
}

PROGRESS_PATTERNS_EN: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"^等待你的选择[：:]\s*(.+)$"), r"Waiting for your choice: \1"),
    (re.compile(r"^等待人工确认[：:]\s*(.+)$"), r"Awaiting approval: \1"),
    (re.compile(r"^等待确认[：:]\s*(.+)$"), r"Awaiting confirmation: \1"),
    (re.compile(r"^已批准执行\s*(.+)$"), r"Approved tool: \1"),
    (re.compile(r"^已拒绝执行\s*(.+)$"), r"Rejected tool: \1"),
    (re.compile(r"^正在检索(?:小红书|外部)参考[：:]\s*(.+)$"), r"Searching reference notes: \1"),
    (re.compile(r"^正在检索知识库[：:]\s*(.+)$"), r"Searching knowledge base: \1"),
    (re.compile(r"^正在调用外部工具[：:]\s*(.+)$"), r"Calling external tool: \1"),
    (re.compile(r"^正在调用工具[：:]\s*(.+)$"), r"Calling tool: \1"),
    (re.compile(r"^正在生成\s*(\d+)\s*张(?:连续)?(?:故事)?套图(.*)$"), r"Generating \1-slide cover series…"),
    (re.compile(r"^正在生成\s*(\d+)\s*张封面候选(.*)$"), r"Generating \1 cover candidates…"),
    (re.compile(r"^正在生成\s*(\d+)\s*张图片(.*)$"), r"Generating \1 images…"),
    (re.compile(r"^正在渲染第\s*(\d+)\s*/\s*(\d+)\s*张(.*)$"), r"Rendering slide \1/\2…"),
    (re.compile(r"^已生成交互卡片[：:]\s*(.+)$"), r"Generated interactive card: \1"),
    (re.compile(r"^已加载技能[：:]\s*(.+)$"), r"Loaded skill: \1"),
    (re.compile(r"^已读取技能参考文件[：:]\s*(.+)$"), r"Read skill reference: \1"),
    (re.compile(r"^已保存个人技能[：:]\s*(.+)$"), r"Saved personal skill: \1"),
    (re.compile(r"^已按需加载\s*(\d+)\s*个工具$"), r"Loaded \1 tools on demand"),
    (re.compile(r"^检索知识库（命中\s*(\d+)\s*条）$"), r"Searched knowledge base (\1 hits)"),
    (re.compile(r"^同步用户记忆（命中\s*(\d+)\s*条）$"), r"Synced user memory (\1 hits)"),
    (re.compile(r"^读取技能规范（命中\s*(\d+)\s*条）$"), r"Loaded skill guidelines (\1 hits)"),
    (re.compile(r"^检索参考资料（命中\s*(\d+)\s*条）$"), r"Searched reference notes (\1 hits)"),
    (re.compile(r"^调用外部服务[：:]\s*(.+)（命中\s*(\d+)\s*条）$"), r"Called external service: \1 (\2 hits)"),
    (re.compile(r"^调用外部服务[：:]\s*(.+)$"), r"Called external service: \1"),
    (re.compile(r"^执行步骤[：:]\s*(.+)（命中\s*(\d+)\s*条）$"), r"Executed step: \1 (\2 hits)"),
    (re.compile(r"^执行步骤[：:]\s*(.+)$"), r"Executed step: \1"),
    (re.compile(r"^来源\s*(\d+)$"), r"Source \1"),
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


def localize_event_data(kind: str, data: dict, locale: Locale) -> dict:
    """Return a localized copy of an ExecutionEvent payload for the target locale."""
    if locale != "en" or not isinstance(data, dict):
        return data
    updated = dict(data)
    if isinstance(updated.get("label"), str):
        updated["label"] = translate_progress(updated["label"], locale)
    if isinstance(updated.get("error"), str):
        updated["error"] = translate_error(updated["error"], locale)
    if kind == "citations" and isinstance(updated.get("items"), list):
        items = []
        for it in updated["items"]:
            if isinstance(it, dict):
                copy_it = dict(it)
                if isinstance(copy_it.get("source"), str):
                    copy_it["source"] = translate_progress(copy_it["source"], locale)
                if isinstance(copy_it.get("title"), str):
                    copy_it["title"] = translate_progress(copy_it["title"], locale)
                items.append(copy_it)
            else:
                items.append(it)
        updated["items"] = items
    return updated


def language_instruction(locale: Locale) -> str:
    return LANGUAGE_DIRECTIVE_EN if locale == "en" else ""
