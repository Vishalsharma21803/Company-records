import { NextResponse } from "next/server";
import { z } from "zod";
import { AccountError, attemptKeys, recordAttempt, signup, tooManyAttempts } from "@/lib/platform";
import { signedIn } from "@/lib/session-response";
export const runtime = "nodejs";
const S = z.object({ code: z.string().trim().min(4).max(40), username: z.string().trim().min(3).max(32), name: z.string().trim().max(80).default(""), password: z.string().min(1).max(200) });
export async function POST(req: Request) {
  const p = S.safeParse(await req.json().catch(() => ({})));
  if (!p.success) return NextResponse.json({ error: "Fill in every field." }, { status: 400 });
  const keys = attemptKeys(req, "signup");
  if (await tooManyAttempts(keys.slice(0, 2))) return NextResponse.json({ error: "Too many tries. Wait 15 minutes, then try again." }, { status: 429 });
  try { return await signedIn(await signup(p.data)); }
  catch (e) {
    if (!(e instanceof AccountError)) throw e;
    if (e.status === 403) await recordAttempt(keys);
    return NextResponse.json({ error: e.message }, { status: e.status });
  }
}
