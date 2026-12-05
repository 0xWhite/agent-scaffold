import asyncio
import json

import httpx
import pytest

from zomeli.providers import Decision, DraftAudit, DraftOutput, IdeasOutput, Model, ProviderError, ResearchSynthesis


def test_selected_cover_uses_a_scoped_edit_instruction(monkeypatch):
    model = Model()
    model.url = model.key = model.name = "test"

    async def request(instructions, payload, images=()):
        assert "定向改动" in instructions
        assert payload == {"text": "只换背景"}
        assert images == ()
        return Decision(action="edit_cover", prompt="背景改成白色")

    monkeypatch.setattr(model, "request", request)
    decision = asyncio.run(model({
        "text": "只换背景", "target": {"field": "image", "item_id": "selected"},
        "images": ["other_image"], "artifacts": [{"id": "other_cover"}],
    }))
    assert (decision.action, decision.prompt) == ("edit_cover", "背景改成白色")


def test_title_edit_requests_title_instead_of_message_and_can_configure_reasoning(monkeypatch):
    monkeypatch.setenv("ZOMELI_MODEL_BASE_URL", "https://model.example/v1")
    monkeypatch.setenv("ZOMELI_MODEL_API_KEY", "fixture-key")
    monkeypatch.setenv("ZOMELI_MODEL_NAME", "fixture-model")
    monkeypatch.setenv("ZOMELI_MODEL_REASONING_EFFORT", "none")
    monkeypatch.setenv("ZOMELI_MODEL_JSON_SCHEMA", "false")
    received = []

    def model_response(request):
        assert request.url.path == "/v1/chat/completions"
        payload = json.loads(request.content)
        assert payload["reasoning_effort"] == "none"
        assert payload["response_format"] == {"type": "json_object"}
        instructions = payload["messages"][0]["content"]
        assert "json" in instructions.lower()  # JSON mode requires the instruction to mention JSON.
        assert '{"action":"edit","title":' in instructions
        context = json.loads(payload["messages"][1]["content"])
        assert context["target"]["field"] == "title"
        assert context["selected_draft"]["id"] == "selected"
        assert "artifacts" not in context
        assert context["max_title_characters"] == 4
        title = "原标题 文案" if not received else "新标题"
        received.append(instructions)
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps({"action": "edit", "title": title})}}]})

    client = httpx.AsyncClient
    monkeypatch.setattr(
        "zomeli.providers.httpx.AsyncClient",
        lambda **options: client(**options, transport=httpx.MockTransport(model_response)),
    )
    result = asyncio.run(
        Model()(
            {
                "text": "缩短标题",
                "target": {"field": "title", "artifact_id": "selected"},
                "artifacts": [{"id": "unrelated"}, {"id": "selected", "title": "原标题文案"}],
            }
        )
    )
    assert (result.action, result.title, result.body) == ("edit", "新标题", "")
    assert len(received) == 2 and "上次没有缩短" in received[1]


