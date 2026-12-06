import { isLocale, localePath, translate, type Locale } from "@zomeli/i18n";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { LocaleProvider } from "@/components/locale";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: raw } = await params;
  const locale: Locale = isLocale(raw) ? raw : "zh";
  return {
    title: translate(locale, "meta.title"),
    description: translate(locale, "meta.description"),
    alternates: {
      canonical: localePath(locale, "/"),
      languages: {
        "zh-CN": "/zh",
        en: "/en",
      },
    },
  };
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) {
    notFound();
  }
  return <LocaleProvider initialLocale={locale}>{children}</LocaleProvider>;
}
