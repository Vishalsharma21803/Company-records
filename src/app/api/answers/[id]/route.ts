import { NextResponse } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { withUser } from "@/lib/with-user";
async function patch(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = z.object({ answer: z.string().trim().min(1).max(10000) }).safeParse(await req.json().catch(() => ({})));
  if (!z.string().uuid().safeParse(id).success || !p.success) return NextResponse.json({ error: "Invalid answer" }, { status: 400 });
  const [r] = await sql`update answers set answer=${p.data.answer}, source='edited', updated_at=now() where id=${id} returning id`;
  return r ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
async function remove(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: "Invalid answer" }, { status: 400 });
  await sql`delete from answers where id=${id}`;
  return NextResponse.json({ ok: true });
}

export const PATCH = withUser(patch);
export const DELETE = withUser(remove);
