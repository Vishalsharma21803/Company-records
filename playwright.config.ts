import { randomUUID } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";

if (!process.env.BASE_URL) {
  process.env.E2E_USER ||= "test-candidate";
  process.env.E2E_PASS ||= randomUUID();
  process.env.SESSION_SECRET ||= randomUUID();
  process.env.DOT_QUEUE_SECRET ||= "synthetic-queue-secret-test-database-only";
}

const PORT = process.env.E2E_PORT || "3100"; // parts of the suite can run side by side, each with its own port and E2E_DB_SCHEMA

export default defineConfig({
  testDir: "./e2e",
  testIgnore: /e2e\/platform\//, // separate server and schema: playwright.platform.config.ts
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 75_000,
  expect: { timeout: 25_000 },
  reporter: [["list"]],
  globalSetup: "./e2e/global-setup.ts",
  use: { baseURL: process.env.BASE_URL || `http://localhost:${PORT}`, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] } }],
  webServer: process.env.BASE_URL ? undefined : {
    command: `npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      APP_USERNAME: process.env.E2E_USER!,
      APP_PASSWORD: process.env.E2E_PASS!,
      DB_SCHEMA: process.env.E2E_DB_SCHEMA || "test",
      INSECURE_COOKIE: "1",
    },
  },
});
