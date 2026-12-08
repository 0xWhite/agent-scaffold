import json

import httpx
from alembic import command
from fastapi.testclient import TestClient
from sqlalchemy import select

from tests.test_workflow import login, run, submit
from zomeli.agent_tools import ToolCallItem, ToolTurnResult
from zomeli.auth import create_admin, create_user
from zomeli.db import ExecutionTrace
from zomeli.main import create_app
from zomeli.modules.rag import EmbeddingClient, chunk_text
from zomeli.providers import Decision, Model
from zomeli.schema import migration_config


def _upgrade(monkeypatch, url: str) -> None:
    monkeypatch.setenv("ZOMELI_DATABASE_URL", url)
    command.upgrade(migration_config(), "head")


def test_chunk_text_splits_long_document():
    text = "\n\n".join([f"第 {i} 段：这是一段用于测试知识库切分的详细品牌产品说明文档。" * 6 for i in range(8)])
    chunks = chunk_text(text, chunk_size=300, overlap=50)
    assert len(chunks) >= 4
    assert all(len(c) <= 350 for c in chunks)


def test_rag_upload_search_isolation_and_worker_tool(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'rag.sqlite3'}"
    _upgrade(monkeypatch, url)

    # Mock embedding server that returns deterministic 2D vectors
    def embed_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        inputs = body["input"]
        data = []
        for idx, text in enumerate(inputs):
            vec = [1.0, 0.0] if ("保修" in text or "售后" in text) else [0.0, 1.0]
            data.append({"index": idx, "embedding": vec})
        return httpx.Response(200, json={"data": data})

    transport = httpx.MockTransport(embed_handler)

    model = Model()
    model.url = "https://example.test/v1"
    model.key = "test-key"
    model.name = "gpt-test"

    calls = []

    async def fake_chat_with_tools(messages, tools, *, step_name="chat_tools"):
        names = [t["function"]["name"] for t in tools]
        assert "search_knowledge" in names
        calls.append(list(messages))
        if len(calls) == 1:
            return ToolTurnResult(
                content="",
                tool_calls=[
                    ToolCallItem(
                        id="call_rag_1",
                        name="search_knowledge",
                        arguments=json.dumps({"query": "保修政策多久", "top_k": 3}),
                    )
                ],
            )
        tool_msgs = [m for m in messages if m.get("role") == "tool"]
        assert len(tool_msgs) == 1
        assert "365 天免费换新" in tool_msgs[0]["content"]
        return ToolTurnResult(content=Decision(action="reply", message="根据品牌手册，产品支持 365 天免费换新。").model_dump_json())

    monkeypatch.setattr(model, "chat_with_tools", fake_chat_with_tools)

    app = create_app(url, model=model, background=False)
    app.state.modules.get("rag")._embedder_factory = lambda: EmbeddingClient(
        base_url="https://embed.example.test/v1",
        api_key="embed-key",
        model="text-embedding-3-small",
        transport=transport,
    )

    with app.state.sessions.begin() as db:
        create_user(db, "alice@example.com", "a-secure-password", 10)
        create_user(db, "bob@example.com", "a-secure-password", 10)

    with TestClient(app) as alice, TestClient(app) as bob:
        login(alice, "alice")
        login(bob, "bob")

        # Alice creates a text knowledge doc and uploads a markdown file
        doc1 = alice.post(
            "/api/rag/documents/text",
            json={
                "title": "品牌售后手册",
                "content": "本品牌通勤水杯支持 365 天免费换新保修政策，杯盖密封圈终身免费补发。",
            },
        )
        assert doc1.status_code == 201, doc1.text
        assert doc1.json()["embedding_model"] == "text-embedding-3-small"
        assert doc1.json()["chunk_count"] >= 1

        doc2 = alice.post(
            "/api/rag/documents",
            files={"file": ("specs.md", "# 材质参数\n316L 医用级不锈钢内胆，重量仅 210 克。".encode(), "text/markdown")},
        )
        assert doc2.status_code == 201, doc2.text

        # Direct search returns Alice's relevant chunk
        search_res = alice.post("/api/rag/search", json={"query": "保修政策", "top_k": 3})
        assert search_res.status_code == 200
        hits = search_res.json()["results"]
        assert len(hits) >= 1
        assert "365 天免费换新" in hits[0]["content"]

        # Bob cannot see or search Alice's knowledge documents
        assert bob.get("/api/rag/documents").json() == []
        assert bob.post("/api/rag/search", json={"query": "保修政策"}).json()["results"] == []

        # Worker invokes search_knowledge tool for Alice
        cid = alice.post("/api/conversations").json()["id"]
        exec_row = submit(alice, cid, 1, "我们的水杯保修政策是多久？")
        run(app, exec_row["id"])
        conv = alice.get(f"/api/conversations/{cid}").json()
        assert "365 天免费换新" in conv["messages"][-1]["content"]

        # ExecutionTrace recorded the RAG search
        with app.state.sessions() as db:
            traces = db.scalars(
                select(ExecutionTrace).where(
                    ExecutionTrace.execution_id == exec_row["id"],
                    ExecutionTrace.modality == "rag",
                )
            ).all()
            assert len(traces) == 1
            assert traces[0].step == "tool:search_knowledge"

        # Delete document removes it cleanly
        assert alice.delete(f"/api/rag/documents/{doc1.json()['id']}").status_code == 204
        assert len(alice.get("/api/rag/documents").json()) == 1


