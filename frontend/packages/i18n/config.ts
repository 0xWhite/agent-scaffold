export const BRAND_NAME = "Agent Studio";

export const SUPPORTED_LOCALES = ["zh", "en"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const LOCALE_COOKIE = "zomeli-locale";
export const LOCALE_HEADER = "x-zomeli-locale";

export const LOCALE_HTML_LANG: Record<Locale, string> = {
  zh: "zh-CN",
  en: "en",
};

export const LOCALE_LABELS: Record<Locale, string> = {
  zh: "中文",
  en: "English",
};

export function isLocale(value: string | null | undefined): value is Locale {
  return value === "zh" || value === "en";
}

export function normalizeLocale(value: string | null | undefined): Locale | null {
  if (!value) return null;
  const lower = value.trim().toLowerCase();
  if (lower === "zh" || lower.startsWith("zh-") || lower.startsWith("zh_")) return "zh";
  if (lower === "en" || lower.startsWith("en-") || lower.startsWith("en_")) return "en";
  return null;
}

export function detectAcceptLanguage(header: string | null | undefined): Locale {
  if (!header) return "zh";
  const entries = header
    .split(",")
    .map((part) => {
      const [rawTag, ...params] = part.trim().split(";");
      const qParam = params.find((p) => p.trim().startsWith("q="));
      const q = qParam ? Number.parseFloat(qParam.trim().slice(2)) : 1;
      return { tag: rawTag.trim().toLowerCase(), q: Number.isNaN(q) ? 0 : q };
    })
    .filter((item) => item.tag && item.q > 0)
    .sort((a, b) => b.q - a.q);

  for (const { tag } of entries) {
    const matched = normalizeLocale(tag);
    if (matched) return matched;
  }
  return "en";
}

/**
 * Resolve default locale for root redirects (`/` -> `/zh` or `/en`).
 * Controlled by `NEXT_PUBLIC_DEFAULT_LOCALE`:
 * - `"zh"`: default Chinese (domestic server)
 * - `"en"`: default English (overseas server)
 * - `"auto"`: follow browser `Accept-Language`
 */
export function resolveDefaultLocale(
  acceptLanguage?: string | null,
  envDefault?: string | null,
): Locale {
  const mode = (envDefault ?? "").trim().toLowerCase();
  if (mode === "en") return "en";
  if (mode === "zh") return "zh";
  if (mode === "auto") return detectAcceptLanguage(acceptLanguage);
  return "zh";
}

export function localePath(locale: Locale, path = "/"): string {
  const clean = path.startsWith("/") ? path : `/${path}`;
  if (clean === "/") return `/${locale}`;
  if (clean === `/${locale}` || clean.startsWith(`/${locale}/`)) return clean;
  const stripped = clean.replace(/^\/(zh|en)(?=\/|$)/, "") || "/";
  return stripped === "/" ? `/${locale}` : `/${locale}${stripped}`;
}

export function swapLocaleInPath(pathname: string, next: Locale): string {
  const clean = pathname.startsWith("/") ? pathname : `/${pathname}`;
  const stripped = clean.replace(/^\/(zh|en)(?=\/|$)/, "") || "/";
  return localePath(next, stripped);
}
