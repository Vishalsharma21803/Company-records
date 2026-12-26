import { NextResponse } from "next/server";
import { currentSchema } from "@/lib/db";
import { syncGmail } from "@/lib/gmail-sync";
import { runCloudEmailTriage } from "@/lib/email-triage";
import { withUser } from "@/lib/with-user";
export const runtime = "nodejs";
export const maxDuration = 120;

// One check at a time per person. Never shared: a second user must not get the first one's result.
const inFlight = new Map<string, ReturnType<typeof syncGmail>>();

async function post(req: Request) {
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== new URL(req.url).host)
    return NextResponse.json({ error: "Check Gmail from the dashboard." }, { status: 403 });
  try {
    const who = currentSchema();
    let check = inFlight.get(who);
    if (!check) inFlight.set(who, (check = syncGmail().finally(() => { inFlight.delete(who); })));
    const result = await check;
    if (!result) return NextResponse.json({ error: "Gmail isn’t connected. Add it in Settings." }, { status: 503 });
    // If dot's worker is offline and pending emails exist, run one fast Gemini cloud fallback batch immediately.
    let cloudTriaged = 0;
    if (result.pending > 0) {
      const fb = await runCloudEmailTriage({ limit: 8 }).catch(() => null);
      if (fb?.ran) {
        cloudTriaged = fb.processed;
        result.pending = fb.remaining;
      }
    }
    return NextResponse.json({ ...result, cloudTriaged });
  } catch {
    return NextResponse.json({ error: "Gmail check did not finish. Try again. Already imported messages won’t duplicate." }, { status: 502 });
  }
}

export const POST = withUser(post);
