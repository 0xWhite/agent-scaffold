"use client";

import { setApiLocale } from "@zomeli/api";
import {
  LOCALE_COOKIE,
  LOCALE_HTML_LANG,
  localePath,
  swapLocaleInPath,
  translate,
  type Locale,
  type WebMessageKey,
} from "@zomeli/i18n";
import { Globe } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from "react";
import { Button } from "./ui/button";

type I18nContextValue = {
  locale: Locale;
  t: (key: WebMessageKey, params?: Record<string, string | number>) => string;
  setLocale: (next: Locale) => void;
  localeHref: (path?: string) => string;
};

const I18nContext = createContext<I18nContextValue>({
  locale: "zh",
  t: (key, params) => translate("zh", key, params),
  setLocale: () => {},
  localeHref: (path = "/") => localePath("zh", path),
});

function persistLocaleCookie(locale: Locale) {
  if (typeof document === "undefined") return;
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
  try {
    localStorage.setItem(LOCALE_COOKIE, locale);
  } catch {
    // Ignore storage failures in restricted contexts
  }
}

export function LocaleProvider({
  initialLocale,
  children,
}: {
  initialLocale: Locale;
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    setApiLocale(initialLocale);
    document.documentElement.lang = LOCALE_HTML_LANG[initialLocale];
    persistLocaleCookie(initialLocale);
  }, [initialLocale]);

  const setLocale = useCallback(
    (next: Locale) => {
      if (next === initialLocale) return;
      setApiLocale(next);
      document.documentElement.lang = LOCALE_HTML_LANG[next];
      persistLocaleCookie(next);
      const search = typeof window !== "undefined" ? window.location.search : "";
      const hash = typeof window !== "undefined" ? window.location.hash : "";
      const target = `${swapLocaleInPath(pathname || "/", next)}${search}${hash}`;
      router.push(target);
    },
    [initialLocale, pathname, router],
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale: initialLocale,
      t: (key, params) => translate(initialLocale, key, params),
      setLocale,
      localeHref: (path = "/") => localePath(initialLocale, path),
    }),
    [initialLocale, setLocale],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}

export function LanguageSwitcher({
  className = "",
  compact = false,
}: {
  className?: string;
  compact?: boolean;
}) {
  const { locale, setLocale, t } = useI18n();
  const nextLocale: Locale = locale === "zh" ? "en" : "zh";
  const label = locale === "zh" ? "EN" : "中文";
  return (
    <Button
      type="button"
      variant="ghost"
      className={className}
      aria-label={t("common.switchLanguage")}
      title={t("common.switchLanguage")}
      onClick={() => setLocale(nextLocale)}
    >
      <Globe size={15} aria-hidden />
      {compact ? <span>{label}</span> : <span>{locale === "zh" ? "English" : "中文"}</span>}
    </Button>
  );
}
