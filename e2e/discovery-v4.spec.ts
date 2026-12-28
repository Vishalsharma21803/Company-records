import { test, expect } from "@playwright/test";
import postgres from "postgres";
import JSZip from "jszip";
import { login, hydrated, row } from "./helpers";

const schema = process.env.E2E_DB_SCHEMA || "test";
const db = () => postgres(process.env.DATABASE_URL!, { max: 1, prepare: false, connection: { search_path: `${schema},pg_catalog` } });

test("V1 job row and board card show Rules v4 evidence chips", async ({ page }) => {
  await login(page);
  const r = row(page, "Bain");
  await expect(r.getByTestId("chip-open")).toContainText(/Open · \d+h ago/);
  await expect(r.getByTestId("chip-exp")).toHaveText("Exp fits");
  await expect(r.getByTestId("chip-skills")).toHaveText("7/8 skills");
  await expect(r.getByTestId("chip-source")).toHaveText("ATS watchlist");
  await expect(r.getByTestId("chip-exp")).toHaveAttribute("title", /0-2 years/);
  // Rows without v4 evidence (older imports) stay unchanged.
  await expect(row(page, "Postman").getByTestId("evidence-chips")).toHaveCount(0);
  await page.goto("/board");
  await hydrated(page);
  const card = page.locator('[data-testid="board-card"][data-company^="Bain"]');
  await expect(card.getByTestId("chip-open")).toBeVisible();
  await expect(card.getByTestId("chip-skills")).toHaveText("7/8 skills");
});

test("V2 drawer Match evidence card quotes the experience line and links the sources", async ({ page }) => {
  await login(page);
  await row(page, "Bain").click();
  const ev = page.getByTestId("match-evidence");
  await expect(ev).toBeVisible();
  await expect(ev.getByTestId("ev-open")).toContainText("Yes — checked");
  await expect(ev.getByTestId("ev-open")).toContainText("live Lever board");
  await expect(ev.getByTestId("ev-exp")).toContainText("“0-2 years of experience building web applications”");
  await expect(ev.getByTestId("ev-skills")).toContainText("7 of 8 skills");
  await expect(ev.getByTestId("ev-source")).toContainText("applies via Employer ATS");
  await expect(ev.getByTestId("ev-source").getByRole("link", { name: "LinkedIn" })).toHaveAttribute("href", "https://www.linkedin.com/jobs/view/1111111111");
  await expect(ev.getByTestId("ev-post").getByRole("link")).toHaveAttribute("href", "https://www.linkedin.com/posts/test-hiring-post");
});

