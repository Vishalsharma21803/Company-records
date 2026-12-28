import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { hydrated, login } from "./helpers";

const schema = process.env.E2E_DB_SCHEMA || "test";
const db = () => postgres(process.env.DATABASE_URL!, { prepare: false, max: 1, connection: { search_path: `${schema},pg_catalog` } });

test("T1 unit tests: outreachDncCheck, parseCoachOutput, Gmail bounce/OOO/quote helpers, buildQueue Replied & profile redaction", async () => {
  process.env.DB_SCHEMA = schema;
  const { outreachDncCheck } = await import("../src/lib/dnc");
  const { parseCoachOutput, outreachProfileText, normalizeReplySubject } = await import("../src/lib/outreach-coach");
  const { extractMessageIds, isBounceEmail, isAutoReplyEmail, stripQuotedEmail } = await import("../src/lib/gmail-sync");
  const { buildQueue, contactKey } = await import("../src/lib/outreach");
  const { EMPTY_PROFILE } = await import("../src/lib/settings");

  // 1. outreachDncCheck: sentence-ending periods, clause-level disclaimers, jobTitle masking, bare "no" NOT bypassing, C++/.NET
  expect(outreachDncCheck("I build production backends in Python.")).toContain("python");
  expect(outreachDncCheck("We use Redis.")).toContain("redis");
  expect(outreachDncCheck("Deployed on Kubernetes.")).toContain("kubernetes");
  expect(outreachDncCheck("No worries! I have solid Python experience.")).toContain("python");
  expect(outreachDncCheck("I haven't used Kubernetes in production yet, though I deploy Docker containers.")).toEqual([]);
  expect(outreachDncCheck("Applying for the Next.js Developer role with React and TypeScript.", { jobTitle: "Next.js Developer" })).toEqual([]);
  expect(outreachDncCheck("Applying for the Next.js Developer role. I build Next.js apps daily.", { jobTitle: "Next.js Developer" })).toContain("next.js");
  expect(outreachDncCheck("Currently building PRDock with Redis.", { allowPrdockRedis: true })).toEqual([]);
  expect(outreachDncCheck("Currently building PRDock with Redis.", { allowPrdockRedis: false })).toContain("redis");
  expect(outreachDncCheck("I write C++ and .NET services.", { never: ["C++", ".NET"] }).sort()).toEqual([".net", "c++"]);

  // 2. parseCoachOutput: fenced JSON, LinkedIn markdown stripping, email markdown preservation, plain-prose fallback
  const liParsed = parseCoachOutput('```json\n{"reply_to_user":"Keep it crisp","draft":{"channel":"linkedin","subject":"Re: ignored","body":"See [Portfolio](https://portfolio-vishal-six.vercel.app) for demos."},"suggested_status":"replied","warnings":[]}\n```', "linkedin");
  expect(liParsed.reply_to_user).toBe("Keep it crisp");
  expect(liParsed.draft?.channel).toBe("linkedin");
  expect(liParsed.draft?.subject).toBeNull();
  expect(liParsed.draft?.body).not.toContain("[Portfolio](");
  expect(liParsed.draft?.body).toContain("https://portfolio-vishal-six.vercel.app");

  const emailParsed = parseCoachOutput('Here you go: {"reply_to_user":"Ready","draft":{"channel":"email","subject":"Re: SDE Role","body":"Check [Portfolio](https://example.com)."},"suggested_status":null,"warnings":[]}', "email");
  expect(emailParsed.draft?.body).toContain("[Portfolio](https://example.com)");
  expect(emailParsed.draft?.subject).toBe("Re: SDE Role");

  const proseParsed = parseCoachOutput("Wait until Monday morning IST before following up again.", "linkedin");
  expect(proseParsed.reply_to_user).toContain("Monday morning");
  expect(proseParsed.draft).toBeNull();

  expect(normalizeReplySubject("Re: Re: Full Stack Role", "Fallback")).toBe("Re: Full Stack Role");

  // 3. Gmail helpers: RFC IDs, bounces, OOO auto-replies, quoted chains
  expect(extractMessageIds(" <MSG1@Mail.Example>  <msg2@mail.example> <MSG1@mail.example> ")).toEqual(["<msg1@mail.example>", "<msg2@mail.example>"]);
  expect(isBounceEmail({ sender: "mailer-daemon@googlemail.com", subject: "Delivery Status Notification (Failure)" })).toBe(true);
  expect(isBounceEmail({ sender: "eng@company.com", subject: "Re: Referral", headers: [{ key: "content-type", value: "multipart/report; report-type=delivery-status" }] })).toBe(true);
  expect(isBounceEmail({ sender: "eng@company.com", subject: "Re: Referral" })).toBe(false);
  expect(isAutoReplyEmail({ subject: "Automatic reply: Out of office", headers: [] })).toBe(true);
  expect(isAutoReplyEmail({ subject: "Re: Referral", headers: [{ key: "auto-submitted", value: "auto-replied" }] })).toBe(true);
  expect(isAutoReplyEmail({ subject: "Re: Referral", headers: [{ key: "auto-submitted", value: "no" }] })).toBe(false);
  expect(stripQuotedEmail("Sure, send your resume!\n\nOn Mon, Dec 28, 2026 at 10:00 AM Vishal wrote:\n> Hi Rahul,\n> Applying for SDE")).toBe("Sure, send your resume!");

  // 4. contactKey trimming + buildQueue Replied split & needs_reply priority
  expect(contactKey("c1", { linkedin_url: null, email: "  Alice@Co.COM ", name: "Alice" })).toBe("c1|alice@co.com");
  const base = {
    kind: "referral", title: null, email: "x@co.com", email_status: "verified", evidence: null, reason: null, hook: null, is_alumni: false,
    sent_at: null, followup_at: null, message: null, subject: null, linkedin_message: "hi", connect_note: null, company: "Acme", company_id: "c1",
    stage: "applied", applied_at: "2026-12-28", job_url: null, resume_filename: null, first_email_at: null, followup_email_at: null, job_emailed_by: null,
  };
  const q = buildQueue([
    { ...base, id: "1", job_id: "j1", job_title: "FE", name: "Replied Already", linkedin_url: null, email: "r1@co.com", status: "replied", created_at: "1", needs_reply: false, last_message_at: "2026-12-28T10:00:00Z" },
    { ...base, id: "2", job_id: "j1", job_title: "FE", name: "Needs Reply Now", linkedin_url: null, email: "r2@co.com", status: "replied", created_at: "2", needs_reply: true, last_message_at: "2026-12-28T09:00:00Z" },
    { ...base, id: "3", job_id: "j1", job_title: "FE", name: "Referred Done", linkedin_url: null, email: "r3@co.com", status: "referred", created_at: "3" },
  ] as never, "2026-12-28");
  expect(q.filter((i) => i.state === "replied").map((i) => i.primary.name)).toEqual(["Needs Reply Now", "Replied Already"]);
  expect(q.filter((i) => i.state === "done").map((i) => i.primary.name)).toEqual(["Referred Done"]);

  // 5. Sensitive profile fields excluded from outreachProfileText
  const profText = outreachProfileText({
    ...EMPTY_PROFILE,
    full_name: "Vishal Sharma",
    city: "Mohali, Punjab",
    current_address: { line1: "Secret Street 42", line2: "Apt 9", city: "Mohali", state: "Punjab", postal_code: "160055", country: "India" },
    permanent_address: { line1: "Jhajhar Home", line2: "", city: "Bulandshahr", state: "UP", postal_code: "203203", country: "India" },
    gender: "Male",
    disability: "No",
    work_authorization: "Indian citizen",
    needs_sponsorship: "No",
    resume_link: "https://drive.google.com/file/d/test/view",
  });
  expect(profText).toContain("Vishal Sharma");
  expect(profText).toContain("https://drive.google.com/file/d/test/view");
  expect(profText).not.toContain("Secret Street 42");
  expect(profText).not.toContain("Jhajhar");
  expect(profText).not.toContain("203203");
  expect(profText).not.toContain("Male");
  expect(profText).not.toContain("Indian citizen");
});

