import re
from dataclasses import dataclass
from unicodedata import normalize

from .contracts import Turn

IDENTITY = re.compile(
    r"(?:你是谁|你叫什么(?:名字)?|你是什么(?:助手| *agent)|你是 *(?:chatgpt|openai(?:的)?(?: *ai *助手)?)"
    r"|who are you|are you chatgpt)"
)
TEXT_MODEL = re.compile(
    r"(?:(?:(?:你们?|zomeli)(?:现在|目前|当前)?(?:是|基于)|(?:(?:你们?|zomeli)(?:现在|目前|当前)?)?(?:使用|用)(?:的(?:是)?)?)"
    r"(?:什么|哪个|哪款|哪种)(?:文本|语言|大语言|大|底层)?模型"
    r"|(?:你们?的|zomeli的)?(?:当前|现在|目前)?(?:文本|底层|语言)?模型(?:是|用的)(?:什么|哪个|哪款)"
    r"|(?:what|which) (?:text |language )?model (?:are you|do you use|are you using))"
)
COVER_MODEL = re.compile(
    r"(?:(?:你们?|zomeli)?(?:(?:生成|修改)封面|封面(?:生成|改图)?|生图|改图|生成图片)"
    r"(?:是)?(?:用|使用)(?:的(?:是)?)?(?:什么|哪个|哪款|哪种)(?:图片|图像)?模型(?:生成(?:的)?)?"
    r"|(?:封面|生图|改图)模型是(?:什么|哪个|哪款)"
    r"|(?:what|which) (?:image|cover) model (?:do you use|are you using))"
)


@dataclass(frozen=True)
class ProductInfo:
    text_model: str | None = None
    cover_model: str | None = None

    def reply(self, turn: Turn) -> str | None:
        if turn.target or turn.attachment_ids or turn.quote_execution_id:
            return None
        question = normalize("NFKC", turn.text).strip().casefold().rstrip("?。.!！ ")
        question = re.sub(r"^(?:请问|想问一下)[,、 ]*| *(?:吗|呢|呀|啊)$", "", question)
        # Match the whole question so quoted text or mixed creative requests are not swallowed.
        if COVER_MODEL.fullmatch(question):
            if self.cover_model:
                return f"当前配置的封面模型是 {self.cover_model}，用于生成封面和改图。"
            return "Zomeli 当前未配置封面模型。"
        if TEXT_MODEL.fullmatch(question):
            if not self.text_model:
                return "我是 Zomeli，小红书运营 Agent。当前没有可显示的文本模型。"
            return f"我是 Zomeli，小红书运营 Agent。当前配置的文本模型是 {self.text_model}，用于对话、选题和写稿。"
        if IDENTITY.fullmatch(question):
            return "我是 Zomeli，小红书运营 Agent，可以帮你做选题、找参考、写稿和制作封面。"
        return None


def display_model(name: str | None) -> str | None:
    if not name or not name.strip():
        return None
    name = name.strip()
    return {"gpt-6.2-sol": "GPT-6.2 Sol"}.get(name, name)