@pytest.mark.parametrize("still_unsupported", [False, True])
def test_draft_writing_uses_user_sources_without_prior_agent_claims(monkeypatch, still_unsupported):
    monkeypatch.setenv("ZOMELI_MODEL_BASE_URL", "https://model.example/v1")
    monkeypatch.setenv("ZOMELI_MODEL_API_KEY", "fixture-key")
    monkeypatch.setenv("ZOMELI_MODEL_NAME", "fixture-model")
    monkeypatch.setenv("ZOMELI_MODEL_JSON_SCHEMA", "true")
    source_sentence = "产品是通勤水杯，杯盖可以完全拆下清洗，500毫升，售价59元，不防漏。"
    materials = [{"name": "产品资料", "text": source_sentence}]
    unsupported = ["不占地方", "去除卫生死角", "不漏水"]
    second_audit = ["把不防漏错误写成了防漏"] if still_unsupported else ["面向上班族。", "通勤水杯", source_sentence]
    decisions = iter(
        [
            {"action": "draft", "angle": "下班洗杯"},
            {"action": "draft", "title": "通勤杯无死角，59元不漏水", "body": "这款500ml水杯放进包里不占地方。杯盖可拆卸，也能去除卫生死角。"},
            {"action": "audit", "unsupported_claims": ["隐含承诺清洁效果"]},
            {"action": "draft", "title": "通勤水杯", "body": "杯盖可拆下清洗，没有清洁死角。"},
            {"action": "audit", "unsupported_claims": ["没有清洁死角"]},
            {"action": "select_facts", "title_fact": 0, "body_facts": [1, 1, 0]},
            {"action": "audit", "unsupported_claims": second_audit},
        ]
    )
    received = []

    def model_response(request):
        payload = json.loads(request.content)
        output = payload["response_format"]
        assert output["type"] == "json_schema"
        schema_name = output["json_schema"]["name"]
        required = output["json_schema"]["schema"]["required"]
        if schema_name == "zomeli_draftaudit":
            assert required == ["action", "unsupported_claims"]
        elif schema_name == "zomeli_draftfactselection":
            assert required == ["action", "title_fact", "body_facts"]
        else:
            assert required == (["action", "title", "body"] if received else ["action"])
        instructions = payload["messages"][0]["content"]
        received.append({"payload": json.loads(payload["messages"][1]["content"]), "instructions": instructions})
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(next(decisions))}}]})

    client = httpx.AsyncClient
    monkeypatch.setattr(
        "zomeli.providers.httpx.AsyncClient",
        lambda **options: client(**options, transport=httpx.MockTransport(model_response)),
    )
    run = Model()({
        "text": "写一篇小红书笔记",
        "materials": materials,
        "history": [
            {"role": "user", "content": "面向上班族。先给我三个内容方向。"},
            {"role": "user", "content": "按第二个方向写一篇小红书笔记，给我完整标题和正文。"},
            {"role": "assistant", "content": "可以放洗碗机"},
        ],
    })
    if still_unsupported:
        with pytest.raises(ProviderError, match="未保存且未扣积分"):
            asyncio.run(run)
    else:
        result = asyncio.run(run)
        assert isinstance(result, Decision)
        assert result.title == "通勤水杯"
        assert result.body == source_sentence + "\n面向上班族。"
        assert not any(claim in result.title + result.body for claim in unsupported)
    assert len(received) == 7
    assert list(received[0]["payload"])[-1] == "text"
    assert received[1]["payload"]["materials"] == materials
    assert received[1]["payload"]["facts_from_user"] == [
        "面向上班族。先给我三个内容方向。", "按第二个方向写一篇小红书笔记，给我完整标题和正文。", "写一篇小红书笔记",
    ]
    assert received[1]["payload"]["angle"] == "下班洗杯"
    assert "洗碗机" not in json.dumps(received[1]["payload"], ensure_ascii=False)
    assert "不漏水" in received[2]["payload"]["draft"]["title"]
    assert received[2]["payload"]["materials"] == materials
    assert "angle" not in received[2]["payload"]
    assert received[3]["payload"]["materials"] == materials
    assert received[3]["payload"]["angle"] == "下班洗杯"
    assert received[3]["payload"]["audit_findings"] == ["不占地方", "无死角", "隐含承诺清洁效果"]
    assert "不漏水" not in json.dumps(received[3]["payload"], ensure_ascii=False)
    assert received[2]["payload"]["draft"]["body_sentences"] == [
        "这款500ml水杯放进包里不占地方。", "杯盖可拆卸，也能去除卫生死角。",
    ]
    assert received[4]["payload"]["draft"]["body_sentences"] == ["杯盖可拆下清洗，没有清洁死角。"]
    assert received[5]["payload"]["body_candidates"] == ["面向上班族。", source_sentence]
    assert "写一篇小红书笔记" not in received[5]["payload"]["title_candidates"]
    assert received[6]["payload"]["draft"]["body_sentences"][0] == source_sentence