test("T2 API security, no-unsent-seed, immutability, CSRF check, and contact re-keying", async ({ page }) => {
  await login(page);
  const sql = db();
  try {
    const [refOne] = await sql`select id from referrals where name = 'Ref One' limit 1`;
    expect(refOne).toBeTruthy();

    // Clean any leftover messages and ensure Ref One starts cleanly at 'new' regardless of prior specs
    await sql`delete from outreach_messages where referral_id = ${refOne.id}`;
    await page.request.post("/api/outreach/linkedin", { data: { id: refOne.id, step: "new" } });

    // 1. Unsent 'new' LinkedIn contact must NOT auto-seed unsent draft
    const t0 = await (await page.request.get(`/api/outreach/thread?referral_id=${refOne.id}`)).json();
    expect(t0.external_messages).toHaveLength(0);

    // 2. Mark LinkedIn 'asked' -> GET /api/outreach/thread seeds initial DM exactly once (idempotent on repeated GET)
    await page.request.post("/api/outreach/linkedin", { data: { id: refOne.id, step: "asked" } });
    const t1 = await (await page.request.get(`/api/outreach/thread?referral_id=${refOne.id}`)).json();
    const t2 = await (await page.request.get(`/api/outreach/thread?referral_id=${refOne.id}`)).json();
    expect(t1.external_messages).toHaveLength(1);
    expect(t2.external_messages).toHaveLength(1);
    const initialMsg = t1.external_messages[0];
    expect(initialMsg.source).toBe("initial");

    // 3. Initial seed can be PATCHed (fix what was actually sent) but CANNOT be DELETEd (prevents zombie resurrection)
    const patchOk = await page.request.patch(`/api/outreach/thread/message/${initialMsg.id}`, {
      data: { body: "Edited sent DM text", referral_id: refOne.id },
    });
    expect(patchOk.status()).toBe(200);
    const delInitial = await page.request.delete(`/api/outreach/thread/message/${initialMsg.id}?referral_id=${refOne.id}`);
    expect(delInitial.status()).toBe(404);

    // 4. Cross-origin Origin header is rejected with 403 on mutating thread endpoints
    const csrfRes = await page.request.post("/api/outreach/thread/message", {
      headers: { origin: "https://evil.example" },
      data: { referral_id: refOne.id, channel: "linkedin", direction: "inbound", body: "spoof" },
    });
    expect(csrfRes.status()).toBe(403);

    // 5. Re-keying test: email-only contact edited via PATCH /api/referrals/[id] re-keys BOTH outreach_messages and emails
    const [jobRow] = await sql`select id, company_id from jobs where not archived limit 1`;
    const [tempRef] = await sql`
      insert into referrals(job_id, kind, name, email, email_status, status)
      values (${jobRow.id}, 'referral', 'Rekey Test', 'old.rekey@co.example', 'verified', 'sent') returning id`;
    const oldKey = `${jobRow.company_id}|old.rekey@co.example`;
    const newKey = `${jobRow.company_id}|new.rekey@co.example`;
    await sql`insert into outreach_messages(contact_key, referral_id, job_id, scope, channel, direction, body, source)
      values (${oldKey}, ${tempRef.id}, ${jobRow.id}, 'external', 'email', 'inbound', 'Hello!', 'manual_paste')`;
    await sql`insert into emails(gmail_msgid, job_id, from_addr, subject, outreach_contact_key)
      values (${`rekey-test-${randomUUID()}`}, ${jobRow.id}, 'old.rekey@co.example', 'Re: Hi', ${oldKey})`;
    const rk = await page.request.patch(`/api/referrals/${tempRef.id}`, { data: { email: "new.rekey@co.example" } });
    expect(rk.status()).toBe(200);
    const [mAfter] = await sql`select contact_key from outreach_messages where referral_id = ${tempRef.id}`;
    const [eAfter] = await sql`select outreach_contact_key from emails where from_addr = 'old.rekey@co.example'`;
    expect(mAfter.contact_key).toBe(newKey);
    expect(eAfter.outreach_contact_key).toBe(newKey);

    // Cleanup
    await sql`delete from outreach_messages where referral_id in (${refOne.id}, ${tempRef.id})`;
    await sql`delete from emails where from_addr = 'old.rekey@co.example'`;
    await sql`delete from referrals where id = ${tempRef.id}`;
    await page.request.post("/api/outreach/linkedin", { data: { id: refOne.id, step: "new" } });
  } finally {
    await sql.end();
  }
});