def test_rag_disabled_module_hides_routes(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'rag_off.sqlite3'}"
    _upgrade(monkeypatch, url)
    app = create_app(url, background=False, disabled_modules=["rag"])
    with TestClient(app) as client:
        caps = client.get("/api/capabilities").json()
        assert "rag" not in caps["modules"]
        assert client.get("/api/rag/documents").status_code == 404
        assert client.get("/api/admin/rag/documents").status_code == 404


def test_admin_global_and_restricted_knowledge_grants(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'rag_admin.sqlite3'}"
    _upgrade(monkeypatch, url)
    app = create_app(url, background=False)

    with app.state.sessions.begin() as db:
        create_admin(db, "admin@example.com", "a-secure-password")
        alice_row = create_user(db, "alice@example.com", "a-secure-password", 10)
        bob_row = create_user(db, "bob@example.com", "a-secure-password", 10)
        alice_id, bob_id = alice_row.id, bob_row.id

    with TestClient(app) as admin, TestClient(app) as alice, TestClient(app) as bob:
        login(admin, "admin", scope="admin")
        login(alice, "alice", scope="user")
        login(bob, "bob", scope="user")

        # Normal user cannot call admin RAG endpoints
        assert alice.get("/api/admin/rag/documents").status_code == 401

        # 1. Admin creates a global (public) doc
        gdoc = admin.post(
            "/api/admin/rag/documents/text",
            json={
                "title": "全员通用品牌规范",
                "content": "所有对外内容严禁使用极限词，品牌主色调为暖陶土色。",
                "scope": "global",
            },
        )
        assert gdoc.status_code == 201, gdoc.text
        gdoc_id = gdoc.json()["id"]

        # Both Alice and Bob can search the global doc, cannot delete it, and it stays hidden from their personal doc list
        for client in (alice, bob):
            docs = client.get("/api/rag/documents").json()
            assert all(d["id"] != gdoc_id for d in docs)
            hits = client.post("/api/rag/search", json={"query": "暖陶土色"}).json()["results"]
            assert len(hits) == 1 and hits[0]["scope"] == "global"
            assert client.delete(f"/api/rag/documents/{gdoc_id}").status_code == 404

        # 2. Admin creates a restricted doc granted ONLY to Alice
        rdoc = admin.post(
            "/api/admin/rag/documents/text",
            json={
                "title": "VIP 渠道专属报价表",
                "content": "VIP 渠道专属折扣价为 78 折，仅限内部大客户顾问使用。",
                "scope": "restricted",
                "user_ids": [alice_id],
            },
        )
        assert rdoc.status_code == 201, rdoc.text
        rdoc_id = rdoc.json()["id"]
        assert [u["id"] for u in rdoc.json()["granted_users"]] == [alice_id]

        # Alice can see & search it; Bob CANNOT
        assert len(alice.post("/api/rag/search", json={"query": "VIP 渠道折扣"}).json()["results"]) == 1
        assert bob.post("/api/rag/search", json={"query": "VIP 渠道折扣"}).json()["results"] == []
        assert all(d["id"] != rdoc_id for d in bob.get("/api/rag/documents").json())

        # 3. Admin grants Bob access via PATCH -> now Bob can see & search it
        patched = admin.patch(
            f"/api/admin/rag/documents/{rdoc_id}",
            json={"scope": "restricted", "user_ids": [alice_id, bob_id]},
        )
        assert patched.status_code == 200, patched.text
        assert len(patched.json()["granted_users"]) == 2
        assert len(bob.post("/api/rag/search", json={"query": "VIP 渠道折扣"}).json()["results"]) == 1

        # 4. Admin deletes the restricted doc -> gone for everyone
        assert admin.delete(f"/api/admin/rag/documents/{rdoc_id}").status_code == 204
        assert alice.post("/api/rag/search", json={"query": "VIP 渠道折扣"}).json()["results"] == []


