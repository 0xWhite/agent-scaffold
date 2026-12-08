import pytest

from zomeli.contracts import Turn
from zomeli.product_info import ProductInfo


@pytest.mark.parametrize(("question", "expected"), [
    ("你是谁？", "我是 Agent Studio"),
    ("请问你是 ChatGPT 吗？", "我是 Agent Studio"),
    ("你用的是什么模型啊？", "文本模型是 Text Model"),
    ("模型是什么？", "文本模型是 Text Model"),
    ("Which language model are you using?", "文本模型是 Text Model"),
    ("封面是用什么模型生成的？", "生图模型是 Cover Model"),
    ("改图用哪个模型？", "生图模型是 Cover Model"),
])
def test_product_info_matches_standalone_questions(question, expected):
    assert expected in ProductInfo("Text Model", "Cover Model").reply(Turn(request_id="question-1", text=question))


def test_product_info_does_not_claim_an_unconfigured_model_or_intercept_creative_requests():
    product = ProductInfo()
    assert "未配置生图模型" in product.reply(Turn(request_id="question-1", text="生图用什么模型？"))
    assert "没有可显示的文本模型" in product.reply(Turn(request_id="question-1", text="你是什么模型？"))
    assert product.reply(Turn(request_id="question-1", text="你是谁，然后帮我写一篇笔记")) is None
    assert product.reply(Turn(request_id="question-1", text="「你是谁」")) is None
    assert product.reply(Turn(request_id="question-1", text="你是谁？", attachment_ids=["a" * 32])) is None
