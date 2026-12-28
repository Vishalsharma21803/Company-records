// Outreach queue and email sending (13 Dec 2026).
// Sending safety: an email reaches Gmail ONLY when Vishal switched live sending on (Outreach page), the dashboard runs on the live database
// (schema "public"), Vercel is running Production, Gmail credentials are configured, and the server kill switch is off. Every other case (all test schemas, previews, local runs) records the email in
// outreach_emails with mode 'capture' and never opens an SMTP connection.
import { sql, currentSchema } from "./db";
import { emailToHtml, emailToPlainText } from "./email-links";
import { logEvent } from "./queries";
import { followUpDate } from "./followup";
import { mailAccount, resolveMailAccount, type MailAccount } from "./mail-account";
import { EMPTY_PROFILE, type Profile } from "./settings";
import { tenant } from "./tenant";

export const DAILY_CAP = Math.max(1, Math.min(100, Number(process.env.OUTREACH_DAILY_CAP) || 40));
export type SendMode = "live" | "capture";

/** Why live sending can't be switched on in this environment, or null when it can. Pure: unit-tested. */
export function liveBlocker(env: Record<string, string | undefined> = process.env, schema = currentSchema()): string | null {
  if (schema !== "public" && !/^u_[0-9a-f]{12}$/.test(schema)) return "This dashboard runs on a test database, so emails are only recorded.";
  if (env.OUTREACH_SEND_MODE === "off") return "Switched off on the server (OUTREACH_SEND_MODE=off).";
  if (env.VERCEL_ENV !== "production") return "Live sending is available only on the production dashboard.";
  if (!env.GMAIL_ADDRESS || !env.GMAIL_APP_PASSWORD) return schema === "public" ? "Gmail isn't connected on the server." : "Connect your Gmail in Settings first.";
  return null;
}
/** Live only when you switched it on in the dashboard AND the environment allows it (live database, Gmail connected, no server kill switch). */
export function sendMode(switchOn: boolean, env: Record<string, string | undefined> = process.env, schema = currentSchema()): SendMode {
  return switchOn && liveBlocker(env, schema) === null ? "live" : "capture";
}
export async function liveSwitch(): Promise<boolean> {
  const [r] = await sql`select value from app_settings where key = 'outreach'`;
  return (r?.value as { live?: boolean } | undefined)?.live === true;
}
export async function setLiveSwitch(on: boolean) {
  await sql`insert into app_settings(key, value) values ('outreach', ${sql.json({ live: on, changed_at: new Date().toISOString() })})
    on conflict (key) do update set value = excluded.value, updated_at = now()`;
  await logEvent(null, "outreach_live_switch", { live: on });
}
/** The server settings with this user's own Gmail in place of the server's. */
export async function mailEnv(account?: MailAccount | null): Promise<Record<string, string | undefined>> {
  const m = account === undefined ? await mailAccount() : account;
  return { ...process.env, GMAIL_ADDRESS: m?.address, GMAIL_APP_PASSWORD: m?.password };
}
export async function currentMode(): Promise<SendMode> { return sendMode(await liveSwitch(), await mailEnv()); }
/** The name emails are signed with. */
export const signature = (p: { full_name: string }) => p.full_name.trim() || (tenant().owner ? "Vishal Sharma" : tenant().username);

const istToday = () => new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);

export async function sentToday(mode: SendMode): Promise<number> {
  const [r] = await sql`select count(*)::int as n from outreach_emails where mode = ${mode} and status in ('sending','sent')
    and (created_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date`;
  return r.n as number;
}

