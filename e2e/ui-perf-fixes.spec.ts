import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { login, hydrated } from "./helpers";
import { resumeKind } from "../src/lib/resume-kind";

const schema = process.env.E2E_DB_SCHEMA || "test";
const db = () => postgres(process.env.DATABASE_URL!, { max: 1, prepare: false, connection: { search_path: `${schema},pg_catalog` } });

test("F1 Blocked (Couldn't apply) jobs are excluded from Outreach Email and LinkedIn queues", async ({ page }) => {
  test.skip(Boolean(process.env.BASE_URL), "Uses isolated test schema directly");
  const sql = db();
  let jobId: string | null = null;
  try {
    const [{ company_id }] = await sql`select company_id from jobs limit 1`;
    const [job] = await sql`insert into jobs(company_id, title, stage, url)
      values (${company_id}, 'Blocked Outreach Role', 'blocked', 'https://jobs.example/blocked-outreach-test') returning id`;
    jobId = String(job.id);
    await sql`insert into referrals(job_id, kind, name, title, linkedin_url, email, email_status, subject, message, linkedin_message)
      values (${jobId}, 'recruiter', 'Blocked Contact', 'Recruiter', 'https://www.linkedin.com/in/blocked-contact', 'blocked@example.com', 'verified', 'Hi', 'Body', 'LinkedIn Hi')`;
    await login(page);
    await page.goto("/outreach");
    await expect(page.getByTestId("outreach-item").filter({ hasText: "Blocked Contact" })).toHaveCount(0);
    await page.getByRole("button", { name: "LinkedIn", exact: true }).click();
    await expect(page.getByTestId("linkedin-contact").filter({ hasText: "Blocked Contact" })).toHaveCount(0);
  } finally {
    if (jobId) {
      await sql`delete from referrals where job_id = ${jobId}`;
      await sql`delete from events where job_id = ${jobId}`;
      await sql`delete from jobs where id = ${jobId}`;
    }
    await sql.end();
  }
});

test("F2 Inbox stays on current tab after Mark done and Move to category (no forced tab redirect)", async ({ page }) => {
  test.skip(Boolean(process.env.BASE_URL), "Uses isolated test schema directly");
  const sql = db();
  const ids: string[] = [];
  try {
    for (const [key, subj] of [["stay-1", "Stay Tab Test Email One"], ["stay-2", "Stay Tab Test Email Two"]]) {
      const [row] = await sql`insert into emails(gmail_msgid, from_addr, from_name, subject, snippet, body_text, received_at, kind, needs_review, category, triage_state)
        values (${key}, 'recruiter@staytab.example', 'Stay Recruiter', ${subj}, 'Quick question', 'Please reply soon.', now(), 'other', true, 'action', 'ai') returning id`;
      ids.push(String(row.id));
    }
    await login(page);
    await page.goto("/inbox?tab=action");
    await hydrated(page);
    await expect(page.getByTestId("inbox-tab-action")).toHaveAttribute("aria-selected", "true");

    // 1. Mark done -> stays on Needs action tab!
    await page.getByTestId("inbox-mail").filter({ hasText: "Stay Tab Test Email One" }).click();
    await page.getByTestId("inbox-reader").getByTestId("reader-done").click();
    await expect(page.getByRole("status").filter({ hasText: "Marked done." })).toBeVisible();
    await expect(page.getByTestId("inbox-tab-action")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("inbox-mail").filter({ hasText: "Stay Tab Test Email One" })).toHaveCount(0);
    await expect(page.getByTestId("inbox-mail").filter({ hasText: "Stay Tab Test Email Two" })).toBeVisible();

    // 2. Move to Receipts -> stays on Needs action tab!
    await page.getByTestId("inbox-mail").filter({ hasText: "Stay Tab Test Email Two" }).click();
    await page.getByTestId("inbox-reader").getByTestId("reader-category").selectOption("receipt");
    await expect(page.getByRole("status").filter({ hasText: "Moved to Receipt." })).toBeVisible();
    await expect(page.getByTestId("inbox-tab-action")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("inbox-mail").filter({ hasText: "Stay Tab Test Email Two" })).toHaveCount(0);
  } finally {
    if (ids.length) await sql`delete from emails where id = any(${ids}::uuid[])`;
    await sql.end();
  }
});

