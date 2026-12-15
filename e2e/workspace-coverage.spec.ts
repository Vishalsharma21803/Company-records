import { test, expect } from "@playwright/test";
import postgres from "postgres";
import { hydrated, login, row } from "./helpers";

test("desktop sidebar and job header work at phone width", async ({ page }) => {
  await login(page);
  const sidebar = page.getByLabel("Workspace sidebar");
  await expect(sidebar.getByRole("link", { name: "Home", exact: true })).toHaveAttribute("aria-current", "page");
  await row(page, "Bain").click();
  await expect(page.getByTestId("drawer").getByRole("heading", { name: /Full Stack Developer/ })).toBeVisible();
  await page.getByTestId("drawer-close").click();
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(sidebar).toBeHidden();
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Sources" }).click();
  await expect(page).toHaveURL(/\/sources$/);
  const search = page.getByRole("searchbox", { name: "Search sources" });
  await search.fill("Naukri");
  const source = page.getByRole("list", { name: "Source activity" }).getByRole("listitem");
  await expect(source).toContainText("New Treg ID");   // Treg is the default provider (Settings -> Job scraping)
  await expect(source).toContainText("No recorded activity");
  await source.locator("summary").click();
  await expect(source.getByText("Verified fits")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("home chart exposes application platforms below the first six", async ({ page }) => {
  const schema = process.env.E2E_DB_SCHEMA ?? "test";
  expect(schema).toMatch(/^test[a-z0-9_]*$/);
  const db = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  const inserted: string[] = [];
  try {
    const [company] = await db`select id from ${db(schema)}.companies limit 1`;
    for (const platform of ["Coverage-A", "Coverage-B", "Coverage-C", "Coverage-D", "Coverage-E", "Coverage-F", "Coverage-Z"]) {
      const [job] = await db`insert into ${db(schema)}.jobs (company_id,title,platform,url,stage,applied_at)
        values (${company.id},'Platform coverage fixture',${platform},${"https://example.org/" + platform},'applied',current_date) returning id`;
      inserted.push(job.id);
    }
    await login(page);
    const chart = page.getByTestId("applied-by-platform");
    await expect(chart.getByText("Coverage-Z")).toHaveCount(0);
    await page.getByRole("button", { name: /Show all \d+ platforms/ }).click();
    for (const platform of ["Coverage-A", "Coverage-B", "Coverage-C", "Coverage-D", "Coverage-E", "Coverage-F", "Coverage-Z"]) {
      await expect(chart.getByText(platform)).toBeVisible();
    }
  } finally {
    await db`delete from ${db(schema)}.jobs where id=any(${inserted}::uuid[])`;
    await db.end();
  }
});

test("manual review requires login and retries failed mail without refetching Gmail", async ({ page }) => {
  const unauthenticated = await page.request.post("/api/emails/review", { maxRedirects: 0 });
  expect(unauthenticated.status()).toBe(401);
  const schema = process.env.E2E_DB_SCHEMA ?? "test";
  expect(schema).toMatch(/^test[a-z0-9_]*$/);
  const db = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  const ids: string[] = [];
  try {
    for (const [key, body, state] of [["failed", "Fixture email body", "failed"], ["done", "Already reviewed", "manual"], ["empty", "", "failed"]]) {
      const [email] = await db`insert into ${db(schema)}.emails(gmail_msgid,subject,body_text,triage_state)
        values(${"ui-coverage-" + key},'Review test',${body},${state}) returning id`;
      ids.push(email.id);
    }
    let gmailRequests = 0;
    await page.route("**/api/emails/sync", (route) => {
      gmailRequests++;
      return route.fulfill({ json: { scanned: 0, inserted: 0, filled: 0 } });
    });
    await login(page);
    await page.goto("/inbox");
    await hydrated(page);
    const button = page.getByTestId("inbox-review");
    await expect(button).toContainText("1 to retry");
    await expect(page.getByTestId("inbox-check")).toHaveText("Check Gmail");
    const priorSyncs = gmailRequests;
    await button.click();
    await expect(page.getByRole("status").filter({ hasText: /queued for review/ })).toBeVisible();
    expect(gmailRequests).toBe(priorSyncs);
    const statuses = await db`select triage_state from ${db(schema)}.emails where id=any(${ids}::uuid[]) order by gmail_msgid`;
    expect(statuses.map((record) => record.triage_state)).toEqual(["manual", "failed", "pending"]);
  } finally {
    await db`delete from ${db(schema)}.emails where id=any(${ids}::uuid[])`;
    await db.end();
  }
});