// ---------------- queue ----------------
export type QueueRow = {
  id: string; job_id: string; kind: string; name: string; title: string | null; linkedin_url: string | null; email: string | null; email_status: string | null;
  evidence: string | null; reason: string | null; hook: string | null; is_alumni: boolean | null; status: string; sent_at: string | null; followup_at: string | null;
  message: string | null; subject: string | null; linkedin_message: string | null; connect_note: string | null; created_at: string;
  company: string; company_id: string; job_title: string; stage: string; applied_at: string | null; job_url: string | null;
  resume_filename: string | null; first_email_at: string | null; followup_email_at: string | null; job_emailed_by: string | null;
};
export type QueueState = "to_send" | "queued" | "followup" | "waiting" | "done";
export type QueueItem = {
  key: string; state: QueueState; kind: string; ids: string[]; primary: QueueRow; jobs: { id: string; title: string; stage: string; applied_at: string | null; url: string | null }[];
  heldBy?: string; heldUntil?: string | null; outcome?: string; priority: Priority;
};
import { isAppliedStage } from "./stages";
export { isAppliedStage };
const ACTIVE_APPLIED = new Set(["applied", "screening", "interview", "offer"]);
export type Priority = "high" | "normal";
const SAME_STACK = /\b(react|node\.?js|typescript|mern|express|postgres(?:ql)?|mongodb)\b/i;
/** High: an LPU alumnus, someone at a company Vishal has already applied to, or someone working on his stack (15 Dec). Everyone else is Normal, never removed. Pure. */
export function contactPriority(rows: Pick<QueueRow, "is_alumni" | "stage" | "hook">[], stack: RegExp = SAME_STACK): Priority {
  return rows.some((r) => r.is_alumni || ACTIVE_APPLIED.has(r.stage) || (!!r.hook && /works with/i.test(r.hook) && stack.test(r.hook))) ? "high" : "normal";
}
/** Referral contacts get an email only to a confirmed address (verified or published by the company); risky addresses stay LinkedIn-only. */
export const emailableReferral = (r: Pick<QueueRow, "kind" | "email" | "email_status">) => r.kind === "referral" && !!r.email && ["verified", "published"].includes(String(r.email_status));

function linkedInSlug(url: string | null) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || !/(^|\.)linkedin\.com$/i.test(parsed.hostname)) return null;
    const part = parsed.pathname.match(/^\/in\/([^/]+)\/?$/i)?.[1];
    const slug = part ? decodeURIComponent(part).toLowerCase() : null;
    return slug && /^[\p{L}\p{N}\p{M}_-]+$/u.test(slug) ? slug : null;
  } catch { return null; }
}

const personKey = (r: QueueRow) => {
  const slug = linkedInSlug(r.linkedin_url);
  return slug ? `in:${slug}` : r.email?.toLowerCase() || r.name.trim().toLowerCase();
};
const STATUS_RANK: Record<string, number> = { referred: 5, replied: 4, sent: 3, no_reply: 2, to_contact: 1 };

export const MAX_ACTIVE_REFERRALS_PER_COMPANY = 2;

