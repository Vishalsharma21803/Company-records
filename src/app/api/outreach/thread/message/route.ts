import { NextResponse } from "next/server";
import { z } from "zod";
import { isCrossOriginRequest } from "@/lib/csrf";
import { addManualThreadMessage } from "@/lib/outreach-threads";
import { withUser } from "@/lib/with-user";

export const runtime = "nodejs";

const B = z.object({
  referral_id: z.string().uuid(),
  job_id: z.string().uuid().optional().nullable(),
  channel: z.enum(["linkedin", "email"]),
  direction: z.enum(["inbound", "outbound"]),
  body: z.string().trim().min(1, "Message can't be empty.").max(10000),
  subject: z.string().trim().max(300).optional().nullable(),
  mark_status: z.boolean().optional(),
});

async function post(req: Request) {
  if (isCrossOriginRequest(req)) return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  const p = B.safeParse(await req.json().catch(() => ({})));
  if (!p.success) return NextResponse.json({ error: p.error.issues[0]?.message || "Invalid message" }, { status: 400 });
  const res = await addManualThreadMessage(p.data);
  if (!res) return NextResponse.json({ error: "Contact not found" }, { status: 404 });
  return NextResponse.json(res);
}

export const POST = withUser(post);
