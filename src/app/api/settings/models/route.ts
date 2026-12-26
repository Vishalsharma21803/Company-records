import { NextResponse } from "next/server";
import { z } from "zod";
import { listModels } from "@/lib/llm";
import { PROVIDERS } from "@/lib/settings";
import { withUser } from "@/lib/with-user";
export const dynamic = "force-dynamic";
async function get(req: Request) {
  const p = z.enum(PROVIDERS).safeParse(new URL(req.url).searchParams.get("provider"));
  if (!p.success) return NextResponse.json({ error: "Unknown provider" }, { status: 400 });
  try { return NextResponse.json({ models: await listModels(p.data) }); }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Couldn’t list models" }, { status: 502 }); }
}

export const GET = withUser(get);