/** Group contacts per person per company, work out what's next, and allow up to two active referrals per company at a time. Pure: unit-testable. */
export function buildQueue(rows: QueueRow[], today = istToday(), inProgress = new Set<string>()): QueueItem[] {
  const groups = new Map<string, QueueRow[]>();
  for (const r of rows) {
    const k = `${r.company_id}|${r.kind === "referral" ? "ref" : "hire"}|${personKey(r)}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const items: QueueItem[] = [];
  for (const [key, rs] of groups) {
    // the most advanced status wins; the newest job is the one the message talks about
    const top = [...rs].sort((a, b) => (STATUS_RANK[b.status] ?? 0) - (STATUS_RANK[a.status] ?? 0))[0];
    const primary = top.status === "to_contact" ? [...rs].sort((a, b) => String(b.applied_at ?? b.created_at).localeCompare(String(a.applied_at ?? a.created_at)))[0] : top;
    let state: QueueState; let outcome: string | undefined;
    if (top.status === "replied" || top.status === "referred") { state = "done"; outcome = top.status; }
    else if (top.status === "no_reply") { state = "done"; outcome = "no_reply"; }
    else if (top.status === "sent") state = top.followup_at && top.followup_at <= today && !top.followup_email_at ? "followup" : "waiting";
    else state = "to_send";
    items.push({ key, state, outcome, kind: primary.kind, ids: rs.map((r) => r.id), primary, priority: contactPriority(rs),
      jobs: rs.map((r) => ({ id: r.job_id, title: r.job_title, stage: r.stage, applied_at: r.applied_at, url: r.job_url })) });
  }
  // Up to 2 active referrals per company at a time: hold extras in Backup referrals only once 2 active/waiting referrals are already out for that company.
  const byCompany = new Map<string, QueueItem[]>();
  for (const it of items) if (it.kind === "referral") byCompany.set(it.primary.company_id, [...(byCompany.get(it.primary.company_id) ?? []), it]);
  for (const list of byCompany.values()) {
    const waiting = list.filter((i) => i.state === "waiting")
      .sort((a, b) => String(a.primary.followup_at ?? "").localeCompare(String(b.primary.followup_at ?? "")));
    const pending = list.filter((i) => i.state === "to_send")
      .sort((a, b) => Number(inProgress.has(personKey(b.primary))) - Number(inProgress.has(personKey(a.primary))) || Number(!!b.primary.is_alumni) - Number(!!a.primary.is_alumni) || a.primary.created_at.localeCompare(b.primary.created_at));
    const openSlots = Math.max(0, MAX_ACTIVE_REFERRALS_PER_COMPANY - waiting.length);
    pending.forEach((p, idx) => {
      if (idx >= openSlots) {
        p.state = "queued";
        p.heldBy = waiting[0]?.primary.name ?? pending[0]?.primary.name;
        p.heldUntil = waiting[0]?.primary.followup_at ?? null;
      }
    });
  }
  const order: Record<QueueState, number> = { followup: 0, to_send: 1, waiting: 2, queued: 3, done: 4 };
  return items.sort((a, b) => order[a.state] - order[b.state] || (a.kind === "referral" ? 0 : 1) - (b.kind === "referral" ? 0 : 1) || (a.priority === "high" ? 0 : 1) - (b.priority === "high" ? 0 : 1)
    || String(b.primary.applied_at ?? "").localeCompare(String(a.primary.applied_at ?? "")) || a.primary.company.localeCompare(b.primary.company));
}

export const LINKEDIN_STEPS = ["new", "invited", "connected", "asked", "replied", "referred", "no_reply"] as const;
export type LinkedInStep = (typeof LINKEDIN_STEPS)[number];
export type LinkedInProgress = { step: LinkedInStep; changed_at: string; connected_at?: string; followup_at?: string };
export type LinkedInItem = QueueItem & { progress: LinkedInProgress };
const LINKEDIN_PREFIX = "outreach_linkedin:";

function priorLinkedIn(row: QueueRow): LinkedInProgress {
  // Older referral and LinkedIn-only records already have a known message status.
  const legacy = row.kind === "referral" || !row.email;
  const status = legacy ? row.status : "to_contact";
  const step = status === "sent" ? "asked" : status === "replied" || status === "referred" || status === "no_reply" ? status : "new";
  return { step, changed_at: row.sent_at ?? row.created_at, followup_at: legacy ? row.followup_at ?? undefined : undefined };
}

export function buildLinkedInQueue(rows: QueueRow[], saved: Map<string, LinkedInProgress>, today = istToday()): LinkedInItem[] {
  const active = new Set<string>();
  const contacts = rows.filter((row) => linkedInSlug(row.linkedin_url)).map((row) => {
    const slug = linkedInSlug(row.linkedin_url)!;
    const progress = saved.get(slug) ?? priorLinkedIn(row);
    const linkedin_url = `https://www.linkedin.com/in/${encodeURIComponent(slug)}/`;
    if (progress.step === "invited" || progress.step === "connected") active.add(personKey(row));
    const status = progress.step === "asked" ? "sent" :
      progress.step === "replied" || progress.step === "referred" || progress.step === "no_reply" ? progress.step : "to_contact";
    return { ...row, linkedin_url, status, followup_at: progress.followup_at ?? null, followup_email_at: null };
  });
  return buildQueue(contacts, today, active).map((item) => ({
    ...item, progress: saved.get(linkedInSlug(item.primary.linkedin_url)!) ?? priorLinkedIn(item.primary),
  }));
}

async function linkedInContact(id: string) {
  const [contact] = await sql`select r.linkedin_url, r.kind from referrals r join jobs j on j.id = r.job_id
    where r.id = ${id} and not j.archived`;
  const slug = linkedInSlug(contact?.linkedin_url as string | null);
  return slug ? { key: LINKEDIN_PREFIX + slug, kind: contact.kind as string } : null;
}

