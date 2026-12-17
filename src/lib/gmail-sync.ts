import { ImapFlow, type FetchMessageObject } from "imapflow";
import PostalMime from "postal-mime";
import { sql } from "./db";
import { identify, matchJob, mailStage, triage } from "./gmail-rules";

const MAX_SOURCE = 2_000_000;   // bytes read per message: enough for the full text/HTML of almost any job email
const MAX_HTML = 400_000, MAX_TEXT = 100_000;
const DEFAULT_BATCH_LIMIT = 40; // bounded per request so Vercel serverless never times out

type Addr = { name?: string; address?: string };
const addrList = (xs?: Addr[] | Addr) => (Array.isArray(xs) ? xs : xs ? [xs] : [])
  .map((a) => a.name && a.address ? `${a.name} <${a.address}>` : a.address ?? a.name ?? "").filter(Boolean).join(", ").slice(0, 1000) || null;

/** Everything the Gmail-style reader shows. Scripts are stripped; the browser also renders it in a script-free sandbox. */
export async function parseMessage(source: Buffer) {
  const p = await PostalMime.parse(source);
  const html = p.html ? p.html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/\son\w+\s*=\s*("[^"]*"|'[^']*')/gi, "").slice(0, MAX_HTML) : null;
  const text = String(p.text || p.html?.replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ") || "").replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
  return {
    subject: p.subject ?? "",
    fromAddr: p.from?.address ?? "", fromName: p.from?.name || null,
    to: addrList(p.to as Addr[]), cc: addrList(p.cc as Addr[]),
    text: text.slice(0, MAX_TEXT), html,
    flat: text.replace(/\s+/g, " "),
    attachments: (p.attachments ?? []).filter((a) => a.disposition !== "inline").slice(0, 20)
      .map((a) => ({ name: a.filename ?? "attachment", type: a.mimeType, size: typeof a.content === "string" ? a.content.length : (a.content as ArrayBuffer)?.byteLength ?? null })),
  };
}

export async function syncGmail(opts: { days?: number; batchLimit?: number } = {}) {
  const user = process.env.GMAIL_ADDRESS;
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, "");
  if (!user || !pass) return null;
  const batchLimit = Math.max(1, Math.min(100, opts.batchLimit ?? DEFAULT_BATCH_LIMIT));
  const [[last], companyRows, jobRows] = await Promise.all([
    sql`select value from meta where key='gmail_last_sync'`,
    sql`select id, name from companies`,
    sql`select id, company_id, title, external_id from jobs where not archived`,
  ]);
  const started = new Date();
  const lastDate = Date.parse(last?.value ?? "");
  const lookbackMs = opts.days
    ? Math.max(1, Math.min(30, opts.days)) * 86400000
    : (Number.isFinite(lastDate) ? Math.max(0, started.getTime() - Math.min(started.getTime(), lastDate)) + 3 * 86400000 : 18 * 86400000);
  const since = new Date(started.getTime() - lookbackMs);
  const companies = companyRows.map((r) => ({ id: String(r.id), name: String(r.name) }));
  const jobs = jobRows.map((r) => ({ id: String(r.id), companyId: String(r.company_id), title: String(r.title), externalId: r.external_id ? String(r.external_id) : undefined }));
  const client = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user, pass }, logger: false, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 30000 });
  // The route reports a generic failure, never IMAP metadata or credentials.
  client.on("error", () => {});
  let scanned = 0, inserted = 0, matched = 0, filled = 0, remaining = 0;
  let changed = 0;
  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX", { readOnly: true });
    try {
      // Full INBOX (Primary, Updates, Promotions, Social) — zero pre-filtering, dot AI classifies every message.
      const found = await client.search({ gmraw: `after:${since.toISOString().slice(0, 10).replaceAll("-", "/")}` }, { uid: true });
      if (!Array.isArray(found)) throw new Error("Gmail search failed");
      scanned = found.length;

      // Scan newest UIDs first so urgent recent emails always land first even during large backfills.
      const ordered = [...found].sort((a, b) => b - a);
      const unseenUids: number[] = [];
      for (let offset = 0; offset < ordered.length; offset += 100) {
        const uids = ordered.slice(offset, offset + 100);
        const headers = await client.fetchAll(uids, { emailId: true }, { uid: true });
        const ids = headers.map((h) => h.emailId).filter((x): x is string => Boolean(x));
        if (ids.length !== headers.length) throw new Error("Gmail did not return stable message IDs");
        if (!ids.length) continue;
        const seen = new Set((await sql`select gmail_msgid from emails where gmail_msgid = any(${ids}::text[])`).map((x) => x.gmail_msgid));
        for (const h of headers) {
          if (h.emailId && !seen.has(h.emailId)) unseenUids.push(h.uid);
        }
      }

      // Newest unseen first, capped at batchLimit per request so Vercel never times out.
      unseenUids.sort((a, b) => b - a);
      const batch = unseenUids.slice(0, batchLimit);
      remaining = Math.max(0, unseenUids.length - batch.length);

      for (let offset = 0; offset < batch.length; offset += 20) {
        const chunk = batch.slice(offset, offset + 20);
        const raw = await client.fetchAll(chunk, { source: { start: 0, maxLength: MAX_SOURCE }, emailId: true, envelope: true }, { uid: true });
        for (const m of raw) {
          if (!m.emailId || !m.source) throw new Error("Incomplete Gmail message");
          const msg = await parseMessage(m.source);
          const subject = (m.envelope?.subject ?? msg.subject).slice(0, 500);
          const sender = (m.envelope?.from?.[0]?.address ?? msg.fromAddr).slice(0, 320);
          // Enrichment only — never drops any INBOX email. Every message goes to dot's AI (or cloud fallback).
          const guess = matchJob(sender, subject, msg.flat, companies, jobs, msg.html || "");
          // Link to a job only on solid evidence (job mail, the company's own domain, its name in the subject, or the job ID),
          // so a Google Account notice never lands on the Google job. Unlinked emails are still saved; dot links them by company name.
          const solid = guess.strong || Boolean(identify(sender, subject, msg.flat, companies, jobs, msg.html || ""));
          const link = solid ? guess : { ...guess, jobId: null, exact: false };
          const stamp = m.envelope?.date ? new Date(m.envelope.date) : null;
          const received = stamp && Number.isFinite(stamp.getTime()) ? stamp : null;
          await sql.begin(async (tx) => {
            const [job] = link.jobId ? await tx`select id, stage, applied_at from jobs where id=${link.jobId} and not archived for update` : [];
            const jobId = job?.id ?? null;
            const [email] = await tx`insert into emails(gmail_msgid,job_id,from_addr,from_name,to_addr,cc_addr,subject,snippet,body_text,body_html,attachments,
                received_at,kind,needs_review,category,triage_state,triaged_at)
              values (${m.emailId!},${jobId},${sender},${(m.envelope?.from?.[0]?.name || msg.fromName)?.slice(0, 200) ?? null},${msg.to},${msg.cc},${subject},
                ${msg.flat.slice(0, 280)},${msg.text},${msg.html},${tx.json(msg.attachments)},${received},${link.kind},true,'action','pending',null)
              on conflict (gmail_msgid) do nothing returning id`;
            if (!email) return;
            inserted++;
            if (!job) return;
            matched++;
            await tx`insert into events(job_id,actor,type,detail) values(${jobId},'gmail','email',${tx.json({ subject, kind: link.kind, category: "action", pending_ai: true })})`;
            // An application receipt that names this exact job still marks it Applied right away (as before 17 Dec).
            // The email itself stays pending so dot's AI still reads and files it.
            const t = triage(sender, subject, msg.flat);
            if (!(t.certain && t.category === "receipt" && link.kind === "applied_ack")) return;
            // Older messages must not change a newer application's stage.
            if (job.applied_at && received && received.getTime() < new Date(job.applied_at).getTime() - 86400000) return;
            if (!job.applied_at && !["applied", "screening", "interview"].includes(job.stage) && !link.exact) return;
            const next = mailStage(job.stage, link.kind);
            if (!next) return;
            await tx`update jobs set stage=${next}, updated_at=now(), applied_at=coalesce(applied_at,case when ${next} in ('applied','screening','interview') then ${received}::timestamptz else null end) where id=${jobId}`;
            await tx`insert into events(job_id,actor,type,detail) values(${jobId},'gmail','stage',${tx.json({ from: String(job.stage), to: next })})`;
            changed++;
          });
        }
      }
      if (remaining === 0) {
        filled = await backfill(client);
      }
    } finally { lock.release(); }
    await client.logout();
  } finally { client.close(); }
  const lastSync = started.toISOString();
  // Only advance gmail_last_sync once all unseen messages in the window have been ingested.
  if (remaining === 0) {
    await sql`insert into meta(key,value) values ('gmail_last_sync',${lastSync}) on conflict(key) do update set value=greatest(meta.value,excluded.value),updated_at=now()`;
  }
  const [{ pending }] = await sql`select count(*)::int as pending from emails where triage_state='pending'`;
  return { scanned, inserted, matched, changed, filled, pending, hasMore: remaining > 0, remaining, lastSync };
}

