import { NextResponse } from "next/server";
import { syncGmail } from "@/lib/gmail-sync";
import { runCloudEmailTriage } from "@/lib/email-triage";
export const runtime = "nodejs";
export const maxDuration = 120;

let inFlight: ReturnType<typeof syncGmail> | null = null;

export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== new URL(req.url).host)
    return NextResponse.json({ error: "Check Gmail from the dashboard." }, { status: 403 });
  try {
    if (!inFlight) {
      inFlight = syncGmail().finally(() => { inFlight = null; });
    }
    const result = await inFlight;
    if (!result) return NextResponse.json({ error: "Gmail is not configured for this deployment." }, { status: 503 });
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
