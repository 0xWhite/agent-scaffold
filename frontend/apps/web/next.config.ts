import type { NextConfig } from "next";

const preview = process.env.ZOMELI_LOCAL_PREVIEW;

const config: NextConfig = {
  output: "standalone",
  allowedDevOrigins: ["127.0.0.1"],
  devIndicators: false,
  experimental: { proxyClientMaxBodySize: "25mb" },
  ...(process.env.ZOMELI_E2E === "true" && { distDir: ".next-e2e" }),
  ...(preview === "true" ? { distDir: ".next-preview" } :
    preview && /^[a-z][a-z0-9-]*$/.test(preview) ? { distDir: `.next-preview/${preview}` } : {}),
  async rewrites() {
    const backend = (process.env.ZOMELI_API_ORIGIN ?? "http://127.0.0.1:9110").replace(/\/$/, "");
    return [{ source: "/api/:path*", destination: `${backend}/api/:path*` }];
  },
};

export default config;