def test_admin_ai_embedding_model_slot(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'rag_embed_slot.sqlite3'}"
    _upgrade(monkeypatch, url)
    app = create_app(url, background=False)

    with app.state.sessions.begin() as db:
        create_admin(db, "admin@example.com", "a-secure-password")

    with TestClient(app) as admin:
        login(admin, "admin", scope="admin")

        # Builtin embedding provider exists and supports adding custom embedding providers
        providers = admin.get("/api/admin/ai/providers").json()
        assert any(p["key"] == "embedding" and p["modality"] == "embedding" for p in providers)

        created = admin.post(
            "/api/admin/ai/providers",
            json={
                "modality": "embedding",
                "name": "SiliconFlow 向量",
                "base_url": "https://embed.example.test/v1",
                "api_key": "sk-embed-test",
            },
        )
        assert created.status_code == 201, created.text
        embed_provider_key = created.json()["key"]

        # Add an embedding model to the project catalog under the embedding provider
        added = admin.post(
            "/api/admin/ai/catalog/manual",
            json={"provider_key": embed_provider_key, "model_id": "BAAI/bge-m3", "enabled": True},
        )
        assert added.status_code == 201, added.text

        slots = admin.get("/api/admin/ai/models").json()
        embed_slot = next((s for s in slots if s["key"] == "embedding"), None)
        assert embed_slot is not None
        assert embed_slot["provider_key"] == "embedding"
        assert "BAAI/bge-m3" in embed_slot["project_models"]

        # Save embedding model override via admin AI models API
        saved = admin.put(
            "/api/admin/ai/models/embedding",
            json={"model": "BAAI/bge-m3", "provider_key": embed_provider_key, "revision": embed_slot["revision"]},
        )
        assert saved.status_code == 200, saved.text

        # Capabilities immediately reflects the admin-configured embedding model
        caps = admin.get("/api/capabilities").json()
        assert caps["details"]["rag"]["embedding_ready"] is True
        assert caps["details"]["rag"]["embedding_model"] == "BAAI/bge-m3"

        # Removing the model from the project automatically clears the embedding slot
        removed = admin.post(
            "/api/admin/ai/catalog/project",
            json={"ids": [added.json()["id"]], "enabled": False},
        )
        assert removed.status_code == 200, removed.text
        assert "embedding" in removed.json()["cleared_slots"]
        slots_after = admin.get("/api/admin/ai/models").json()
        embed_after = next(s for s in slots_after if s["key"] == "embedding")
        assert embed_after["override"] is None
        assert embed_after["effective"] is None


