// Search rules: one document per user, edited in Settings → Search rules or by the user's own AI. No database access here,
// so the browser, the server and the tests share it. The plugin's search engine reads the same fields.
import { z } from "zod";

const word = z.string().trim().min(1).max(80);
const uniq = (xs: string[]) => { const seen = new Set<string>(); return xs.filter((x) => !seen.has(x.toLowerCase()) && !!seen.add(x.toLowerCase())); };
const words = (max: number) => z.array(word).max(max).transform(uniq);

export const SENIORITY = ["intern", "entry", "mid", "senior", "lead"] as const;
export const JOB_TYPES = ["full_time", "part_time", "internship", "contract", "freelance"] as const;
export const WORK_MODES = ["onsite", "hybrid", "remote"] as const;
export const STRICTNESS = ["strict", "balanced", "wide"] as const;
export const CONTACT_KINDS = ["recruiter", "hiring_manager", "referral"] as const;
export const ATS = ["greenhouse", "lever", "ashby", "smartrecruiters"] as const;

const shape = {
  roles: words(20),
  avoid_title_words: words(80),
  skills_know: z.array(z.object({ name: word, aliases: words(12).default([]) })).max(80),
  skills_learning: words(40),
  skills_never: words(60),
  experience_total_months: z.number().int().min(0).max(600),
  experience_fulltime_months: z.number().int().min(0).max(600),
  max_years_asked: z.number().min(0).max(40),
  seniority: z.array(z.enum(SENIORITY)).max(5),
  job_types: z.array(z.enum(JOB_TYPES)).max(5),
  countries: z.array(z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Use two-letter country codes, like IN or US")).max(10),
  cities: words(30),
  work_modes: z.array(z.enum(WORK_MODES)).max(3),
  global_remote: z.boolean(),
  salary_min: z.number().min(0).max(1e9).nullable().describe("Lowest pay for a whole year, as a full number (4 lakh = 400000). Jobs that don't state pay are kept"),
  salary_currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a three-letter currency, like INR or USD"),
  max_age_days: z.number().int().min(1).max(90),
  jobs_per_day: z.number().int().min(1).max(100),
  strictness: z.enum(STRICTNESS),
  allow_agencies: z.boolean(),
  allow_unnamed_employers: z.boolean(),
  avoid_companies: words(100),
  career_pages: z.array(z.object({ ats: z.enum(ATS), slug: z.string().trim().regex(/^[A-Za-z0-9_.-]{1,80}$/), company: word })).max(100),
  daily_spend_usd: z.number().min(0).max(50),
  contact_kinds: z.array(z.enum(CONTACT_KINDS)).max(3),
  contacts_per_job: z.number().int().min(0).max(10),
  notes: z.string().trim().max(4000),
};
export const RulesSchema = z.object(shape).strict();
export const RulesPatch = RulesSchema.partial().strict();
export type SearchRules = z.output<typeof RulesSchema>;
export const RULE_KEYS = Object.keys(shape) as (keyof SearchRules)[];

/** Neutral starting point. Nothing about any one field of work: roles and skills stay empty until the person sets them. */
export const DEFAULT_RULES: SearchRules = {
  roles: [], avoid_title_words: [], skills_know: [], skills_learning: [], skills_never: [],
  experience_total_months: 0, experience_fulltime_months: 0, max_years_asked: 2,
  seniority: ["entry", "mid"], job_types: ["full_time"], countries: [], cities: [], work_modes: ["onsite", "hybrid", "remote"], global_remote: false,
  salary_min: null, salary_currency: "INR", max_age_days: 14, jobs_per_day: 20, strictness: "balanced",
  allow_agencies: false, allow_unnamed_employers: false, avoid_companies: [], career_pages: [], daily_spend_usd: 1,
  contact_kinds: ["recruiter", "hiring_manager"], contacts_per_job: 0, notes: "",
};

/** Saved rules over the defaults. A field that is no longer valid falls back alone; the rest is kept. */
export function mergeRules(saved: unknown): SearchRules {
  const out = structuredClone(DEFAULT_RULES) as Record<string, unknown>;
  if (saved && typeof saved === "object") for (const k of RULE_KEYS) {
    const v = (saved as Record<string, unknown>)[k];
    if (v === undefined) continue;
    const p = shape[k].safeParse(v);
    if (p.success) out[k] = p.data;
  }
  return out as SearchRules;
}

/** What still has to be answered before a search makes sense. */
export function missingRules(r: SearchRules): string[] {
  const out: string[] = [];
  if (!r.roles.length) out.push("roles");
  if (!r.skills_know.length) out.push("skills_know");
  if (!r.countries.length && !r.global_remote) out.push("countries");
  return out;
}

export function ruleProblems(r: SearchRules): string[] {
  const out: string[] = [];
  const know = new Set(r.skills_know.flatMap((s) => [s.name, ...s.aliases]).map((s) => s.toLowerCase()));
  const both = r.skills_never.filter((s) => know.has(s.toLowerCase()));
  if (both.length) out.push(`Listed both as a skill you have and one you never claim: ${both.join(", ")}.`);
  if (r.experience_fulltime_months > r.experience_total_months) out.push("Full-time experience can’t be more than total experience.");
  const bad = r.avoid_title_words.filter((w) => r.roles.some((role) => ` ${role.toLowerCase()} `.includes(` ${w.toLowerCase()} `)));
  if (bad.length) out.push(`These words to avoid are part of a role you want: ${bad.join(", ")}.`);
  return out;
}

/** First-time questions. The user's AI reads their résumé, suggests an answer to each, asks, then saves the answers here. */
export const SETUP_QUESTIONS: { id: string; ask: string; suggest: string; saves: string[] }[] = [
  { id: "roles", ask: "Which job titles should I search for?", suggest: "Current title, the next step up, and 3–6 common names for the same work.", saves: ["roles"] },
  { id: "avoid", ask: "Which kinds of job should I never show you?", suggest: "Titles that share words with theirs but are different work, plus companies to avoid (such as their current employer).", saves: ["avoid_title_words", "avoid_companies"] },
  { id: "skills", ask: "Are these the skills you can defend in an interview? Which are you only learning, and which should never be claimed?", suggest: "Skills with evidence in the résumé, each with its common other names. Put anything without evidence under learning or never.", saves: ["skills_know", "skills_learning", "skills_never"] },
  { id: "experience", ask: "How much experience do you have, full-time and including internships? What is the most a job can ask for?", suggest: "Work it out month by month from the résumé dates and show the working. Suggest one year above their total as the most a job can ask.", saves: ["experience_total_months", "experience_fulltime_months", "max_years_asked", "seniority"] },
  { id: "place", ask: "Where do you want to work, and is on-site, hybrid or remote fine? Remote jobs from other countries too?", suggest: "Their country and city from the résumé.", saves: ["countries", "cities", "work_modes", "global_remote"] },
  { id: "type", ask: "Full-time only, or also internships, contracts or part-time? Is there a minimum salary?", suggest: "Full-time only, no minimum salary, unless the résumé says otherwise.", saves: ["job_types", "salary_min", "salary_currency"] },
  { id: "strictness", ask: "Few close matches, or more jobs with looser matches? How many a day, and how old can a job be?", suggest: "Balanced, 20 a day, 14 days.", saves: ["strictness", "jobs_per_day", "max_age_days"] },
  { id: "employers", ask: "Show jobs from staffing agencies or from employers that aren’t named?", suggest: "No to both.", saves: ["allow_agencies", "allow_unnamed_employers"] },
  { id: "spend", ask: "What is the most a day of searching may cost on your own Treg account?", suggest: "$1. Company job boards and remote boards are free either way.", saves: ["daily_spend_usd"] },
  { id: "contacts", ask: "Should I look for people to contact about a job? Who, and how many?", suggest: "Off to begin with (0). It costs extra.", saves: ["contacts_per_job", "contact_kinds"] },
  { id: "notes", ask: "Anything else I should always keep in mind?", suggest: "Leave empty.", saves: ["notes"] },
];
