import { NextResponse } from "next/server";
import { AccountError, createToken, listTokens, revokeToken } from "@/lib/platform";
import { withUser } from "@/lib/with-user";
export const dynamic = "force-dynamic";
/** Plugin tokens: what connects a person's own AI to their dashboard. */
const get = async () => NextResponse.json({ tokens: await listTokens("plugin") });
async function post(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { name?: unknown };
  try { return NextResponse.json(await createToken("plugin", String(b.name ?? ""))); }
  catch (e) { if (e instanceof AccountError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
}
const remove = async (req: Request) => (await revokeToken(new URL(req.url).searchParams.get("id") ?? "")) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Token not found" }, { status: 404 });
export const GET = withUser(get);
export const POST = withUser(post);
export const DELETE = withUser(remove);
