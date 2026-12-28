// Outreach conversation threads: unified per-person history (external messages + private dot/AI coaching).
import { sql } from "./db";
import { contactKey, linkedInSlug, setLinkedInProgress, type LinkedInProgress, type LinkedInStep } from "./outreach";

export type ThreadMessage = {
  id: string;
  contact_key: string;
  referral_id: string | null;
  job_id: string | null;
  scope: "external" | "coach";
  channel: "linkedin" | "email" | "coach";
  direction: "inbound" | "outbound" | "user" | "assistant";
  subject: string | null;
  body: string;
  draft_json: CoachDraftPayload | null;
  source: "initial" | "manual_paste" | "gmail_sync" | "dashboard_send" | "coach";
  external_msg_id: string | null;
  meta: Record<string, unknown> | null;
  created_at: string;
};

export type CoachDraft = {
  channel: "linkedin" | "email";
  subject: string | null;
  body: string | null;
};

export type CoachDraftPayload = {
  reply_to_user: string;
  draft: CoachDraft | null;
  suggested_status: "replied" | "referred" | "no_reply" | null;
  warnings: string[];
};

export type SiblingReferralRow = {
  id: string;
  job_id: string;
  company_id: string;
  company: string;
  kind: string;
  name: string;
  title: string | null;
  linkedin_url: string | null;
  email: string | null;
  email_status: string | null;
  evidence: string | null;
  reason: string | null;
  hook: string | null;
  is_alumni: boolean | null;
  tenure_months: number | null;
  status: string;
  sent_at: string | null;
  followup_at: string | null;
  subject: string | null;
  message: string | null;
  linkedin_message: string | null;
  connect_note: string | null;
  job_title: string;
  job_stage: string;
  job_url: string | null;
  job_applied_at: string | null;
};

export type ContactIdentity = {
  primary: SiblingReferralRow;
  siblings: SiblingReferralRow[];
  siblingIds: string[];
  siblingJobIds: string[];
  contactKey: string;
  linkedinSlug: string | null;
  email: string | null;
  linkedinProgress: LinkedInProgress | null;
};

function toIso(v: unknown): string | null {
  if (v == null) return null;
  return v instanceof Date ? v.toISOString() : String(v);
}

/** Re-key both outreach_messages and emails when a contact's canonical contact_key changes. */
export async function rekeyContactMessages(oldKeys: string[], newKey: string) {
  const stale = [...new Set(oldKeys.filter((k) => k && k !== newKey))];
  if (!stale.length) return;
  await sql`update outreach_messages set contact_key = ${newKey} where contact_key = any(${stale}::text[])`;
  await sql`update emails set outreach_contact_key = ${newKey} where outreach_contact_key = any(${stale}::text[])`;
}

