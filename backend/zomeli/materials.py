import re

_AMOUNT = r"[0-9]+(?:\.[0-9]{1,2})?"
PRICE_LABELS = ("定价", "售价", "价格")
PRODUCT_PREFIXES = ("产品是", "商品是", "新品是")
_PRICE_LABEL = rf"(?:{'|'.join(PRICE_LABELS)})"
_CORRECTION = re.compile(
    rf"^\s*{_PRICE_LABEL}\s*(?:更正为|改为|修正为)\s*({_AMOUNT})\s*元"
    r"(?:[，,]\s*其他(?:参数)?不变)?[。！!]?\s*$"
)
_PRICE = re.compile(rf"\s*{_PRICE_LABEL}\s*(?:[：:]|为)?\s*{_AMOUNT}\s*元\s*")
_PRODUCT = re.compile(rf"^\s*(?:{'|'.join(PRODUCT_PREFIXES)})\s*[^，,。；;\n]+")
_SENTENCE_END = re.compile(r"([。；;！？!?\n])")
_CLAUSE_END = re.compile(r"([，,])")
_CONTEXTUAL_PRICE = re.compile(r"如果|假如|若|当.+时|购买|满减|优惠|限时|竞品|原价|折扣|会员")


def _without_price(text):
    parts = _SENTENCE_END.split(text)
    kept = []
    for sentence, end in zip(parts[::2], [*parts[1::2], ""], strict=True):
        if _PRICE.fullmatch(sentence) and end not in {"？", "?"}:
            continue
        if _PRODUCT.match(sentence) and end not in {"？", "?"} and not _CONTEXTUAL_PRICE.search(sentence):
            clauses = _CLAUSE_END.split(sentence)
            sentence = clauses[0] + "".join(
                separator + clause
                for separator, clause in zip(clauses[1::2], clauses[2::2], strict=True)
                if not _PRICE.fullmatch(clause)
            )
        kept.append(sentence + end)
    return "".join(kept)


def brief_update_kind(message):
    if _PRODUCT.match(message):
        return "product"
    if _CORRECTION.fullmatch(message):
        return "price"
    return None


def current_user_materials(messages):
    """Resolve only unambiguous standalone price corrections within the active brief."""
    materials, scope = [], 0
    for message in messages:
        if _PRODUCT.match(message):
            scope = len(materials)
        correction = _CORRECTION.fullmatch(message)
        if correction:
            materials[scope:] = [updated for prior in materials[scope:] if (updated := _without_price(prior))]
            materials.append(f"定价 {correction[1]} 元。")
        else:
            materials.append(message)
    return materials
