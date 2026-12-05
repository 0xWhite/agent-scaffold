import assert from "node:assert/strict";
import test from "node:test";
import { ARTIFACT_LABELS, formatDateTime, getErrorMessage, onUnauthorized, api } from "./index.ts";

test("ARTIFACT_LABELS covers all artifact kinds", () => {
  assert.equal(ARTIFACT_LABELS.draft, "稿件");
  assert.equal(ARTIFACT_LABELS.research, "调研");
  assert.equal(ARTIFACT_LABELS.cover, "封面");
  assert.equal(ARTIFACT_LABELS.image, "图片");
  assert.equal(ARTIFACT_LABELS.video, "视频");
});

test("getErrorMessage extracts Error.message and falls back safely", () => {
  assert.equal(getErrorMessage(new Error("网络异常")), "网络异常");
  assert.equal(getErrorMessage("raw", "默认错误"), "默认错误");
});

test("formatDateTime handles valid and invalid timestamps", () => {
  assert.match(formatDateTime("2026-12-01T04:00:00Z"), /2026/);
  assert.equal(formatDateTime("not-a-date"), "not-a-date");
});

test("onUnauthorized fires on 401 for non-auth endpoints", async () => {
  const originalFetch = globalThis.fetch;
  let notified = 0;
  const unsubscribe = onUnauthorized(() => { notified += 1; });
  globalThis.fetch = async () => new Response(JSON.stringify({ detail: "请先登录" }), {
    status: 401,
    headers: { "content-type": "application/json" },
  });
  try {
    await assert.rejects(() => api("/points", { timeoutMs: 0 }), { status: 401 });
    assert.equal(notified, 1);
    await assert.rejects(() => api("/auth/user/login", { timeoutMs: 0 }), { status: 401 });
    assert.equal(notified, 1);
  } finally {
    unsubscribe();
    globalThis.fetch = originalFetch;
  }
});
