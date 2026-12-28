import { NextResponse } from "next/server";
import { z } from "zod";
import { isCrossOriginRequest } from "@/lib/csrf";
import { clearCoachHistory } from "@/lib/outreach-threads";
import { withUser } from "@/lib/with-user";

export const runtime = "nodejs";
const Q = z.object({ referral_id: z.string().uuid() });

async function del(req: Request) {
  if (isCrossOriginRequest(req)) return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  const url = new URL(req.url);
  const p = Q.safeParse({ referral_id: url.searchParams.get("referral_id") });
  if (!p.success) return NextResponse.json({ error: "Invalid referral_id" }, { status: 400 });
  const res = await clearCoachHistory(p.data.referral_id);
  if (!res) return NextResponse.json({ error: "Contact not found" }, { status: 404 });
  return NextResponse.json(res);
}

export const DELETE = withUser(del);
