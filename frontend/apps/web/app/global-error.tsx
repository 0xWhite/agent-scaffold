"use client";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const isEn = typeof document !== "undefined" && document.documentElement.lang.toLowerCase().startsWith("en");
  return (
    <html lang={isEn ? "en" : "zh-CN"}>
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", display: "grid", placeItems: "center", minHeight: "100dvh", padding: 24 }}>
        <section style={{ maxWidth: 420, width: "100%" }}>
          <h1>{isEn ? "Application Error" : "应用发生异常"}</h1>
          <p style={{ color: "#b91c1c" }}>
            {error.message || (isEn ? "An unexpected error occurred. Please refresh and try again." : "发生未知错误，请刷新重试。")}
          </p>
          <button type="button" onClick={reset} style={{ padding: "8px 16px", cursor: "pointer" }}>
            {isEn ? "Reload" : "重新加载"}
          </button>
        </section>
      </body>
    </html>
  );
}