/** Resolve a referral_id into its canonical contact_key + all sibling referrals at the same company. */
export async function resolveContactIdentity(referralId: string): Promise<ContactIdentity | null> {
  const [base] = await sql`
    select r.id, r.job_id, j.company_id, c.name as company, r.kind, r.name, r.title, r.linkedin_url, r.email, r.email_status,
      r.evidence, r.reason, r.hook, r.is_alumni, r.tenure_months, r.status, r.sent_at, to_char(r.followup_at,'YYYY-MM-DD') as followup_at,
      r.subject, r.message, r.linkedin_message, r.connect_note, j.title as job_title, j.stage as job_stage,
      coalesce(j.apply_url, j.url) as job_url, j.applied_at
    from referrals r
    join jobs j on j.id = r.job_id
    join companies c on c.id = j.company_id
    where r.id = ${referralId}
    limit 1`;
  if (!base) return null;

  const companyId = String(base.company_id);
  const companyRows = await sql`
    select r.id, r.job_id, j.company_id, c.name as company, r.kind, r.name, r.title, r.linkedin_url, r.email, r.email_status,
      r.evidence, r.reason, r.hook, r.is_alumni, r.tenure_months, r.status, r.sent_at, to_char(r.followup_at,'YYYY-MM-DD') as followup_at,
      r.subject, r.message, r.linkedin_message, r.connect_note, j.title as job_title, j.stage as job_stage,
      coalesce(j.apply_url, j.url) as job_url, j.applied_at
    from referrals r
    join jobs j on j.id = r.job_id
    join companies c on c.id = j.company_id
    where j.company_id = ${companyId} and not j.archived
    order by r.created_at asc`;

  const mapRow = (row: Record<string, unknown>): SiblingReferralRow => ({
    id: String(row.id),
    job_id: String(row.job_id),
    company_id: String(row.company_id),
    company: String(row.company),
    kind: String(row.kind ?? "referral"),
    name: String(row.name),
    title: row.title ? String(row.title) : null,
    linkedin_url: row.linkedin_url ? String(row.linkedin_url) : null,
    email: row.email ? String(row.email).trim() : null,
    email_status: row.email_status ? String(row.email_status) : null,
    evidence: row.evidence ? String(row.evidence) : null,
    reason: row.reason ? String(row.reason) : null,
    hook: row.hook ? String(row.hook) : null,
    is_alumni: row.is_alumni === true,
    tenure_months: typeof row.tenure_months === "number" ? row.tenure_months : null,
    status: String(row.status ?? "to_contact"),
    sent_at: toIso(row.sent_at),
    followup_at: row.followup_at ? String(row.followup_at) : null,
    subject: row.subject ? String(row.subject) : null,
    message: row.message ? String(row.message) : null,
    linkedin_message: row.linkedin_message ? String(row.linkedin_message) : null,
    connect_note: row.connect_note ? String(row.connect_note) : null,
    job_title: String(row.job_title),
    job_stage: String(row.job_stage),
    job_url: row.job_url ? String(row.job_url) : null,
    job_applied_at: toIso(row.job_applied_at),
  });

  const primary = mapRow(base as Record<string, unknown>);
  const allCompany = companyRows.map((r) => mapRow(r as Record<string, unknown>));

  const targetSlug = linkedInSlug(primary.linkedin_url);
  const targetEmail = primary.email?.trim().toLowerCase() || null;
  const targetName = primary.name.trim().toLowerCase();

  // Match all sibling rows sharing LinkedIn slug or email (or exact name when neither exists).
  const siblings = allCompany.filter((r) => {
    if (r.id === primary.id) return true;
    const s = linkedInSlug(r.linkedin_url);
    const e = r.email?.trim().toLowerCase() || null;
    if (targetSlug && s && s === targetSlug) return true;
    if (targetEmail && e && e === targetEmail) return true;
    if (!targetSlug && !targetEmail && !s && !e && r.name.trim().toLowerCase() === targetName) return true;
    return false;
  });
  if (!siblings.some((s) => s.id === primary.id)) siblings.unshift(primary);

  // Pick strongest canonical identity across siblings (LinkedIn slug > email > name).
  const bestSlug = targetSlug ?? siblings.map((s) => linkedInSlug(s.linkedin_url)).find(Boolean) ?? null;
  const bestEmail = targetEmail ?? siblings.map((s) => s.email?.trim().toLowerCase()).find(Boolean) ?? null;
  const canonicalKey = bestSlug
    ? `${companyId}|in:${bestSlug}`
    : bestEmail
      ? `${companyId}|${bestEmail}`
      : contactKey(companyId, primary);

  // Collect any legacy candidate keys so old messages migrate cleanly without duplicates.
  const legacyKeys = new Set<string>();
  for (const s of siblings) {
    legacyKeys.add(contactKey(companyId, s));
    if (s.email?.trim()) legacyKeys.add(`${companyId}|${s.email.trim().toLowerCase()}`);
    if (s.name.trim()) legacyKeys.add(`${companyId}|${s.name.trim().toLowerCase()}`);
  }
  legacyKeys.delete(canonicalKey);
  if (legacyKeys.size) {
    await rekeyContactMessages([...legacyKeys], canonicalKey);
  }

  let linkedinProgress: LinkedInProgress | null = null;
  if (bestSlug) {
    const [saved] = await sql`select value from app_settings where key = ${`outreach_linkedin:${bestSlug}`}`;
    linkedinProgress = (saved?.value as LinkedInProgress | undefined) ?? null;
  }

  return {
    primary,
    siblings,
    siblingIds: siblings.map((s) => s.id),
    siblingJobIds: [...new Set(siblings.map((s) => s.job_id))],
    contactKey: canonicalKey,
    linkedinSlug: bestSlug,
    email: bestEmail,
    linkedinProgress,
  };
}

