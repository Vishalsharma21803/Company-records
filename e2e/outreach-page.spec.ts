import { test, expect } from "@playwright/test";
import postgres from "postgres";
import { login } from "./helpers";

const schema = process.env.E2E_DB_SCHEMA || "test";
const db = () => postgres(process.env.DATABASE_URL!, { max: 1, prepare: false, connection: { search_path: `${schema},pg_catalog` } });
const item = (page: import("@playwright/test").Page, name: string) => page.getByTestId("outreach-item").filter({ hasText: name });

const linkedIn = (page: import("@playwright/test").Page, name: string) =>
  page.getByTestId("linkedin-contact").filter({ hasText: name });

test("P1 Email and LinkedIn use separate queues, referral-first with up to two active referrals per company", async ({ page }) => {
  const sql = db();
  let refThreeId: string | null = null;
  try {
    const [{ job_id }] = await sql`select job_id from referrals where name = 'Ref One'`;
    const [inserted] = await sql`insert into referrals(job_id, kind, name, title, linkedin_url, linkedin_message, connect_note, hook, created_at)
      values (${job_id}, 'referral', 'Ref Three', 'Software Engineer', 'https://linkedin.com/in/ref-three?trk=example', 'Hi Ref Three, would you refer me?', 'Hi Ref Three!', 'works with Node', now()) returning id`;
    refThreeId = String(inserted.id);

    await login(page);
    await page.getByRole("link", { name: "Outreach" }).first().click();
    await expect(page.getByTestId("outreach-mode")).toContainText("test mode");
    await expect(page.getByTestId("outreach-counter")).toContainText("emails today 0/40");
    await expect(item(page, "Ben Verified")).toHaveAttribute("data-state", "to_send");
    await expect(item(page, "Ref One")).toHaveCount(0);
    await page.getByRole("button", { name: "LinkedIn", exact: true }).click();
    await expect(page.getByRole("region", { name: "Email outreach" })).toHaveCount(0);
    await expect(page.getByTestId("outreach-mode")).toHaveCount(0);
    // Up to 2 active referrals per company appear directly in To connect, and referrals rank above hiring contacts.
    await expect(linkedIn(page, "Ref One")).toHaveAttribute("data-step", "new");
    await expect(linkedIn(page, "Ref Two")).toHaveAttribute("data-step", "new");
    await expect(linkedIn(page, "Ref One").getByRole("link", { name: "Open LinkedIn profile" })).toHaveAttribute("href", /linkedin\.com\/in\/ref-one\/$/);
    await expect(linkedIn(page, "Ref Three")).toHaveCount(0);
    const names = await page.getByTestId("linkedin-contact").allTextContents();
    expect(names.findIndex((t) => t.includes("Ref One"))).toBeLessThan(names.findIndex((t) => t.includes("Ben Verified")));
    expect(names.findIndex((t) => t.includes("Ref Two"))).toBeLessThan(names.findIndex((t) => t.includes("Ben Verified")));
    await page.getByRole("tab", { name: /Backup referrals/ }).click();
    await expect(linkedIn(page, "Ref Three")).toContainText("Suggested first contact: Ref One");
    const backup = linkedIn(page, "Ref Three");
    await expect(backup.getByRole("link", { name: "Open LinkedIn profile" })).toHaveAttribute("href", "https://www.linkedin.com/in/ref-three/");
    await expect(backup.getByRole("link", { name: "Open LinkedIn profile" })).toHaveAttribute("target", "_blank");
    await expect(linkedIn(page, "Ref Three").getByRole("button", { name: "Copy connection note" })).toBeVisible();
    await linkedIn(page, "Ref Three").getByRole("button", { name: "Copy connection note" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Connection note copied" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Hi Ref Three!");
    await expect(linkedIn(page, "Ref Three")).toHaveAttribute("data-step", "new");
    await expect(linkedIn(page, "Ref Three").getByRole("button", { name: "Mark request sent" })).toBeVisible();
    await backup.getByRole("button", { name: "Ref Three" }).click();
    const drawer = page.getByTestId("linkedin-contact-drawer");
    await expect(drawer.getByRole("link", { name: "Open LinkedIn", exact: true })).toHaveAttribute("href", "https://www.linkedin.com/in/ref-three/");
    await page.route("**/api/outreach", (route) => route.abort());
    await drawer.getByRole("button", { name: "Mark request sent" }).click();
    await expect(drawer.getByLabel("LinkedIn status")).toHaveValue("invited");
    await expect(page.getByRole("tab", { name: /Backup referrals/ })).toHaveAttribute("aria-selected", "true");
    await expect(backup).toHaveCount(0);
    await drawer.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("tab", { name: /Requests sent/ }).click();
    await expect(backup).toHaveAttribute("data-step", "invited");
    await page.unroute("**/api/outreach");
    await page.reload();
    await page.getByRole("button", { name: "LinkedIn", exact: true }).click();
    await page.getByRole("tab", { name: /Requests sent/ }).click();
    await expect(backup).toHaveAttribute("data-step", "invited");
    await sql`delete from app_settings where key = 'outreach_linkedin:ref-three'`;
    await page.reload();
    await page.getByRole("button", { name: "LinkedIn", exact: true }).click();
    await page.getByRole("button", { name: "Hiring contacts", exact: true }).click();
    await expect(linkedIn(page, "Asha Catchall")).toBeVisible();
    await expect(linkedIn(page, "Ref One")).toHaveCount(0);
    await page.getByRole("button", { name: "Referral contacts", exact: true }).click();
    await expect(linkedIn(page, "Ref One")).toBeVisible();
    await expect(linkedIn(page, "Ref Two")).toBeVisible();
    await expect(linkedIn(page, "Asha Catchall")).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("button", { name: "LinkedIn", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  } finally {
    await sql`delete from app_settings where key = 'outreach_linkedin:ref-three'`;
    if (refThreeId) await sql`delete from referrals where id = ${refThreeId}`;
    await sql.end();
  }
});

test("P2 Send email asks first, attaches the job's PDF, records in capture mode and moves the contact to Waiting", async ({ page }) => {
  await login(page); await page.goto("/outreach");
  await item(page, "Ben Verified").getByTestId("send-email").click();
  const dlg = page.getByTestId("send-dialog");
  await expect(dlg.getByTestId("send-mode")).toContainText("No email is delivered");
  await expect(dlg.getByTestId("send-attachment")).toContainText("vishal_sharma_vaiticka.pdf");
  await expect(dlg.getByTestId("send-count")).toContainText("0/40");
  await dlg.getByLabel("Message").fill("Hi Ben, I applied for the React Developer role. Thanks!");
  await dlg.getByTestId("send-now").click();
  await expect(page.getByRole("status").filter({ hasText: "Test mode: email recorded, not sent" })).toBeVisible();
  await expect(page.getByTestId("outreach-counter")).toContainText("emails today 1/40");
  const sql = db();
  try {
    const [e] = await sql`select e.mode, e.status, e.attachment_filename, e.body, r.status as rstatus, r.followup_at from outreach_emails e join referrals r on r.id = e.referral_id where r.name = 'Ben Verified'`;
    expect(e.mode).toBe("capture"); expect(e.status).toBe("sent"); expect(e.attachment_filename).toBe("vishal_sharma_vaiticka.pdf");
    expect(e.body).toContain("Hi Ben, I applied"); expect(e.rstatus).toBe("sent"); expect(e.followup_at).not.toBeNull();
  } finally { await sql.end(); }
  // one email per job: the other hiring contact on the same job can't be emailed
  await expect(item(page, "Asha Catchall").getByTestId("job-emailed")).toContainText("Already emailed Ben Verified");
  await expect(item(page, "Asha Catchall").getByTestId("send-email")).toHaveCount(0);
  await page.getByTestId("tab-waiting").click();
  await expect(item(page, "Ben Verified")).toBeVisible();
});

test("P3 server refuses unconfirmed, risky, duplicate and referral sends", async ({ page }) => {
  await login(page);
  const sql = db();
  try {
    const ids = Object.fromEntries((await sql`select name, id from referrals where name in ('Asha Catchall','Ben Verified','Ref One')`).map((r) => [r.name, r.id]));
    // self-contained: Ben's first email exists whether or not P2 ran first
    await sql`insert into outreach_emails(referral_id, job_id, kind, mode, status, to_addr, subject, body, sent_at)
      select id, job_id, 'first', 'capture', 'sent', email, 's', 'b', now() from referrals where name = 'Ben Verified'
      on conflict (referral_id, kind) where status in ('sending','sent') and kind in ('first','followup') do nothing`;
    const post = (data: object) => page.request.post("/api/outreach/send", { data });
    const base = { kind: "first", subject: "Hello", body: "Hi" };
    expect((await post({ ...base, referral_id: ids["Ben Verified"] })).status()).toBe(400);                      // no confirm
    const stale = await post({ ...base, referral_id: ids["Ben Verified"], confirm: true, expected_mode: "live" });
    expect(stale.status()).toBe(409); expect((await stale.json()).code).toBe("mode_changed");
    const risky = await post({ ...base, referral_id: ids["Asha Catchall"], confirm: true });
    expect(risky.status()).toBe(409); expect((await risky.json()).code).toBe("risky_confirm_required");
    const job = await post({ ...base, referral_id: ids["Asha Catchall"], confirm: true, confirm_risky: true });
    expect((await job.json()).code).toBe("job_already_emailed");
    expect((await post({ ...base, referral_id: ids["Ben Verified"], confirm: true })).status()).toBe(409);       // second click / retry
    expect((await (await post({ ...base, referral_id: ids["Ref One"], confirm: true })).json()).code).toBe("no_email");   // LinkedIn-only referral
    const [{ n }] = await sql`select count(*)::int as n from outreach_emails where mode = 'live'`;
    expect(n).toBe(0);                                                                                           // nothing ever went live
  } finally { await sql.end(); }
});

test("P4 follow-up due: send once, never twice", async ({ page }) => {
  await login(page); await page.goto("/outreach");
  await page.getByTestId("tab-followup").click();
  await item(page, "Cara Followup").getByTestId("send-followup").click();
  const dlg = page.getByTestId("send-dialog");
  await expect(dlg.getByLabel("Subject")).toHaveValue(/^Re: /);
  await expect(dlg.getByLabel("Message")).toHaveValue(/follow up on my application/);
  await dlg.getByTestId("send-now").click();
  await expect(page.getByRole("status").filter({ hasText: "Test mode" })).toBeVisible();
  await expect(item(page, "Cara Followup")).toHaveCount(0);
  const sql = db();
  try {
    const [{ id }] = await sql`select id from referrals where name = 'Cara Followup'`;
    const again = await page.request.post("/api/outreach/send", { data: { referral_id: id, kind: "followup", subject: "Re: x", body: "y", confirm: true } });
    expect(again.status()).toBe(409);
  } finally { await sql.end(); }
});

test("P5 LinkedIn invitation, acceptance, referral ask and response persist, stay on current tab, and leave email status unchanged", async ({ page }) => {
  await login(page);
  await page.goto("/outreach");
  await page.setViewportSize({ width: 390, height: 844 });
  const openLinkedIn = () => page.getByRole("button", { name: "LinkedIn", exact: true }).click();
  const tabs = page.getByRole("tablist", { name: "LinkedIn queue" });
  await openLinkedIn();
  // Marking Ref One sent keeps the user on "To connect" so they can immediately mark Ref Two sent too.
  await linkedIn(page, "Ref One").getByRole("button", { name: "Mark request sent" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Connection request recorded" })).toBeVisible();
  await expect(tabs.getByRole("tab", { name: /To connect/ })).toHaveAttribute("aria-selected", "true");
  await expect(linkedIn(page, "Ref One")).toHaveCount(0);
  await expect(linkedIn(page, "Ref Two")).toBeVisible();
  await linkedIn(page, "Ref Two").getByRole("button", { name: "Mark request sent" }).click();
  await expect(tabs.getByRole("tab", { name: /To connect/ })).toHaveAttribute("aria-selected", "true");
  await tabs.getByRole("tab", { name: /Requests sent/ }).click();
  await expect(linkedIn(page, "Ref One")).toHaveAttribute("data-step", "invited");
  await expect(linkedIn(page, "Ref Two")).toHaveAttribute("data-step", "invited");
  await page.reload();
  await openLinkedIn();
  await tabs.getByRole("tab", { name: /Requests sent/ }).click();
  // One-click "Connected & message sent" replaces separate "Mark connected" step; copy message is right on the card.
  await expect(linkedIn(page, "Ref One").getByRole("button", { name: "Mark connected" })).toHaveCount(0);
  await expect(linkedIn(page, "Ref One").getByRole("button", { name: "Copy referral message" })).toBeVisible();
  await linkedIn(page, "Ref One").getByRole("button", { name: "Connected & message sent" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Connection & message recorded" })).toBeVisible();
  await expect(tabs.getByRole("tab", { name: /Requests sent/ })).toHaveAttribute("aria-selected", "true");
  await expect(linkedIn(page, "Ref Two")).toBeVisible();
  await tabs.getByRole("tab", { name: /Waiting for reply/ }).click();
  await expect(linkedIn(page, "Ref One")).toHaveAttribute("data-step", "asked");
  await expect(linkedIn(page, "Ref One")).toContainText("Connected");
  await expect(linkedIn(page, "Ref One")).toContainText("follow up");
  await linkedIn(page, "Ref One").getByRole("button", { name: "Mark replied" }).click();
  await expect(tabs.getByRole("tab", { name: /Waiting for reply/ })).toHaveAttribute("aria-selected", "true");
  await tabs.getByRole("tab", { name: /^Replied \d/ }).click();
  await expect(linkedIn(page, "Ref One")).toHaveAttribute("data-step", "replied");
  await linkedIn(page, "Ref One").getByRole("button", { name: "Mark referred" }).click();
  await expect(tabs.getByRole("tab", { name: /^Replied \d/ })).toHaveAttribute("aria-selected", "true");
  await tabs.getByRole("tab", { name: /Referred \/ closed/ }).click();
  await expect(linkedIn(page, "Ref One")).toHaveAttribute("data-step", "referred");
  await tabs.getByRole("tab", { name: /Requests sent/ }).click();
  await expect(linkedIn(page, "Ref Two")).toBeVisible();
  await tabs.getByRole("tab", { name: /To connect/ }).click();
  await linkedIn(page, "Asha Catchall").getByRole("button", { name: "Mark request sent" }).click();
  await expect(tabs.getByRole("tab", { name: /To connect/ })).toHaveAttribute("aria-selected", "true");
  await tabs.getByRole("tab", { name: /Requests sent/ }).click();
  await expect(linkedIn(page, "Asha Catchall")).toBeVisible();
  await page.getByRole("button", { name: "Email", exact: true }).click();
  await expect(item(page, "Asha Catchall")).toHaveAttribute("data-state", "to_send");
  const sql = db();
  try {
    const [row] = await sql`select status from referrals where name = 'Ref One'`;
    expect(row.status).toBe("to_contact");
  } finally { await sql.end(); }
});

test("P6 daily limit of 40 is enforced by the server", async ({ page }) => {
  await login(page);
  const sql = db();
  try {
    const [{ job_id }] = await sql`select job_id from referrals where name = 'Asha Catchall'`;
    const made = await sql`insert into referrals(job_id, kind, name, email, email_status) select ${job_id}, 'recruiter', 'Cap ' || g, 'cap' || g || '@x.example', 'verified' from generate_series(1, 39) g returning id`;
    for (const r of made) await sql`insert into outreach_emails(referral_id, job_id, kind, mode, status, to_addr, subject, body, sent_at) values (${r.id}, null, 'first', 'capture', 'sent', 'x@x.example', 's', 'b', now())`;
    await page.goto("/outreach");
    await expect(page.getByTestId("outreach-counter")).toContainText(/emails today 4\d\/40|emails today 40\/40/);
    const [{ id: fresh }] = await sql`insert into referrals(job_id, kind, name, email, email_status) values ((select j.id from jobs j join companies c on c.id = j.company_id where c.name ilike 'Rohde%' limit 1), 'recruiter', 'Over Cap', 'over@x.example', 'verified') returning id`;
    const capped = await page.request.post("/api/outreach/send", { data: { referral_id: fresh, kind: "first", subject: "s", body: "b", confirm: true } });
    expect(capped.status()).toBe(429);
    await sql`delete from outreach_emails where referral_id in (select id from referrals where name like 'Cap %')`;
    await sql`delete from referrals where name like 'Cap %' or name = 'Over Cap'`;
  } finally { await sql.end(); }
});

test("P7 live sending needs the dashboard switch, the live database and Gmail; a test database can never go live", async ({ page }) => {
  process.env.DB_SCHEMA = schema;   // the import below must never resolve to the live schema
  const { sendMode, liveBlocker } = await import("../src/lib/outreach");
  const gmail = { GMAIL_ADDRESS: "a@b.c", GMAIL_APP_PASSWORD: "x", VERCEL_ENV: "production" };
  expect(sendMode(true, gmail, "public")).toBe("live");
  expect(sendMode(false, gmail, "public")).toBe("capture");
  expect(sendMode(true, { ...gmail, VERCEL_ENV: "preview" }, "public")).toBe("capture");
  expect(sendMode(true, { ...gmail, VERCEL_ENV: undefined }, "public")).toBe("capture");
  expect(sendMode(true, gmail, schema)).toBe("capture");
  expect(sendMode(true, {}, "public")).toBe("capture");
  expect(sendMode(true, { ...gmail, OUTREACH_SEND_MODE: "off" }, "public")).toBe("capture");
  expect(liveBlocker(gmail, schema)).toContain("test database");
  // UI: turning on asks first; on a test database it stays in test mode and explains why
  await login(page); await page.goto("/outreach");
  await expect(page.getByTestId("live-toggle")).toHaveAttribute("aria-checked", "false");
  await expect(page.getByTestId("live-toggle")).toBeDisabled();
  await expect(page.getByTestId("live-blocker")).toContainText("test database");
  expect((await page.request.put("/api/outreach/settings", { data: { live: true } })).status()).toBe(400);   // no confirm
  const on = await (await page.request.put("/api/outreach/settings", { data: { live: true, confirm: true } })).json();
  expect(on.live_switch).toBe(true); expect(on.mode).toBe("capture");
  await page.goto("/settings");
  await expect(page.getByTestId("email-sending-settings").getByTestId("outreach-mode")).toContainText("test mode");
  await expect(page.getByTestId("email-sending-settings").getByTestId("live-toggle")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("email-sending-settings").getByTestId("live-toggle").click();
  await expect(page.getByTestId("email-sending-settings").getByTestId("live-toggle")).toHaveAttribute("aria-checked", "false");
  const sql = db();
  try { const [{ n }] = await sql`select count(*)::int as n from outreach_emails where mode = 'live'`; expect(n).toBe(0); } finally { await sql.end(); }
});

test("P8 queue groups one person across jobs, ranks referrals above HR, allows up to 2 active referrals/company and releases backups after follow-up date", async () => {
  process.env.DB_SCHEMA = schema;
  const { buildQueue } = await import("../src/lib/outreach");
  const base = { kind: "referral", title: null, email: null, email_status: null, evidence: null, reason: null, hook: null, is_alumni: false, sent_at: null, followup_at: null,
    message: null, subject: null, linkedin_message: "hi", connect_note: null, company: "Acme", company_id: "c1", stage: "ready", applied_at: null, job_url: null,
    resume_filename: null, first_email_at: null, followup_email_at: null, job_emailed_by: null };
  const rows = [
    { ...base, id: "1", job_id: "j1", job_title: "FE", name: "Amy", linkedin_url: "https://in.linkedin.com/in/amy", status: "sent", followup_at: "2026-12-20", created_at: "1" },
    { ...base, id: "2", job_id: "j2", job_title: "BE", name: "Amy", linkedin_url: "https://www.linkedin.com/in/amy/", status: "to_contact", created_at: "2" },
    { ...base, id: "3", job_id: "j1", job_title: "FE", name: "Raj", linkedin_url: "https://www.linkedin.com/in/raj", status: "to_contact", created_at: "3" },
    { ...base, id: "4", job_id: "j1", job_title: "FE", name: "Sam", linkedin_url: "https://www.linkedin.com/in/sam", status: "to_contact", created_at: "4" },
    { ...base, id: "5", job_id: "j1", job_title: "FE", kind: "recruiter", stage: "applied", name: "Hannah HR", linkedin_url: "https://www.linkedin.com/in/hannah-hr", status: "to_contact", created_at: "0" },
  ];
  const q1 = buildQueue(rows as never, "2026-12-14");
  expect(q1.filter((i) => i.primary.name === "Amy")).toHaveLength(1);
  expect(q1.find((i) => i.primary.name === "Amy")!.ids.sort()).toEqual(["1", "2"]);
  // 1 waiting (Amy) + 1 open slot (Raj) = 2 active referrals; 3rd referral (Sam) is queued as Backup.
  expect(q1.find((i) => i.primary.name === "Raj")!.state).toBe("to_send");
  expect(q1.find((i) => i.primary.name === "Sam")!.state).toBe("queued");
  // Referral (Raj, normal priority) still ranks above HR/Recruiter (Hannah HR, high priority).
  const toSend = q1.filter((i) => i.state === "to_send");
  expect(toSend.map((i) => i.primary.name)).toEqual(["Raj", "Hannah HR"]);
  // Once Amy's follow-up date passes, Sam is released to to_send.
  const q2 = buildQueue(rows as never, "2026-12-21");
  expect(q2.find((i) => i.primary.name === "Amy")!.state).toBe("followup");
  expect(q2.find((i) => i.primary.name === "Raj")!.state).toBe("to_send");
  expect(q2.find((i) => i.primary.name === "Sam")!.state).toBe("to_send");

  // Emailed referrals must stay in LinkedIn 'new' (To connect) instead of falsely entering 'asked' (Waiting for reply).
  const { buildLinkedInQueue } = await import("../src/lib/outreach");
  const liRows = [
    { ...base, id: "e1", job_id: "j1", job_title: "FE", name: "Emailed Ref", email: "emailed@acme.example", email_status: "verified", linkedin_url: "https://www.linkedin.com/in/emailed-ref", status: "sent", sent_at: "2026-12-30T08:00:00Z", first_email_at: "2026-12-30T08:00:00Z", created_at: "1" },
    { ...base, id: "e2", job_id: "j1", job_title: "FE", name: "Legacy LI Ref", email: null, linkedin_url: "https://www.linkedin.com/in/legacy-li-ref", status: "sent", sent_at: "2026-12-20T08:00:00Z", first_email_at: null, created_at: "2" },
    { ...base, id: "e3", job_id: "j1", job_title: "FE", name: "Saved Asked Ref", email: "both@acme.example", email_status: "verified", linkedin_url: "https://www.linkedin.com/in/saved-asked-ref", status: "sent", sent_at: "2026-12-28T08:00:00Z", first_email_at: "2026-12-26T08:00:00Z", created_at: "3" },
  ];
  const savedProgress = new Map([["saved-asked-ref", { step: "asked" as const, changed_at: "2026-12-28T09:00:00Z", connected_at: "2026-12-28T09:00:00Z", followup_at: "2027-01-04" }]]);
  const liQueue = buildLinkedInQueue(liRows as never, savedProgress, "2026-12-30");
  expect(liQueue.find((i) => i.primary.name === "Emailed Ref")!.progress.step).toBe("new");
  expect(liQueue.find((i) => i.primary.name === "Legacy LI Ref")!.progress.step).toBe("asked");
  expect(liQueue.find((i) => i.primary.name === "Saved Asked Ref")!.progress.step).toBe("asked");
});

test("P9 a job without a PDF uses the approved original and refuses to send when it is unavailable", async ({ page }) => {
  await login(page);
  const sql = db();
  try {
    const [job] = await sql`insert into jobs(company_id, title, stage, url)
      select company_id, 'Outreach PDF test role', 'applied', 'https://jobs.example/outreach-pdf-test' from jobs limit 1 returning id`;
    const [contact] = await sql`insert into referrals(job_id, kind, name, email, email_status, message)
      values (${job.id}, 'recruiter', 'Attachment Test', 'attachment@example.com', 'verified', 'Here is my résumé.') returning id`;
    const request = { referral_id: contact.id, kind: "first", subject: "Job application", body: "Here is my résumé.", confirm: true };
    await sql`update resumes set is_current = false where job_id is null and label = 'Original outreach resume'`;
    try {
      await page.goto("/outreach");
      await item(page, "Attachment Test").getByTestId("send-email").click();
      await expect(page.getByTestId("send-now")).toBeDisabled();
      const missing = await page.request.post("/api/outreach/send", { data: request });
      expect(missing.status()).toBe(409);
      expect((await missing.json()).code).toBe("missing_resume");
      const [log] = await sql`select count(*)::int as count from outreach_emails where referral_id = ${contact.id}`;
      expect(log.count).toBe(0);
    } finally {
      await sql`update resumes set is_current = true where job_id is null and label = 'Original outreach resume'`;
    }
    await page.goto("/outreach");
    await item(page, "Attachment Test").getByTestId("send-email").click();
    await expect(page.getByTestId("send-attachment")).toContainText("vishal_sharma_resume.pdf");
    await page.getByTestId("send-now").click();
    await expect(page.getByRole("status").filter({ hasText: "Test mode: email recorded, not sent" })).toBeVisible();
    const [logged] = await sql`select e.attachment_filename, r.label, substring(r.pdf for 5) = convert_to('%PDF-', 'UTF8') as is_pdf
      from outreach_emails e join resumes r on r.id=e.resume_id where e.referral_id=${contact.id}`;
    expect(logged).toMatchObject({ attachment_filename: "vishal_sharma_resume.pdf", label: "Original outreach resume", is_pdf: true });
  } finally { await sql.end(); }
});

test("P10 email-first: priority tag and filter, referral emails only to confirmed addresses", async ({ page }) => {
  const sql = db();
  try {
    await sql`delete from referrals where name in ('Rita Refmail','Rob Riskyref')`;
    const [{ job_id }] = await sql`select job_id from referrals where name = 'Ben Verified'`;
    await sql`insert into referrals(job_id, kind, name, title, linkedin_url, email, email_status, subject, message, hook) values
      (${job_id}, 'referral', 'Rita Refmail', 'SDE', 'https://www.linkedin.com/in/rita-refmail', 'rita@vaiticka.example', 'verified', 'Referral for React Developer at Vaiticka? — Vishal Sharma', 'Hi Rita, would you be open to referring me?', 'works with React'),
      (${job_id}, 'referral', 'Rob Riskyref', 'SDE', 'https://www.linkedin.com/in/rob-riskyref', 'rob@vaiticka.example', 'catch_all', null, null, 'SDE at Vaiticka')`;
    await login(page); await page.goto("/outreach");
    // a referral with a verified address shows in the Email queue, tagged High (same stack); the risky one doesn't
    await expect(item(page, "Rita Refmail")).toHaveAttribute("data-kind", "referral");
    await expect(item(page, "Rita Refmail").getByTestId("priority-badge")).toHaveAttribute("data-priority", "high");
    await expect(item(page, "Rob Riskyref")).toHaveCount(0);
    // filter: High keeps Rita, Normal hides her; nobody is removed with All
    await page.getByTestId("priority-filter").selectOption("normal");
    await expect(item(page, "Rita Refmail")).toHaveCount(0);
    await page.getByTestId("priority-filter").selectOption("high");
    await expect(item(page, "Rita Refmail")).toBeVisible();
    for (const b of await page.getByTestId("outreach-item").getByTestId("priority-badge").all()) await expect(b).toHaveAttribute("data-priority", "high");
    await page.getByTestId("priority-filter").selectOption("all");
    // referral email goes out (captured in tests) even though a hiring contact may already have been emailed about the same job
    await item(page, "Rita Refmail").getByTestId("send-email").click();
    const dlg = page.getByTestId("send-dialog");
    await expect(dlg.getByLabel("Subject")).toHaveValue(/^Referral for /);
    await dlg.getByTestId("send-now").click();
    await expect(page.getByRole("status").filter({ hasText: "Test mode" })).toBeVisible();
    const [e] = await sql`select e.mode from outreach_emails e join referrals r on r.id = e.referral_id where r.name = 'Rita Refmail'`;
    expect(e.mode).toBe("capture");
    const [{ id: robId }] = await sql`select id from referrals where name = 'Rob Riskyref'`;
    const risky = await page.request.post("/api/outreach/send", { data: { referral_id: robId, kind: "first", subject: "s", body: "b", confirm: true, confirm_risky: true } });
    expect(risky.status()).toBe(400); expect((await risky.json()).code).toBe("referral_unverified");
    // LinkedIn view: both still listed with their tags, and the priority filter works there too
    await page.getByRole("button", { name: "LinkedIn", exact: true }).click();
    await page.getByTestId("priority-filter").selectOption("normal");
    await expect(page.getByTestId("linkedin-contact").getByTestId("priority-badge").filter({ has: page.locator('[data-priority="high"]') })).toHaveCount(0);
    for (const b of await page.getByTestId("linkedin-contact").getByTestId("priority-badge").all()) await expect(b).toHaveAttribute("data-priority", "normal");
    const [{ n }] = await sql`select count(*)::int as n from outreach_emails where mode = 'live'`;
    expect(n).toBe(0);
  } finally {
    await sql`delete from outreach_emails where referral_id in (select id from referrals where name in ('Rita Refmail','Rob Riskyref'))`;
    await sql`delete from referrals where name in ('Rita Refmail','Rob Riskyref')`;
    await sql.end();
  }
});

test("P11 Outreach clearly shows job title and Applied vs Not-applied status, and warns before emailing unapplied jobs", async ({ page }) => {
  const sql = db(); // other specs mark Riya as sent or replied; this one starts with her still to be written to
  try { await sql`update referrals set status='to_contact', sent_at=null, followup_at=null where name='Riya Recruiter'`; } finally { await sql.end(); }
  await login(page);
  await page.goto("/outreach");

  // 1. Applied job (Asha Catchall -> Vaiticka React Developer, still in To send) shows green Applied pill.
  const asha = item(page, "Asha Catchall");
  await expect(asha.getByTestId("item-jobs")).toContainText("React Developer");
  await expect(asha.getByTestId("job-apply-status")).toHaveAttribute("data-applied", "true");
  await expect(asha.getByTestId("job-apply-status")).toContainText("Applied");

  // 2. Not-yet-applied job (Riya Recruiter -> Postman Software Engineer, stage Tailoring) shows amber Not applied yet pill.
  const riya = item(page, "Riya Recruiter");
  await expect(riya.getByTestId("item-jobs")).toContainText("Software Engineer");
  await expect(riya.getByTestId("job-apply-status")).toHaveAttribute("data-applied", "false");
  await expect(riya.getByTestId("job-apply-status")).toContainText("Not applied yet · Tailoring");

  // 3. Stage filter separates Applied only vs Not applied yet.
  await page.getByLabel("Job stage").selectOption("not_applied");
  await expect(riya).toBeVisible();
  await expect(asha).toHaveCount(0);
  await page.getByLabel("Job stage").selectOption("applied_any");
  await expect(asha).toBeVisible();
  await expect(riya).toHaveCount(0);
  await page.getByLabel("Job stage").selectOption("all");

  // 4. SendEmailDialog on an unapplied job shows the job, amber warning, and keeps Send now disabled until confirmed.
  await riya.getByTestId("send-email").click();
  const dlg = page.getByTestId("send-dialog");
  await expect(dlg.getByTestId("send-job-status")).toHaveAttribute("data-applied", "false");
  await expect(dlg.getByTestId("send-job-status")).toContainText("Software Engineer");
  await expect(dlg.getByTestId("not-applied-warning")).toBeVisible();
  await expect(dlg.getByTestId("send-now")).toBeDisabled();
  await dlg.getByTestId("confirm-not-applied").check();
  await expect(dlg.getByTestId("send-now")).toBeEnabled();
  await dlg.getByRole("button", { name: "Cancel" }).click();

  // 5. LinkedIn tab also shows Applied vs Not applied yet badges clearly.
  await page.getByRole("button", { name: "LinkedIn", exact: true }).click();
  await expect(linkedIn(page, "Ben Verified").getByTestId("job-apply-status")).toHaveAttribute("data-applied", "true");
  await expect(linkedIn(page, "Riya Recruiter").getByTestId("job-apply-status")).toHaveAttribute("data-applied", "false");
});

test("P12 Send all emails (Email-only) deduplicates per job, guards unapplied jobs, sends in capture mode and updates the queue", async ({ page }) => {
  const sql = db();
  const createdJobIds: string[] = [];
  try {
    const [{ company_id }] = await sql`select company_id from jobs limit 1`;
    const [jobA] = await sql`insert into jobs(company_id, title, stage, applied_at, url)
      values (${company_id}, 'Bulk Test FE', 'applied', now(), 'https://jobs.example/bulk-fe') returning id`;
    const [jobB] = await sql`insert into jobs(company_id, title, stage, applied_at, url)
      values (${company_id}, 'Bulk Test BE', 'applied', now(), 'https://jobs.example/bulk-be') returning id`;
    const [jobC] = await sql`insert into jobs(company_id, title, stage, url)
      values (${company_id}, 'Bulk Test Draft', 'ready', 'https://jobs.example/bulk-draft') returning id`;
    createdJobIds.push(jobA.id, jobB.id, jobC.id);

    await sql`insert into referrals(job_id, kind, name, title, email, email_status, subject, message) values
      (${jobA.id}, 'recruiter', 'Bulk Catchall', 'Recruiter', 'bulk-catchall@example.com', 'catch_all', 'Application for Bulk Test FE', 'Hi Bulk Catchall, applied for FE.'),
      (${jobA.id}, 'hiring_manager', 'Bulk Verified One', 'EM', 'bulk-one@example.com', 'verified', 'Application for Bulk Test FE', 'Hi Bulk Verified One, applied for FE.'),
      (${jobB.id}, 'recruiter', 'Bulk Verified Two', 'Recruiter', 'bulk-two@example.com', 'verified', 'Application for Bulk Test BE', 'Hi Bulk Verified Two, applied for BE.'),
      (${jobC.id}, 'recruiter', 'Bulk Unapplied', 'Recruiter', 'bulk-unapplied@example.com', 'verified', 'Application for Bulk Test Draft', 'Hi Bulk Unapplied, interested in Draft.')`;

    await login(page);
    await page.goto("/outreach");

    // 1. Filter by "Bulk" — button respects active filters and deduplicates same-job contacts (4 rows -> 3 unique jobs).
    await page.getByLabel("Search outreach").fill("Bulk");
    const sendAllBtn = page.getByTestId("send-all-emails");
    await expect(sendAllBtn).toBeVisible();
    await expect(sendAllBtn).toContainText("Send all emails (3)");

    // 2. Never shown on LinkedIn (Email-only).
    await page.getByRole("button", { name: "LinkedIn", exact: true }).click();
    await expect(page.getByTestId("send-all-emails")).toHaveCount(0);
    await page.getByRole("button", { name: "Email", exact: true }).click();
    await expect(sendAllBtn).toContainText("Send all emails (3)");

    // 3. Mobile viewport check: no horizontal overflow with the new button.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(sendAllBtn).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.setViewportSize({ width: 1280, height: 800 });

    // 4. Open confirmation dialog: prefers verified over catch-all on Job A, notes skipped same-job, blocks until unapplied handled.
    await sendAllBtn.click();
    const dlg = page.getByTestId("send-all-dialog");
    await expect(dlg).toBeVisible();
    await expect(dlg.getByTestId("send-all-mode")).toContainText("Test mode");
    await expect(dlg.getByTestId("send-all-skipped-note")).toContainText("1 skipped (one email per job per contact type)");
    await expect(dlg.getByTestId("send-all-list")).toContainText("Bulk Verified One");
    await expect(dlg.getByTestId("send-all-list")).toContainText("Bulk Verified Two");
    await expect(dlg.getByTestId("send-all-list")).toContainText("Bulk Unapplied");
    await expect(dlg.getByTestId("send-all-list")).not.toContainText("Bulk Catchall");

    // Disabled while unapplied job is checked without confirmation; 1-click "Uncheck not-applied" enables sending the 2 applied ones.
    await expect(dlg.getByTestId("send-all-now")).toBeDisabled();
    await dlg.getByTestId("bulk-skip-not-applied").click();
    await expect(dlg.getByTestId("send-all-now")).toBeEnabled();
    await expect(dlg.getByTestId("send-all-now")).toContainText("Send all 2 emails");

    // 5. Run batch in capture mode and verify progress + DB state.
    await dlg.getByTestId("send-all-now").click();
    await expect(dlg.getByTestId("send-all-done")).toBeVisible();
    await expect(dlg.getByTestId("send-all-progress")).toContainText("Finished: 2 sent");
    await expect(dlg.getByTestId("send-all-row").filter({ hasText: "Bulk Verified One" })).toHaveAttribute("data-status", "sent");
    await expect(dlg.getByTestId("send-all-row").filter({ hasText: "Bulk Verified Two" })).toHaveAttribute("data-status", "sent");
    await dlg.getByTestId("send-all-done").click();

    const sentRows = await sql`select r.name, e.mode, e.status, e.attachment_filename
      from outreach_emails e join referrals r on r.id = e.referral_id
      where r.job_id = any(${createdJobIds}::uuid[]) order by r.name`;
    expect(sentRows.map((r) => r.name)).toEqual(["Bulk Verified One", "Bulk Verified Two"]);
    for (const row of sentRows) {
      expect(row.mode).toBe("capture");
      expect(row.status).toBe("sent");
      expect(row.attachment_filename).toBeTruthy();
    }
    const [{ liveCount }] = await sql`select count(*)::int as "liveCount" from outreach_emails where mode = 'live'`;
    expect(liveCount).toBe(0);

    // 6. Queue updated: both sent contacts moved out of To send; only Bulk Catchall (blocked) and Bulk Unapplied remain.
    await expect(page.getByTestId("outreach-item")).toHaveCount(2);
    await expect(item(page, "Bulk Verified Two")).toHaveCount(0);
    await expect(item(page, "Bulk Catchall").getByTestId("job-emailed")).toContainText("Already emailed Bulk Verified One");
    await expect(item(page, "Bulk Catchall").getByTestId("send-email")).toHaveCount(0);
    await expect(page.getByTestId("send-all-emails")).toContainText("Send all emails (1)");
    await page.getByTestId("tab-waiting").click();
    await expect(item(page, "Bulk Verified One")).toBeVisible();
    await expect(item(page, "Bulk Verified Two")).toBeVisible();
  } finally {
    if (createdJobIds.length) {
      await sql`delete from outreach_emails where job_id = any(${createdJobIds}::uuid[])`;
      await sql`delete from referrals where job_id = any(${createdJobIds}::uuid[])`;
      await sql`delete from events where job_id = any(${createdJobIds}::uuid[])`;
      await sql`delete from jobs where id = any(${createdJobIds}::uuid[])`;
    }
    await sql.end();
  }
});

test("P13 Clickable email links render in Outreach preview, Send dialog, HTML part and readable plain-text fallback", async ({ page }) => {
  const { emailToHtml, emailToPlainText, parseEmailSegments } = await import("../src/lib/email-links");
  const sample =
    "Hi Rahul,\n\nHope your week's going well!\n\nFor a quick peek: [Portfolio](https://portfolio-vishal-six.vercel.app) | [Resume](https://drive.google.com/file/d/abc/view) | [Job post](https://jobs.example/role-1)\n\nIgnore unsafe [Bad](javascript:alert(1)) & <b>tag</b>";
  const html = emailToHtml(sample);
  expect(html).toContain('<a href="https://portfolio-vishal-six.vercel.app/"');
  expect(html).toContain(">Portfolio</a>");
  expect(html).toContain('<a href="https://drive.google.com/file/d/abc/view"');
  expect(html).toContain(">Resume</a>");
  expect(html).toContain('<a href="https://jobs.example/role-1"');
  expect(html).toContain(">Job post</a>");
  expect(html).not.toContain('href="javascript:');
  expect(html).toContain("[Bad](javascript:alert(1))");
  expect(html).toContain("&lt;b&gt;tag&lt;/b&gt;");
  const plain = emailToPlainText(sample);
  expect(plain).toContain("Portfolio (https://portfolio-vishal-six.vercel.app/)");
  expect(plain).toContain("Resume (https://drive.google.com/file/d/abc/view)");
  expect(plain).not.toContain("[Portfolio](");
  expect(parseEmailSegments(sample).filter((s) => s.type === "link")).toHaveLength(3);

  const sql = db();
  let createdJobId: string | null = null;
  try {
    const [{ company_id }] = await sql`select company_id from jobs limit 1`;
    const [job] = await sql`insert into jobs(company_id, title, stage, applied_at, url)
      values (${company_id}, 'Clickable Link Test Role', 'applied', now(), 'https://jobs.example/click-role') returning id`;
    createdJobId = String(job.id);
    const mdBody =
      "Hi LinkTester,\n\nHope your week's going well!\n\nFor a quick peek: [Portfolio](https://portfolio-vishal-six.vercel.app) | [Resume](https://drive.google.com/file/d/abc/view) | [Job post](https://jobs.example/click-role)";
    await sql`insert into referrals(job_id, kind, name, title, email, email_status, subject, message)
      values (${job.id}, 'referral', 'Link Tester', 'SDE-1', 'linktester@example.com', 'verified', 'Referral for Clickable Link Test Role? | Vishal Sharma', ${mdBody})`;

    await login(page);
    await page.goto("/outreach");
    const row = item(page, "Link Tester");
    await row.getByTestId("toggle-item").click();
    const draftPreview = row.getByTestId("email-draft-preview");
    await expect(draftPreview.getByRole("link", { name: "Portfolio" })).toHaveAttribute("href", "https://portfolio-vishal-six.vercel.app/");
    await expect(draftPreview.getByRole("link", { name: "Resume" })).toHaveAttribute("href", "https://drive.google.com/file/d/abc/view");
    await expect(draftPreview.getByRole("link", { name: "Job post" })).toHaveAttribute("href", "https://jobs.example/click-role");

    await row.getByTestId("send-email").click();
    const dlg = page.getByTestId("send-dialog");
    const dlgPreview = dlg.getByTestId("email-link-preview");
    await expect(dlgPreview).toBeVisible();
    await expect(dlgPreview.getByRole("link", { name: "Portfolio" })).toHaveAttribute("href", "https://portfolio-vishal-six.vercel.app/");
    await expect(dlgPreview.getByRole("link", { name: "Job post" })).toHaveAttribute("href", "https://jobs.example/click-role");

    // Verify network drop on SendEmailDialog never gets stuck spinning: clears busy state and shows safe-to-retry error.
    await page.route("**/api/outreach/send", (route) => route.abort("failed"));
    await dlg.getByTestId("send-now").click();
    await expect(dlg.getByTestId("send-error")).toContainText("Connection error");
    await expect(dlg.getByTestId("send-now")).toBeEnabled();
    await page.unroute("**/api/outreach/send");

    // Verify HTTP 504 HTML gateway error also stops spinner cleanly and displays HTTP status.
    await page.route("**/api/outreach/send", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 504, contentType: "text/html", body: "<html>Gateway Timeout</html>" })
        : route.continue(),
    );
    await dlg.getByTestId("send-now").click();
    await expect(dlg.getByTestId("send-error")).toContainText("HTTP 504");
    await expect(dlg.getByTestId("send-now")).toBeEnabled();
    await page.unroute("**/api/outreach/send");

    await dlg.getByRole("button", { name: "Cancel" }).click();
  } finally {
    if (createdJobId) {
      await sql`delete from outreach_emails where job_id = ${createdJobId}`;
      await sql`delete from referrals where job_id = ${createdJobId}`;
      await sql`delete from jobs where id = ${createdJobId}`;
    }
    await sql.end();
  }
});

test("P14 Dropped response after server delivery reconciles via GET /api/outreach/send in both single and bulk send without vanishing rows", async ({ page }) => {
  const sql = db();
  const createdJobIds: string[] = [];
  try {
    const [{ company_id }] = await sql`select company_id from jobs limit 1`;
    const [j1] = await sql`insert into jobs(company_id, title, stage, applied_at, url)
      values (${company_id}, 'Drop Reconcile Single', 'applied', now(), 'https://jobs.example/drop-single') returning id`;
    const [j2] = await sql`insert into jobs(company_id, title, stage, applied_at, url)
      values (${company_id}, 'Drop Reconcile Bulk A', 'applied', now(), 'https://jobs.example/drop-bulk-a') returning id`;
    const [j3] = await sql`insert into jobs(company_id, title, stage, applied_at, url)
      values (${company_id}, 'Drop Reconcile Bulk B', 'applied', now(), 'https://jobs.example/drop-bulk-b') returning id`;
    createdJobIds.push(j1.id, j2.id, j3.id);

    await sql`insert into referrals(job_id, kind, name, title, email, email_status, subject, message) values
      (${j1.id}, 'referral', 'Drop Single', 'SDE-1', 'drop-single@example.com', 'verified', 'Referral Single | Vishal Sharma', 'Hi Drop Single, test.'),
      (${j2.id}, 'referral', 'Drop Bulk One', 'SDE-1', 'drop-bulk1@example.com', 'verified', 'Referral Bulk 1 | Vishal Sharma', 'Hi Drop Bulk One, test.'),
      (${j3.id}, 'recruiter', 'Drop Bulk Two', 'Recruiter', 'drop-bulk2@example.com', 'verified', 'Role Bulk 2 | Vishal Sharma', 'Hi Drop Bulk Two, test.')`;

    await login(page);
    await page.goto("/outreach");

    // 1. Single SendEmailDialog: forward POST so server records sent, then drop response -> reconciles cleanly, closes modal, never spins forever.
    await page.route("**/api/outreach/send", async (route) => {
      if (route.request().method() === "POST") {
        await route.fetch();
        await route.abort("connectionreset");
        return;
      }
      await route.continue();
    });
    await item(page, "Drop Single").getByTestId("send-email").click();
    const dlg = page.getByTestId("send-dialog");
    await dlg.getByTestId("send-now").click();
    await expect(dlg).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: /email recorded|confirmed after connection drop/i })).toBeVisible();
    await expect(item(page, "Drop Single")).toHaveCount(0);

    // 2. Bulk SendAllEmailsDialog: drop response on first email after server delivery, succeed on second -> BOTH show sent AND stay visible after reload() finishes.
    await page.unroute("**/api/outreach/send");
    let postNum = 0;
    await page.route("**/api/outreach/send", async (route) => {
      if (route.request().method() === "POST") {
        postNum++;
        if (postNum === 1) {
          await route.fetch();
          await route.abort("connectionreset");
          return;
        }
      }
      await route.continue();
    });
    await page.getByLabel("Search outreach").fill("Drop Bulk");
    await page.getByTestId("send-all-emails").click();
    const bulkDlg = page.getByTestId("send-all-dialog");
    await bulkDlg.getByTestId("send-all-now").click();
    await expect(bulkDlg.getByTestId("send-all-done")).toBeVisible();
    // Wait long enough for background reload() to complete, proving snapshotTargets keeps sent rows visible!
    await page.waitForTimeout(800);
    await expect(bulkDlg.getByTestId("send-all-progress")).toContainText("Finished: 2 sent");
    await expect(bulkDlg.getByTestId("send-all-row").filter({ hasText: "Drop Bulk One" })).toHaveAttribute("data-status", "sent");
    await expect(bulkDlg.getByTestId("send-all-row").filter({ hasText: "Drop Bulk Two" })).toHaveAttribute("data-status", "sent");
    await bulkDlg.getByTestId("send-all-done").click();
    await page.unroute("**/api/outreach/send");
  } finally {
    if (createdJobIds.length) {
      await sql`delete from outreach_emails where job_id = any(${createdJobIds}::uuid[])`;
      await sql`delete from referrals where job_id = any(${createdJobIds}::uuid[])`;
      await sql`delete from events where job_id = any(${createdJobIds}::uuid[])`;
      await sql`delete from jobs where id = any(${createdJobIds}::uuid[])`;
    }
    await sql.end();
  }
});
