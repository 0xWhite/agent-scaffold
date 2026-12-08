import { SITE_CONFIG } from "@zomeli/api";
import { AntdRegistry } from "@ant-design/nextjs-registry";
import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import brandMark from "../../../assets/brand/zomeli-mark.svg";
import { AdminShell } from "./admin-shell";
import { AdminProviders } from "./providers";
import "./admin.css";

export const metadata: Metadata = {
  title: SITE_CONFIG.adminTitle,
  icons: { icon: { url: brandMark.src, type: "image/svg+xml", sizes: "any" } },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body style={{ margin: 0 }}>
        <AntdRegistry>
          <AdminProviders>
            <Suspense fallback={null}>
              <AdminShell>{children}</AdminShell>
            </Suspense>
          </AdminProviders>
        </AntdRegistry>
      </body>
    </html>
  );
}