/** Auto-seed ONLY genuinely sent initial messages idempotently (never unsent drafts). */
async function seedInitialMessages(id: ContactIdentity) {
  // 1. Sent emails recorded in outreach_emails (join strictly by referral_id so job_id=null rows work).
  const sentEmails = await sql`
    select id, referral_id, job_id, kind, mode, subject, body, attachment_filename, coalesce(sent_at, created_at) as ts
    from outreach_emails
    where referral_id = any(${id.siblingIds}::uuid[]) and status = 'sent'
    order by coalesce(sent_at, created_at) asc`;
  for (const oe of sentEmails) {
    await sql`
      insert into outreach_messages(contact_key, referral_id, job_id, scope, channel, direction, subject, body, source, external_msg_id, meta, created_at)
      values (${id.contactKey}, ${oe.referral_id}, ${oe.job_id}, 'external', 'email', 'outbound', ${oe.subject}, ${oe.body}, 'dashboard_send',
        ${`outreach_email:${oe.id}`}, ${sql.json({ kind: oe.kind, mode: oe.mode, attachment_filename: oe.attachment_filename ?? null })}, ${oe.ts})
      on conflict (external_msg_id) where external_msg_id is not null do nothing`;
  }

  // 2. Manual/pre-existing sent email when no outreach_emails row exists (only if actually marked sent with sent_at).
  if (!sentEmails.length) {
    const sentRow = id.siblings.find((s) => !!s.email && !!s.sent_at && ["sent", "replied", "referred"].includes(s.status) && !!s.message?.trim());
    if (sentRow && sentRow.sent_at) {
      await sql`
        insert into outreach_messages(contact_key, referral_id, job_id, scope, channel, direction, subject, body, source, external_msg_id, meta, created_at)
        values (${id.contactKey}, ${sentRow.id}, ${sentRow.job_id}, 'external', 'email', 'outbound', ${sentRow.subject}, ${sentRow.message!},
          'initial', ${`initial_email:${sentRow.id}`}, ${sql.json({ from_draft: true })}, ${sentRow.sent_at})
        on conflict (external_msg_id) where external_msg_id is not null do nothing`;
    }
  }

  // 3. LinkedIn initial DM ONLY when step indicates a message was actually sent (never new/invited/connected).
  // Never fabricate an outbound message with a timestamp newer than an already-logged inbound reply.
  const liStep = id.linkedinProgress?.step ?? null;
  const legacyLiSent = !id.email && id.siblings.some((s) => !!s.sent_at && ["sent", "replied", "referred", "no_reply"].includes(s.status));
  const [existingLi] = await sql`
    select count(*)::int as n, min(created_at) as first_ts
    from outreach_messages where contact_key = ${id.contactKey} and scope = 'external' and channel = 'linkedin'`;
  const hasExistingLi = Number(existingLi?.n ?? 0) > 0;
  const liActuallySent = (liStep === "asked") || (!hasExistingLi && ((liStep !== null && ["replied", "referred", "no_reply"].includes(liStep)) || legacyLiSent));
  if (liActuallySent) {
    const liRow = id.siblings.find((s) => !!(s.linkedin_message?.trim() || (!s.email && s.message?.trim()) || s.connect_note?.trim()));
    const liBody = liRow?.linkedin_message?.trim() || (!liRow?.email ? liRow?.message?.trim() : "") || liRow?.connect_note?.trim() || "";
    if (liRow && liBody) {
      const candidateTs = id.linkedinProgress?.connected_at ?? liRow.sent_at ?? id.linkedinProgress?.changed_at ?? new Date().toISOString();
      const firstTs = existingLi?.first_ts ? new Date(existingLi.first_ts as string).getTime() : null;
      const seedTs = firstTs !== null && new Date(candidateTs).getTime() >= firstTs
        ? new Date(firstTs - 1000).toISOString()
        : candidateTs;
      await sql`
        insert into outreach_messages(contact_key, referral_id, job_id, scope, channel, direction, subject, body, source, external_msg_id, meta, created_at)
        values (${id.contactKey}, ${liRow.id}, ${liRow.job_id}, 'external', 'linkedin', 'outbound', null, ${liBody},
          'initial', ${`initial_li:${liRow.id}`}, ${sql.json({ from_draft: true })}, ${seedTs})
        on conflict (external_msg_id) where external_msg_id is not null do nothing`;
    }
  }
}

function mapThreadMessage(r: Record<string, unknown>): ThreadMessage {
  return {
    id: String(r.id),
    contact_key: String(r.contact_key),
    referral_id: r.referral_id ? String(r.referral_id) : null,
    job_id: r.job_id ? String(r.job_id) : null,
    scope: r.scope as "external" | "coach",
    channel: r.channel as "linkedin" | "email" | "coach",
    direction: r.direction as "inbound" | "outbound" | "user" | "assistant",
    subject: r.subject ? String(r.subject) : null,
    body: String(r.body),
    draft_json: (r.draft_json as CoachDraftPayload | null) ?? null,
    source: r.source as ThreadMessage["source"],
    external_msg_id: r.external_msg_id ? String(r.external_msg_id) : null,
    meta: (r.meta as Record<string, unknown> | null) ?? null,
    created_at: toIso(r.created_at) ?? new Date().toISOString(),
  };
}

