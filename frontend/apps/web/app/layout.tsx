import {
  BRAND_NAME,
  LOCALE_COOKIE,
  LOCALE_HEADER,
  LOCALE_HTML_LANG,
  isLocale,
  resolveDefaultLocale,
  type Locale,
} from "@zomeli/i18n";
import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import type { ReactNode } from "react";
import brandMark from "../../../assets/brand/zomeli-mark.svg";
import { THEME_INIT_SCRIPT, ThemeProvider } from "@/components/theme";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

export const metadata: Metadata = {
  title: BRAND_NAME,
  description: "Full-stack AI Agent Studio",
  icons: { icon: { url: brandMark.src, type: "image/svg+xml", sizes: "any" } },
};

async function getRequestLocale(): Promise<Locale> {
  const hdrs = await headers();
  const fromHeader = hdrs.get(LOCALE_HEADER);
  if (isLocale(fromHeader)) return fromHeader;
  const jar = await cookies();
  const fromCookie = jar.get(LOCALE_COOKIE)?.value;
  if (isLocale(fromCookie)) return fromCookie;
  return resolveDefaultLocale(
    hdrs.get("accept-language"),
    process.env.NEXT_PUBLIC_DEFAULT_LOCALE,
  );
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getRequestLocale();
  return (
    <html lang={LOCALE_HTML_LANG[locale]} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        <ThemeProvider>
          <TooltipProvider delayDuration={300} skipDelayDuration={250}>{children}</TooltipProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
