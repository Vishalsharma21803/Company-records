import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { logEvent } from "@/lib/queries";
import { withUser } from "@/lib/with-user";

async function post(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose a PDF file" }, { status: 400 });
  if (file.size > 4 * 1024 * 1024) return NextResponse.json({ error: "PDF must be under 4 MB" }, { status: 400 });
  const buf = Buffer.from(await file.arrayBuffer());
  if (buf.subarray(0, 5).toString() !== "%PDF-") return NextResponse.json({ error: "That file is not a PDF" }, { status: 400 });
  const label = String(form?.get("label") || "Uploaded resume").slice(0, 120);
  const [j] = await sql`select id from jobs where id = ${id}`;
  if (!j) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const [r] = await sql`insert into resumes (job_id, label, filename, pdf) values (${id}, ${label}, ${file.name.slice(0, 120)}, ${buf}) returning id`;
  await logEvent(id, "resume_added", { label, filename: file.name });
  return NextResponse.json({ id: r.id }, { status: 201 });
}

export const POST = withUser(post);
