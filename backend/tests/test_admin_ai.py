import json

import httpx
import pytest

from tests.test_workflow import login, run, submit, workflow  # noqa: F401
from zomeli.providers import Model


@pytest.mark.usefixtures("workflow")
def test_ai_admin_access_publish_and_live_worker(workflow, monkeypatch):  # noqa: F811
    app, client = workflow
    api = "/api/admin/ai"
    for path in ("models", "probes", "prompts"):
        assert client.get(f"{api}/{path}").status_code == 401
    assert client.put(f"{api}/models/chat", json={"model": "x", "revision": 0}).status_code == 401
    assert client.post(f"{api}/probes", json={"model": "x"}).status_code == 401
    login(client, "admin", "admin")
    model = Model()
    model.key, model.url, model.name = "fixture-secret", "https://fixture.test/v1", "baseline"
    app.state.worker.model = model
    def settings(kind, key):
        res = client.get(f"{api}/{kind}")
        assert res.status_code == 200 and model.key not in res.text
        return next(r for r in res.json() if r["key"] == key)
    assert client.put(f"{api}/models/chat", json={"model": "custom", "revision": 0}).status_code == 200
    assert settings("models", "research")["effective"] == "custom"
    assert client.get("/api/about").json()["text_model"] == "custom"
    assert client.put(f"{api}/models/chat", json={"model": "another", "revision": 0}).status_code == 409
    prompt = settings("prompts", "chat")
    def change(action, revision, text=None):
        return client.put(f"{api}/prompts/chat", json={"action": action, "revision": revision, "text": text})
    assert change("save", 0, "New JSON rules").status_code == 200
    assert settings("prompts", "chat")["active"] == prompt["baseline"]
    assert change("apply", 1).status_code == 200
    seen = []
    def upstream(req):
        payload = json.loads(req.content)
        seen.append(payload)
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"action":"reply","message":"done"}'}}]})
    client_type = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: client_type(**kw, transport=httpx.MockTransport(upstream)))
    cid = client.post("/api/conversations").json()["id"]
    run(app, submit(client, cid, "live", "普通对话")["id"])
    assert seen[-1]["model"] == "custom" and seen[-1]["messages"][0]["content"].startswith("New JSON rules")
    assert change("reset", 2).status_code == 200
    assert settings("prompts", "chat")["active"] == prompt["baseline"]
    points = client.get("/api/points").json()
    assert client.post(f"{api}/probes", json={"model": "candidate"}).json() == {"ok": True}
    assert seen[-1]["model"] == "candidate" and "普通对话" not in str(seen[-1])
    assert client.get(f"{api}/probes").json()[0]["error"] is None
    assert client.get("/api/points").json() == points
    assert settings("models", "chat")["effective"] == "custom"
