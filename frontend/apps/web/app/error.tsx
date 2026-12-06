"use client";

import { useI18n } from "@/components/locale";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useI18n();
  return (
    <main className="auth-screen">
      <section className="auth-form">
        <h1>{t("error.pageTitle")}</h1>
        <Alert className="error">{error.message || t("common.unknownError")}</Alert>
        <Button type="button" variant="primary" onClick={reset}>{t("common.reload")}</Button>
      </section>
    </main>
  );
}