test("V3 Outreach tab: recruiter email draft, mail link, mark sent sets a 5-business-day follow-up", async ({ page }) => {
  await login(page);
  await row(page, "Postman").click();
  await page.getByRole("tab", { name: /Outreach/ }).click();
  expect(await page.getByRole("tablist", { name: "Job details" }).evaluate((tabs) => tabs.scrollWidth <= tabs.clientWidth)).toBe(true);
  await expect(page.getByTestId("outreach-rules")).toContainText("up to two referrals per company");
  const card = page.getByTestId("contact-card");
  await expect(card).toHaveAttribute("data-kind", "recruiter");
  await expect(card).toContainText("Riya Recruiter");
  await expect(card.getByTestId("contact-email")).toContainText("riya.recruiter@postman.example");
  await expect(card.getByTestId("contact-email")).toContainText("verified");
  const href = await card.getByTestId("mailto").getAttribute("href");
  expect(href).toContain("mailto:riya.recruiter@postman.example?subject=Application%3A%20Software%20Engineer");
  expect(href).toContain("body=Hi%20Riya");
  await card.getByTestId("copy-message").click();
  await expect(page.getByRole("status").filter({ hasText: "Draft copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^Subject: Application: Software Engineer\n\nHi Riya/);
  await expect(page.getByTestId("outreach-tab")).toContainText("No referral contacts yet");
  await card.getByTestId("mark-sent").click();
  await expect(page.getByRole("status").filter({ hasText: "follow-up in 5 business days" })).toBeVisible();
  await expect(card.getByTestId("followup-date")).toBeVisible();
  // Persisted with a weekday follow-up exactly five business days out (IST).
  const sql = db();
  try {
    const [r] = await sql`select status, sent_at, to_char(followup_at,'YYYY-MM-DD') as f, extract(isodow from followup_at)::int as dow from referrals where name = 'Riya Recruiter'`;
    expect(r.status).toBe("sent");
    expect(r.sent_at).not.toBeNull();
    expect(r.dow).toBeLessThan(6);
    const start = new Date(Date.now() + 5.5 * 36e5); let left = 5;
    while (left > 0) { start.setUTCDate(start.getUTCDate() + 1); if (start.getUTCDay() % 6 !== 0) left--; }
    expect(r.f).toBe(start.toISOString().slice(0, 10));
    // A reply clears the follow-up (stop at a reply).
    const [{ id }] = await sql`select id from referrals where name = 'Riya Recruiter'`;
    const res = await page.request.patch(`/api/referrals/${id}`, { data: { status: "replied" } });
    expect(res.ok()).toBeTruthy();
    expect((await res.json()).followup_at).toBeNull();
    const badEmail = await page.request.patch(`/api/referrals/${id}`, { data: { email: "not-an-email" } });
    expect(badEmail.status()).toBe(400);
  } finally { await sql.end(); }
  await page.reload();
  await hydrated(page);
  await row(page, "Postman").click();
  await page.getByRole("tab", { name: /Outreach/ }).click();
  await expect(page.getByTestId("contact-card").getByTestId("referral-status")).toHaveValue("replied");
});

test("V4 To verify shows the scraper's structured reasons, not title tags", async ({ page }) => {
  const sql = db();
  const url = `https://example.org/v4-verify/${Date.now()}`;
  let id = "";
  try {
    const [co] = await sql`insert into companies (name, name_norm) values ('LeadCheck Labs', 'leadcheck labs') on conflict (name_norm) do update set name = excluded.name returning id`;
    [{ id }] = await sql`insert into jobs (company_id, title, platform, url, stage, source, open_status, experience_status, fit_status, verify_reasons, lead_url, created_by)
      values (${co.id}, 'Frontend Developer', 'LinkedIn post', ${url}, 'verify', 'LinkedIn post', 'unconfirmed', 'unknown', 'fit',
              ${["Confirm the role and apply route from the hiring post", "Confirm experience requirement"]}, 'https://www.linkedin.com/posts/lead', 'dot') returning id`;
    await login(page);
    await page.getByTestId("stat-verify").click();
    const r = row(page, "LeadCheck Labs");
    await expect(r.getByTestId("verify-reason")).toHaveText(["Confirm the role and apply route from the hiring post", "Confirm experience requirement"]);
    await expect(r.getByTestId("chip-open")).toHaveText("Open?");
    await r.click();
    await expect(page.getByTestId("drawer-verify-box")).toContainText("Confirm experience requirement");
    await expect(page.getByTestId("ev-exp")).toContainText("Not stated — check before applying");
  } finally {
    if (id) { await sql`delete from events where job_id = ${id}`; await sql`delete from jobs where id = ${id}`; }
    await sql.end();
  }
});

test("V5 Sources page: daily target, scorecard with cost per verified fit, outreach and Treg spend", async ({ page }) => {
  await login(page);
  const api = await (await page.request.get("/api/insights")).json();
  expect(api.target.min).toBe(15);
  expect(api.target.max).toBe(25);
  await page.getByRole("link", { name: "Sources" }).click();
  await expect(page).toHaveURL(/\/sources$/);
  await expect(page.getByTestId("target-today")).toHaveText(String(api.target.today));
  await expect(page.getByTestId("target-chart")).toBeVisible();
  const li = page.locator('[data-testid="scorecard-row"][data-source="LinkedIn (Treg)"]');
  await expect(li).toContainText("150");          // found (from the run summary)
  await expect(li).toContainText("$0.05");        // 0.0005 + 0.045 Treg
  const ats = page.locator('[data-testid="scorecard-row"][data-source="ATS watchlist"]');
  await expect(ats).toContainText("free");
  await expect(ats).toContainText("1");            // Bain is a verified fit from the watchlist
  expect(api.spend.month).toBeGreaterThanOrEqual(0.0475);
  await expect(page.getByTestId("spend-accounts")).toContainText("New Treg ID");
  await expect(page.getByTestId("spend-accounts")).toContainText("Personal Treg");
  await expect(page.getByTestId("spend-unknown")).toContainText("no charge reported");
  await expect(page.getByTestId("runs-list")).toContainText("with expansion pass");
  await expect(page.getByTestId("runs-list")).toContainText("Glassdoor: one page failed twice");
  await expect(page.getByTestId("kpi-hiring")).toContainText("with a work email");
});

test("V6 Sources page fits a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.goto("/sources");
  await hydrated(page);
  await expect(page.getByTestId("scorecard")).toBeVisible();
  const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  expect(sw).toBeLessThanOrEqual(iw);
});

test("V7 export includes run and Treg spend logs", async ({ page }) => {
  await login(page);
  const res = await page.request.get("/api/export");
  expect(res.ok()).toBeTruthy();
  const zip = await JSZip.loadAsync(await res.body());
  expect(Object.keys(zip.files)).toEqual(expect.arrayContaining(["scrape_runs.csv", "treg_spend.csv"]));
  const spend = await zip.file("treg_spend.csv")!.async("string");
  expect(spend.split("\n")[0]).toContain("charge_usd");
  expect(spend).toContain("harvestapi.linkedin.job.get");
});

test("V8 Sources and insights require sign-in", async ({ page }) => {
  const res = await page.request.get("/api/insights", { maxRedirects: 0 });
  expect([302, 307, 401]).toContain(res.status());
  await page.goto("/sources");
  await expect(page).toHaveURL(/\/login/);
});

test("V9 Sources supports search, verified filters and sorting on desktop and phone", async ({ page }) => {
  await login(page);
  await page.goto("/sources");
  await hydrated(page);
  const rows = page.getByTestId("scorecard-row");
  await page.getByRole("button", { name: "Verified fits", exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("ATS watchlist");
  await page.getByRole("button", { name: "All", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "Search sources" });
  await search.fill("linkedin (treg)");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("LinkedIn (Treg)");
  await search.fill("no matching source");
  await expect(page.getByRole("status").filter({ hasText: "No sources match" })).toBeVisible();
  await search.clear();
  await page.getByLabel("Sort sources").selectOption("found");
  await expect(rows.first()).toContainText("ATS watchlist");
  await page.getByRole("button", { name: "Treg usage" }).click();
  await expect(rows.filter({ hasText: "ATS watchlist" })).toHaveCount(0);
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(search).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("V10 keyboard page switcher finds pages, restores focus and opens the selected route", async ({ page }) => {
  await login(page);
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Switch page" });
  const input = dialog.getByRole("textbox", { name: "Find a page" });
  await expect(input).toBeFocused();
  await input.fill("nonsense");
  await expect(dialog.getByRole("status")).toHaveText("No pages match.");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Switch page" })).toBeFocused();
  await page.getByRole("button", { name: "Switch page" }).click();
  await input.fill("Source");
  await input.press("Enter");
  await expect(page).toHaveURL(/\/sources$/);
  await expect(dialog).toHaveCount(0);
});
