"use client";

export default function AdminGlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="zh-CN">
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", display: "grid", placeItems: "center", minHeight: "100dvh", padding: 24 }}>
        <section style={{ maxWidth: 420, width: "100%" }}>
          <h1>后台页面发生异常</h1>
          <p style={{ color: "#cf1322" }}>{error.message || "发生未知错误，请刷新重试。"}</p>
          <button type="button" onClick={reset} style={{ padding: "8px 16px", cursor: "pointer" }}>重新加载</button>
        </section>
      </body>
    </html>
  );
}