def test_admin_rag_reindex_single_and_all(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'rag_reindex.sqlite3'}"
    _upgrade(monkeypatch, url)
    app = create_app(url, background=False)

    with app.state.sessions.begin() as db:
        create_admin(db, "admin@example.com", "a-secure-password")

    with TestClient(app) as admin:
        login(admin, "admin", scope="admin")

        # Create two documents while no embedding model is configured (lexical only)
        d1 = admin.post(
            "/api/admin/rag/documents/text",
            json={"title": "文档一", "content": "第一份需要补建向量的文档。", "scope": "global"},
        ).json()
        d2 = admin.post(
            "/api/admin/rag/documents/text",
            json={"title": "文档二", "content": "第二份需要补建向量的文档。", "scope": "global"},
        ).json()
        assert d1["embedding_model"] is None
        assert d2["embedding_model"] is None

        # Without embedding model configured, reindex returns 400
        assert admin.post(f"/api/admin/rag/documents/{d1['id']}/reindex").status_code == 400

        # Inject mock embedder and reindex single doc, then reindex-all for the remaining doc
        def embed_handler(request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content.decode("utf-8"))
            return httpx.Response(200, json={"data": [{"index": i, "embedding": [0.5, 0.5]} for i in range(len(body["input"]))]})

        app.state.modules.get("rag")._embedder_factory = lambda: EmbeddingClient(
            base_url="https://embed.example.test/v1",
            api_key="embed-key",
            model="doubao-embedding-text-240715",
            transport=httpx.MockTransport(embed_handler),
        )

        r1 = admin.post(f"/api/admin/rag/documents/{d1['id']}/reindex")
        assert r1.status_code == 200, r1.text
        assert r1.json()["embedding_model"] == "doubao-embedding-text-240715"

        r_all = admin.post("/api/admin/rag/reindex-all")
        assert r_all.status_code == 200, r_all.text
        assert r_all.json() == {"model": "doubao-embedding-text-240715", "total": 1, "succeeded": 1, "failed": 0}


def test_rag_view_detail_and_edit_content_reindexes(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'rag_edit.sqlite3'}"
    _upgrade(monkeypatch, url)
    app = create_app(url, background=False)

    with app.state.sessions.begin() as db:
        create_admin(db, "admin@example.com", "a-secure-password")
        create_user(db, "alice@example.com", "a-secure-password", 10)

    with TestClient(app) as admin, TestClient(app) as alice:
        login(admin, "admin", scope="admin")
        login(alice, "alice", scope="user")

        # User creates, inspects, and edits a personal text doc
        udoc = alice.post(
            "/api/rag/documents/text",
            json={"title": "旧价格表", "content": "水杯原价 59 元。"},
        ).json()
        detail = alice.get(f"/api/rag/documents/{udoc['id']}").json()
        assert detail["editable"] is True
        assert "59 元" in detail["content"]
        assert len(detail["chunks"]) == 1

        patched = alice.patch(
            f"/api/rag/documents/{udoc['id']}",
            json={"title": "2026 新价格表", "content": "水杯现价 79 元，赠送防漏杯盖。"},
        )
        assert patched.status_code == 200, patched.text
        assert patched.json()["title"] == "2026 新价格表"
        assert len(alice.post("/api/rag/search", json={"query": "防漏杯盖"}).json()["results"]) == 1
        assert alice.post("/api/rag/search", json={"query": "原价 59"}).json()["results"] == []

        # Admin inspects and edits a global doc
        gdoc = admin.post(
            "/api/admin/rag/documents/text",
            json={"title": "全局规范", "content": "旧版禁用词清单。", "scope": "global"},
        ).json()
        gdetail = admin.get(f"/api/admin/rag/documents/{gdoc['id']}").json()
        assert gdetail["editable"] is True
        assert "旧版禁用词" in gdetail["content"]

        gpatched = admin.patch(
            f"/api/admin/rag/documents/{gdoc['id']}",
            json={"content": "新版规范：严禁夸大功效宣传。"},
        )
        assert gpatched.status_code == 200, gpatched.text
        assert len(alice.post("/api/rag/search", json={"query": "夸大功效宣传"}).json()["results"]) == 1


