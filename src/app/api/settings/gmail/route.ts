import { ImapFlow } from "imapflow";
import { NextResponse } from "next/server";
import { z } from "zod";
import { mailAccount, removeMailAccount, saveMailAccount } from "@/lib/mail-account";
import { setLiveSwitch } from "@/lib/outreach";
import { withUser } from "@/lib/with-user";
export const runtime = "nodejs";
export const maxDuration = 30;
const state = async () => { const m = await mailAccount(); return { address: m?.address ?? null, from: m?.from ?? null }; };
const get = async () => NextResponse.json(await state());
/** Saved only after Gmail accepts it. The password is stored encrypted and never sent back. */
async function put(req: Request) {
  const p = z.object({ address: z.string().trim().email().max(254), password: z.string().trim().min(16).max(40) }).safeParse(await req.json().catch(() => ({})));
  if (!p.success) return NextResponse.json({ error: "Enter your Gmail address and the 16-letter app password." }, { status: 400 });
  const client = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user: p.data.address, pass: p.data.password.replace(/\s/g, "") }, logger: false, connectionTimeout: 10000, greetingTimeout: 10000 });
  try { await client.connect(); await client.logout(); }
  catch { return NextResponse.json({ error: "Gmail didn’t accept that. Check the address, and use an app password, not your normal password." }, { status: 400 }); }
  await setLiveSwitch(false); // a new account never starts with sending on
  await saveMailAccount(p.data.address, p.data.password);
  return NextResponse.json(await state());
}
const remove = async () => { await setLiveSwitch(false); await removeMailAccount(); return NextResponse.json(await state()); };
export const GET = withUser(get);
export const PUT = withUser(put);
export const DELETE = withUser(remove);