test("T3 LinkedIn drawer Conversation & dot workflow: paste reply, Replied + Needs reply, coach loop, Copy & log sent, clear chat, 375px fit", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await login(page);
  await page.goto("/outreach");
  await hydrated(page);

  await page.getByRole("button", { name: "LinkedIn", exact: true }).click();
  const refOneCard = page.getByTestId("linkedin-contact").filter({ hasText: "Ref One" });
  await refOneCard.getByRole("button", { name: "Ref One" }).click();

  const drawer = page.getByTestId("linkedin-contact-drawer");
  await expect(drawer).toBeVisible();
  // Default tab for 'new' contact is Profile & Jobs
  await expect(drawer.getByTestId("drawer-tab-profile")).toHaveAttribute("aria-selected", "true");
  await drawer.getByTestId("drawer-tab-thread").click();
  await expect(drawer.getByTestId("outreach-thread-panel")).toBeVisible();

  // Paste inbound reply from Ref One
  await drawer.getByTestId("paste-reply-input").fill("Hey Vishal, sure! Share the job link and your email + resume.");
  await drawer.getByTestId("save-paste-btn").click();
  await expect(drawer.getByTestId("external-message").filter({ hasText: "Share the job link" })).toBeVisible();
  await expect(drawer.getByTestId("thread-needs-reply-badge")).toBeVisible();

  // Mock coach endpoint response for deterministic UI verification of feedback + draft + privacy
  await page.route("**/api/outreach/coach", async (route) => {
    const body = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      json: {
        ok: true,
        contact_key: "mock-key",
        saved_inbound: false,
        other_channel_waiting: null,
        provider: "dot (Claude)",
        model: "sonnet",
        fallback: null,
        result: {
          reply_to_user: "Kept it super crisp with your referral packet.",
          draft: {
            channel: "linkedin",
            subject: null,
            body: `Thanks a ton! Here are my details (${body.message ? "refined" : "draft"}): vishal2003ggg@gmail.com`,
          },
          suggested_status: null,
          warnings: [],
        },
        external_messages: [
          {
            id: randomUUID(), contact_key: "mock-key", referral_id: null, job_id: null, scope: "external",
            channel: "linkedin", direction: "inbound", subject: null,
            body: "Hey Vishal, sure! Share the job link and your email + resume.",
            draft_json: null, source: "manual_paste", external_msg_id: null, meta: null, created_at: new Date().toISOString(),
          },
        ],
        coach_messages: [
          {
            id: randomUUID(), contact_key: "mock-key", referral_id: null, job_id: null, scope: "coach",
            channel: "coach", direction: "user", subject: null, body: body.message || "Draft a reply",
            draft_json: null, source: "coach", external_msg_id: null, meta: null, created_at: new Date().toISOString(),
          },
          {
            id: randomUUID(), contact_key: "mock-key", referral_id: null, job_id: null, scope: "coach",
            channel: "coach", direction: "assistant", subject: null, body: "Kept it super crisp with your referral packet.",
            draft_json: null, source: "coach", external_msg_id: null, meta: null, created_at: new Date().toISOString(),
          },
        ],
        latest_draft: null,
        has_inbound_email: false,
        needs_reply: true,
      },
    });
  });

  await drawer.getByTestId("coach-input").fill("Make it short and include my email");
  await drawer.getByTestId("coach-send-btn").click();
  await expect(drawer.getByTestId("coach-message").filter({ hasText: "Kept it super crisp" })).toBeVisible();
  await expect(drawer.getByTestId("draft-body-input")).toHaveValue(/vishal2003ggg@gmail\.com/);
  await page.unroute("**/api/outreach/coach");

  // The server saves the answer but the browser loses the response: the panel must pick up the saved answer.
  let posts = 0;
  await page.route("**/api/outreach/coach", async (route) => {
    posts++;
    const body = route.request().postDataJSON();
    const conn = db();
    try {
      const [ref] = await conn`select id, job_id from referrals where id = ${body.referral_id}`;
      const [msg] = await conn`select contact_key from outreach_messages where referral_id = ${ref.id} and scope = 'external' limit 1`;
      const result = {
        reply_to_user: "Recovered after the drop.",
        draft: { channel: "linkedin", subject: null, body: "Recovered draft: vishal2003ggg@gmail.com" },
        suggested_status: null, warnings: [],
      };
      await route.abort("connectionreset");
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      await conn`insert into outreach_messages(contact_key, referral_id, job_id, scope, channel, direction, body, draft_json, source, meta)
        values (${msg.contact_key}, ${ref.id}, ${ref.job_id}, 'coach', 'coach', 'assistant', ${result.reply_to_user},
          ${conn.json(result)}, 'coach', ${conn.json({ client_turn_id: body.client_turn_id, provider: "dot-claude" })})`;
    } finally {
      await conn.end();
    }
  });
  await drawer.getByTestId("coach-input").fill("Try once more");
  await drawer.getByTestId("coach-send-btn").click();
  await expect(drawer.getByTestId("coach-recovering")).toBeVisible();
  await expect(drawer.getByTestId("coach-message").filter({ hasText: "Recovered after the drop." })).toBeVisible({ timeout: 20_000 });
  await expect(drawer.getByTestId("draft-body-input")).toHaveValue(/Recovered draft/);
  await expect(drawer.getByTestId("coach-input")).toHaveValue("");
  await expect(drawer.getByTestId("coach-error")).toHaveCount(0);
  expect(posts).toBe(1);
  await page.unroute("**/api/outreach/coach");

  // Copy & log sent -> appends outbound LinkedIn message and clears Needs reply
  await drawer.getByTestId("copy-and-log-sent-btn").click();
  await expect(drawer.getByTestId("external-message").filter({ hasText: "vishal2003ggg@gmail.com" })).toBeVisible();
  await expect(drawer.getByTestId("thread-needs-reply-badge")).toHaveCount(0);

  // Verify 375px mobile viewport inside Conversation & dot has zero overflow-x: auto horizontal scrolling
  await page.setViewportSize({ width: 375, height: 740 });
  expect(await drawer.evaluate((el) => [el, ...el.querySelectorAll("*")].filter((n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX === "auto").length)).toBe(0);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Close drawer -> verify Ref One is now on the separate "Replied" tab (not Referred / closed)
  await drawer.getByTestId("linkedin-drawer-close").click();
  const tabs = page.getByRole("tablist", { name: "LinkedIn queue" });
  await tabs.getByRole("tab", { name: /^Replied \d/ }).click();
  await expect(page.getByTestId("linkedin-contact").filter({ hasText: "Ref One" })).toBeVisible();

  // Reset Ref One back to clean fixture state
  const sql = db();
  try {
    const [r] = await sql`select id from referrals where name = 'Ref One' limit 1`;
    await sql`delete from outreach_messages where referral_id = ${r.id}`;
    await page.request.post("/api/outreach/linkedin", { data: { id: r.id, step: "new" } });
  } finally {
    await sql.end();
  }
  expect(pageErrors).toEqual([]);
});

