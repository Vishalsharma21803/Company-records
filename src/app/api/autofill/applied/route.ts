import { NextResponse } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { withExtension } from "@/lib/with-user";
/** Mark a job Applied from the extension, after Vishal submitted the form himself. Never moves a job backwards. */
async function post(req: Request) {
  const p = z.object({ job_id: z.string().uuid(), page_url: z.string().max(2000).optional() }).safeParse(await req.json().catch(() => ({})));
  if (!p.success) return NextResponse.json({ error: "Invalid job" }, { status: 400 });
  const out = await sql.begin(async (tx) => {
    const [j] = await tx`select stage from jobs where id=${p.data.job_id} and not archived for update`;
    if (!j) return null;
    const later = ["applied", "screening", "interview", "offer", "rejected", "ghosted"].includes(j.stage);
    if (!later) {
      await tx`update jobs set stage='applied', applied_at=coalesce(applied_at, now()), updated_at=now() where id=${p.data.job_id}`;
      await tx`insert into events(job_id,actor,type,detail) values(${p.data.job_id},'extension','stage',${tx.json({ from: j.stage, to: "applied", page: p.data.page_url ?? null })})`;
    }
    return { stage: later ? j.stage : "applied", changed: !later };
  });
  return out ? NextResponse.json(out) : NextResponse.json({ error: "Job not found" }, { status: 404 });
}

export const POST = withExtension(post);