def test_audited_rewrite_preserves_the_selected_angle(monkeypatch):
    model = Model()
    model.url = model.key = model.name = "test"
    calls = []
    responses = iter([
        Decision(action="draft", angle="收纳"),
        DraftOutput(action="draft", title="下班怎么洗杯子？", body="杯盖可拆下清洗，不留死角。"),
        DraftAudit(action="audit", unsupported_claims=["不留死角"]),
        DraftOutput(action="draft", title="下班怎么洗杯子？", body="回到家，你会先洗杯子吗？这款水杯的杯盖可拆下清洗。"),
        DraftAudit(action="audit", unsupported_claims=[]),
    ])

    async def request(_instructions, payload, _images, *, output=Decision):
        calls.append(payload)
        response = next(responses)
        assert isinstance(response, output)
        return response

    monkeypatch.setattr(model, "request", request)
    draft = asyncio.run(model({
        "text": "按这个角度写一篇笔记",
        "facts_from_user": ["杯盖可拆下清洗。"],
        "selected_angle": {"angle": "下班后洗杯", "evidence": [{"quote": "下班后洗杯子"}]},
    }))
    assert len(calls) == 5
    assert calls[3]["angle"] == "下班后洗杯"
    assert calls[3]["reference_quotes"] == ["下班后洗杯子"]
    assert calls[3]["audit_findings"] == ["不留死角"]
    assert "回到家" in draft.body and "死角" not in draft.body


def test_recovery_rejects_reference_to_nonexistent_fact(monkeypatch):
    model = Model()

    async def request(_instructions, payload, _images, *, output):
        assert payload["body_candidates"] == ["杯盖可拆下清洗，不防漏。"]
        return output(action="select_facts", title_fact=0, body_facts=[1])

    monkeypatch.setattr(model, "request", request)
    with pytest.raises(ProviderError, match="未保存且未扣积分"):
        asyncio.run(model.recover_draft(
            {"facts_from_user": ["杯盖可拆下清洗，不防漏。"], "materials": []},
            {"text": "写一篇小红书笔记", "angle": "日常清洗"},
            [],
        ))


def test_audit_does_not_exempt_superseded_verbatim_facts(monkeypatch):
    model = Model()

    async def request(instructions, payload, _images, *, output):
        assert "最新更正优先" in instructions
        assert output is DraftAudit
        assert payload["facts_from_user"][-1] == "价格更正为 69 元。"
        return output(action="audit", unsupported_claims=[], superseded_claims=["定价 59 元"])

    monkeypatch.setattr(model, "request", request)
    result = asyncio.run(model.audit_draft(
        DraftOutput(action="draft", title="通勤水杯", body="定价 59 元。"),
        {"facts_from_user": ["产品是通勤水杯，定价 59 元。", "价格更正为 69 元。"], "materials": []},
        [],
    ))
    assert result == ["定价 59 元"]


@pytest.mark.parametrize("is_research", [False, True])
def test_angle_does_not_treat_reference_notes_as_product_specs(monkeypatch, is_research):
    model = Model()
    model.url = model.key = model.name = "fixture"
    requests = []

    async def request(_instructions, payload, _images, *, output=Decision):
        if output is Decision:
            return Decision(action="ideas")
        assert output is (ResearchSynthesis if is_research else IdeasOutput)
        requests.append(payload)
        ideas = ["包内收纳：通勤水杯正好适配侧袋或主仓，不占空间"]
        if len(requests) == 2:
            ideas = ["通勤收纳：介绍这款水杯的已知容量"]
        return output(action="reply" if is_research else "ideas", angles=ideas)

    monkeypatch.setattr(model, "request", request)
    result = asyncio.run(model({
        "text": "给我一些通勤水杯的方向",
        "facts_from_user": ["产品是通勤水杯，500 毫升。"],
        "materials": [],
        "research_result": {"sources": [{"id": "sample", "excerpt": "适配侧袋或主仓，不占空间"}]},
    }, research=is_research))
    assert requests[1]["audit_findings"] == ["不占空间", "适配侧袋或主仓"]
    assert (result.angles if is_research else result.ideas) == ["通勤收纳：介绍这款水杯的已知容量"]


