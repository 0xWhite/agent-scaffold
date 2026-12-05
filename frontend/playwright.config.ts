import { defineConfig, devices } from "@playwright/test";
import { resolve } from "node:path";

const backend = "http://127.0.0.1:9310";
const env = { ZOMELI_API_ORIGIN: backend, ZOMELI_E2E: "true" };
const gateway = process.env.ZOMELI_E2E_GATEWAY === "true";
const production = gateway || process.env.ZOMELI_E2E_PRODUCTION === "true";
const creatorOrigin = gateway ? "https://127.0.0.1:3410" : "http://127.0.0.1:3310";
const adminOrigin = gateway ? "https://127.0.0.1:3411" : "http://127.0.0.1:3311";

function nextCommand(app: "web" | "admin", port: number) {
  const next = `pnpm --filter @zomeli/${app} exec next`;
  const server = `${production ? "start" : "dev"} --hostname 127.0.0.1 --port ${port}`;
  return production ? `${next} build && ${next} ${server}` : `${next} ${server}`;
}

export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  timeout: 60_000,
  metadata: { adminOrigin, gateway },
  use: {
    ...devices["Desktop Chrome"],
    channel: process.env.PLAYWRIGHT_CHANNEL,
    actionTimeout: 10_000,
    baseURL: creatorOrigin,
    ignoreHTTPSErrors: gateway,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: [
    {
      command: "uv run --locked python -m tests.browser_server",
      cwd: process.env.ZOMELI_BACKEND_DIR || resolve(process.cwd(), "../backend"),
      env: {
        ZOMELI_BROWSER_ORIGINS: `${creatorOrigin},${adminOrigin}`,
        ZOMELI_BROWSER_LONG_STREAM: String(gateway),
        ZOMELI_COOKIE_SECURE: String(gateway),
      },
      url: `${backend}/api/health`,
    },
    {
      command: nextCommand("web", 3310),
      timeout: 120_000,
      env,
      url: "http://127.0.0.1:3310",
    },
    {
      command: nextCommand("admin", 3311),
      timeout: 120_000,
      env,
      url: "http://127.0.0.1:3311",
    },
    ...(gateway ? [{
      command: "sh deploy/run-e2e-gateway.sh",
      timeout: 120_000,
      url: `${creatorOrigin}/_gateway_ready`,
      ignoreHTTPSErrors: true,
      gracefulShutdown: { signal: "SIGTERM" as const, timeout: 8000 },
    }] : []),
  ],
});
