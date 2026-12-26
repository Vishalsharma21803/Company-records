// Saving jobs that a user's search found. The AI gives a verdict; the checks here decide what the job may become.
import { sql } from "./db";
import { mentions } from "./resume-facts";
import type { SearchRules } from "./rules-schema";
import { detectPlatform, normCompany, normalizeUrl } from "./stages";

export type FoundJob = {
  url: string; apply_url?: string; title: string; company: string; platform?: string; external_id?: string; location?: string; work_mode?: string; experience?: string;
  description: string; posted_at?: string; applicants?: number; easy_apply?: boolean; salary?: string; source?: string; also_on?: { platform: string; url: string }[];
  open: { status: "open" | "unconfirmed" | "closed"; evidence: string; checked_at: string };
  min_years?: number | null; verdict: "fit" | "check" | "skip"; reason: string; quote?: string; check?: string; match_pct?: number; skills_matched?: string[]; skills_missing?: string[];
};
export type Placed = { stage: "ready" | "verify"; reasons: string[] } | { refused: string };

const SCAM = /registration fee|security deposit|refundable deposit|training fee|pay (?:for|to) (?:the )?training|processing fee|joining fee|send (?:us )?(?:money|a payment)|gift cards?/i;
const NOT_SCAM = /(?:no|never|not?|don['’]?t|doesn['’]?t|without)\b[^.\n]{0,60}$/i;
export function asksForMoney(text: string): boolean {
  const m = SCAM.exec(text);
  return !!m && !NOT_SCAM.test(text.slice(Math.max(0, m.index - 80), m.index));
}
const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Where a judged job may go. Pure. "Ready" needs proof that it is open, whatever the AI said. */
export function placeJob(j: FoundJob, rules: SearchRules, now = Date.now()): Placed {
  if (j.open.status === "closed") return { refused: "closed" };
  if (asksForMoney(`${j.title}\n${j.description}`)) return { refused: "asks the applicant for money" };
  if (rules.avoid_companies.some((c) => normCompany(c) && normCompany(c) === normCompany(j.company))) return { refused: "company is on the avoid list" };
  if (j.reason.trim().length < 20) return { refused: "the reason is too short to check later" };
  const why: string[] = [];
  const age = now - Date.parse(j.open.checked_at);
  if (j.open.status !== "open" || !j.open.evidence.trim()) why.push("Check if still open");
  else if (!(age >= -5 * 60_000 && age <= 48 * 3600_000)) why.push("Check if still open (last check is too old)");
  if (j.description.trim().length < 300) why.push("Check full JD");
  if (j.min_years != null && j.min_years > rules.max_years_asked) why.push(`Check experience: asks for ${j.min_years}+ years`);
  if (j.quote && !squash(j.description).includes(squash(j.quote))) why.push("Check the quoted line: it isn’t in the description");
  const never = rules.skills_never.filter((s) => mentions(j.title, s));
  if (never.length) why.push(`Check skills: the title asks for ${never.join(", ")}`);
  if (j.verdict === "check") why.push(j.check?.trim() ? `Check ${j.check.trim().replace(/^check\s+/i, "")}` : "Manual check");
  return { stage: why.length ? "verify" : "ready", reasons: [...new Set(why)].map((r) => r.slice(0, 200)) };
}

const titleKey = (t: string) => squash(t.replace(/\(.*?\)|\[.*?\]/g, " "));
/** Which of these jobs are already tracked: by link, by the board's own id, or by the same company and title. */
export async function knownJobs(jobs: { url: string; external_id?: string; platform?: string; company?: string; title?: string }[]): Promise<number[]> {
  const rows = await sql`select j.url, j.apply_url, j.external_id, j.platform, j.title, c.name_norm from jobs j left join companies c on c.id = j.company_id`;
  const urls = new Set(rows.flatMap((r) => [r.url, r.apply_url]).filter(Boolean)), ids = new Set(rows.filter((r) => r.external_id).map((r) => `${r.platform}|${r.external_id}`));
  const pairs = new Set(rows.filter((r) => r.name_norm).map((r) => `${r.name_norm}|${titleKey(String(r.title))}`));
  return jobs.flatMap((j, i) => {
    let url = j.url; try { url = normalizeUrl(j.url); } catch { /* compared as given */ }
    return urls.has(url) || urls.has(j.url) || (j.external_id && ids.has(`${j.platform}|${j.external_id}`)) || (j.company && j.title && pairs.has(`${normCompany(j.company)}|${titleKey(j.title)}`)) ? [i] : [];
  });
}

