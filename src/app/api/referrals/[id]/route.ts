import { NextResponse } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { logEvent } from "@/lib/queries";
import { followUpDate } from "@/lib/followup";
import { withUser } from "@/lib/with-user";

const P = z.object({
  status: z.enum(["to_contact", "sent", "replied", "referred", "no_reply"]).optional(),
  message: z.string().max(5000).optional(),
  linkedin_message: z.string().max(5000).optional(),
  connect_note: z.string().max(300, "LinkedIn connection notes are limited to 300 characters").optional(),
  subject: z.string().max(300).optional(),
  email: z.string().trim().email("Enter a valid email").max(254).optional().or(z.literal("")),
});

async function patch(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = P.safeParse(await req.json().catch(() => ({})));
  if (!p.success) return NextResponse.json({ error: p.error.issues[0]?.message || "Invalid update" }, { status: 400 });
  const d = p.data;
  if (!d.status && d.message === undefined && d.linkedin_message === undefined && d.connect_note === undefined && d.subject === undefined && d.email === undefined) return NextResponse.json({ error: "Invalid update" }, { status: 400 });
  // Rules v4 §4: one follow-up after 4–5 business days; stop at a reply. Sent -> follow-up 5 business days later (IST).
  const [r] = await sql`update referrals set
      status = coalesce(${d.status ?? null}, status),
      message = coalesce(${d.message ?? null}, message),
      linkedin_message = coalesce(${d.linkedin_message ?? null}, linkedin_message),
      connect_note = coalesce(${d.connect_note ?? null}, connect_note),
      subject = coalesce(${d.subject ?? null}, subject),
      email = case when ${d.email === undefined}::boolean then email else nullif(${d.email ?? ""}, '') end,
      sent_at = case when ${d.status ?? null}::text = 'sent' and sent_at is null then now() else sent_at end,
      followup_at = case
        when ${d.status ?? null}::text = 'sent' and followup_at is null then ${followUpDate()}::date
        when ${d.status ?? null}::text in ('replied', 'referred', 'no_reply') then null
        else followup_at end
    where id = ${id} returning job_id, name, status, sent_at, to_char(followup_at, 'YYYY-MM-DD') as followup_at`;
  if (!r) return NextResponse.json({ error: "Not found" }, { status: 404 });
  await logEvent(r.job_id, "referral", { name: r.name, status: r.status });
  return NextResponse.json({ ok: true, status: r.status, sent_at: r.sent_at, followup_at: r.followup_at });
}

export const PATCH = withUser(patch);
