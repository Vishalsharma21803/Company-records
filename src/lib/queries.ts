import { sql } from "./db";
import { mergeRules } from "./rules-schema";
import { tenant } from "./tenant";
import { candidateYears, readyFitTier } from "./ready-fit";

export type JobRow = {
  id: string; company: string; company_id: string | null; title: string; platform: string; url: string; apply_url: string | null;
  location: string | null; work_mode: string | null; experience: string | null; match_pct: number | null; why_fit: string | null;
  gaps: string | null; posted_at: string | null; applicants: number | null; easy_apply: boolean | null; is_open: boolean | null;
  stage: string; priority: number | null; resume_plan: string | null; applied_at: string | null; follow_up_at: string | null;
  blocked_reason: string | null; salary_text: string | null; salary_source_url: string | null;
  notes: string | null; archived: boolean; created_by: string; created_at: string; updated_at: string;
  source: string | null; apply_route: string | null; requisition_key: string | null; open_status: string | null; open_evidence: string | null;
  open_checked_at: string | null; fit_status: string | null; experience_status: string | null; experience_evidence: string | null;
  skills_matched: number | null; skills_total: number | null; verify_reasons: string[]; lead_url: string | null;
  also_on: { platform: string; url: string }[];
  resumes: { id: string; label: string; filename: string; created_at: string; base_score: number | null; tailored_score: number | null; reviewer_decision: string | null; change_note: string | null; report: string | null }[];
  referrals: { id: string; name: string; title: string | null; linkedin_url: string | null; reason: string | null; message: string | null; status: string; sent_at: string | null;
    kind: string; email: string | null; email_status: string | null; evidence: string | null; subject: string | null; is_alumni: boolean | null;
    tenure_months: number | null; followup_at: string | null; linkedin_message: string | null; connect_note: string | null; hook: string | null }[];
  outreach_status: { checked_at?: string; hiring?: string; hiring_note?: string; referrals?: number; referral_note?: string } | null;
  new_emails: number;
  email_count: number;
  ready_fit_tier: number;
};

export type InboxJobOption = {
  id: string;
  company: string;
  title: string;
  archived: boolean;
};

/** How well a job fits the signed-in user: the owner by his stack, everyone else by their own search rules. */
export function fitTierFor(searchRules: unknown) {
  const rules = tenant().owner ? null : mergeRules(searchRules);
  const own = rules ? { roles: rules.roles, seniorOk: rules.seniority.some((s) => s === "senior" || s === "lead") } : undefined;
  return (job: Parameters<typeof readyFitTier>[0], experience: string) => readyFitTier(job, rules ? rules.experience_total_months / 12 : candidateYears(experience), own);
}

/** Lightweight job list for Inbox linking dropdown (~97% smaller than listJobs()). */
export async function listInboxJobs(): Promise<InboxJobOption[]> {
  const rows = await sql`
    select j.id, coalesce(c.name, '—') as company, j.title, j.archived
    from jobs j
    left join companies c on c.id = j.company_id
    order by j.archived, coalesce(j.priority, 9), j.created_at desc`;
  return rows.map((r) => ({
    id: String(r.id),
    company: String(r.company),
    title: String(r.title),
    archived: Boolean(r.archived),
  }));
}

