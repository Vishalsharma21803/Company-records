import { NextResponse } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { tenant } from "@/lib/tenant";
import { withExtension } from "@/lib/with-user";
export const dynamic = "force-dynamic";
/** The resume to upload for a job: its current resume (tailored or original), else the newest base resume. */
async function get(req: Request) {
  const id = new URL(req.url).searchParams.get("job_id");
  const valid = id && z.string().uuid().safeParse(id).success;
  const [r] = valid
    ? await sql`select filename, pdf, label from resumes where job_id=${id} and is_current and octet_length(pdf)>0 order by created_at desc limit 1`
    : [];
  const [fallback] = r ? [r] : tenant().owner
    ? await sql`select filename, pdf, label from resumes where is_current and octet_length(pdf)>0 and filename='vishal_sharma_resume.pdf' order by created_at desc limit 1`
    : await sql`select filename, pdf, label from resumes where is_current and octet_length(pdf)>0 and job_id is null order by created_at desc limit 1`;
  if (!fallback) return NextResponse.json({ error: "No resume PDF found" }, { status: 404 });
  return new NextResponse(new Uint8Array(fallback.pdf as Buffer), { headers: {
    "Content-Type": "application/pdf", "X-Filename": encodeURIComponent(String(fallback.filename)), "X-Resume-Label": encodeURIComponent(String(fallback.label ?? "")),
    "X-Resume-Source": r ? "job" : "default", "Cache-Control": "no-store" } });
}

export const GET = withExtension(get);