@pytest.mark.parametrize("claim", ["适配侧袋或主仓", "避免藏污纳垢"])
def test_draft_match_does_not_use_a_research_quote_as_user_evidence(monkeypatch, claim):
    model = Model()

    async def request(_instructions, _payload, _images, *, output=Decision):
        assert output is DraftAudit
        return DraftAudit(action="audit", unsupported_claims=[])

    monkeypatch.setattr(model, "request", request)
    draft = DraftOutput(action="draft", title="一只通勤水杯", body=f"这款杯子可以{claim}。")
    evidence = {"facts_from_user": ["产品是通勤水杯，500 毫升。"], "materials": []}
    assert asyncio.run(model.audit_draft(draft, evidence, [])) == [claim]
    evidence["materials"] = [{"text": f"杯子可以{claim}。"}]
    assert asyncio.run(model.audit_draft(draft, evidence, [])) == []


def test_research_receives_previous_user_material_without_prior_agent_claims(monkeypatch):
    monkeypatch.setenv("ZOMELI_MODEL_BASE_URL", "https://model.example/v1")
    monkeypatch.setenv("ZOMELI_MODEL_API_KEY", "fixture-key")
    monkeypatch.setenv("ZOMELI_MODEL_NAME", "fixture-model")
    research = {"query": "通勤水杯", "sources": [{"id": "sample", "title": "下班洗杯"}]}

    def model_response(request):
        messages = json.loads(request.content)["messages"]
        context = json.loads(messages[1]["content"])
        assert context["facts_from_user"] == ["杯盖可拆下清洗"]
        assert "可以进洗碗机" not in messages[1]["content"]
        assert context["research_result"] == research
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": '{"action":"reply","angles":["下班洗杯场景"]}'}}]},
        )

    client = httpx.AsyncClient
    monkeypatch.setattr(
        "zomeli.providers.httpx.AsyncClient",
        lambda **options: client(**options, transport=httpx.MockTransport(model_response)),
    )
    result = asyncio.run(
        Model()(
            {
                "text": "查一下同类产品怎么写",
                "materials": [],
                "history": [
                    {"role": "user", "content": "杯盖可拆下清洗"},
                    {"role": "assistant", "content": "可以进洗碗机"},
                ],
                "research_result": research,
            },
            research=True,
        )
    )
    assert result.angles == ["下班洗杯场景"]


def test_product_clarification_asks_one_question(monkeypatch):
    monkeypatch.setenv("ZOMELI_MODEL_BASE_URL", "https://model.example/v1")
    monkeypatch.setenv("ZOMELI_MODEL_API_KEY", "fixture-key")
    monkeypatch.setenv("ZOMELI_MODEL_NAME", "fixture-model")

    async def request(_self, _instructions, _payload, _images):
        return Decision(action="clarify_product", message="多个问题")

    monkeypatch.setattr(Model, "request", request)
    result = asyncio.run(Model()({"text": "我下周要推新品，帮我做点小红书内容"}))
    assert (result.action, result.message) == ("reply", "这次要推的是什么新品？")


def test_ideas_are_rendered_in_order_using_only_original_materials(monkeypatch):
    model = Model()
    model.url = model.key = model.name = "test"
    requests = []

    async def request(_instructions, payload, _images, *, output=Decision):
        requests.append(payload)
        if output is Decision:
            return Decision(action="ideas", message="耐用性测评")
        return output(action="ideas", angles=["通勤：介绍容量", "清洗：介绍可拆卸杯盖", "新品：公布定价"])

    monkeypatch.setattr(model, "request", request)
    result = asyncio.run(model({
        "text": "先给我三个方向",
        "facts_from_user": ["500ml，杯盖可拆卸，59元"],
        "history": [{"role": "assistant", "content": "可以做耐用性测评"}],
    }))
    assert result.action == "reply"
    assert result.message.splitlines() == ["1. 通勤：介绍容量", "2. 清洗：介绍可拆卸杯盖", "3. 新品：公布定价"]
    assert requests[1]["facts_from_user"] == ["500ml，杯盖可拆卸，59元", "先给我三个方向"]
    assert "history" not in requests[1] and "耐用性" not in str(requests[1])
