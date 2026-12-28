import { NextResponse } from "next/server";
import { z } from "zod";
import { isCrossOriginRequest } from "@/lib/csrf";
import { runOutreachCoachTurn } from "@/lib/outreach-coach";
import { withUser } from "@/lib/with-user";

export const runtime = "nodejs";
export const maxDuration = 60;

const B = z.object({
  referral_id: z.string().uuid(),
  job_id: z.string().uuid().optional().nullable(),
  channel: z.enum(["linkedin", "email"]),
  message: z.string().max(4000).optional(),
  inbound_reply: z.string().max(10000).optional(),
  client_turn_id: z.string().uuid(),
}).refine((d) => Boolean(d.message?.trim() || d.inbound_reply?.trim()), {
  message: "Enter a message or paste their reply first.",
});

async function post(req: Request) {
  if (isCrossOriginRequest(req)) return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  const p = B.safeParse(await req.json().catch(() => ({})));
  if (!p.success) return NextResponse.json({ error: p.error.issues[0]?.message || "Invalid request" }, { status: 400 });
  try {
    const out = await runOutreachCoachTurn(p.data);
    return NextResponse.json(out);
  } catch (e) {
    const err = e as Error & { status?: number; saved_inbound?: boolean };
    const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    return NextResponse.json(
      { error: err.message || "Couldn't draft reply right now.", saved_inbound: Boolean(err.saved_inbound) },
      { status },
    );
  }
}

export const POST = withUser(post);
