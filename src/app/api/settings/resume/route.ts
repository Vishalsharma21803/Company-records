import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { tenant } from "@/lib/tenant";
import { withUser } from "@/lib/with-user";
export const dynamic = "force-dynamic";
/** The person's own résumé PDF: used for every job without a tailored one. */
const LABEL = "Original outreach resume";
const get = async () => { const [r] = await sql`select filename, created_at from resumes where job_id is null and label=${LABEL} and is_current order by created_at desc limit 1`; return NextResponse.json({ filename: r?.filename ?? null }); };
async function post(req: Request) {
  if (tenant().owner) return NextResponse.json({ error: "The owner’s résumé is managed separately." }, { status: 403 });
  const file = (await req.formData().catch(() => null))?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose a PDF file" }, { status: 400 });
  if (file.size > 2 * 1024 * 1024) return NextResponse.json({ error: "PDF must be under 2 MB" }, { status: 400 });
  const buf = Buffer.from(await file.arrayBuffer());
  if (buf.subarray(0, 5).toString() !== "%PDF-") return NextResponse.json({ error: "That file is not a PDF" }, { status: 400 });
  await sql.begin(async (tx) => {
    await tx`update resumes set is_current=false where job_id is null and label=${LABEL}`;
    await tx`insert into resumes(label, filename, pdf) values (${LABEL}, ${file.name.slice(0, 120)}, ${buf})`;
  });
  return NextResponse.json({ filename: file.name.slice(0, 120) }, { status: 201 });
}
export const GET = withUser(get);
export const POST = withUser(post);
