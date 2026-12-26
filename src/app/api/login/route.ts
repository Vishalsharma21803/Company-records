import { NextResponse } from "next/server";
import { signedIn } from "@/lib/session-response";
import { attemptKeys, loginUser, recordAttempt, tooManyAttempts } from "@/lib/platform";
import { checkCredentials } from "@/lib/auth";

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const user = String(body.username ?? ""), pass = String(body.password ?? "");
  const keys = attemptKeys(req, user);
  if (await tooManyAttempts(keys)) return NextResponse.json({ error: "Too many tries. Wait 15 minutes, then try again." }, { status: 429 });
  const subject = checkCredentials(user, pass) ? user.trim().toLowerCase() : pass.length <= 200 ? await loginUser(user, pass) : null;
  if (!subject) {
    await recordAttempt(keys);
    await new Promise((r) => setTimeout(r, 400));
    return NextResponse.json({ error: "Wrong username or password" }, { status: 401 });
  }
  return signedIn(subject);
}
