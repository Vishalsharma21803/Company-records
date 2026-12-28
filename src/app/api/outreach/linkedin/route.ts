import { NextResponse } from "next/server";
import { z } from "zod";
import { getLinkedInProgress, LINKEDIN_STEPS, setLinkedInProgress } from "@/lib/outreach";
import { withUser } from "@/lib/with-user";

const input = z.object({ id: z.string().uuid(), step: z.enum(LINKEDIN_STEPS) });

async function post(req: Request) {
  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid LinkedIn update." }, { status: 400 });
  const progress = await setLinkedInProgress(parsed.data.id, parsed.data.step);
  if (!progress) {
    return NextResponse.json({ error: "LinkedIn contact not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, progress });
}

async function get(req: Request) {
  const id = z.string().uuid().safeParse(new URL(req.url).searchParams.get("id"));
  if (!id.success) return NextResponse.json({ error: "Invalid LinkedIn contact." }, { status: 400 });
  const result = await getLinkedInProgress(id.data);
  if (!result) return NextResponse.json({ error: "LinkedIn contact not found." }, { status: 404 });
  return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
}

export const dynamic = "force-dynamic";
export const GET = withUser(get);
export const POST = withUser(post);
