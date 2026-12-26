import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { login } from "./helpers";

test("Gmail sync triggers on page reload, Inbox header navigation, manual button, and finishes in background after leaving Inbox", async ({ page }) => {
  test.skip(Boolean(process.env.BASE_URL), "Intercepts /api/emails/sync on the local test server only");
  let syncCalls = 0;
  let releaseDelayedSync: (() => void) | null = null;
  let delayedCompleted = false;

  await page.route("**/api/emails/sync", async (route) => {
    syncCalls += 1;
    const callNum = syncCalls;
    if (callNum === 3) {
      // Simulate a slow Gmail check while the user navigates away to /board.
      await new Promise<void>((resolve) => { releaseDelayedSync = resolve; });
      delayedCompleted = true;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        scanned: 12,
        inserted: callNum,
        matched: 1,
        changed: 0,
        filled: 0,
        pending: 0,
        lastSync: new Date().toISOString(),
      }),
    });
  });

  await login(page);
  // 1. Initial load / reload triggers Gmail sync automatically.
  await expect.poll(() => syncCalls).toBe(1);

  // 2. Clicking the Inbox header option triggers a Gmail check.
  await page.getByRole("link", { name: "Inbox" }).click();
  await expect(page).toHaveURL(/\/inbox/);
  await expect.poll(() => syncCalls).toBe(2);
  await expect(page.getByRole("status")).toContainText("Checked 12 emails · 2 new");

  // 3. Clicking Check Gmail manually starts a sync, and navigating away to Board does NOT cancel it.
  await page.getByTestId("inbox-check").click();
  await expect.poll(() => syncCalls).toBe(3);
  await expect(page.getByTestId("inbox-check")).toContainText("Checking Gmail…");

  await page.getByRole("link", { name: "Board" }).click();
  await expect(page).toHaveURL(/\/board/);

  // Complete the in-flight sync while on /board — it finishes cleanly in the background.
  expect(releaseDelayedSync).not.toBeNull();
  releaseDelayedSync!();
  await expect.poll(() => delayedCompleted).toBe(true);
});

test("Inbox distinguishes a stalled worker from queued mail and recovers after a failed poll", async ({ page }) => {
  test.skip(Boolean(process.env.BASE_URL), "Uses a seeded email and heartbeat in the isolated database");
  const schema = process.env.E2E_DB_SCHEMA || "test";
  if (!/^test[a-z0-9_]*$/.test(schema)) throw new Error("Explicit test schema required");
  const db = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false, connection: { search_path: `${schema},pg_catalog` } });
  let failNext = false, failed = false;
  await page.route("**/api/emails/sync", (route) => route.fulfill({
    json: { scanned: 1, inserted: 0, matched: 0, changed: 0, filled: 0, pending: 1 },
  }));
  await page.route((url) => url.pathname === "/api/emails", async (route) => {
    if (!failNext) return route.continue();
    failNext = false;
    failed = true;
    await route.fulfill({ status: 503 });
  });
  try {
    await login(page);
    await page.goto("/inbox");
    const pending = page.getByTestId("inbox-pending");
    await expect(pending).toHaveText("1 awaiting review · dot is offline");
    const email = page.getByTestId("inbox-mail").filter({ hasText: "Next steps for your application" });
    await expect(email).toContainText("Queued for review");

    failNext = true;
    await db`insert into meta(key) values ('email_triage_heartbeat')`;
    await expect(pending).toHaveText("1 awaiting review");
    expect(failed).toBe(true);

    await db`update emails set triage_state='failed' where gmail_msgid='1883000000000000004'`;
    await expect(pending).toHaveCount(0);
    await expect(email).toContainText("Review manually");
    const markedRead = page.waitForResponse((r) => new URL(r.url()).pathname.startsWith("/api/emails/") && r.request().method() === "PATCH");
    await email.click();
    await expect(page.getByTestId("inbox-reader")).toContainText("Could you share your availability this week?");
    expect((await markedRead).ok()).toBe(true);
  } finally {
    await db`update emails set triage_state='pending', needs_review=true where gmail_msgid='1883000000000000004'`;
    await db`delete from meta where key='email_triage_heartbeat'`;
    await db.end();
  }
});