def test_ark_multimodal_embedding_vision_adapter():
    import asyncio

    seen_paths = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_paths.append(request.url.path)
        body = json.loads(request.content.decode("utf-8"))
        assert body["model"] == "doubao-embedding-vision-251215"
        assert isinstance(body["input"], list) and body["input"][0]["type"] == "text"
        return httpx.Response(200, json={"data": {"embedding": [0.25, 0.75]}})

    client = EmbeddingClient(
        base_url="https://ark.cn-beijing.volces.com/api/v3",
        api_key="ark-key",
        model="doubao-embedding-vision-251215",
        transport=httpx.MockTransport(handler),
    )
    vecs = asyncio.run(client.embed(["测试文本一", "测试文本二"]))
    assert vecs == [[0.25, 0.75], [0.25, 0.75]]
    assert seen_paths == ["/api/v3/embeddings/multimodal", "/api/v3/embeddings/multimodal"]


def test_rag_categories_crud_cascade_and_localization(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'rag_cats.sqlite3'}"
    _upgrade(monkeypatch, url)
    app = create_app(url, background=False)

    with app.state.sessions.begin() as db:
        create_admin(db, "admin@example.com", "a-secure-password")
        create_user(db, "alice@example.com", "a-secure-password", 10)

    with TestClient(app) as admin, TestClient(app) as alice:
        login(admin, "admin", scope="admin")
        login(alice, "alice", scope="user")

        # Seeded categories localize by Accept-Language
        cats_en = alice.get("/api/rag-categories", headers={"Accept-Language": "en"}).json()
        assert len(cats_en) >= 5
        assert any(c["name"] == "品牌规范" and c["label"] == "Brand Guide" for c in cats_en)

        # Admin creates custom RAG category
        created = admin.post(
            "/api/admin/rag-categories",
            json={"name": "竞品拆解", "name_en": "Competitor Notes", "sort_order": 5},
        )
        assert created.status_code == 201, created.text
        cat_id = created.json()["id"]

        # Alice creates a personal doc under this category
        doc = alice.post(
            "/api/rag/documents/text",
            json={"title": "竞品 Q1 复盘", "content": "竞品主打极简视觉和早 C 晚 A 卖点。", "category": "竞品拆解"},
        )
        assert doc.status_code == 201, doc.text
        doc_id = doc.json()["id"]

        # User list localizes category in English
        docs_en = alice.get("/api/rag/documents", headers={"Accept-Language": "en"}).json()
        assert docs_en[0]["category"] == "Competitor Notes"

        # In-use category cannot be deleted
        assert admin.delete(f"/api/admin/rag-categories/{cat_id}").status_code == 409

        # Admin renames category -> cascades to RagDocument
        renamed = admin.patch(
            f"/api/admin/rag-categories/{cat_id}",
            json={"name": "竞品调研", "name_en": "Competitor Research"},
        )
        assert renamed.status_code == 200, renamed.text
        docs_en_after = alice.get("/api/rag/documents", headers={"Accept-Language": "en"}).json()
        assert docs_en_after[0]["category"] == "Competitor Research"
        admin_filtered = admin.get("/api/admin/rag/documents?category=竞品调研").json()
        assert len(admin_filtered) == 1 and admin_filtered[0]["id"] == doc_id

        # Delete document -> category can now be deleted
        assert alice.delete(f"/api/rag/documents/{doc_id}").status_code == 204
        assert admin.delete(f"/api/admin/rag-categories/{cat_id}").status_code == 204
