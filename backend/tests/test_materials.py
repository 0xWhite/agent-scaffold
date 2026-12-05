import pytest

from zomeli.materials import current_user_materials


def test_explicit_price_correction_preserves_the_other_original_clauses():
    messages = [
        "产品是通勤水杯，定价 59 元，容量 500 毫升。",
        "杯盖可完全拆下清洗。",
        "价格更正为 69 元，其他参数不变。",
        "从回家洗杯子切入。",
    ]
    assert current_user_materials(messages) == [
        "产品是通勤水杯，容量 500 毫升。",
        "杯盖可完全拆下清洗。",
        "定价 69 元。",
        "从回家洗杯子切入。",
    ]
    assert "59 元" in messages[0]


def test_repeated_corrections_replace_the_previous_price_only_for_the_active_brief():
    assert current_user_materials([
        "产品是马克杯，价格 25 元。",
        "产品是通勤水杯，价格 59 元。",
        "价格更正为 69 元。",
        "售价修正为 79.50 元，其他不变。",
    ]) == ["产品是马克杯，价格 25 元。", "产品是通勤水杯。", "定价 79.50 元。"]


@pytest.mark.parametrize("text", ["能把价格改为 69 元吗？", "不要把价格改为 69 元。", "如果价格改为 69 元。"])
def test_questions_and_hypotheticals_do_not_replace_a_known_price(text):
    messages = ["产品是通勤水杯，定价 59 元。", text]
    assert current_user_materials(messages) == messages


def test_correction_keeps_contextual_prices_and_original_punctuation():
    messages = [
        "产品是通勤水杯，定价 59 元。若一次购买两件，价格 99 元。",
        "竞品售价如下，价格 45 元。",
        "售价更正为 69 元。",
    ]
    assert current_user_materials(messages) == [
        "产品是通勤水杯。若一次购买两件，价格 99 元。",
        "竞品售价如下，价格 45 元。",
        "定价 69 元。",
    ]