/** Emails saved before 7 Dec only kept a 280-character preview: fetch their full text once so AI can read them. Never changes a stage. */
async function backfill(client: ImapFlow, limit = 30) {
  const rows = await sql`select id, gmail_msgid, from_addr, subject from emails where body_text is null and gmail_msgid is not null order by received_at desc nulls last limit ${limit}`;
  let n = 0;
  for (const r of rows) {
    const uids = await client.search({ emailId: String(r.gmail_msgid) }, { uid: true });
    if (!Array.isArray(uids) || !uids.length) {
      await sql`update emails set body_text='' where id=${r.id}`;
      continue;
    }
    const m = await client.fetchOne(String(uids[0]), { source: { start: 0, maxLength: MAX_SOURCE }, envelope: true }, { uid: true }) as FetchMessageObject | false;
    if (!m || !m.source) continue;
    const msg = await parseMessage(m.source);
    await sql`update emails set from_name=coalesce(from_name,${(m.envelope?.from?.[0]?.name || msg.fromName)?.slice(0, 200) ?? null}), to_addr=${msg.to}, cc_addr=${msg.cc},
      body_text=${msg.text}, body_html=${msg.html}, attachments=${sql.json(msg.attachments)}
      where id=${r.id}`;
    n++;
  }
  return n;
}
