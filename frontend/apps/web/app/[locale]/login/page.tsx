"use client";

import { api, json, type Account } from "@zomeli/api";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { AuthScreen } from "@/components/auth-screen";
import { useI18n } from "@/components/locale";

export default function LocaleLoginPage() {
  const router = useRouter();
  const { localeHref } = useI18n();
  const [authError, setAuthError] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const [loginReady, setLoginReady] = useState(false);

  useEffect(() => {
    setLoginReady(true);
    void api<Account>("/auth/user/me")
      .then(() => {
        router.replace(localeHref("/"));
      })
      .catch(() => undefined);
  }, [router, localeHref]);

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthError("");
    setSigningIn(true);
    const fields = new FormData(event.currentTarget);
    try {
      await api<Account>(
        "/auth/user/login",
        json("POST", { email: fields.get("email"), password: fields.get("password") }),
      );
      router.replace(localeHref("/"));
    } catch (cause) {
      setAuthError((cause as Error).message);
    } finally {
      setSigningIn(false);
    }
  }

  return (
    <AuthScreen
      authError={authError}
      loginReady={loginReady}
      signingIn={signingIn}
      onLogin={handleLogin}
    />
  );
}
