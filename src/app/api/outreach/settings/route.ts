import { NextResponse } from "next/server";
import { z } from "zod";
import { liveBlocker, liveSwitch, sendMode, setLiveSwitch } from "@/lib/outreach";
export const dynamic = "force-dynamic";
export async function GET() {
  const on = await liveSwitch();
  return NextResponse.json({ live_switch: on, mode: sendMode(on), live_blocker: liveBlocker() });
}
// Turning live sending ON needs an explicit confirm; turning it off never does.
const B = z.object({ live: z.boolean(), confirm: z.boolean().optional() }).refine((b) => !b.live || b.confirm === true, { message: "Confirm before turning live sending on." });
export async function PUT(req: Request) {
  const p = B.safeParse(await req.json().catch(() => ({})));
  if (!p.success) return NextResponse.json({ error: p.error.issues[0]?.message || "Invalid" }, { status: 400 });
  await setLiveSwitch(p.data.live);
  const on = await liveSwitch();
  return NextResponse.json({ live_switch: on, mode: sendMode(on), live_blocker: liveBlocker() });
}