export async function listThreadMessages(contactKeyValue: string) {
  const rows = await sql`
    select id, contact_key, referral_id, job_id, scope, channel, direction, subject, body, draft_json, source, external_msg_id, meta, created_at
    from outreach_messages
    where contact_key = ${contactKeyValue}
    order by created_at asc, id asc`;
  const all = rows.map((r) => mapThreadMessage(r as Record<string, unknown>));
  const external_messages = all.filter((m) => m.scope === "external");
  const coach_messages = all.filter((m) => m.scope === "coach");
  const latestWithDraft = [...coach_messages].reverse().find((m) => m.direction === "assistant" && m.draft_json?.draft?.body);
  const latest_draft = latestWithDraft?.draft_json ?? null;
  const has_inbound_email = external_messages.some((m) => m.channel === "email" && m.direction === "inbound");
  const nonAuto = external_messages.filter((m) => m.meta?.auto_reply !== true);
  const needs_reply = nonAuto.length > 0 && nonAuto[nonAuto.length - 1].direction === "inbound";
  return { external_messages, coach_messages, latest_draft, has_inbound_email, needs_reply };
}

export function otherChannelWaiting(id: ContactIdentity, activeChannel: "linkedin" | "email"): "linkedin" | "email" | null {
  if (activeChannel === "linkedin") {
    const emailWaiting = id.siblings.some((s) => !!s.email && s.status === "sent");
    return emailWaiting ? "email" : null;
  }
  const liWaiting = id.linkedinProgress?.step === "asked" || id.linkedinProgress?.step === "invited";
  return liWaiting ? "linkedin" : null;
}

export async function getOutreachThread(referralId: string) {
  const id = await resolveContactIdentity(referralId);
  if (!id) return null;
  await seedInitialMessages(id);
  const listed = await listThreadMessages(id.contactKey);
  return {
    contact_key: id.contactKey,
    ...listed,
    email_waiting: id.siblings.some((s) => !!s.email && s.status === "sent"),
    linkedin_waiting: id.linkedinProgress?.step === "asked" || id.linkedinProgress?.step === "invited",
    linkedin_progress: id.linkedinProgress,
    jobs: id.siblings.map((s) => ({
      referral_id: s.id,
      job_id: s.job_id,
      title: s.job_title,
      stage: s.job_stage,
      url: s.job_url,
      applied_at: s.job_applied_at,
    })),
  };
}

/** Apply channel-isolated status progression when logging a manual external message. */
export async function syncStatusForManualMessage(
  id: ContactIdentity,
  channel: "linkedin" | "email",
  direction: "inbound" | "outbound",
): Promise<{ linkedin_progress: LinkedInProgress | null; email_status_updated: boolean }> {
  let linkedin_progress = id.linkedinProgress;
  let email_status_updated = false;

  if (channel === "linkedin") {
    const liRow = id.siblings.find((s) => !!linkedInSlug(s.linkedin_url)) ?? id.primary;
    const curStep: LinkedInStep = id.linkedinProgress?.step ?? "new";
    if (direction === "inbound") {
      if (linkedInSlug(liRow.linkedin_url) && curStep !== "referred") {
        linkedin_progress = await setLinkedInProgress(liRow.id, "replied");
      }
      // Only update referrals.status when LinkedIn-only (never corrupt Email status for dual-channel contacts).
      if (!id.email) {
        await sql`update referrals set status = 'replied', followup_at = null
          where id = any(${id.siblingIds}::uuid[]) and status in ('to_contact','sent','no_reply')`;
      }
    } else if (direction === "outbound") {
      // Advance LinkedIn progress to asked ONLY if currently new/invited/connected (never downgrade replied/referred).
      if (linkedInSlug(liRow.linkedin_url) && ["new", "invited", "connected"].includes(curStep)) {
        linkedin_progress = await setLinkedInProgress(liRow.id, "asked");
      }
    }
  } else {
    // Email channel: update sibling referrals rows without overwriting LinkedIn progress.
    if (direction === "inbound") {
      const updated = await sql`update referrals set status = 'replied', followup_at = null
        where id = any(${id.siblingIds}::uuid[]) and status in ('to_contact','sent','no_reply') returning id`;
      email_status_updated = updated.length > 0;
    } else if (direction === "outbound") {
      const updated = await sql`update referrals set
          status = case when status = 'to_contact' then 'sent' else status end,
          sent_at = coalesce(sent_at, now()),
          followup_at = null
        where id = any(${id.siblingIds}::uuid[]) returning id`;
      email_status_updated = updated.length > 0;
    }
  }

  return { linkedin_progress, email_status_updated };
}