export type SaveResult = { url: string; title: string; company: string; result: "ready" | "verify" | "skipped" | "duplicate" | "refused" | "over_limit"; note?: string; id?: string };
export async function saveJobs(jobs: FoundJob[], rules: SearchRules, runId: string | null): Promise<SaveResult[]> {
  const known = new Set(await knownJobs(jobs));
  const [{ n }] = await sql`select count(*)::int as n from jobs where created_by = 'ai' and created_at > now() - interval '24 hours'`;
  let left = rules.jobs_per_day - n;
  const out: SaveResult[] = [];
  const seen = new Set<string>();
  for (const [i, j] of jobs.entries()) {
    const base = { url: j.url, title: j.title, company: j.company };
    if (j.verdict === "skip") { out.push({ ...base, result: "skipped", note: j.reason }); continue; }
    const key = `${normCompany(j.company)}|${titleKey(j.title)}`;
    if (known.has(i) || seen.has(key)) { out.push({ ...base, result: "duplicate" }); continue; }
    const place = placeJob(j, rules);
    if ("refused" in place) { out.push({ ...base, result: "refused", note: place.refused }); continue; }
    if (left <= 0) { out.push({ ...base, result: "over_limit", note: `Already saved ${rules.jobs_per_day} in the last 24 hours (jobs_per_day).` }); continue; }
    let url: string; try { url = normalizeUrl(j.url); } catch { out.push({ ...base, result: "refused", note: "not a valid link" }); continue; }
    const id = await sql.begin(async (tx) => {
      const [co] = await tx`insert into companies (name, name_norm) values (${j.company}, ${normCompany(j.company) || j.company.toLowerCase()}) on conflict (name_norm) do update set name = companies.name returning id`;
      const matched = j.skills_matched?.length ?? 0, missing = j.skills_missing?.length ?? 0;
      const exp = j.min_years == null ? "unknown" : j.min_years * 12 <= rules.experience_total_months || j.min_years === 0 ? "met" : "gap";
      const [job] = await tx`insert into jobs (company_id, title, platform, url, apply_url, external_id, location, work_mode, experience, match_pct, why_fit, gaps, jd_text, posted_at, applicants, easy_apply, salary_text,
          stage, created_by, source, open_status, open_evidence, open_checked_at, fit_status, experience_status, experience_evidence, skills_matched, skills_total, verify_reasons, also_on, discovered_run)
        values (${co.id}, ${j.title}, ${j.platform || detectPlatform(url)}, ${url}, ${j.apply_url || url}, ${j.external_id ?? null}, ${j.location ?? null}, ${j.work_mode ?? null}, ${j.experience ?? null},
          ${j.match_pct ?? null}, ${j.reason}, ${j.skills_missing?.join(", ") || null}, ${j.description}, ${j.posted_at ?? null}, ${j.applicants ?? null}, ${j.easy_apply ?? null}, ${j.salary ?? null},
          ${place.stage}, 'ai', ${j.source ?? null}, ${j.open.status}, ${j.open.evidence || null}, ${j.open.checked_at}, ${j.verdict === "fit" ? "fit" : "insufficient"}, ${exp}, ${j.quote ?? null},
          ${matched}, ${matched + missing}, ${place.reasons}, ${tx.json((j.also_on ?? []) as never)}, ${runId})
        on conflict (url) do nothing returning id`;
      if (job) await tx`insert into events (job_id, actor, type, detail) values (${job.id}, 'ai', 'created', ${tx.json({ source: j.source ?? "search", reason: j.reason })})`;
      return job?.id as string | undefined;
    });
    if (!id) { out.push({ ...base, result: "duplicate" }); continue; }
    seen.add(key); left--;
    out.push({ ...base, result: place.stage, id, ...(place.reasons.length ? { note: place.reasons.join("; ") } : {}) });
  }
  return out;
}
