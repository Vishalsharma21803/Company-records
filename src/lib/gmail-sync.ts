import { ImapFlow, type FetchMessageObject } from "imapflow";
import PostalMime from "postal-mime";
import { sql } from "./db";
import { mailAccount } from "./mail-account";
import { matchJob, mailStage, triage } from "./gmail-rules";
import { contactKey, linkedInSlug } from "./outreach";

const MAX_SOURCE = 2_000_000;   // bytes read per message: enough for the full text/HTML of almost any job email
const MAX_HTML = 400_000, MAX_TEXT = 100_000;
const DEFAULT_BATCH_LIMIT = 40; // bounded per request so Vercel serverless never times out

type Addr = { name?: string; address?: string };
type MailHeader = { key: string; value: string };
const addrList = (xs?: Addr[] | Addr) => (Array.isArray(xs) ? xs : xs ? [xs] : [])
  .map((a) => a.name && a.address ? `${a.name} <${a.address}>` : a.address ?? a.name ?? "").filter(Boolean).join(", ").slice(0, 1000) || null;

/** Extract normalized `<local@domain>` Message-ID tokens from raw RFC headers (Message-ID, In-Reply-To, References). */
export function extractMessageIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const m of raw.matchAll(/<([^<>\s]+@[^<>\s]+)>/g)) {
    const id = `<${m[1].trim().toLowerCase()}>`;
    if (!out.includes(id)) out.push(id);
  }
  if (!out.length) {
    for (const part of raw.split(/\s+/)) {
      const cleaned = part.replace(/^<+|>+$/g, "").trim().toLowerCase();
      if (/^[^\s@<>]+@[^\s@<>]+$/.test(cleaned)) {
        const id = `<${cleaned}>`;
        if (!out.includes(id)) out.push(id);
      }
    }
  }
  return out;
}

function headerValue(headers: MailHeader[], name: string): string {
  const lower = name.toLowerCase();
  return headers.find((h) => h.key.toLowerCase() === lower)?.value?.trim() ?? "";
}

/** Detect Delivery Status Notifications / bounce emails so they never mark a contact Replied. */
export function isBounceEmail(input: { sender: string; subject: string; returnPath?: string | null; headers?: MailHeader[] }): boolean {
  const sender = input.sender.trim().toLowerCase();
  const subject = input.subject.trim();
  const headers = input.headers ?? [];
  if (/^(mailer-daemon|postmaster|mail-daemon|bounces?)@/i.test(sender)) return true;
  if (input.returnPath !== undefined && input.returnPath !== null && (input.returnPath.trim() === "" || input.returnPath.trim() === "<>")) {
    if (/delivery status|undeliverable|mail delivery|returned mail|failure notice/i.test(subject)) return true;
  }
  const ct = headerValue(headers, "content-type").toLowerCase();
  if (ct.includes("multipart/report") || ct.includes("delivery-status")) return true;
  if (/^(delivery status notification|mail delivery subsystem|undeliverable:|returned mail:)/i.test(subject)) return true;
  return false;
}

/** Detect Out-of-Office / vacation auto-responders so they don't clear follow-ups or set Needs reply. */
export function isAutoReplyEmail(input: { subject: string; headers?: MailHeader[] }): boolean {
  const headers = input.headers ?? [];
  const autoSubmitted = headerValue(headers, "auto-submitted").toLowerCase();
  if (autoSubmitted && autoSubmitted !== "no") return true;
  if (headerValue(headers, "x-autoreply")) return true;
  const suppress = headerValue(headers, "x-auto-response-suppress").toLowerCase();
  if (suppress.includes("oof") || suppress.includes("autoreply") || suppress.includes("dr")) return true;
  const precedence = headerValue(headers, "precedence").toLowerCase();
  if (precedence === "auto_reply" || precedence === "bulk" || precedence === "junk") return true;
  if (/^(automatic reply|out of office|auto[- ]?reply|ooo\b|away from office)/i.test(input.subject.trim())) return true;
  return false;
}