async function queryJobRows(onlyId?: string): Promise<JobRow[]> {
  const rows = await sql`
    with cfg as (
      select
        max(case when key = 'profile' then value->>'total_experience' end) as candidate_experience,
        (select value from app_settings where key = 'search_rules' limit 1) as search_rules
      from app_settings
      where key in ('profile', 'search_rules')
    ),
    resumes_by_job as (
      select r.job_id,
        json_agg(json_build_object(
          'id', r.id, 'label', r.label, 'filename', r.filename, 'created_at', r.created_at,
          'base_score', r.base_score, 'tailored_score', r.tailored_score, 'reviewer_decision', r.reviewer_decision,
          'report', ${onlyId ? sql`r.report` : sql`null`},
          'change_note',
          case when coalesce(r.report,'') like '%**What changed:** %' then nullif(split_part(split_part(r.report, '**What changed:** ', 2), E'\n', 1),'')
          when r.label ilike 'Tailored resume%' then nullif(split_part(split_part(coalesce(r.report,''), '**Draft changes:** ', 2), E'\n', 1),'')
          when r.label ilike 'Original kept%' then coalesce(nullif(split_part(split_part(coalesce(r.report,''), '**Original kept.** ', 2), E'\n', 1),''), 'Original kept.')
          when r.label ilike 'Base resume after review%' and r.reviewer_decision = 'reject' then 'Original kept — the draft did not pass review.'
          when r.label ilike 'Base resume after review%' then 'Original kept — the draft did not improve keyword coverage.'
          when r.label ilike 'Base resume%' then 'Original kept — no tailoring needed.'
          end
        ) order by r.created_at desc) as resumes
      from resumes r
      where r.job_id is not null and r.is_current ${onlyId ? sql`and r.job_id = ${onlyId}` : sql``}
      group by r.job_id
    ),
    referrals_by_job as (
      select f.job_id,
        json_agg(json_build_object(
          'id', f.id, 'name', f.name, 'title', f.title, 'linkedin_url', f.linkedin_url,
          'reason', f.reason, 'message', f.message, 'status', f.status, 'sent_at', f.sent_at, 'kind', f.kind, 'email', f.email,
          'email_status', f.email_status, 'evidence', f.evidence, 'subject', f.subject, 'is_alumni', f.is_alumni, 'tenure_months', f.tenure_months,
          'followup_at', to_char(f.followup_at, 'YYYY-MM-DD'), 'linkedin_message', f.linkedin_message, 'connect_note', f.connect_note, 'hook', f.hook
        ) order by case f.kind when 'referral' then 0 when 'recruiter' then 1 when 'hiring_manager' then 2 when 'post_author' then 3 else 4 end, f.created_at) as referrals
      from referrals f
      ${onlyId ? sql`where f.job_id = ${onlyId}` : sql``}
      group by f.job_id
    ),
    emails_by_job as (
      select e.job_id,
        count(*) filter (where e.category = 'action' and e.done_at is null)::int as new_emails,
        count(*)::int as email_count
      from emails e
      where e.job_id is not null ${onlyId ? sql`and e.job_id = ${onlyId}` : sql``}
      group by e.job_id
    )
    select j.id, coalesce(c.name, '—') as company, j.company_id, j.title, j.platform, j.url, j.apply_url, j.location, j.work_mode,
      j.experience, j.match_pct, j.why_fit, j.gaps, to_char(j.posted_at, 'YYYY-MM-DD') as posted_at, j.applicants, j.easy_apply, j.is_open,
      j.stage, j.blocked_reason, j.salary_text, j.salary_source_url, j.priority, j.resume_plan, j.applied_at, to_char(j.follow_up_at, 'YYYY-MM-DD') as follow_up_at, j.notes, j.archived,
      j.created_by, j.created_at, j.updated_at,
      case when not j.archived and j.stage = 'ready' then j.jd_text else null end as jd_text,
      j.source, j.apply_route, j.requisition_key, j.open_status, j.open_evidence, j.open_checked_at, j.fit_status, j.experience_status,
      j.experience_evidence, j.skills_matched, j.skills_total, coalesce(j.verify_reasons, '{}') as verify_reasons, j.lead_url, coalesce(j.also_on, '[]') as also_on, j.outreach_status,
      cfg.candidate_experience,
      cfg.search_rules,
      coalesce(rbj.resumes, '[]'::json) as resumes,
      coalesce(fbj.referrals, '[]'::json) as referrals,
      coalesce(ebj.new_emails, 0) as new_emails,
      coalesce(ebj.email_count, 0) as email_count
    from jobs j
    cross join cfg
    left join companies c on c.id = j.company_id
    left join resumes_by_job rbj on rbj.job_id = j.id
    left join referrals_by_job fbj on fbj.job_id = j.id
    left join emails_by_job ebj on ebj.job_id = j.id
    ${onlyId ? sql`where j.id = ${onlyId}` : sql``}
    order by j.archived, coalesce(j.priority, 9), j.created_at desc`;
  const tierOf = fitTierFor(rows[0]?.search_rules);
  return rows.map((r) => {
    const { jd_text, candidate_experience, search_rules: _rules, ...fields } = r; // eslint-disable-line @typescript-eslint/no-unused-vars
    const job = fields as unknown as JobRow;
    const tier = tierOf({ ...job, jd_text: jd_text as string | null }, String(candidate_experience ?? ""));
    const o: Record<string, unknown> = { ...fields, ready_fit_tier: tier };
    for (const k of Object.keys(o)) if (o[k] instanceof Date) o[k] = (o[k] as Date).toISOString();
    return o;
  }) as unknown as JobRow[];
}

export async function listJobs(): Promise<JobRow[]> {
  return queryJobRows();
}

export async function getJobRow(id: string): Promise<JobRow | null> {
  const rows = await queryJobRows(id);
  return rows[0] ?? null;
}

export async function getJobDetail(id: string) {
  const [job] = await sql`select j.id, j.jd_text from jobs j where j.id = ${id}`;
  if (!job) return null;
  const [emails, events, resumeRows] = await Promise.all([
    sql`select id, from_addr, from_name, subject, snippet, received_at, kind, needs_review, category, summary, due_text, action_link, done_at from emails where job_id = ${id} and coalesce(category,'') <> 'noise' order by received_at desc nulls last`,
    sql`select id::text, actor, type, detail, created_at from events where job_id = ${id} order by created_at desc limit 100`,
    sql`select id, report from resumes where job_id = ${id} and is_current`,
  ]);
  const resume_reports: Record<string, string | null> = {};
  for (const r of resumeRows) resume_reports[String(r.id)] = (r.report as string | null) ?? null;
  return { jd_text: job.jd_text as string | null, emails, events, resume_reports };
}

export async function unmatchedEmails() {
  return sql`select id, from_addr, subject, snippet, received_at, kind from emails where job_id is null and needs_review order by received_at desc limit 50`;
}

export async function logEvent(jobId: string | null, type: string, detail: unknown, actor = "you") {
  await sql`insert into events (job_id, actor, type, detail) values (${jobId}, ${actor}, ${type}, ${sql.json(detail as never)})`;
}
