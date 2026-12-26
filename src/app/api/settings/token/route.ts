import { NextResponse } from "next/server";
import { newExtensionToken, revokeExtensionToken } from "@/lib/settings";
import { withUser } from "@/lib/with-user";
/** Adds a token for one more browser. Existing tokens keep working. */
async function post(req: Request) {
  const body = await req.json().catch(() => ({})) as { name?: string };
  return NextResponse.json(await newExtensionToken(body.name));
}
/** Disconnects one browser's token: DELETE /api/settings/token?id=… */
async function remove(req: Request) {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  return (await revokeExtensionToken(id)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Token not found" }, { status: 404 });
}

export const POST = withUser(post);
export const DELETE = withUser(remove);