test("F3 Full-width center content layout fills wide desktop screens without narrow margins", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await login(page);
  for (const route of ["/", "/board", "/inbox", "/outreach", "/sources", "/settings"]) {
    await page.goto(route);
    await hydrated(page);
    const main = page.getByTestId("workspace-main");
    await expect(main).toBeVisible();
    const box = await main.boundingBox();
    expect(box, `${route} main should be visible`).not.toBeNull();
    // Sidebar is 12.75rem (~204px); main pane at 1920px should span ~1716px (well above old 1440px cap).
    expect(box!.width, `${route} main width should fill available viewport`).toBeGreaterThan(1650);
  }
});

test("F4 Ready to apply Tailored vs Original resume filter classifies accurately and filters with counts", async ({ page }) => {
  // Unit-level classification checks
  expect(resumeKind([{ label: "Tailored resume", filename: "vishal_sharma_acme.pdf" }])).toBe("tailored");
  expect(resumeKind([{ label: "Tailored resume v2", filename: "vishal_sharma_resume.pdf" }])).toBe("tailored");
  expect(resumeKind([{ label: "Base resume (current)", filename: "vishal_sharma_resume.pdf" }])).toBe("original");
  expect(resumeKind([{ label: "Original kept", filename: "vishal_sharma_resume.pdf" }])).toBe("original");
  expect(resumeKind([{ label: "Base resume after review", filename: "vishal_sharma_resume.pdf" }])).toBe("original");
  expect(resumeKind([])).toBe("none");

  test.skip(Boolean(process.env.BASE_URL), "Uses isolated test schema directly");
  const sql = db();
  const createdIds: string[] = [];
  try {
    const [{ company_id }] = await sql`select company_id from jobs limit 1`;
    const [{ pdf }] = await sql`select pdf from resumes where pdf is not null limit 1`;
    const [jTailored] = await sql`insert into jobs(company_id, title, stage, url, platform)
      values (${company_id}, 'CV Filter Tailored Role', 'ready', 'https://jobs.example/cv-filter-tailored', 'LinkedIn') returning id`;
    const [jOriginalKept] = await sql`insert into jobs(company_id, title, stage, url, platform)
      values (${company_id}, 'CV Filter Original Kept Role', 'ready', 'https://jobs.example/cv-filter-original', 'LinkedIn') returning id`;
    createdIds.push(String(jTailored.id), String(jOriginalKept.id));
    await sql`insert into resumes(job_id, label, filename, pdf, is_current) values
      (${jTailored.id}, 'Tailored resume', 'vishal_sharma_tailored_test.pdf', ${pdf}, true),
      (${jOriginalKept.id}, 'Original kept', 'vishal_sharma_resume.pdf', ${pdf}, true)`;

    await login(page);
    await page.goto("/?view=ready");
    await hydrated(page);

    const bar = page.getByTestId("ready-cv-filter");
    await expect(bar).toBeVisible();
    const allCount = Number(await page.getByTestId("ready-cv-all").locator("span").nth(1).textContent());
    const tailoredCount = Number(await page.getByTestId("ready-cv-tailored").locator("span").nth(1).textContent());
    const originalCount = Number(await page.getByTestId("ready-cv-original").locator("span").nth(1).textContent());
    expect(tailoredCount).toBeGreaterThanOrEqual(1);
    expect(originalCount).toBeGreaterThanOrEqual(1);
    expect(allCount).toBeGreaterThanOrEqual(tailoredCount + originalCount);

    await page.getByTestId("ready-cv-tailored").click();
    await expect(page.getByTestId("ready-cv-tailored")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("job-row").filter({ hasText: "CV Filter Tailored Role" })).toBeVisible();
    await expect(page.getByTestId("job-row").filter({ hasText: "CV Filter Original Kept Role" })).toHaveCount(0);

    await page.getByTestId("ready-cv-original").click();
    await expect(page.getByTestId("ready-cv-original")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("job-row").filter({ hasText: "CV Filter Original Kept Role" })).toBeVisible();
    await expect(page.getByTestId("job-row").filter({ hasText: "CV Filter Tailored Role" })).toHaveCount(0);

    await page.getByTestId("ready-cv-all").click();
    await expect(page.getByTestId("job-row").filter({ hasText: "CV Filter Tailored Role" })).toBeVisible();
    await expect(page.getByTestId("job-row").filter({ hasText: "CV Filter Original Kept Role" })).toBeVisible();
  } finally {
    if (createdIds.length) {
      await sql`delete from resumes where job_id = any(${createdIds}::uuid[])`;
      await sql`delete from events where job_id = any(${createdIds}::uuid[])`;
      await sql`delete from jobs where id = any(${createdIds}::uuid[])`;
    }
    await sql.end();
  }
});