export async function getLinkedInProgress(id: string) {
  const contact = await linkedInContact(id);
  if (!contact) return null;
  const [saved] = await sql`select value from app_settings where key = ${contact.key}`;
  return { progress: (saved?.value as LinkedInProgress | undefined) ?? null };
}

export async function setLinkedInProgress(id: string, step: LinkedInStep) {
  const contact = await linkedInContact(id);
  if (!contact || (step === "referred" && contact.kind !== "referral")) return null;
  const now = new Date().toISOString();
  const value: LinkedInProgress = {
    step, changed_at: now,
    ...(step === "connected" ? { connected_at: now } : {}),
    ...(step === "asked" ? { connected_at: now, followup_at: followUpDate() } : {}),
  };
  const [saved] = await sql`insert into app_settings(key,value) values (${contact.key}, ${sql.json(value)})
    on conflict (key) do update set value =
      case when app_settings.value->>'step' = excluded.value->>'step' then app_settings.value
      when ${step} in ('new','invited') then excluded.value
      when ${step} = 'asked' and app_settings.value ? 'connected_at' then (app_settings.value - 'followup_at') || (excluded.value - 'connected_at')
      else (app_settings.value - 'followup_at') || excluded.value end,
      updated_at = now() returning value`;
  return saved.value as LinkedInProgress;
}

/** Resolve the same PDF filename without detoasting the binary PDF column (used for Outreach list rendering). */
function outreachResumeMeta(jobId: string | ReturnType<typeof sql>) {
  return sql`
    select id, filename
    from (
      (select id, filename, 0 as priority
       from resumes
       where job_id = ${jobId} and is_current and substring(pdf for 5) = convert_to('%PDF-', 'UTF8')
       order by (label ilike 'Tailored%') desc, created_at desc, id
       limit 1)
      union all
      (select id, filename, 1 as priority
       from resumes
       where job_id is null and label = 'Original outreach resume' and is_current
         and substring(pdf for 5) = convert_to('%PDF-', 'UTF8')
       order by created_at desc, id
       limit 1)
    ) as available
    order by priority
    limit 1`;
}

/** Resolve the same PDF for the confirmation preview and the send endpoint. */
function outreachResume(jobId: string | ReturnType<typeof sql>) {
  return sql`
    select id, filename, pdf
    from (
      (select id, filename, pdf, 0 as priority
       from resumes
       where job_id = ${jobId} and is_current and substring(pdf for 5) = convert_to('%PDF-', 'UTF8')
       order by (label ilike 'Tailored%') desc, created_at desc, id
       limit 1)
      union all
      (select id, filename, pdf, 1 as priority
       from resumes
       where job_id is null and label = 'Original outreach resume' and is_current
         and substring(pdf for 5) = convert_to('%PDF-', 'UTF8')
       order by created_at desc, id
       limit 1)
    ) as available
    order by priority
    limit 1`;
}

export async function queueRows(): Promise<QueueRow[]> {
  const rows = await sql`
    select r.id, r.job_id, r.kind, r.name, r.title, r.linkedin_url, r.email, r.email_status, r.evidence, r.reason, r.hook, r.is_alumni, r.status,
      r.sent_at, to_char(r.followup_at, 'YYYY-MM-DD') as followup_at, r.message, r.subject, r.linkedin_message, r.connect_note, r.created_at::text as created_at,
      c.name as company, c.id as company_id, j.title as job_title, j.stage, j.applied_at::text as applied_at, coalesce(j.apply_url, j.url) as job_url,
      attachment.filename as resume_filename,
      (select e.sent_at::text from outreach_emails e where e.referral_id = r.id and e.kind = 'first' and e.status = 'sent' limit 1) as first_email_at,
      (select e.sent_at::text from outreach_emails e where e.referral_id = r.id and e.kind = 'followup' and e.status = 'sent' limit 1) as followup_email_at,
      (select r2.name from outreach_emails e join referrals r2 on r2.id = e.referral_id where e.job_id = j.id and e.kind = 'first' and e.status in ('sending','sent') and (r2.kind = 'referral') = (r.kind = 'referral') limit 1) as job_emailed_by
    from referrals r join jobs j on j.id = r.job_id join companies c on c.id = j.company_id
    left join lateral (${outreachResumeMeta(sql`j.id`)}) attachment on true
    where not j.archived and j.stage in ('ready','tailoring','applied','screening','interview')
    order by r.created_at`;
  return rows.map((r) => { const o = { ...r } as Record<string, unknown>; for (const k of Object.keys(o)) if (o[k] instanceof Date) o[k] = (o[k] as Date).toISOString(); return o as unknown as QueueRow; });
}

