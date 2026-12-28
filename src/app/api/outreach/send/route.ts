import { NextResponse } from "next/server";
import { z } from "zod";
import { getSendStatus, sendOutreachEmail, SendError } from "@/lib/outreach";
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
const Q = z.object({
  referral_id: z.string().uuid(),
  kind: z.enum(["first", "followup"]).default("first"),
});
async function get(req: Request) {
  const url = new URL(req.url);
  const p = Q.safeParse({ referral_id: url.searchParams.get("referral_id"), kind: url.searchParams.get("kind") ?? "first" });
  if (!p.success) return NextResponse.json({ error: "Invalid query", code: "invalid" }, { status: 400 });
  return NextResponse.json(await getSendStatus(p.data.referral_id, p.data.kind));
}
async function post(req: Request) {
  const t0 = Date.now();
  const p = B.safeParse(await req.json().catch(() => ({})));
  if (!p.success) return NextResponse.json({ error: p.error.issues[0]?.message || "Invalid request", code: "invalid" }, { status: 400 });
  try {
    const res = await sendOutreachEmail(p.data);
    console.info("[outreach/send] ok", { referral_id: p.data.referral_id, kind: p.data.kind, mode: res.mode, ms: Date.now() - t0 });
    return NextResponse.json(res);
  } catch (e) {
    if (e instanceof SendError) {
      console.warn("[outreach/send] rejected", { referral_id: p.data.referral_id, code: e.code, status: e.status, ms: Date.now() - t0 });
      return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
    }
    const msg = e instanceof Error ? e.message.slice(0, 200) : "Unexpected send error";
    console.error("[outreach/send] unexpected", { referral_id: p.data.referral_id, ms: Date.now() - t0, error: msg });
    return NextResponse.json({ error: `Server error while sending: ${msg}`, code: "server_error" }, { status: 500 });
  }
}

export const GET = withUser(get);
export const POST = withUser(post);
