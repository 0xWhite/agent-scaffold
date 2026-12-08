"use client";

import { BRAND_NAME, landingContent } from "@zomeli/i18n";
import { ArrowLeft, Check, Eye, EyeOff, Sparkles, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState, type FormEvent } from "react";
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
    <div className={cn("brand flex items-center gap-2.5 text-[20px] font-bold tracking-[-0.03em]", className)}>
      <Image src={brandMark} alt="" width={30} height={30} />
      <span>{BRAND_NAME}</span>
    </div>
  );
}

export function AuthLoadingScreen() {
  const { t } = useI18n();
  return (
    <main className="grid min-h-dvh place-items-center bg-canvas p-4">
      <section className="grid w-full max-w-[400px] gap-4 rounded-2xl border border-line bg-surface p-7 shadow-[0_18px_54px_var(--shadow)]" aria-busy="true">
        <Brand />
        <div className="flex items-center gap-2.5 text-[13px] text-muted">
          <span className="spinner" aria-hidden="true" />
          <p>{t("auth.loadingWorkspace")}</p>
        </div>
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
  const [showPassword, setShowPassword] = useState(false);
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
        <div className="relative">
          <Input
            id="chat-password"
            required
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            placeholder={t("auth.passwordPlaceholder")}
            className="bg-canvas py-2.5 pr-10 pl-3 text-ink"
          />
          <button
            type="button"
            aria-label={showPassword ? "Hide password" : "Show password"}
            onClick={() => setShowPassword(v => !v)}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted transition-colors hover:text-ink"
          >
            {showPassword ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
          </button>
        </div>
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
            <Sparkles size={14} className="mt-0.5 shrink-0 text-accent-ink" aria-hidden="true" />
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
  const { locale, t, localeHref } = useI18n();
  const bundle = landingContent[locale];
  const draftCase = bundle.showcaseCases.find(item => item.preview.type === "draft");
  const draftPreview = draftCase?.preview.type === "draft" ? draftCase.preview : null;

  return (
    <main className="grid min-h-dvh bg-canvas lg:grid-cols-[1.12fr_1fr]">
      {/* Left Gallery Light-Table Showcase Column (desktop) */}
      <aside className="relative hidden flex-col justify-between overflow-hidden border-r border-line-soft bg-rail p-10 lg:flex xl:p-14">
        <div
          className="pointer-events-none absolute inset-0"
          aria-hidden="true"
          style={{
            background:
              "radial-gradient(560px 320px at 18% 12%, color-mix(in srgb, var(--accent) 16%, transparent), transparent 72%), radial-gradient(420px 260px at 82% 85%, color-mix(in srgb, var(--success) 10%, transparent), transparent 72%)",
          }}
        />
        <div className="relative flex items-center justify-between">
          <Link href={localeHref("/")} className="rounded-lg transition-opacity hover:opacity-85">
            <Brand />
          </Link>
          <span className="inline-flex items-center gap-2 rounded-full border border-line bg-surface/80 px-3 py-1 text-xs text-muted">
            <span className="status-pulse h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
            {t("landing.badge")}
          </span>
        </div>

        <div className="relative my-auto max-w-[500px] space-y-6 py-8">
          <h2 className="max-w-[13em] text-[30px] font-bold leading-[1.24] tracking-[-0.03em] text-ink">
            {t("landing.heroTitle")}
          </h2>
          <p className="text-[14px] leading-[1.75] text-muted">
            {t("landing.heroSubtitle")}
          </p>
          {draftCase && draftPreview && (
            <div className="hero-stage rounded-2xl border border-line bg-surface/90 p-5 shadow-[0_20px_50px_var(--shadow)] backdrop-blur-md">
              <div className="flex items-center justify-between gap-2 border-b border-line-soft pb-3 text-xs">
                <span className="font-semibold text-ink">{draftCase.kindLabel}</span>
                <span className="inline-flex items-center gap-1 rounded-full bg-success-bg px-2 py-0.5 text-[11px] font-medium text-success-ink">
                  <Check size={11} aria-hidden="true" /> {draftCase.badge}
                </span>
              </div>
              <div className="mt-3 grid gap-1.5 text-xs">
                <div className="rounded-md bg-error-bg px-2.5 py-1 text-error-ink line-through">
                  − {draftPreview.previousTitle}
                </div>
                <div className="rounded-md bg-success-bg px-2.5 py-1 font-medium text-success-ink">
                  + {draftPreview.refinedTitle}
                </div>
              </div>
              <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-muted">
                {draftPreview.body[0]}
              </p>
            </div>
          )}
        </div>

        <div className="relative flex flex-wrap gap-x-6 gap-y-2 text-xs text-muted">
          {bundle.capabilities.slice(0, 3).map(cap => (
            <span key={cap.title} className="inline-flex items-center gap-1.5">
              <Check size={13} className="text-accent-ink" aria-hidden="true" />
              {cap.title}
            </span>
          ))}
        </div>
      </aside>

      {/* Right Auth Column */}
      <div className="flex min-h-dvh flex-col bg-canvas p-5 sm:p-8">
        <header className="flex items-center justify-between gap-2">
          <Button asChild variant="ghost" className="text-muted hover:text-ink">
            <Link href={localeHref("/")}>
              <ArrowLeft size={16} aria-hidden="true" />
              {t("auth.backHome")}
            </Link>
          </Button>
          <div className="flex items-center gap-1">
            <LanguageSwitcher compact />
            <ThemeToggle />
          </div>
        </header>

        <div className="grid flex-1 place-items-center py-8">
          <section className="w-full max-w-[380px] space-y-6">
            <div className="space-y-2">
              <div className="lg:hidden">
                <Brand className="mb-4" />
              </div>
              <h1 className="text-[26px] font-bold tracking-[-0.03em] text-ink">{t("auth.dialogTitle")}</h1>
              <p className="text-[14px] text-muted">{t("auth.dialogDesc")}</p>
            </div>
            <div className="rounded-2xl border border-line bg-surface p-6 shadow-[0_14px_40px_var(--shadow)]">
              <AuthFormFields
                authError={authError}
                loginReady={loginReady}
                signingIn={signingIn}
                onLogin={onLogin}
              />
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
