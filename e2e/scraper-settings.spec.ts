import { test, expect } from "@playwright/test";
import postgres from "postgres";
import { hydrated, login } from "./helpers";

// Settings -> Job scraping: Treg is the default, any board can be switched to Bright Data, the choice persists and drives Sources.
const schema = process.env.E2E_DB_SCHEMA ?? "test";

test("job scraping: Treg default, per-board Bright Data, saved and shown on Sources", async ({ page }) => {
  expect(schema).toMatch(/^test[a-z0-9_]*$/);
  const db = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  try {
    await db`delete from ${db(schema)}.app_settings where key in ('scraper', 'scraper_health')`;
    await db`insert into ${db(schema)}.app_settings(key, value) values ('scraper_health', ${db.json({ checked_at: "2026-12-12T20:00:00Z", brightdata: { status: "suspended" }, treg: { company: { balance_usd: 83.58 }, personal: { balance_usd: 0.03 } } })})`;
    await login(page);
    await page.goto("/settings"); await hydrated(page);
    const sec = page.getByTestId("scraper-settings");
    await expect(sec).toBeVisible();
    await expect(page.getByTestId("scraper-default")).toHaveValue("treg");
    await expect(page.getByTestId("board-effective-naukri")).toHaveText("Treg");
    await expect(page.getByTestId("source-on-hiringcafe")).not.toBeChecked();
    await expect(page.getByTestId("source-on-global")).not.toBeChecked();
    await expect(page.getByTestId("scraper-health")).toContainText("Suspended");
    await expect(page.getByTestId("scraper-health")).toContainText("$83.58 left");
    await expect(page.getByTestId("scraper-save")).toBeDisabled();

    await page.getByTestId("board-provider-glassdoor").selectOption("brightdata");
    await expect(page.getByTestId("board-effective-glassdoor")).toHaveText("Bright Data · will be skipped");
    await expect(page.getByTestId("bd-warning")).toBeVisible();
    await page.getByTestId("board-on-apna").uncheck();
    await expect(page.getByTestId("board-provider-apna")).toBeDisabled();
    await page.getByTestId("scraper-save").click();
    await expect(page.getByText("Scraping choices saved")).toBeVisible();

    const [row] = await db`select value from ${db(schema)}.app_settings where key = 'scraper'`;
    expect(row.value.default_provider).toBe("treg");
    expect(row.value.boards.glassdoor).toEqual({ provider: "brightdata", enabled: true });
    expect(row.value.boards.apna.enabled).toBe(false);
    expect(row.value.sources.hiringcafe).toBe(false);

    await page.reload(); await hydrated(page);
    await expect(page.getByTestId("board-provider-glassdoor")).toHaveValue("brightdata");
    await expect(page.getByTestId("board-on-apna")).not.toBeChecked();

    // switching the default to Bright Data moves every "Default" board with it
    await page.getByTestId("scraper-default").selectOption("brightdata");
    await expect(page.getByTestId("board-effective-naukri")).toHaveText("Bright Data · will be skipped");
    await page.getByTestId("scraper-default").selectOption("treg");

    await page.goto("/sources"); await hydrated(page);
    const search = page.getByRole("searchbox", { name: "Search sources" });
    await search.fill("Glassdoor");
    await expect(page.getByTestId("scorecard")).toContainText("Bright Data");
    await search.fill("Naukri");
    await expect(page.getByTestId("scorecard")).toContainText("New Treg ID");
  } finally {
    await db`delete from ${db(schema)}.app_settings where key in ('scraper', 'scraper_health')`;
    await db.end();
  }
});

test("job scraping API rejects invalid choices", async ({ page }) => {
  await login(page);
  const bad = await page.request.put("/api/settings", { data: { scraper: { default_provider: "evil", treg_account: "company", boards: {}, sources: {} } } });
  expect(bad.status()).toBe(400);
  const get = await page.request.get("/api/settings");
  const j = await get.json();
  expect(j.scraper.default_provider).toBe("treg");
  expect(Object.keys(j.scraper.boards)).toContain("indeed");
});
