import { NextResponse } from "next/server";
import { z } from "zod";
import { setStatuses } from "@/lib/outreach";
const B = z.object({ ids: z.array(z.string().uuid()).min(1).max(50), status: z.enum(["to_contact", "sent", "replied", "referred", "no_reply"]) });
export async function POST(req: Request) {
  const p = B.safeParse(await req.json().catch(() => ({})));
  if (!p.success) return NextResponse.json({ error: "Invalid update" }, { status: 400 });
  return NextResponse.json({ updated: await setStatuses(p.data.ids, p.data.status) });
}
