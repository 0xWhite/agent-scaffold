import { SITE_CONFIG } from "@zomeli/api";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import brandMark from "../../../assets/brand/zomeli-mark.svg";
import { THEME_INIT_SCRIPT, ThemeProvider } from "@/components/theme";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

export const metadata: Metadata = {
  title: SITE_CONFIG.appName,
  description: SITE_CONFIG.appDescription,
  icons: { icon: { url: brandMark.src, type: "image/svg+xml", sizes: "any" } },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        <ThemeProvider>
          <TooltipProvider delayDuration={400}>{children}</TooltipProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