test("T4 Email drawer multi-turn reply in capture mode: nested dialog Escape/Tab guard, attach_resume OFF default, idempotency, 0 live sends", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await login(page);
  await page.goto("/outreach");
  await hydrated(page);

  const benCard = page.getByTestId("outreach-item").filter({ hasText: "Ben Verified" });
  await benCard.getByRole("button", { name: "Ben Verified" }).click();
  const drawer = page.getByTestId("email-contact-drawer");
  await expect(drawer).toBeVisible();
  await drawer.getByTestId("drawer-tab-thread").click();
  await expect(drawer.getByTestId("outreach-thread-panel")).toBeVisible();

  // Log inbound email reply -> marks Ben Verified replied + Needs reply
  await drawer.getByTestId("paste-reply-input").fill("Thanks Vishal! Are you available for a quick intro call tomorrow?");
  await drawer.getByTestId("save-paste-btn").click();
  await expect(drawer.getByTestId("thread-needs-reply-badge")).toBeVisible();

  // Write reply draft and open nested SendEmailDialog WITHOUT closing the drawer
  await drawer.getByTestId("draft-body-input").fill("Hi Ben, yes — 4 PM IST tomorrow works great for me!");
  await drawer.getByTestId("review-and-send-reply-btn").click();
  const dlg = page.getByTestId("send-dialog");
  await expect(dlg).toBeVisible();
  await expect(drawer).toBeVisible();

  // Pressing Escape inside nested <dialog> closes ONLY the modal and keeps the underlying drawer open!
  await page.keyboard.press("Escape");
  await expect(dlg).toHaveCount(0);
  await expect(drawer).toBeVisible();

  // Reopen, verify Attach résumé PDF is unchecked by default, and send in capture mode
  await drawer.getByTestId("review-and-send-reply-btn").click();
  await expect(dlg).toBeVisible();
  await expect(dlg.getByTestId("attach-resume-checkbox")).not.toBeChecked();
  await expect(dlg.getByTestId("send-now")).toBeEnabled();
  await dlg.getByTestId("send-now").click();

  await expect(dlg).toHaveCount(0);
  await expect(drawer).toBeVisible();
  await expect(drawer.getByTestId("external-message").filter({ hasText: "4 PM IST tomorrow" })).toBeVisible();
  await expect(drawer.getByTestId("thread-needs-reply-badge")).toHaveCount(0);

  // Verify DB records + idempotency + unrelated job_id rejection + 0 live sends
  const sql = db();
  try {
    const [ben] = await sql`select id, job_id from referrals where name = 'Ben Verified' limit 1`;
    const replies = await sql`select kind, mode, status, attachment_filename, client_request_id from outreach_emails where referral_id = ${ben.id} and kind = 'reply'`;
    expect(replies).toHaveLength(1);
    expect(replies[0].mode).toBe("capture");
    expect(replies[0].status).toBe("sent");
    expect(replies[0].attachment_filename).toBeNull();
    expect(replies[0].client_request_id).toBeTruthy();

    // Drop-reconciliation GET with client_request_id returns sent
    const statusRes = await (await page.request.get(`/api/outreach/send?referral_id=${ben.id}&kind=reply&client_request_id=${replies[0].client_request_id}`)).json();
    expect(statusRes.status).toBe("sent");

    // Replaying same client_request_id is rejected with 409 duplicate
    const dupRes = await page.request.post("/api/outreach/send", {
      data: {
        referral_id: ben.id, kind: "reply", subject: "Re: Intro", body: "Dup", confirm: true,
        expected_mode: "capture", client_request_id: replies[0].client_request_id,
      },
    });
    expect(dupRes.status()).toBe(409);

    // Unrelated job_id is rejected with 400
    const [otherJob] = await sql`select id from jobs where id <> ${ben.job_id} limit 1`;
    const badJobRes = await page.request.post("/api/outreach/send", {
      data: {
        referral_id: ben.id, kind: "reply", job_id: otherJob.id, subject: "Re: Intro", body: "Test",
        confirm: true, expected_mode: "capture", client_request_id: randomUUID(),
      },
    });
    expect(badJobRes.status()).toBe(400);

    // Zero live emails ever sent on test database
    const [{ n }] = await sql`select count(*)::int as n from outreach_emails where mode = 'live'`;
    expect(n).toBe(0);

    // Reset Ben Verified back to clean fixture state
    await sql`delete from outreach_messages where referral_id = ${ben.id}`;
    await sql`delete from outreach_emails where referral_id = ${ben.id} and kind = 'reply'`;
    await sql`update referrals set status = 'to_contact', sent_at = null, followup_at = null where id = ${ben.id}`;
  } finally {
    await sql.end();
  }
  expect(pageErrors).toEqual([]);
});