test("F5 Single-click sidebar navigation works reliably across every top-level menu route", async ({ page }) => {
  await login(page);
  await hydrated(page);
  const sidebar = page.getByLabel("Workspace sidebar");
  const steps: [string, RegExp][] = [
    ["Board", /\/board$/],
    ["Outreach", /\/outreach$/],
    ["Sources", /\/sources$/],
    ["Settings", /\/settings$/],
    ["Inbox", /\/inbox$/],
    ["Home", /\/$/],
  ];
  for (const [label, urlRe] of steps) {
    await sidebar.getByRole("link", { name: label, exact: true }).click();
    await expect(page).toHaveURL(urlRe);
    await expect(sidebar.getByRole("link", { name: label, exact: true })).toHaveAttribute("aria-current", "page");
  }
});

test("F6 Zero background RSC prefetch storm on Outreach and crash-free hard reloads across all 6 routes", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  const rscPrefetches: string[] = [];
  page.on("request", (req) => {
    const url = req.url();
    if ((url.includes("_rsc=") || req.headers()["rsc"] === "1") && req.headers()["next-router-prefetch"] === "1") {
      rscPrefetches.push(new URL(url).pathname);
    }
  });

  await login(page);
  await page.goto("/outreach");
  await hydrated(page);
  await page.waitForTimeout(800);
  // None of the other 5 heavy force-dynamic routes should be prefetched in the background.
  const otherRoutes = rscPrefetches.filter((p) => p !== "/outreach");
  expect(otherRoutes, `Unexpected background RSC prefetches on /outreach: ${otherRoutes.join(", ")}`).toEqual([]);

  // Hard reload every top-level route and assert zero uncaught client exceptions or Application error screens.
  for (const route of ["/", "/board", "/inbox", "/outreach", "/sources", "/settings"]) {
    await page.goto(route);
    await page.reload();
    await hydrated(page);
    await expect(page.locator("body")).not.toContainText("Application error: a client-side exception");
  }
  expect(pageErrors, `Client pageerrors during hard reloads: ${pageErrors.join("; ")}`).toEqual([]);
});

test("F7 Restricted localStorage and corrupt theme value never crash page hydration", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.addInitScript(() => {
    const throwSec = () => { throw new DOMException("Storage blocked", "SecurityError"); };
    Storage.prototype.getItem = throwSec;
    Storage.prototype.setItem = throwSec;
  });
  await login(page);
  await page.goto("/");
  await hydrated(page);
  await expect(page.getByTestId("apply-stats")).toBeVisible();
  await page.goto("/outreach");
  await hydrated(page);
  await expect(page.getByTestId("outreach-page")).toBeVisible();
  expect(pageErrors).toEqual([]);
});
