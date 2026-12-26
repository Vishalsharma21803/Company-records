import { NextResponse } from "next/server";
import { z } from "zod";
import { API_PROVIDERS, keyStatus, saveKey } from "@/lib/settings";
import { withUser } from "@/lib/with-user";
const S = z.object({ provider: z.enum(API_PROVIDERS), key: z.string().trim().min(10).max(400).nullable() });
async function put(req: Request) {
  const p = S.safeParse(await req.json().catch(() => ({})));
  if (!p.success) return NextResponse.json({ error: "Paste a valid API key" }, { status: 400 });
  await saveKey(p.data.provider, p.data.key);
  return NextResponse.json({ keys: await keyStatus() });
}

export const PUT = withUser(put);