test("T5 Conversation loading retries a dropped connection by itself and offers Try again when it stays down", async ({ page }) => {
  await login(page);
  await page.goto("/outreach");
  await hydrated(page);
  await page.getByRole("button", { name: "LinkedIn", exact: true }).click();
  await page.getByTestId("linkedin-contact").filter({ hasText: "Ref One" }).getByRole("button", { name: "Ref One" }).click();
  const drawer = page.getByTestId("linkedin-contact-drawer");

  let calls = 0;
  let failures = 1;
  await page.route("**/api/outreach/thread?*", (route) => {
    calls++;
    return calls <= failures ? route.abort("connectionreset") : route.continue();
  });
  await drawer.getByTestId("drawer-tab-thread").click();
  await expect(drawer.getByTestId("coach-section")).toBeVisible();
  expect(calls).toBeGreaterThan(1);

  await drawer.getByTestId("drawer-tab-profile").click();
  calls = 0;
  failures = Infinity;
  await drawer.getByTestId("drawer-tab-thread").click();
  await expect(drawer.getByTestId("thread-retry-btn")).toBeVisible();
  await expect(drawer.getByText("Your messages are saved")).toBeVisible();
  failures = 0;
  await drawer.getByTestId("thread-retry-btn").click();
  await expect(drawer.getByTestId("coach-section")).toBeVisible();
  await expect(drawer.getByTestId("thread-retry-btn")).toHaveCount(0);
});
