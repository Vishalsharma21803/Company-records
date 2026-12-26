import { NextResponse } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { logEvent } from "@/lib/queries";
import { withUser } from "@/lib/with-user";

const Ref = z.object({
  name: z.string().trim().min(1, "Name is required").max(200),
  title: z.string().trim().max(200).optional(),
  linkedin_url: z.string().trim().url("LinkedIn link must be a valid URL").optional().or(z.literal("")),
  message: z.string().max(5000).optional(),
  linkedin_message: z.string().max(5000).optional(),
  connect_note: z.string().max(300, "LinkedIn connection notes are limited to 300 characters").optional(),
  reason: z.string().max(1000).optional(),
  kind: z.enum(["referral", "recruiter", "hiring_manager", "post_author"]).optional(),
  email: z.string().trim().email("Enter a valid email").max(254).optional().or(z.literal("")),
});

async function post(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = Ref.safeParse(await req.json().catch(() => ({})));
  if (!p.success) return NextResponse.json({ error: p.error.issues[0].message }, { status: 400 });
  const [j] = await sql`select id from jobs where id = ${id}`;
  if (!j) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const d = p.data;
  const [r] = await sql`insert into referrals (job_id, name, title, linkedin_url, message, reason, kind, email, linkedin_message, connect_note)
    values (${id}, ${d.name}, ${d.title || null}, ${d.linkedin_url || null}, ${d.message || null}, ${d.reason || null}, ${d.kind || "referral"}, ${d.email || null}, ${d.linkedin_message || null}, ${d.connect_note || null}) returning id`;
  await logEvent(id, "referral_added", { name: d.name });
  return NextResponse.json({ id: r.id }, { status: 201 });
}

export const POST = withUser(post);
