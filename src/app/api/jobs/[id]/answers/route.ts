import { NextResponse } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { generateAnswers } from "@/lib/answers";
import { withUser } from "@/lib/with-user";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
async function get(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: "Invalid job" }, { status: 400 });
  return NextResponse.json(await sql`select id, question, answer, source, provider, model, page_url, created_at, updated_at from answers where job_id=${id} order by created_at desc limit 200`);
}
const S = z.object({ question: z.string().trim().min(3).max(2000), max_length: z.number().int().nonnegative().max(20000).nullable().optional() });
async function post(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = S.safeParse(await req.json().catch(() => ({})));
  if (!z.string().uuid().safeParse(id).success || !p.success) return NextResponse.json({ error: "Type the question first" }, { status: 400 });
  if (!(await sql`select 1 from jobs where id=${id}`).length) return NextResponse.json({ error: "Job not found" }, { status: 404 });
  try {
    const r = await generateAnswers(id, [{ id: "q", question: p.data.question, max_length: p.data.max_length ?? null }]);
    return NextResponse.json({ ...r.answers[0], fallback: r.fallback });
  } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Couldn’t write the answer" }, { status: 502 }); }
}

export const GET = withUser(get);
export const POST = withUser(post);
