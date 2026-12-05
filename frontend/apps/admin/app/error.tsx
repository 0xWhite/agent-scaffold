"use client";

import { Alert, Button } from "antd";

export default function AdminError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", background: "#f5f6f8", padding: 24 }}>
      <section style={{ width: "min(440px, 100%)", background: "#fff", padding: 32, border: "1px solid #edf0f2", borderRadius: 8 }}>
        <Alert
          type="error"
          showIcon
          title="页面出现异常"
          description={error.message || "发生未知错误，请重试。"}
          style={{ marginBottom: 16 }}
        />
        <Button type="primary" onClick={reset}>重新加载</Button>
      </section>
    </main>
  );
}
