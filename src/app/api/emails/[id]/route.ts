import { NextResponse } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { withUser } from "@/lib/with-user";
export const dynamic = "force-dynamic";

const ID = z.string().uuid();

/** One email with everything the Gmail-style reader shows. */
async function get(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ID.safeParse(id).success) return NextResponse.json({ error: "Invalid email" }, { status: 400 });
  const [e] = await sql`select e.id,e.gmail_msgid,e.job_id,e.from_addr,e.from_name,e.to_addr,e.cc_addr,e.subject,e.snippet,e.body_text,e.body_html,e.attachments,
      e.received_at,e.kind,e.needs_review,coalesce(e.category,'action') as category,e.triage_state,e.summary,e.due_text,e.action_link,e.done_at,
      c.name as company,j.title as job_title
    from emails e left join jobs j on j.id=e.job_id left join companies c on c.id=j.company_id where e.id=${id}`;
  return e ? NextResponse.json(e) : NextResponse.json({ error: "Not found" }, { status: 404 });
}

const P = z.object({
  needs_review: z.boolean().optional(),
  job_id: z.string().uuid().nullable().optional(),
  done: z.boolean().optional(),
  category: z.enum(["action","update","receipt","noise"]).optional(),
});

async function patch(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = P.safeParse(await req.json().catch(() => ({})));
  if (!ID.safeParse(id).success || !p.success) return NextResponse.json({ error: "Invalid update" }, { status: 400 });
  if (p.data.job_id && !(await sql`select id from jobs where id=${p.data.job_id} and not archived`).length)
    return NextResponse.json({error:"Choose an active job."},{status:400});
  // Moving an email by hand is final: the AI worker never re-sorts it.
  const [r] = await sql`update emails set
      needs_review = case when ${p.data.done ?? null}::boolean is true then false else coalesce(${p.data.needs_review ?? null}::boolean, needs_review) end,
      job_id = case when ${p.data.job_id !== undefined} then ${p.data.job_id ?? null}::uuid else job_id end,
      done_at = case when ${p.data.done ?? null}::boolean is true then coalesce(done_at, now()) when ${p.data.done ?? null}::boolean is false then null else done_at end,
      category = coalesce(${p.data.category ?? null}::text, category),
      triage_state = case when ${p.data.category ?? null}::text is not null then 'manual' else triage_state end
    where id = ${id} returning id`;
  return r ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Not found" }, { status: 404 });
}

export const GET = withUser(get);
export const PATCH = withUser(patch);
