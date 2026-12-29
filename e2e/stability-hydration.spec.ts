import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("Core pages render with zero React hydration errors (#418) or uncaught page errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error" && /Minified React error #418|Hydration failed|hydration/i.test(msg.text())) {
      errors.push(`console: ${msg.text()}`);
    }
  });
  await page.route("**/api/emails/sync", (route) => route.fulfill({
    json: { scanned: 1, inserted: 0, matched: 0, changed: 0, filled: 0, pending: 0, lastSync: new Date().toISOString() },
  }));

  await login(page);
  for (const path of ["/", "/board", "/inbox", "/outreach", "/settings"]) {
    await page.goto(path, { waitUntil: "networkidle" });
    await expect(page.locator("[data-hydrated='1']")).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("Inbox recovers automatically from transient network drops, shows Try again after 3 failures, and opens linked job drawer without fetching full /api/jobs", async ({ page }) => {
  test.skip(Boolean(process.env.BASE_URL), "Intercepts network requests on the local test server only");
  let fullJobsListCalls = 0;
  let emailListAttempts = 0;
  let failListUntil = 2; // fail first 2 attempts, succeed on 3rd (automatic recovery)
  let emailBodyAttempts = 0;
  let failBodyUntil = 3; // fail all 3 attempts first -> shows Try again button -> click recovers

  await page.route("**/api/emails/sync", (route) => route.fulfill({
    json: { scanned: 1, inserted: 0, matched: 0, changed: 0, filled: 0, pending: 0, lastSync: new Date().toISOString() },
  }));
  await page.route((url) => url.pathname === "/api/jobs", async (route) => {
    fullJobsListCalls += 1;
    await route.continue();
  });
  await page.route((url) => url.pathname === "/api/emails", async (route) => {
    emailListAttempts += 1;
    if (emailListAttempts <= failListUntil) {
      await route.abort("failed");
      return;
    }
    await route.continue();
  });
  await page.route((url) => /^\/api\/emails\/[^/]+$/.test(url.pathname), async (route) => {
    if (route.request().method() !== "GET") { await route.continue(); return; }
    emailBodyAttempts += 1;
    if (emailBodyAttempts <= failBodyUntil) {
      await route.abort("failed");
      return;
    }
    await route.continue();
  });

  await login(page);
  await page.goto("/inbox");

  // 1. Automatically recovered on attempt 3 without user intervention.
  await expect(page.getByTestId("inbox-mail").first()).toBeVisible();
  expect(emailListAttempts).toBeGreaterThanOrEqual(3);

  // 2. Click an email -> 3 aborted body fetches -> shows Try again button -> clicking recovers.
  await page.getByTestId("inbox-mail").first().click();
  await expect(page.getByTestId("reader-retry")).toBeVisible();
  failBodyUntil = 0;
  await page.getByTestId("reader-retry").click();
  await expect(page.getByTestId("reader-body")).not.toContainText("Couldn’t load this email");

  // 3. Open linked job drawer on demand via /api/jobs/:id?full=1 without calling full /api/jobs list.
  const linkedBtn = page.getByTestId("inbox-reader").locator("button").filter({ hasText: "—" }).first();
  if (await linkedBtn.count()) {
    await linkedBtn.click();
    await expect(page.getByTestId("drawer")).toBeVisible();
    await page.getByTestId("drawer-close").click();
  }
  expect(fullJobsListCalls).toBe(0);

  // 4. Verify list Try again button when all 3 attempts fail on reload.
  emailListAttempts = 0;
  failListUntil = 3;
  await page.reload();
  await expect(page.getByTestId("inbox-retry")).toBeVisible();
  failListUntil = 0;
  await page.getByTestId("inbox-retry").click();
  await expect(page.getByTestId("inbox-mail").first()).toBeVisible();
});
