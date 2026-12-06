"use client";

import { BRAND_NAME } from "@zomeli/i18n";
import { ArrowLeft, Sparkles, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { FormEvent } from "react";
import brandMark from "../../../assets/brand/zomeli-mark.svg";
import { cn } from "@/lib/utils";
import { LanguageSwitcher, useI18n } from "./locale";
import { ThemeToggle } from "./theme";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Alert } from "./ui/feedback";
import { Field, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";

export function Brand({ className }: { className?: string }) {
  return (
    <div className={cn("brand flex items-center gap-2.5 text-[22px] font-bold tracking-[-0.045em]", className)}>
      <Image src={brandMark} alt="" width={32} height={32} />
      <span>{BRAND_NAME}</span>
    </div>
  );
}

export function AuthLoadingScreen() {
  const { t } = useI18n();
  return (
    <main className="grid min-h-dvh place-items-center bg-canvas p-4">
      <section className="grid w-full max-w-[400px] gap-3.5 rounded-2xl border border-line bg-surface p-7 shadow-[0_18px_62px_var(--shadow)]" aria-busy="true">
        <Brand />
        <p className="text-[13px] text-muted">{t("auth.loadingWorkspace")}</p>
      </section>
    </main>
  );
}

type AuthFormProps = {
  authError: string;
  loginReady: boolean;
  signingIn: boolean;
  onLogin: (event: FormEvent<HTMLFormElement>) => void;
  autoFocusEmail?: boolean;
};

function AuthFormFields({
  authError,
  loginReady,
  signingIn,
  onLogin,
  autoFocusEmail = false,
}: AuthFormProps) {
  const { t } = useI18n();
  return (
    <form method="post" onSubmit={onLogin} className="grid gap-3.5">
      <Field>
        <FieldLabel htmlFor="chat-email" className="text-[13px] text-text">{t("auth.email")}</FieldLabel>
        <Input
          id="chat-email"
          required
          name="email"
          type="email"
          autoComplete="username"
          placeholder={t("auth.emailPlaceholder")}
          data-dialog-initial-focus={autoFocusEmail ? "" : undefined}
          className="bg-canvas px-3 py-2.5 text-ink"
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="chat-password" className="text-[13px] text-text">{t("auth.password")}</FieldLabel>
        <Input
          id="chat-password"
          required
          name="password"
          type="password"
          autoComplete="current-password"
          placeholder={t("auth.passwordPlaceholder")}
          className="bg-canvas px-3 py-2.5 text-ink"
        />
      </Field>
      {authError && <Alert className="error">{authError}</Alert>}
      <Button type="submit" variant="primary" className="min-h-[42px] w-full" disabled={!loginReady || signingIn}>
        {signingIn ? t("auth.signingIn") : t("auth.signIn")}
      </Button>
      <noscript><Alert>{t("auth.jsRequired")}</Alert></noscript>
      <small className="text-xs leading-relaxed text-muted">{t("auth.noSelfSignup")}</small>
    </form>
  );
}

export function AuthDialog({
  open,
  onOpenChange,
  pendingPrompt,
  authError,
  loginReady,
  signingIn,
  onLogin,
}: AuthFormProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pendingPrompt?: string;
}) {
  const { t } = useI18n();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="auth-dialog grid w-[min(420px,calc(100%-32px))] gap-4 rounded-2xl border border-line bg-surface p-[clamp(22px,5vw,30px)] shadow-[0_24px_72px_var(--shadow)]">
        <div className="flex items-center justify-between gap-3">
          <Brand />
          <DialogClose asChild>
            <Button type="button" variant="ghost" className="h-9 w-9 p-0" aria-label={t("auth.closeDialog")} tooltip={t("common.close")}>
              <X size={18} aria-hidden="true" />
            </Button>
          </DialogClose>
        </div>
        <div className="grid gap-1">
          <DialogTitle className="text-[22px] font-bold tracking-[-0.03em] text-ink">
            {t("auth.dialogTitle")}
          </DialogTitle>
          <DialogDescription className="text-[13px] text-muted">
            {t("auth.dialogDesc")}
          </DialogDescription>
        </div>
        {pendingPrompt && (
          <div className="flex items-start gap-2 rounded-xl border border-line-soft bg-canvas px-3 py-2.5 text-xs text-text">
            <Sparkles size={14} className="mt-0.5 shrink-0 text-[#5BCABC]" aria-hidden="true" />
            <div className="min-w-0">
              <span className="block font-medium text-ink">{t("auth.pendingPromptHint")}</span>
              <span className="mt-0.5 block truncate text-muted">“{pendingPrompt}”</span>
            </div>
          </div>
        )}
        <AuthFormFields
          authError={authError}
          loginReady={loginReady}
          signingIn={signingIn}
          onLogin={onLogin}
          autoFocusEmail
        />
      </DialogContent>
    </Dialog>
  );
}

export function AuthScreen({
  authError,
  loginReady,
  signingIn,
  onLogin,
}: AuthFormProps) {
  const { t, localeHref } = useI18n();
  return (
    <main className="relative grid min-h-dvh place-items-center bg-canvas p-4">
      <div className="absolute left-4 top-4">
        <Button asChild variant="ghost" className="text-muted hover:text-ink">
          <Link href={localeHref("/")}>
            <ArrowLeft size={16} aria-hidden="true" />
            {t("auth.backHome")}
          </Link>
        </Button>
      </div>
      <div className="absolute right-4 top-4 flex items-center gap-1">
        <LanguageSwitcher compact />
        <ThemeToggle />
      </div>
      <section className="auth-form grid w-full max-w-[400px] gap-4 rounded-2xl border border-line bg-surface p-[clamp(20px,5vw,30px)] shadow-[0_18px_62px_var(--shadow)]">
        <Brand />
        <div className="grid gap-1">
          <h1 className="text-2xl font-bold tracking-[-0.03em] text-ink">{t("auth.dialogTitle")}</h1>
          <p className="text-[13px] text-muted">{t("auth.dialogDesc")}</p>
        </div>
        <AuthFormFields
          authError={authError}
          loginReady={loginReady}
          signingIn={signingIn}
          onLogin={onLogin}
        />
      </section>
    </main>
  );
}
