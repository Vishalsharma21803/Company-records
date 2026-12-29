import { NextResponse } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { fitTierFor, getJobDetail, getJobRow, logEvent } from "@/lib/queries";
import { STAGE_KEYS, ACTIVE_STAGES } from "@/lib/stages";
import { withUser } from "@/lib/with-user";

export const dynamic = "force-dynamic";
const uuid = z.string().uuid();

async function get(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const includeFull = new URL(req.url).searchParams.get("full") === "1";
  if (includeFull) {
    const [d, job] = await Promise.all([getJobDetail(id), getJobRow(id)]);
    return d && job ? NextResponse.json({ ...d, job }) : NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const d = await getJobDetail(id);
  return d ? NextResponse.json(d) : NextResponse.json({ error: "Not found" }, { status: 404 });
}

const Patch = z.object({
  stage: z.enum(STAGE_KEYS as [string, ...string[]]).optional(),
  follow_up_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  blocked_reason: z.string().trim().max(500).nullable().optional(),
  notes: z.string().max(20000).nullable().optional(),
  priority: z.number().int().min(1).max(9).nullable().optional(),
  archived: z.boolean().optional(),
  title: z.string().trim().min(1).max(300).optional(),
  location: z.string().max(200).nullable().optional(),
  experience: z.string().max(50).nullable().optional(),
  work_mode: z.string().max(50).nullable().optional(),
  apply_url: z.string().url().nullable().optional(),
  jd_text: z.string().max(60000).nullable().optional(),
  applied_at: z.string().nullable().optional(),
});

async function patch(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const parsed = Patch.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  const d: Record<string, unknown> = { ...parsed.data };
  const [cur] = await sql`select stage, applied_at, follow_up_at from jobs where id = ${id}`;
  if (!cur) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (d.stage && d.stage !== cur.stage && ACTIVE_STAGES.includes(d.stage as never)) {
    if (!cur.applied_at && d.applied_at === undefined) d.applied_at = new Date().toISOString();
    if (d.stage === "applied" && !cur.follow_up_at && d.follow_up_at === undefined) {
      const f = new Date(Date.now() + 7 * 864e5 + 5.5 * 36e5); d.follow_up_at = f.toISOString().slice(0, 10);
    }
  }
  const keys = Object.keys(d);
  if (!keys.length) return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
  const fitChanged = keys.some((key) => ["title", "experience", "jd_text"].includes(key));
  const [fit] = await sql`update jobs set ${sql(d as Record<string, never>, keys as never)}, updated_at = now() where id = ${id}
    ${fitChanged ? sql`returning title, experience, match_pct, why_fit, gaps, jd_text,
      (select value->>'total_experience' from app_settings where key = 'profile') as candidate_experience,
      (select value from app_settings where key = 'search_rules') as search_rules` : sql``}`;
  if (d.stage && d.stage !== cur.stage) await logEvent(id, "stage", { from: cur.stage, to: d.stage });
  const other = keys.filter((k) => k !== "stage" && k !== "applied_at");
  if (other.length) await logEvent(id, "edit", { fields: other, ...(d.archived !== undefined ? { archived: d.archived } : {}) });
  const ready_fit_tier = fit ? fitTierFor(fit.search_rules)({
    title: fit.title, experience: fit.experience, match_pct: fit.match_pct,
    why_fit: fit.why_fit, gaps: fit.gaps, jd_text: fit.jd_text,
  }, fit.candidate_experience ?? "") : undefined;
  return NextResponse.json({ ok: true, ...d, ready_fit_tier });
}

export const GET = withUser(get);
export const PATCH = withUser(patch);
