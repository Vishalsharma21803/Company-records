import { NextResponse } from "next/server";
import { z } from "zod";
import { RulesError, changeRules, getRules, ruleHistory, undoRuleChange } from "@/lib/rules";
import { missingRules } from "@/lib/rules-schema";
import { allSettings } from "@/lib/settings";
import { withUser } from "@/lib/with-user";
export const dynamic = "force-dynamic";
async function state() {
  const all = await allSettings(), rules = await getRules(all);
  return { rules, missing: missingRules(rules), setup_done: !!(all.setup as { completed_at?: string } | undefined)?.completed_at, has_resume: !!all.resume_data, history: await ruleHistory() };
}
const get = async () => NextResponse.json(await state());
async function put(req: Request) {
  try { await changeRules(await req.json().catch(() => null), "you"); return NextResponse.json(await state()); }
  catch (e) { if (e instanceof RulesError) return NextResponse.json({ error: e.message }, { status: 400 }); throw e; }
}
async function post(req: Request) {
  const p = z.object({ undo: z.number().int() }).safeParse(await req.json().catch(() => ({})));
  if (!p.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  try { await undoRuleChange(p.data.undo, "you"); return NextResponse.json(await state()); }
  catch (e) { if (e instanceof RulesError) return NextResponse.json({ error: e.message }, { status: 400 }); throw e; }
}
export const GET = withUser(get);
export const PUT = withUser(put);
export const POST = withUser(post);
