// Reading and changing the signed-in user's search rules. Every change is recorded and can be undone.
import { sql } from "./db";
import { allSettings } from "./settings";
import { RulesPatch, mergeRules, ruleProblems, type SearchRules } from "./rules-schema";

export class RulesError extends Error { name = "RulesError"; } // set by hand: class names are shortened in the production build
const KEY = "search_rules";
const noTable = (e: unknown) => (e as { code?: string })?.code === "42P01";

export async function getRules(all?: Record<string, unknown>): Promise<SearchRules> { return mergeRules((all ?? (await allSettings()))[KEY]); }

export async function changeRules(patch: unknown, actor: "you" | "your AI", reason?: string): Promise<{ rules: SearchRules; changed: string[] }> {
  const p = RulesPatch.safeParse(patch);
  if (!p.success) { const i = p.error.issues[0]; throw new RulesError(`${i.path.join(".") || "rules"}: ${i.message}`); }
  return sql.begin(async (tx) => {
    // Lock first, so an edit in Settings and one from the AI at the same moment can't overwrite each other.
    await tx`insert into app_settings(key, value) values (${KEY}, '{}') on conflict (key) do nothing`;
    const [row] = await tx`select value from app_settings where key = ${KEY} for update`;
    const before = mergeRules(row?.value);
    const after = mergeRules({ ...before, ...p.data });
    const problems = ruleProblems(after);
    if (problems.length) throw new RulesError(problems.join(" "));
    const changed = (Object.keys(after) as (keyof SearchRules)[]).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
    if (changed.length) {
      await tx`update app_settings set value = ${tx.json(after as never)}, updated_at = now() where key = ${KEY}`;
      await tx`insert into rule_changes(actor, reason, before, after) values (${actor}, ${reason?.slice(0, 300) ?? null},
        ${tx.json(Object.fromEntries(changed.map((k) => [k, before[k]])) as never)}, ${tx.json(Object.fromEntries(changed.map((k) => [k, after[k]])) as never)})`;
    }
    return { rules: after, changed };
  }) as Promise<{ rules: SearchRules; changed: string[] }>;
}
export async function ruleHistory() {
  try {
    const rows = await sql`select id::int, actor, reason, before, after, created_at from rule_changes order by id desc limit 20`;
    return rows.map((r) => ({ id: r.id as number, actor: r.actor as string, reason: r.reason as string | null, before: r.before as Partial<SearchRules>, after: r.after as Partial<SearchRules>, created_at: (r.created_at as Date).toISOString() }));
  } catch (e) { if (noTable(e)) return []; throw e; }
}
/** Puts back the values one change replaced (and only those). */
export async function undoRuleChange(id: number, actor: "you" | "your AI") {
  const [r] = await sql`select before from rule_changes where id = ${id}`;
  if (!r) throw new RulesError("That change wasn’t found.");
  return changeRules(r.before, actor, `Undo of change ${id}`);
}
