import { NextResponse } from "next/server";
import { z } from "zod";
import { getOutreachThread } from "@/lib/outreach-threads";
import { withUser } from "@/lib/with-user";

export const runtime = "nodejs";
const Q = z.object({ referral_id: z.string().uuid() });

async function get(req: Request) {
  const url = new URL(req.url);
  const p = Q.safeParse({ referral_id: url.searchParams.get("referral_id") });
  if (!p.success) return NextResponse.json({ error: "Invalid referral_id" }, { status: 400 });
  const thread = await getOutreachThread(p.data.referral_id);
  if (!thread) return NextResponse.json({ error: "Contact not found" }, { status: 404 });
  return NextResponse.json(thread);
}

export const GET = withUser(get);
