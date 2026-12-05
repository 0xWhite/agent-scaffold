import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  allowedDevOrigins: ["127.0.0.1"],
  ...(process.env.ZOMELI_E2E === "true" && { distDir: ".next-e2e" }),
  ...(process.env.ZOMELI_LOCAL_PREVIEW === "true" && { distDir: ".next-preview" }),
  async rewrites() {
    const backend = (process.env.ZOMELI_API_ORIGIN ?? "http://127.0.0.1:9110").replace(/\/$/, "");
    return [{ source: "/api/:path*", destination: `${backend}/api/:path*` }];
  },
};

export default config;
