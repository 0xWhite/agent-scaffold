from tests.test_workflow import login, run, submit, workflow  # noqa: F401


def test_history_starts_with_first_turn_and_deletion_preserves_assets(workflow):
    app, client = workflow
    base = '/api/conversations'
    client.post(base).raise_for_status()  # legacy empty chat
    cid = client.post(base).json()['id']
    chat = f'{base}/{cid}'
    file = client.post(f'{chat}/attachments', files={'file': ('ideas.txt', b'ideas')}).json()
    assert client.get(base).json() == []
    key = submit(client, cid, 'cover', '写封面')['id']
    assert [row['id'] for row in client.get(base).json()] == [cid]
    assert client.delete(chat).status_code == 409
    run(app, key)
    points = client.get('/api/points').json()
    image = client.get('/api/library/history?kind=image').json()['items'][0]
    client.cookies.clear()
    login(client, 'second')
    assert client.delete(chat).status_code == 404
    client.cookies.clear()
    login(client, 'first')
    assert client.delete(chat).status_code == 204
    assert client.get(base).json() == []
    assert client.get(chat).status_code == 404
    assert client.post(f'{chat}/executions', json={'request_id': 'after-delete', 'text': '继续'}).status_code == 404
    assert client.get(f'/api/assets/{file["id"]}').status_code == 404
    detail = client.get(f'/api/library/history/image/{image["id"]}').json()
    assert detail['conversation'] is None
    assert client.get(detail['preview_url']).status_code == 200
    assert client.get('/api/points').json() == points


def test_pin_and_rename_preserve_chat_order_and_ownership(workflow):
    _, client = workflow
    base = '/api/conversations'
    a, b = [client.post(base).json()['id'] for _ in range(2)]
    for cid in (a, b):
        submit(client, cid, cid, '你是什么模型？')
    path = f'{base}/{a}'
    def order():
        return [row['id'] for row in client.get(base).json()]
    assert order() == [b, a]
    assert client.patch(path, json={'pinned': True}).json()['pinned'] is True
    assert order() == [a, b]
    assert client.patch(path, json={'title': '  新对话  '}).json()['title'] == '新对话'
    submit(client, a, 'next', '你是什么模型？')
    assert client.get(path).json()['title'] == '新对话'
    for title in ('   ', 'a' * 121):
        assert client.patch(path, json={'title': title}).status_code == 422
    submit(client, b, 'later', '你是什么模型？')
    assert order() == [a, b]
    assert client.patch(path, json={'pinned': False}).json()['pinned'] is False
    assert order() == [b, a]
    login(client, 'second')
    assert client.patch(path, json={'title': '其他用户'}).status_code == 404
    login(client, 'first')
    assert client.delete(path).status_code == 204
    assert client.patch(path, json={'pinned': True}).status_code == 404