test("Full-AI Inbox never drops WEINTERN/5D VDC/Cisco/Promotions and cloud fallback triages when dot is offline", async () => {
  test.skip(Boolean(process.env.BASE_URL), "Uses isolated test schema directly");
  const schema = process.env.E2E_DB_SCHEMA || "test";
  if (!/^test[a-z0-9_]*$/.test(schema)) throw new Error("Explicit test schema required");
  process.env.DB_SCHEMA = schema;

  const { matchJob } = await import("../src/lib/gmail-rules");
  const { runCloudEmailTriage } = await import("../src/lib/email-triage");
  const { runAs } = await import("../src/lib/tenant"); // code called directly has to say whose data it works on
  const asOwner = <T,>(fn: () => Promise<T>) => runAs({ owner: true, userId: null, username: "test-owner", schema }, fn);

  // 1. matchJob enriches without ever dropping any INBOX email (WEINTERN, 5D VDC, Cisco jobalerts, Promotions).
  const companies = [
    { id: "w1", name: "WEINTERN PRIVATE LIMITED" },
    { id: "d1", name: "5D VDC Services" },
    { id: "c1", name: "Cisco" },
  ];
  const jobs = [
    { id: "jw", companyId: "w1", title: "Full Stack Developer" },
    { id: "jd", companyId: "d1", title: "Jr. Frontend Engineer" },
    { id: "jc", companyId: "c1", title: "Software Engineer" },
  ];
  expect(matchJob("hr@weintern.online", "You’ve Been Selected as a Full Stack Web Developer Intern | Confirm Your Selection", "", companies, jobs)).toMatchObject({ jobId: "jw" });
  expect(matchJob("hr@5dvdc.com", "Welcome to 5D VDC SERVICES LLP", "", companies, jobs)).toMatchObject({ jobId: "jd" });
  expect(matchJob("hiring@jobalerts.cisco.com", "Your Cisco Journey Begins Here – Next Steps for YourApplication", "", companies, jobs)).toMatchObject({ jobId: "jc" });
  expect(matchJob("promo@store.example", "50% off sale newsletter", "promo text", companies, jobs)).toMatchObject({ jobId: null });

  // 2. Cloud fallback triages pending emails when dot's heartbeat is offline, strips noise HTML, and links via AI company_name.
  const db = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false, connection: { search_path: `${schema},pg_catalog` } });
  let tmpJobId: string | null = null;
  let tmpCompanyId: string | null = null;
  try {
    await db`delete from meta where key in ('email_triage_heartbeat', 'email_triage_cloud_at')`;
    const [co] = await db`insert into companies(name, name_norm) values ('WeIntern Cloud Test Pvt Ltd', 'weintern cloud test') returning id`;
    tmpCompanyId = String(co.id);
    const [jb] = await db`insert into jobs(company_id, title, stage, url) values (${co.id}, 'Full Stack Intern Test', 'applied', 'https://jobs.example/weintern-cloud-test') returning id`;
    tmpJobId = String(jb.id);
    const [sel] = await db`insert into emails(gmail_msgid,from_addr,subject,snippet,body_text,body_html,received_at,kind,needs_review,category,triage_state)
      values ('test-cloud-weintern','hr@weintern.online','Confirm Your Selection','You have been selected','You have been selected at WeIntern Cloud Test. Confirm selection.','<p>Confirm selection</p>',now(),'other',true,'action','pending') returning id`;
    const [noise] = await db`insert into emails(gmail_msgid,from_addr,subject,snippet,body_text,body_html,received_at,kind,needs_review,category,triage_state)
      values ('test-cloud-noise','promo@shop.example','50% off','Huge sale',${"x".repeat(3000)},'<html>big promo html</html>',now(),'other',true,'action','pending') returning id`;

    const res = await asOwner(() => runCloudEmailTriage({
      limit: 5,
      judgeFn: async (e) => {
        if (e.from_addr === "hr@weintern.online") {
          return { category: "action", kind: "offer", company_name: "WeIntern Cloud Test", summary: "Selection confirmation requested.", due: null, link: null };
        }
        return { category: "noise", kind: "other", company_name: null, summary: "Promotional sale email.", due: null, link: null };
      },
    }));
    expect(res.ran).toBe(true);
    expect(res.processed).toBeGreaterThanOrEqual(2);

    const [selAfter] = await db`select category, triage_state, summary, job_id, body_html from emails where id=${sel.id}`;
    expect(selAfter.category).toBe("action");
    expect(selAfter.triage_state).toBe("ai");
    expect(String(selAfter.job_id)).toBe(tmpJobId);
    expect(selAfter.body_html).toBe("<p>Confirm selection</p>");

    const [noiseAfter] = await db`select category, triage_state, summary, body_html, length(body_text)::int as tlen, needs_review from emails where id=${noise.id}`;
    expect(noiseAfter.category).toBe("noise");
    expect(noiseAfter.triage_state).toBe("ai");
    expect(noiseAfter.body_html).toBeNull();
    expect(noiseAfter.tlen).toBe(2000);
    expect(noiseAfter.needs_review).toBe(false);

    // 3. When dot's heartbeat IS fresh, cloud fallback defers to dot.
    await db`insert into meta(key, value) values ('email_triage_heartbeat', 'idle') on conflict (key) do update set value='idle', updated_at=now()`;
    const skipped = await asOwner(() => runCloudEmailTriage({ limit: 5, judgeFn: async () => { throw new Error("must not run while dot online"); } }));
    expect(skipped.ran).toBe(false);
    expect(skipped.engine).toBe("dot");
  } finally {
    await db`delete from emails where gmail_msgid in ('test-cloud-weintern','test-cloud-noise')`;
    if (tmpJobId) await db`delete from events where job_id=${tmpJobId}`;
    if (tmpJobId) await db`delete from jobs where id=${tmpJobId}`;
    if (tmpCompanyId) await db`delete from companies where id=${tmpCompanyId}`;
    await db`delete from meta where key in ('email_triage_heartbeat', 'email_triage_cloud_at')`;
    await db.end();
  }
});
