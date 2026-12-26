import { randomUUID } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";
// Accounts, data separation and the AI tools. Runs on its own port and test schema, with made-up owner keys on the server:
// if any of them ever reaches another user, a test fails.
process.env.E2E_DB_SCHEMA = "test_plat";
process.env.E2E_USER ||= "test-owner";
process.env.E2E_PASS ||= randomUUID();
process.env.SESSION_SECRET ||= randomUUID();
export default defineConfig({
  testDir: "./e2e/platform", fullyParallel: false, workers: 1, retries: 0, timeout: 150_000, expect: { timeout: 15_000 }, reporter: [["list"]], globalSetup: "./e2e/global-setup.ts",
  use: { baseURL: "http://localhost:3101", trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 } } }],
  webServer: { command: "npx next start -p 3101", url: "http://localhost:3101/login", reuseExistingServer: false, timeout: 60_000, env: {
    APP_USERNAME: process.env.E2E_USER, APP_PASSWORD: process.env.E2E_PASS, DB_SCHEMA: "test_plat", INSECURE_COOKIE: "1",
    GMAIL_ADDRESS: "owner-secret@example.com", GMAIL_APP_PASSWORD: "ownr secr etpa sswd", GEMINI_API_KEY: "owner-gemini-key-0000", ANTHROPIC_API_KEY: "owner-anthropic-key-0000", DOT_QUEUE_SECRET: "owner-queue-secret", SLACK_THREAD_URL: "https://owner-secret.slack.example/t",
  } },
});