export async function getOutreachPageData() {
  // Sequential queries: parallel queries through the Supabase transaction pooler can stall.
  const rows = await queueRows();
  const settingRows = await sql`select key, value from app_settings where key in ('outreach', 'gmail_account', 'profile') or starts_with(key, ${LINKEDIN_PREFIX})`;
  const sentRows = await sql`select mode, count(*)::int as n from outreach_emails where status in ('sending','sent')
        and (created_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date
        group by mode`;
  const settingsMap = new Map(settingRows.map((row) => [String(row.key), row.value]));
  const on = (settingsMap.get("outreach") as { live?: boolean } | undefined)?.live === true;
  const account = resolveMailAccount(settingsMap.get("gmail_account"));
  const env = await mailEnv(account);
  const mode = sendMode(on, env);
  const progress = new Map<string, LinkedInProgress>();
  for (const [k, v] of settingsMap) {
    if (k.startsWith(LINKEDIN_PREFIX)) progress.set(k.slice(LINKEDIN_PREFIX.length), v as LinkedInProgress);
  }
  const linkedin = buildLinkedInQueue(rows, progress);
  const items = buildQueue(rows.filter((row) => (row.kind !== "referral" && !!row.email) || emailableReferral(row)));
  const count = (s: QueueState) => items.filter((i) => i.state === s).length;
  const sentTodayCount = Number(sentRows.find((r) => r.mode === mode)?.n ?? 0);
  const profile: Profile = { ...EMPTY_PROFILE, ...((settingsMap.get("profile") as Partial<Profile> | undefined) ?? {}) };
  const queue = {
    items, linkedin, mode, live_switch: on, live_blocker: liveBlocker(env), cap: DAILY_CAP, sent_today: sentTodayCount, today: istToday(),
    counts: { to_send: count("to_send"), followup: count("followup"), waiting: count("waiting"), queued: count("queued"), done: count("done") },
  };
  return { queue, profile };
}

export async function getQueue() {
  return (await getOutreachPageData()).queue;
}

// ---------------- sending ----------------
export class SendError extends Error { constructor(message: string, public status = 409, public code = "blocked") { super(message); } }

export function followupDraft(name: string, jobTitle: string, company: string, jobUrl: string | null, resumeLink: string, firstSentAt: string | null, sender = "Vishal Sharma") {
  const first = (name || "there").trim().split(/\s+/)[0];
  const when = firstSentAt ? ` on ${new Date(firstSentAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}` : "";
  return `Hi ${first},\n\nI wanted to follow up on my application for the ${jobTitle} role at ${company}${jobUrl ? ` (${jobUrl})` : ""}, which I wrote to you about${when}. ` +
    `I'm still very interested and would be glad to share more about my work.\n\n${resumeLink ? `My resume: ${resumeLink}\n\n` : ""}Thank you for your time.\n\nBest regards,\n${sender}`;
}

type Transport = (m: { from: string; to: string; subject: string; text: string; html?: string; attachments: { filename: string; content: Buffer; contentType: string }[]; inReplyTo?: string; references?: string }) => Promise<{ messageId: string }>;

async function gmailTransport(m: MailAccount): Promise<Transport> {
  const nodemailer = (await import("nodemailer")).default;
  const t = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true,
    auth: { user: m.address, pass: m.password }, connectionTimeout: 15000, socketTimeout: 30000 });
  return async (msg) => { const info = await t.sendMail(msg); return { messageId: String(info.messageId) }; };
}