/** Strip quoted email history chains to protect storage and LLM prompt budget. */
export function stripQuotedEmail(text: string): string {
  const lines = text.replace(/\r/g, "").split("\n");
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^On .+wrote:\s*$/i.test(line.trim())) break;
    if (/^On .+, .+\d{4}.*$/i.test(line.trim()) && lines[i + 1] && /wrote:\s*$/i.test(lines[i + 1].trim())) break;
    if (/^-{2,}\s*(Original Message|Forwarded message)\s*-{2,}$/i.test(line.trim())) break;
    if (/^From:\s+.+@.+$/i.test(line.trim()) && i > 0 && lines[i + 1] && /^(Sent|Date|To):/i.test(lines[i + 1].trim())) break;
    if (line.trim().startsWith(">")) continue;
    kept.push(line);
  }
  const cleaned = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return (cleaned || text.trim()).slice(0, 10_000);
}

/** Everything the Gmail-style reader shows. Scripts are stripped; the browser also renders it in a script-free sandbox. */
export async function parseMessage(source: Buffer) {
  const p = await PostalMime.parse(source);
  const html = p.html ? p.html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/\son\w+\s*=\s*("[^"]*"|'[^']*')/gi, "").slice(0, MAX_HTML) : null;
  const text = String(p.text || p.html?.replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ") || "").replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
  const headers: MailHeader[] = Array.isArray(p.headers) ? p.headers.map((h) => ({ key: String(h.key || ""), value: String(h.value || "") })) : [];
  const rfcMessageId = extractMessageIds(p.messageId)[0] ?? null;
  const inReplyTo = extractMessageIds(p.inReplyTo)[0] ?? null;
  const referencesIds = extractMessageIds(p.references);
  return {
    subject: p.subject ?? "",
    fromAddr: p.from?.address ?? "", fromName: p.from?.name || null,
    to: addrList(p.to as Addr[]), cc: addrList(p.cc as Addr[]),
    text: text.slice(0, MAX_TEXT), html,
    flat: text.replace(/\s+/g, " "),
    rfcMessageId,
    inReplyTo,
    referencesIds,
    returnPath: p.returnPath ?? null,
    headers,
    attachments: (p.attachments ?? []).filter((a) => a.disposition !== "inline").slice(0, 20)
      .map((a) => ({ name: a.filename ?? "attachment", type: a.mimeType, size: typeof a.content === "string" ? a.content.length : (a.content as ArrayBuffer)?.byteLength ?? null })),
  };
}

const AUTOMATED_SENDER_RX = /^(noreply|no-reply|donotreply|do-not-reply|careers|jobs|notifications|alerts|newsletter|support|info)@/i;

/** Match an incoming synced Gmail message to an outreach contact and append it to outreach_messages. */
async function matchAndRecordOutreachReply(
  tx: typeof sql,
  ownGmail: string,
  emailId: string,
  sender: string,
  subject: string,
  received: Date | null,
  msg: Awaited<ReturnType<typeof parseMessage>>,
) {
  const senderLower = sender.trim().toLowerCase();
  if (!senderLower || senderLower === ownGmail.trim().toLowerCase()) return;
  if (isBounceEmail({ sender: senderLower, subject, returnPath: msg.returnPath, headers: msg.headers })) return;

  const autoReply = isAutoReplyEmail({ subject, headers: msg.headers });
  const threadIds = [...new Set([...(msg.inReplyTo ? [msg.inReplyTo] : []), ...msg.referencesIds])];
  const bareThreadIds = threadIds.map((id) => id.replace(/^<|>$/g, ""));
  const allMatchIds = [...new Set([...threadIds, ...bareThreadIds])];

  let matchedRef: { id: string; job_id: string; company_id: string; linkedin_url: string | null; email: string | null; name: string } | null = null;

  // 1. Primary match: RFC In-Reply-To / References against live sent outreach_emails OR previously linked emails.
  if (allMatchIds.length) {
    const [oeMatch] = await tx`
      select r.id, r.job_id, j.company_id, r.linkedin_url, r.email, r.name
      from outreach_emails oe
      join referrals r on r.id = oe.referral_id
      join jobs j on j.id = r.job_id
      where oe.mode = 'live' and oe.status = 'sent'
        and lower(trim(oe.message_id)) = any(${allMatchIds}::text[])
      order by coalesce(oe.sent_at, oe.created_at) desc limit 1`;
    if (oeMatch) {
      matchedRef = {
        id: String(oeMatch.id), job_id: String(oeMatch.job_id), company_id: String(oeMatch.company_id),
        linkedin_url: oeMatch.linkedin_url ? String(oeMatch.linkedin_url) : null,
        email: oeMatch.email ? String(oeMatch.email) : null, name: String(oeMatch.name),
      };
    } else {
      const [prevEmail] = await tx`
        select outreach_contact_key from emails
        where outreach_contact_key is not null and lower(trim(rfc_message_id)) = any(${allMatchIds}::text[])
        order by received_at desc nulls last limit 1`;
      if (prevEmail?.outreach_contact_key) {
        const cKey = String(prevEmail.outreach_contact_key);
        const body = stripQuotedEmail(msg.text || msg.flat);
        await tx`update emails set outreach_contact_key = ${cKey} where id = ${emailId}`;
        await tx`
          insert into outreach_messages(contact_key, scope, channel, direction, subject, body, source, external_msg_id, meta, created_at)
          values (${cKey}, 'external', 'email', 'inbound', ${subject || null}, ${body || "(empty message)"}, 'gmail_sync',
            ${`email:${emailId}`}, ${tx.json({ auto_reply: autoReply, from_addr: senderLower })}, ${received ?? new Date()})
          on conflict (external_msg_id) where external_msg_id is not null do nothing`;
        return;
      }
    }
  }

  // 2. Secondary match: exact non-automated sender email matching an already-contacted referral after earliest send time.
  if (!matchedRef && !AUTOMATED_SENDER_RX.test(senderLower)) {
    const candidates = await tx`
      select r.id, r.job_id, j.company_id, r.linkedin_url, r.email, r.name,
        coalesce(min(oe.sent_at), r.sent_at) as earliest_sent
      from referrals r
      join jobs j on j.id = r.job_id
      left join outreach_emails oe on oe.referral_id = r.id and oe.status = 'sent'
      where not j.archived and lower(trim(r.email)) = ${senderLower}
        and (r.status in ('sent','replied','referred') or oe.id is not null)
      group by r.id, r.job_id, j.company_id, r.linkedin_url, r.email, r.name, r.sent_at
      order by max(coalesce(oe.sent_at, r.sent_at)) desc nulls last
      limit 5`;
    const eligible = candidates.filter((c) => {
      if (!received || !c.earliest_sent) return true;
      return received.getTime() >= new Date(c.earliest_sent as string).getTime() - 3600_000;
    });
    if (eligible.length) {
      const top = eligible[0];
      matchedRef = {
        id: String(top.id), job_id: String(top.job_id), company_id: String(top.company_id),
        linkedin_url: top.linkedin_url ? String(top.linkedin_url) : null,
        email: top.email ? String(top.email) : null, name: String(top.name),
      };
    }
  }

  if (!matchedRef) return;

  // Derive canonical contactKey across siblings at the same company.
  const companyRefs = await tx`
    select r.id, r.linkedin_url, r.email, r.name
    from referrals r join jobs j on j.id = r.job_id
    where j.company_id = ${matchedRef.company_id} and not j.archived`;
  const mSlug = linkedInSlug(matchedRef.linkedin_url);
  const mEmail = matchedRef.email?.trim().toLowerCase() || null;
  const siblings = companyRefs.filter((r) => {
    if (String(r.id) === matchedRef!.id) return true;
    const rs = linkedInSlug(r.linkedin_url as string | null);
    const re = r.email ? String(r.email).trim().toLowerCase() : null;
    return (!!mSlug && !!rs && rs === mSlug) || (!!mEmail && !!re && re === mEmail);
  });
  const siblingIds = [...new Set([matchedRef.id, ...siblings.map((s) => String(s.id))])];
  const bestSlug = mSlug ?? siblings.map((s) => linkedInSlug(s.linkedin_url as string | null)).find(Boolean) ?? null;
  const cKey = bestSlug
    ? `${matchedRef.company_id}|in:${bestSlug}`
    : contactKey(matchedRef.company_id, matchedRef);

  const body = stripQuotedEmail(msg.text || msg.flat);
  await tx`update emails set outreach_contact_key = ${cKey} where id = ${emailId}`;
  await tx`
    insert into outreach_messages(contact_key, referral_id, job_id, scope, channel, direction, subject, body, source, external_msg_id, meta, created_at)
    values (${cKey}, ${matchedRef.id}, ${matchedRef.job_id}, 'external', 'email', 'inbound', ${subject || null}, ${body || "(empty message)"}, 'gmail_sync',
      ${`email:${emailId}`}, ${tx.json({ auto_reply: autoReply, from_addr: senderLower })}, ${received ?? new Date()})
    on conflict (external_msg_id) where external_msg_id is not null do nothing`;

  if (!autoReply) {
    await tx`update referrals set status = 'replied', followup_at = null
      where id = any(${siblingIds}::uuid[]) and status = 'sent'`;
  }
}

export async function syncGmail(opts: { days?: number; batchLimit?: number } = {}) {
  const account = await mailAccount();
  if (!account) return null;
  const { address: user, password: pass } = account;
  const batchLimit = Math.max(1, Math.min(100, opts.batchLimit ?? DEFAULT_BATCH_LIMIT));
  // Sequential lookups keep Supabase transaction pooler stable for non-owner (max: 2) clients.
  const [last] = await sql`select value from meta where key='gmail_last_sync'`;
  const companyRows = await sql`select id, name from companies`;
  const jobRows = await sql`select id, company_id, title, external_id from jobs where not archived`;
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
          const link = matchJob(sender, subject, msg.flat, companies, jobs, msg.html || "");
          const stamp = m.envelope?.date ? new Date(m.envelope.date) : null;
          const received = stamp && Number.isFinite(stamp.getTime()) ? stamp : null;
          await sql.begin(async (tx) => {
            const [job] = link.jobId ? await tx`select id, stage, applied_at from jobs where id=${link.jobId} and not archived for update` : [];
            const jobId = job?.id ?? null;
            const [email] = await tx`insert into emails(gmail_msgid,job_id,from_addr,from_name,to_addr,cc_addr,subject,snippet,body_text,body_html,attachments,
                received_at,kind,needs_review,category,triage_state,triaged_at,rfc_message_id,in_reply_to,references_ids)
              values (${m.emailId!},${jobId},${sender},${(m.envelope?.from?.[0]?.name || msg.fromName)?.slice(0, 200) ?? null},${msg.to},${msg.cc},${subject},
                ${msg.flat.slice(0, 280)},${msg.text},${msg.html},${tx.json(msg.attachments)},${received},${link.kind},true,'action','pending',null,
                ${msg.rfcMessageId},${msg.inReplyTo},${msg.referencesIds.length ? msg.referencesIds : null})
              on conflict (gmail_msgid) do nothing returning id`;
            if (!email) return;
            inserted++;
            // Run outreach contact reply matching BEFORE the jobId guard (replies often have jobId = null).
            try {
              await matchAndRecordOutreachReply(tx as unknown as typeof sql, user, String(email.id), sender, subject, received, msg);
            } catch (e) {
              console.warn("[gmail-sync] outreach reply link skipped:", e instanceof Error ? e.message : e);
            }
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
      body_text=${msg.text}, body_html=${msg.html}, attachments=${sql.json(msg.attachments)},
      rfc_message_id=coalesce(rfc_message_id,${msg.rfcMessageId}),
      in_reply_to=coalesce(in_reply_to,${msg.inReplyTo}),
      references_ids=coalesce(references_ids,${msg.referencesIds.length ? msg.referencesIds : null})
      where id=${r.id}`;
    n++;
  }
  return n;
}
