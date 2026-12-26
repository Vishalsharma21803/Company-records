import { NextResponse } from "next/server";
import { z } from "zod";
import { AccountError, createInvite, people, revokeInvite, setDisabled } from "@/lib/platform";
import { withUser } from "@/lib/with-user";
export const dynamic = "force-dynamic";
/** Owner only: lib/platform.ts refuses everyone else. */
const guard = async (run: () => Promise<unknown>) => {
  try { return NextResponse.json(await run()); }
  catch (e) { if (e instanceof AccountError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
};
const get = async () => guard(people);
const post = async (req: Request) => { const b = (await req.json().catch(() => ({}))) as { note?: unknown }; return guard(async () => ({ code: await createInvite(String(b.note ?? "")) })); };
async function patch(req: Request) {
  const p = z.object({ id: z.string().uuid(), disabled: z.boolean() }).safeParse(await req.json().catch(() => ({})));
  return p.success ? guard(async () => ({ ok: await setDisabled(p.data.id, p.data.disabled) })) : NextResponse.json({ error: "Invalid request" }, { status: 400 });
}
async function remove(req: Request) {
  const id = z.string().uuid().safeParse(new URL(req.url).searchParams.get("invite"));
  return id.success ? guard(async () => ({ ok: await revokeInvite(id.data) })) : NextResponse.json({ error: "Invalid request" }, { status: 400 });
}
export const GET = withUser(get);
export const POST = withUser(post);
export const PATCH = withUser(patch);
export const DELETE = withUser(remove);
