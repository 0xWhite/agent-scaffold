"use client";

import { SITE_CONFIG } from "@zomeli/api";
import Image from "next/image";
import type { FormEvent } from "react";
import brandMark from "../../../assets/brand/zomeli-mark.svg";
import { ThemeToggle } from "./theme";
import { Button } from "./ui/button";
import { Alert } from "./ui/feedback";
import { Field, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";

export function Brand() {
  return (
    <div className="brand flex items-center gap-2.5 text-[22px] font-bold tracking-[-0.045em]">
      <Image src={brandMark} alt="" width={32} height={32} />
      <span>{SITE_CONFIG.appName}</span>
    </div>
  );
}

export function AuthLoadingScreen() {
  return (
    <main className="grid min-h-dvh place-items-center bg-canvas p-4">
      <section className="grid w-full max-w-[400px] gap-3.5 rounded-2xl border border-line bg-surface p-7 shadow-[0_18px_62px_var(--shadow)]" aria-busy="true">
        <Brand />
        <p className="text-[13px] text-muted">正在加载工作台…</p>
      </section>
    </main>
  );
}

export function AuthScreen({
  authError,
  loginReady,
  signingIn,
  onLogin,
}: {
  authError: string;
  loginReady: boolean;
  signingIn: boolean;
  onLogin: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <main className="relative grid min-h-dvh place-items-center bg-canvas p-4">
      <div className="absolute right-4 top-4"><ThemeToggle /></div>
      <form
        method="post"
        onSubmit={onLogin}
        className="auth-form grid w-full max-w-[400px] gap-3.5 rounded-2xl border border-line bg-surface p-[clamp(20px,5vw,30px)] shadow-[0_18px_62px_var(--shadow)]"
      >
        <Brand />
        <h1 className="mt-2 -mb-2 text-2xl font-bold text-ink">登录创作工作台</h1>
        <p className="text-[13px] text-muted">{SITE_CONFIG.loginSubtitle}</p>
        <Field>
          <FieldLabel htmlFor="chat-email" className="text-[13px] text-text">邮箱</FieldLabel>
          <Input id="chat-email" required name="email" type="email" autoComplete="username" className="bg-canvas px-3 py-2.5 text-ink" />
        </Field>
        <Field>
          <FieldLabel htmlFor="chat-password" className="text-[13px] text-text">密码</FieldLabel>
          <Input id="chat-password" required name="password" type="password" autoComplete="current-password" className="bg-canvas px-3 py-2.5 text-ink" />
        </Field>
        {authError && <Alert className="error">{authError}</Alert>}
        <Button type="submit" variant="primary" className="min-h-[42px]" disabled={!loginReady || signingIn}>
          {signingIn ? "正在登录…" : "登录"}
        </Button>
        <noscript><Alert>登录需要 JavaScript。</Alert></noscript>
        <small className="text-xs text-muted">{SITE_CONFIG.loginFootnote}</small>
      </form>
    </main>
  );
}
