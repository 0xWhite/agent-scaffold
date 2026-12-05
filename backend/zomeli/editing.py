import re
import unicodedata

_SHORTEN = r"(?:再)?(?:缩短|短)(?:些|一点|一些|点)?"
_SHORTEN_TITLE = re.compile(rf"(?:请)?(?:只)?(?:(?:把)?(?:这篇的|这个|这篇)?标题{_SHORTEN}|缩短标题)")
_COVER_ORDINAL = re.compile(r"第\s*([0-9一二两三四五六七八九十百零]+)\s*张")
_CHINESE_DIGITS = {number: index for index, number in enumerate("零一二三四五六七八九")}
_IDEA_ORDINAL = re.compile(
    r"(?:请|就)?(?:按|用|选)\s*第\s*([0-9]{1,2}|十[一二]?|[零一二两三四五六七八九])\s*"
    r"(?:个|条)?(?:方向|角度|选题)?\s*"
    r"(?:来)?(?:写|成稿|重写)(?:一篇(?:小红书)?(?:笔记|文案|稿子)|一下|吧)?[。！!]?"
)
_NEGATION = r"(?:不要|不用|别|不选|不改|不是|除了)"
_BACKGROUND_CHANGE = r"(?:替换|换|修改|改(?:动|一下)?|调整|更换)"
_ONLY_BACKGROUND = re.compile(
    rf"只(?:要|需|需要)?\s*(?:{_BACKGROUND_CHANGE}\s*(?:一下|图的|图片的)?\s*背景|把\s*背景\s*{_BACKGROUND_CHANGE})"
)


def wants_shorter_title(text, field):
    instruction = re.split(r"[，,。！!]", text, maxsplit=1)[0].strip()
    return bool(_SHORTEN_TITLE.fullmatch(instruction) or (field == "title" and re.fullmatch(_SHORTEN, instruction)))


def visible_length(text):
    return len("".join(text.split()))


def cover_ordinals(text):
    """Resolve stated ordinals, never model-generated indexes or asset IDs."""
    numbers = set()
    for clause in re.split(r"[，,。！？!?；;\n]", unicodedata.normalize("NFKC", text)):
        for match in _COVER_ORDINAL.finditer(clause):
            prefix = clause[:match.start()]
            suffix = clause[match.end():]
            if re.search(_NEGATION, prefix) or re.match(rf"\s*(?:封面|图片?)?\s*{_NEGATION}", suffix):
                numbers.add(None)
                continue
            number = match[1].replace("两", "二")
            numbers.add(int(number) if number.isascii() and len(number) <= 3 else _CHINESE_DIGITS.get(number))
    return numbers


def only_background(text):
    return bool(_ONLY_BACKGROUND.search(text))


def idea_ordinal(text):
    """Recognize a direct numbered selection without routing general messages by keywords."""
    match = _IDEA_ORDINAL.fullmatch(unicodedata.normalize("NFKC", text).strip())
    if not match:
        return None
    number = match[1].replace("两", "二")
    if number.startswith("十"):
        return 10 + _CHINESE_DIGITS.get(number[1:], 0)
    return int(number) if number.isascii() else _CHINESE_DIGITS[number]