export async function addManualThreadMessage(input: {
  referral_id: string;
  job_id?: string | null;
  channel: "linkedin" | "email";
  direction: "inbound" | "outbound";
  body: string;
  subject?: string | null;
  external_msg_id?: string | null;
  mark_status?: boolean;
}) {
  const id = await resolveContactIdentity(input.referral_id);
  if (!id) return null;
  const targetJobId = input.job_id && id.siblingJobIds.includes(input.job_id) ? input.job_id : id.primary.job_id;
  const targetReferralId = id.siblings.find((s) => s.job_id === targetJobId)?.id ?? id.primary.id;
  const body = input.body.trim();
  const subject = input.subject?.trim() || null;

  let inserted: Record<string, unknown> | undefined;
  if (input.external_msg_id) {
    [inserted] = await sql`
      insert into outreach_messages(contact_key, referral_id, job_id, scope, channel, direction, subject, body, source, external_msg_id)
      values (${id.contactKey}, ${targetReferralId}, ${targetJobId}, 'external', ${input.channel}, ${input.direction}, ${subject}, ${body}, 'manual_paste', ${input.external_msg_id})
      on conflict (external_msg_id) where external_msg_id is not null do nothing
      returning id, contact_key, referral_id, job_id, scope, channel, direction, subject, body, draft_json, source, external_msg_id, meta, created_at`;
    if (!inserted) {
      [inserted] = await sql`
        select id, contact_key, referral_id, job_id, scope, channel, direction, subject, body, draft_json, source, external_msg_id, meta, created_at
        from outreach_messages where external_msg_id = ${input.external_msg_id} limit 1`;
    }
  } else {
    [inserted] = await sql`
      insert into outreach_messages(contact_key, referral_id, job_id, scope, channel, direction, subject, body, source)
      values (${id.contactKey}, ${targetReferralId}, ${targetJobId}, 'external', ${input.channel}, ${input.direction}, ${subject}, ${body}, 'manual_paste')
      returning id, contact_key, referral_id, job_id, scope, channel, direction, subject, body, draft_json, source, external_msg_id, meta, created_at`;
  }

  let statusSync: { linkedin_progress: LinkedInProgress | null; email_status_updated: boolean } = {
    linkedin_progress: id.linkedinProgress,
    email_status_updated: false,
  };
  if (input.mark_status !== false) {
    statusSync = await syncStatusForManualMessage(id, input.channel, input.direction);
  }

  return {
    contact_key: id.contactKey,
    message: inserted ? mapThreadMessage(inserted) : null,
    other_channel_waiting: input.direction === "inbound" ? otherChannelWaiting(id, input.channel) : null,
    ...statusSync,
  };
}

/** PATCH allowed strictly on external manual_paste or initial messages (never dashboard_send, gmail_sync, or coach). */
export async function updateEditableThreadMessage(id: string, body: string, subject?: string | null, contactKeyFilter?: string) {
  const [row] = contactKeyFilter
    ? await sql`
        update outreach_messages
        set body = ${body.trim()}, subject = coalesce(${subject === undefined ? null : subject?.trim() || null}, subject)
        where id = ${id} and contact_key = ${contactKeyFilter} and scope = 'external' and source in ('manual_paste','initial')
        returning id, contact_key, referral_id, job_id, scope, channel, direction, subject, body, draft_json, source, external_msg_id, meta, created_at`
    : await sql`
        update outreach_messages
        set body = ${body.trim()}, subject = coalesce(${subject === undefined ? null : subject?.trim() || null}, subject)
        where id = ${id} and scope = 'external' and source in ('manual_paste','initial')
        returning id, contact_key, referral_id, job_id, scope, channel, direction, subject, body, draft_json, source, external_msg_id, meta, created_at`;
  return row ? mapThreadMessage(row as Record<string, unknown>) : null;
}

/** DELETE allowed strictly on external manual_paste messages (never initial to prevent zombie re-seeding, never audit records). */
export async function deleteManualThreadMessage(id: string, contactKeyFilter?: string) {
  const [row] = contactKeyFilter
    ? await sql`delete from outreach_messages where id = ${id} and contact_key = ${contactKeyFilter} and scope = 'external' and source = 'manual_paste' returning id`
    : await sql`delete from outreach_messages where id = ${id} and scope = 'external' and source = 'manual_paste' returning id`;
  return Boolean(row);
}

/** Clear private coaching chat for this contact while keeping all external messages intact. */
export async function clearCoachHistory(referralId: string) {
  const id = await resolveContactIdentity(referralId);
  if (!id) return null;
  await sql`delete from outreach_messages where contact_key = ${id.contactKey} and scope = 'coach'`;
  return { ok: true, contact_key: id.contactKey };
}