/** O(1) lookup for delivery reconciliation when a client send request drops or times out. */
export async function getSendStatus(referralId: string, kind: "first" | "followup") {
  const [row] = await sql`select status, mode, error, sent_at::text as sent_at from outreach_emails
    where referral_id = ${referralId} and kind = ${kind}
    order by created_at desc limit 1`;
  const mode: SendMode = row?.mode === "live" || row?.mode === "capture" ? row.mode : await currentMode();
  const count = await sentToday(mode);
  if (!row) return { status: "none" as const, mode, sent_today: count, error: null };
  return {
    status: (row.status as "sent" | "sending" | "failed") ?? "none",
    mode,
    sent_today: count,
    error: (row.error as string | null) ?? null,
  };
}

export async function sendOutreachEmail(input: { referral_id: string; kind: "first" | "followup"; subject: string; body: string; confirm: boolean; confirm_risky?: boolean; expected_mode?: SendMode },
  opts: { mode?: SendMode; transport?: Transport } = {}) {
  if (input.confirm !== true) throw new SendError("Confirm before sending.", 400, "confirm_required");
  const subject = input.subject.trim(); const body = input.body.trim();
  if (!subject || !body) throw new SendError("Subject and message can't be empty.", 400, "empty");
  // Load outreach switch, mail account, and profile in 1 compact query instead of 6+ redundant round-trips.
  const cfgRows = await sql`select key, value from app_settings where key in ('outreach', 'gmail_account', 'profile')`;
  const cfg = new Map(cfgRows.map((row) => [String(row.key), row.value]));
  const switchOn = (cfg.get("outreach") as { live?: boolean } | undefined)?.live === true;
  const account = resolveMailAccount(cfg.get("gmail_account"));
  const env = await mailEnv(account);
  const resolvedLiveMode = sendMode(switchOn, env);
  const mode = opts.mode ?? resolvedLiveMode;
  if ((input.expected_mode ?? "capture") !== mode) {
    throw new SendError("Email delivery mode changed. Reload Outreach and confirm again.", 409, "mode_changed");
  }
  if (!currentSchema().startsWith("test") && mode === "capture") {
    throw new SendError("Live email sending is off. Turn it on before sending.", 409, "live_disabled");
  }
  const [r] = await sql`select r.id, r.job_id, r.kind, r.name, r.email, r.email_status, r.status, to_char(r.followup_at,'YYYY-MM-DD') as followup_at,
      j.title, c.name as company from referrals r join jobs j on j.id = r.job_id join companies c on c.id = j.company_id where r.id = ${input.referral_id}`;
  if (!r) throw new SendError("Contact not found.", 404, "not_found");
  if (!r.email) throw new SendError("This contact has no email address.", 400, "no_email");
  if (r.kind === "referral" && !emailableReferral(r as unknown as QueueRow))
    throw new SendError("Referral emails go only to a verified address. Ask this person on LinkedIn instead.", 400, "referral_unverified");
  if (!["verified", "published"].includes(String(r.email_status)) && input.confirm_risky !== true)
    throw new SendError("This address isn't confirmed and may bounce. Tick the second confirmation to send anyway.", 409, "risky_confirm_required");
  if (input.kind === "first") {
    const [other] = await sql`select r2.name from outreach_emails e join referrals r2 on r2.id = e.referral_id where e.job_id = ${r.job_id} and e.kind = 'first' and e.status in ('sending','sent') and (r2.kind = 'referral') = ${r.kind === "referral"} limit 1`;
    if (other) throw new SendError(r.kind === "referral" ? `Already asked ${other.name} for a referral for this job by email.` : `Already emailed ${other.name} about this job. One email per job, plus one follow-up.`, 409, "job_already_emailed");
  } else {
    const [first] = await sql`select 1 from outreach_emails where referral_id = ${r.id} and kind = 'first' and status = 'sent'`;
    if (!first) throw new SendError("Send the first email before a follow-up.", 409, "no_first_email");
    if (r.followup_at && r.followup_at > istToday()) throw new SendError(`The follow-up is due on ${r.followup_at}.`, 409, "followup_not_due");
  }
  const todayBefore = await sentToday(mode);
  if (todayBefore >= DAILY_CAP) throw new SendError(`Daily limit reached: ${DAILY_CAP} emails today. Try again tomorrow.`, 429, "daily_cap");

  const profile: Profile = { ...EMPTY_PROFILE, ...((cfg.get("profile") as Partial<Profile> | undefined) ?? {}) };
  const link = profile.resume_link?.trim() || "";
  const rawText = link && !body.includes(link) ? `${body}\n\nResume: ${link}` : body;
  const plainText = emailToPlainText(rawText);
  const html = emailToHtml(rawText);
  const [resume] = await sql`select id, filename, pdf from (${outreachResume(String(r.job_id))}) as attachment`;
  if (!resume?.pdf) throw new SendError("Attach a résumé PDF to this job before sending.", 409, "missing_resume");
  const [prev] = input.kind === "followup" ? await sql`select message_id from outreach_emails where referral_id = ${r.id} and kind = 'first' and status = 'sent'` : [];

  // Reserve the slot first: the unique index makes a double click or retry fail here, before anything is sent.
  let row;
  try {
    [row] = await sql`insert into outreach_emails (referral_id, job_id, kind, mode, to_addr, subject, body, resume_id, attachment_filename)
      values (${r.id}, ${r.job_id}, ${input.kind}, ${mode}, ${r.email}, ${subject}, ${rawText}, ${resume.id}, ${resume.filename}) returning id`;
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new SendError(input.kind === "first" ? "This contact was already emailed." : "The follow-up was already sent.", 409, "duplicate");
    throw e;
  }
  let messageId = `capture-${row.id}`;
  if (mode === "live") {
    try {
      // Real Gmail only when the environment itself is live (never because a caller asked for mode 'live').
      const send = opts.transport ?? (account && resolvedLiveMode === "live" ? await gmailTransport(account) : null);
      if (!send || !account) throw new Error("live sending is not enabled on this server");
      const res = await send({ from: `"${signature(profile).replace(/["\r\n]/g, "")}" <${account.address}>`, to: r.email, subject, text: plainText, html,
        attachments: [{ filename: resume.filename, content: Buffer.from(resume.pdf as Buffer), contentType: "application/pdf" }],
        ...(prev?.message_id ? { inReplyTo: prev.message_id, references: prev.message_id } : {}) });
      messageId = res.messageId;
    } catch (e) {
      const msg = (e as Error).message?.slice(0, 300) || "send failed";
      await sql`update outreach_emails set status = 'failed', error = ${msg} where id = ${row.id}`;
      throw new SendError(`Gmail didn't accept the email: ${msg}`, 502, "send_failed");
    }
  }   // capture mode never opens a transport, even if one is passed
  await sql`update outreach_emails set status = 'sent', message_id = ${messageId}, sent_at = now() where id = ${row.id}`;
  if (input.kind === "first") {
    await sql`update referrals set status = case when status = 'to_contact' then 'sent' else status end, sent_at = coalesce(sent_at, now()),
      followup_at = coalesce(followup_at, ${followUpDate()}::date), subject = ${subject}, message = ${body} where id = ${r.id}`;
  } else {
    await sql`update referrals set followup_at = null where id = ${r.id}`;
  }
  // Never fail the request after SMTP already delivered the email.
  try {
    await logEvent(r.job_id, "outreach_email", { name: r.name, kind: input.kind, mode, to: r.email, attachment: resume.filename });
  } catch (e) {
    console.warn("[outreach/send] logEvent failed after delivery:", e instanceof Error ? e.message : e);
  }
  let todayAfter = todayBefore + 1;
  try {
    todayAfter = await sentToday(mode);
  } catch {
    /* fallback to todayBefore + 1 */
  }
  return { ok: true, mode, sent_today: todayAfter, cap: DAILY_CAP, attachment: resume.filename };
}

export async function setStatuses(ids: string[], status: "to_contact" | "sent" | "replied" | "referred" | "no_reply") {
  const fu = followUpDate();
  const rows = await sql`update referrals set status = ${status},
      sent_at = case when ${status} = 'sent' and sent_at is null then now() else sent_at end,
      followup_at = case when ${status} = 'sent' and followup_at is null then ${fu}::date when ${status} in ('replied','referred','no_reply') then null else followup_at end
    where id = any(${ids}::uuid[]) returning job_id, name`;
  for (const r of rows) await logEvent(r.job_id, "referral", { name: r.name, status });
  return rows.length;
}
