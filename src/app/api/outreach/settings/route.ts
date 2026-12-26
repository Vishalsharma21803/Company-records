import { NextResponse } from "next/server";
import { z } from "zod";
import { liveBlocker, liveSwitch, mailEnv, sendMode, setLiveSwitch } from "@/lib/outreach";
import { withUser } from "@/lib/with-user";
export const dynamic = "force-dynamic";
async function get() {
  const on = await liveSwitch(), env = await mailEnv();
  return NextResponse.json({ live_switch: on, mode: sendMode(on, env), live_blocker: liveBlocker(env) });
}
// Turning live sending ON needs an explicit confirm; turning it off never does.
const B = z.object({ live: z.boolean(), confirm: z.boolean().optional() }).refine((b) => !b.live || b.confirm === true, { message: "Confirm before turning live sending on." });
async function put(req: Request) {
  const p = B.safeParse(await req.json().catch(() => ({})));
  if (!p.success) return NextResponse.json({ error: p.error.issues[0]?.message || "Invalid" }, { status: 400 });
  await setLiveSwitch(p.data.live);
  const on = await liveSwitch(), env = await mailEnv();
  return NextResponse.json({ live_switch: on, mode: sendMode(on, env), live_blocker: liveBlocker(env) });
}

export const GET = withUser(get);
export const PUT = withUser(put);
