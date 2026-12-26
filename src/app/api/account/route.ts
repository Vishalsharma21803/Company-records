import { NextResponse } from "next/server";
import { z } from "zod";
import { AccountError, changePassword } from "@/lib/platform";
import { signedIn } from "@/lib/session-response";
import { withUser } from "@/lib/with-user";
async function put(req: Request) {
  const p = z.object({ current: z.string().max(200), next: z.string().max(200) }).safeParse(await req.json().catch(() => ({})));
  if (!p.success) return NextResponse.json({ error: "Fill in both passwords." }, { status: 400 });
  try { return await signedIn(await changePassword(p.data.current, p.data.next)); }
  catch (e) { if (e instanceof AccountError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
}
export const PUT = withUser(put);
