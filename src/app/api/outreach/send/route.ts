import { NextResponse } from "next/server";
import { z } from "zod";
import { sendOutreachEmail, SendError } from "@/lib/outreach";
import { withUser } from "@/lib/with-user";
export const runtime = "nodejs";
export const maxDuration = 60;
const B = z.object({
  referral_id: z.string().uuid(),
  kind: z.enum(["first", "followup"]),
  subject: z.string().max(300),
  body: z.string().max(10000),
  confirm: z.literal(true, { message: "Confirm before sending." }),
  expected_mode: z.enum(["capture", "live"]).optional(),
  confirm_risky: z.boolean().optional(),
});
async function post(req: Request) {
  const p = B.safeParse(await req.json().catch(() => ({})));
  if (!p.success) return NextResponse.json({ error: p.error.issues[0]?.message || "Invalid request", code: "invalid" }, { status: 400 });
  try { return NextResponse.json(await sendOutreachEmail(p.data)); }
  catch (e) {
    if (e instanceof SendError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
    throw e;
  }
}

export const POST = withUser(post);
