"use client";

import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="auth-screen">
      <section className="auth-form">
        <h1>页面出现异常</h1>
        <Alert className="error">{error.message || "发生未知错误，请重试。"}</Alert>
        <Button type="button" variant="primary" onClick={reset}>重新加载</Button>
      </section>
    </main>
  );
}
