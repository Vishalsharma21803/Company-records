import { NextResponse } from "next/server";
import { z } from "zod";
import { LINKEDIN_STEPS, setLinkedInProgress } from "@/lib/outreach";

const input = z.object({ id: z.string().uuid(), step: z.enum(LINKEDIN_STEPS) });

export async function POST(req: Request) {
  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid LinkedIn update." }, { status: 400 });
  if (!await setLinkedInProgress(parsed.data.id, parsed.data.step)) {
    return NextResponse.json({ error: "LinkedIn contact not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
