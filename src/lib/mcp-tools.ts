// The tools a user's own AI gets. Everything runs as the person the plugin token belongs to.
// Tools marked internal are for the plugin's search program; it hides them from the AI, so scraped proof can't be typed in by hand.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { applicationProfileSchema } from "./application-profile";
import { sql } from "./db";
import { knownJobs, saveJobs, type FoundJob } from "./job-intake";
import { PLAYBOOK_VERSION, TOPICS, playbook } from "./playbook";
import { getJobDetail, logEvent } from "./queries";
import { ResumeInput, TailoredInput, applyTailored, checkTailored, resumeText, withIds, type Resume } from "./resume-facts";
import { resumePdf } from "./resume-pdf";
import { RulesError, changeRules, getRules, ruleHistory, undoRuleChange } from "./rules";
import { RulesPatch, SETUP_QUESTIONS, missingRules } from "./rules-schema";
import { EMPTY_PROFILE, allSettings, getProfile, getScraper, saveProfile } from "./settings";
import { STAGE_KEYS, normCompany, normalizeUrl, detectPlatform } from "./stages";
import { finishTask, openTask, takeTask, waitingTasks } from "./tasks";
import { tenant } from "./tenant";
import { mentions } from "./resume-facts";

type Result = { content: { type: "text"; text: string }[]; isError?: boolean };
const ok = (v: unknown): Result => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v) }] });
const no = (message: string): Result => ({ content: [{ type: "text", text: message }], isError: true });
const id = z.string().uuid();
const setSetting = (key: string, value: unknown) => sql`insert into app_settings(key, value) values (${key}, ${sql.json(value as never)}) on conflict (key) do update set value = excluded.value, updated_at = now()`;

const PROFILE_TEXT = Object.fromEntries(Object.entries(EMPTY_PROFILE).filter(([, v]) => typeof v === "string").map(([k]) => [k, z.string().max(2000).optional()]));
delete (PROFILE_TEXT as Record<string, unknown>).resume_facts;
const ProfilePatch = z.object(PROFILE_TEXT).extend(applicationProfileSchema.partial().shape).strict();

const Found = z.object({
  url: z.string().url().max(2000), apply_url: z.string().url().max(2000).optional(), title: z.string().min(1).max(300), company: z.string().min(1).max(200), platform: z.string().max(50).optional(),
  external_id: z.string().max(200).optional(), location: z.string().max(300).optional(), work_mode: z.string().max(40).optional(), experience: z.string().max(80).optional(),
  description: z.string().max(40000), posted_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), applicants: z.number().int().min(0).optional(), easy_apply: z.boolean().optional(), salary: z.string().max(200).optional(), source: z.string().max(80).optional(),
  also_on: z.array(z.object({ platform: z.string().max(50), url: z.string().url().max(2000) })).max(10).optional(),
  open: z.object({ status: z.enum(["open", "unconfirmed", "closed"]), evidence: z.string().max(400), checked_at: z.string().datetime({ offset: true }) }),
  min_years: z.number().min(0).max(50).nullable().optional(), verdict: z.enum(["fit", "check", "skip"]), reason: z.string().max(1000), quote: z.string().max(500).optional(), check: z.string().max(200).optional(),
  match_pct: z.number().int().min(0).max(100).optional(), skills_matched: z.array(z.string().max(80)).max(40).optional(), skills_missing: z.array(z.string().max(80)).max(40).optional(),
});

export function buildServer(): McpServer {
  const s = new McpServer({ name: "company-records", version: PLAYBOOK_VERSION });
  type Shape = z.ZodRawShape;
  const tool = <S extends Shape>(name: string, description: string, shape: S, run: (a: z.output<z.ZodObject<S>>) => Promise<Result>, kind: "read" | "write" | "internal" = "write") =>
    s.registerTool(name, { description, inputSchema: shape, annotations: { readOnlyHint: kind === "read", destructiveHint: false, openWorldHint: false }, ...(kind === "internal" ? { _meta: { internal: true } } : {}) },
      (async (a: z.output<z.ZodObject<S>>) => {
        try { return await run(a); }
        catch (e) {
          if (e instanceof z.ZodError) return no(e.issues.slice(0, 4).map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
          if ((e as { code?: string }).code === "42P01") return no("This part of the dashboard isn’t set up yet. The dashboard owner needs to run its database update.");
          if (e instanceof RulesError) return no((e as Error).message);
          console.error(`mcp tool ${name} failed`, (e as Error).name, (e as { code?: string }).code ?? "");
          return no("That didn’t work because of a problem on the dashboard. Nothing was changed. Try again in a minute.");
        }
      }) as never);

  tool("get_started", "Call this first in any job-search conversation. Shows whether setup is finished, what is waiting, and what to do next.", {}, async () => {
    const all = await allSettings(); const rules = await getRules(all); const missing = missingRules(rules);
    if (!all.resume_data) missing.push("résumé (save_resume)");
    const [c] = await sql`select count(*) filter (where stage='ready')::int as ready, count(*) filter (where stage='verify')::int as to_verify, count(*) filter (where stage='applied')::int as applied from jobs where not archived`;
    const done = !missing.length; // filled in through Settings or by their AI, either counts
    const waiting = await waitingTasks(); const unfinished = waiting ? null : await openTask().catch(() => null);
    return ok({ user: tenant().username, setup_finished: done, missing, jobs: c, waiting_instructions: waiting, playbook_topics: TOPICS,
      next: !done ? 'Run setup: get_playbook("setup"), then get_setup.' : waiting ? 'There are instructions waiting: get_playbook("tasks"), then next_task.' : unfinished ? 'An instruction was started but not finished: get_playbook("tasks"), then next_task.' : 'Ask what they need. For new jobs: get_playbook("search").' });
  }, "read");
  tool("get_playbook", "How to do one part of the work properly. Read the matching topic before doing it.", { topic: z.enum(TOPICS) }, async ({ topic }) => ok(playbook(topic)), "read");

  // ---- setup and rules ----
  tool("get_setup", "First-time setup: the questions to ask, how to suggest an answer from the résumé, and what is saved now.", {}, async () => {
    const all = await allSettings(); const rules = await getRules(all);
    return ok({ questions: SETUP_QUESTIONS, current_rules: rules, still_missing: missingRules(rules), has_resume: !!all.resume_data });
  }, "read");
  tool("finish_setup", "Marks setup as finished, once the person has agreed to the summary.", {}, async () => {
    const all = await allSettings(); const missing = missingRules(await getRules(all));
    if (!all.resume_data) missing.push("résumé (save_resume)");
    if (missing.length) return no(`Still missing: ${missing.join(", ")}.`);
    await setSetting("setup", { completed_at: new Date().toISOString() }); return ok("Setup finished.");
  });
  tool("get_rules", "The person's search rules (roles, skills, places, limits).", {}, async () => ok(await getRules()), "read");
  tool("update_rules", "Changes search rules. Send only the fields that change; a list replaces the whole old list, so include the items to keep. Only when the person asked for or agreed to the change.",
    { changes: RulesPatch, reason: z.string().max(300).describe("What the person asked for, in a few words") }, async ({ changes, reason }) => {
      const r = await changeRules(changes, "your AI", reason);
      return ok(r.changed.length ? { changed: Object.fromEntries(r.changed.map((k) => [k, r.rules[k as keyof typeof r.rules]])) } : "Nothing changed: those were already the values.");
    });
  tool("rule_history", "The latest rule changes, with ids for undo.", {}, async () => ok(await ruleHistory()), "read");
  tool("undo_rule_change", "Puts back what one rule change replaced.", { id: z.number().int() }, async (a) => ok(await undoRuleChange(a.id, "your AI")));

  // ---- person ----
  tool("get_profile", "Details used to fill application forms.", {}, async () => { const { resume_facts: _f, ...p } = await getProfile(); void _f; return ok(Object.fromEntries(Object.entries(p).filter(([, v]) => v !== "" && !(Array.isArray(v) && !v.length)))); }, "read");
  tool("update_profile", "Changes details used to fill application forms. Only facts the person gave.", { changes: ProfilePatch }, async ({ changes }) => { await saveProfile(changes as never); return ok(`Saved: ${Object.keys(changes).join(", ") || "nothing"}`); });
  tool("get_resume", "The résumé as facts, each with an id.", {}, async () => { const all = await allSettings(); return all.resume_data ? ok(all.resume_data) : no("No résumé saved yet. Ask for it and call save_resume."); }, "read");
  tool("save_resume", "Saves the person's résumé as facts. Copy what it says; don't improve it. Replaces the saved one and gives every line an id.", ResumeInput.shape, async (a) => {
    const all = await allSettings(); const r = withIds(ResumeInput.parse(a)); const rules = await getRules(all);
    await setSetting("resume_data", r);
    if (!tenant().owner) await saveProfile({ resume_facts: resumeText(r).slice(0, 40000) }); // the owner keeps his own, hand-written facts
    const listed = rules.skills_never.filter((n) => mentions(resumeText(r), n));
    return ok({ saved: true, ids: [...r.experience, ...r.projects, ...r.education].map((e) => ({ id: e.id, title: e.title, org: e.org, lines: e.points.length })), ...(listed.length ? { warning: `The résumé mentions skills on the never-claim list: ${listed.join(", ")}. Ask which is right.` } : {}) });
  });

  // ---- jobs ----
  tool("list_jobs", "Tracked jobs, best match first.", { stage: z.enum(STAGE_KEYS as [string, ...string[]]).optional(), search: z.string().max(100).optional(), limit: z.number().int().min(1).max(100).default(25) }, async (a) => {
    const like = a.search ? `%${a.search.replace(/[%_\\]/g, "")}%` : null;
    return ok(await sql`select j.id, j.title, c.name as company, j.stage, j.location, j.work_mode, j.match_pct, j.why_fit, j.verify_reasons, j.url, to_char(j.posted_at,'YYYY-MM-DD') as posted_at, exists(select 1 from resumes r where r.job_id=j.id and r.is_current) as has_resume,
        (select count(*)::int from referrals f where f.job_id=j.id) as contacts
      from jobs j left join companies c on c.id=j.company_id where not j.archived and (${a.stage ?? null}::text is null or j.stage=${a.stage ?? null}) and (${like}::text is null or j.title ilike ${like} or c.name ilike ${like})
      order by j.match_pct desc nulls last, j.created_at desc limit ${a.limit}`);
  }, "read");
  tool("get_job", "One job with its full description.", { job_id: id }, async ({ job_id }) => {
    const [j] = await sql`select j.id, j.title, c.name as company, j.stage, j.url, j.apply_url, j.location, j.experience, j.match_pct, j.why_fit, j.gaps, j.verify_reasons, j.open_status, j.open_evidence, j.notes from jobs j left join companies c on c.id=j.company_id where j.id=${job_id}`;
    if (!j) return no("Job not found."); const d = await getJobDetail(job_id); return ok({ ...j, description: d?.jd_text ?? "" });
  }, "read");
  tool("add_job", "Adds a job the person gave you. It goes to \"To verify\", because nobody has checked that it's open.", { url: z.string().url().max(2000), title: z.string().min(1).max(300), company: z.string().min(1).max(200), location: z.string().max(200).optional(), description: z.string().max(40000).optional() }, async (a) => {
    if ((await knownJobs([a])).length) return no("Already tracked.");
    const url = normalizeUrl(a.url);
    const [co] = await sql`insert into companies(name,name_norm) values(${a.company}, ${normCompany(a.company) || a.company.toLowerCase()}) on conflict (name_norm) do update set name=companies.name returning id`;
    const [j] = await sql`insert into jobs(company_id,title,platform,url,apply_url,location,jd_text,stage,created_by,source,open_status,verify_reasons) values(${co.id},${a.title},${detectPlatform(url)},${url},${url},${a.location ?? null},${a.description ?? null},'verify','ai','Added by you','unconfirmed',${["Check if still open"]}) on conflict (url) do nothing returning id`;
    if (!j) return no("Already tracked."); await logEvent(j.id, "created", { source: "added through your AI" }, "ai"); return ok({ id: j.id, stage: "verify" });
  });
  tool("update_job", "Moves a job to another stage or changes its notes. Use \"applied\" and later stages only when the person says it happened.", { job_id: id, stage: z.enum(STAGE_KEYS as [string, ...string[]]).optional(), note: z.string().max(4000).optional(), said_by_person: z.boolean().default(false).describe("True only if the person told you this in the conversation") }, async (a) => {
    const [j] = await sql`select stage, notes, open_status, open_checked_at from jobs where id=${a.job_id} and not archived`;
    if (!j) return no("Job not found.");
    if (a.stage === "ready" && !(j.open_status === "open" && j.open_checked_at && Date.now() - (j.open_checked_at as Date).getTime() < 7 * 864e5) && !a.said_by_person) return no("There’s no recent proof that this job is open. Ask the person to open the link, or leave it in To verify.");
    if (a.stage && ["applied", "screening", "interview", "offer", "rejected", "ghosted"].includes(a.stage) && !a.said_by_person) return no("Ask the person first: this stage means something happened with the employer.");
    await sql`update jobs set stage=coalesce(${a.stage ?? null}, stage), notes=coalesce(${a.note ?? null}, notes), applied_at=case when ${a.stage ?? ""}='applied' then coalesce(applied_at, now()) else applied_at end, updated_at=now() where id=${a.job_id}`;
    if (a.stage && a.stage !== j.stage) await logEvent(a.job_id, "stage", { from: j.stage, to: a.stage }, "ai"); return ok("Saved.");
  });
  tool("save_tailored_resume", "Checks a tailored résumé against the saved facts, makes the PDF and attaches it to the job. Refused if any line claims something the facts don't say.", { job_id: id, draft: TailoredInput, what_changed: z.string().min(5).max(600) }, async (a) => {
    const all = await allSettings(); const facts = all.resume_data as Resume | undefined; if (!facts) return no("No résumé saved yet. Call save_resume first.");
    const [j] = await sql`select j.id, c.name as company from jobs j left join companies c on c.id=j.company_id where j.id=${a.job_id} and not j.archived`; if (!j) return no("Job not found.");
    const problems = checkTailored(facts, a.draft, await getRules(all)); if (problems.length) return no(`Not saved. Fix these first:\n- ${problems.join("\n- ")}`);
    const { pdf, pages } = await resumePdf(applyTailored(facts, a.draft)); if (pages > 2) return no(`Not saved: it runs to ${pages} pages. Two at most.`);
    const slug = (x: string) => x.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 50) || "resume";
    const filename = `${slug(facts.name)}_${slug(String(j.company))}.pdf`;
    const rid = await sql.begin(async (tx) => { await tx`update resumes set is_current=false where job_id=${a.job_id} and is_current and created_at < now()`;
      const [r] = await tx`insert into resumes(job_id,label,filename,pdf,reviewer_decision,report) values(${a.job_id},'Tailored resume',${filename},${pdf},'approve',${`**What changed:** ${a.what_changed.replace(/\n+/g, " ")}\n\nEvery line was checked against the saved résumé facts.`}) returning id`; return r.id; });
    await logEvent(a.job_id, "resume_added", { label: "Tailored resume", filename }, "ai"); return ok({ id: rid, filename, pages });
  });
  tool("save_contacts", "Saves people to contact about a job, with a draft message for the person to review and send themselves.", { job_id: id, contacts: z.array(z.object({ name: z.string().min(1).max(200), title: z.string().max(200).optional(), kind: z.enum(["recruiter", "hiring_manager", "referral"]),
    linkedin_url: z.string().url().regex(/^https:\/\/([a-z]+\.)?linkedin\.com\/in\//, "Use the person's LinkedIn profile link").optional(), email: z.string().email().max(254).optional(), email_status: z.enum(["verified", "published", "unverified"]).optional(), evidence: z.string().min(5).max(500).describe("What shows they work there now"),
    subject: z.string().max(200).optional(), message: z.string().max(3000).optional(), linkedin_message: z.string().max(3000).optional(), connect_note: z.string().max(300).optional() })).min(1).max(10) }, async (a) => {
    if (!(await sql`select 1 from jobs where id=${a.job_id} and not archived`).length) return no("Job not found."); const max = (await getRules()).contacts_per_job;
    const saved: string[] = [], skipped: string[] = [];
    for (const c of a.contacts) {
      const [{ n, dup }] = await sql`select count(*)::int as n, coalesce(bool_or(lower(name)=lower(${c.name}) or (linkedin_url is not null and linkedin_url=${c.linkedin_url ?? null})), false) as dup from referrals where job_id=${a.job_id}`;
      if (dup) { skipped.push(`${c.name}: already saved`); continue; } if (max > 0 && n >= max) { skipped.push(`${c.name}: this job already has ${max} (contacts_per_job)`); continue; }
      if (!c.linkedin_url && !c.email) { skipped.push(`${c.name}: no profile or email`); continue; }
      await sql`insert into referrals(job_id,name,title,kind,linkedin_url,email,email_status,evidence,subject,message,linkedin_message,connect_note) values(${a.job_id},${c.name},${c.title ?? null},${c.kind},${c.linkedin_url ?? null},${c.email ?? null},${c.email ? c.email_status ?? "unverified" : null},${c.evidence},${c.subject ?? null},${c.message ?? null},${c.linkedin_message ?? null},${c.connect_note ?? null})`; saved.push(c.name);
    }
    if (saved.length) await logEvent(a.job_id, "referral_added", { name: saved.join(", ") }, "ai"); return ok({ saved, skipped });
  });

  // ---- instructions and emails ----
  tool("next_task", "Takes the oldest instruction the person left in the dashboard.", {}, async () => { 
    const t = await takeTask(); if (t) return ok({ id: t.id, instruction: t.instruction });
    const o = await openTask(); if (!o) return ok("No instructions waiting.");
    return ok({ nothing_new: true, started_but_not_finished: { id: o.id, instruction: o.instruction, started_minutes_ago: o.minutes }, note: "If another of the person's AI sessions is still working on this one, leave it. Otherwise continue it: look at what was already done first, then call finish_task." });
  });
  tool("finish_task", "Reports the result of an instruction back to the dashboard.", { id, ok: z.boolean(), result: z.string().min(1).max(4000) }, async (a) => (await finishTask(a.id, a.ok, a.result)) ? ok("Saved.") : no("That instruction isn’t in progress."));
  tool("emails_to_sort", "Job emails from the person's connected Gmail that haven't been sorted yet.", { limit: z.number().int().min(1).max(15).default(10) }, async (a) => ok(await sql`select e.id, e.from_name, e.from_addr, e.subject, left(coalesce(e.body_text, e.snippet, ''), 5000) as text, e.received_at, c.name as company, j.title as job_title
      from emails e left join jobs j on j.id=e.job_id left join companies c on c.id=j.company_id where e.triage_state in ('pending','failed') order by e.received_at desc nulls last limit ${a.limit}`), "read");
  tool("sort_emails", "Saves how emails were sorted. Doesn't change a job's stage.", { emails: z.array(z.object({ id, category: z.enum(["action", "update", "receipt", "noise"]), summary: z.string().min(1).max(200), due: z.string().max(100).optional() })).min(1).max(15) }, async (a) => {
    let n = 0; for (const e of a.emails) n += (await sql`update emails set category=${e.category}, summary=${e.summary}, due_text=${e.due ?? null}, triage_state='ai', triaged_at=now(), needs_review=${["action", "update"].includes(e.category)} where id=${e.id} and triage_state in ('pending','failed')`).count;
    return ok(`Sorted ${n}.`);
  });

  // ---- for the plugin's search program ----
  tool("search_config", "Rules and sources for the search program.", {}, async () => { const all = await allSettings(); const rules = await getRules(all); return ok({ rules, missing: missingRules(rules), scraper: await getScraper(all), playbook_version: PLAYBOOK_VERSION }); }, "internal");
  tool("known_jobs", "Which of these jobs are already tracked (positions in the list).", { jobs: z.array(z.object({ url: z.string().max(2000), external_id: z.string().max(200).optional(), platform: z.string().max(50).optional(), company: z.string().max(200).optional(), title: z.string().max(300).optional() })).max(3000) }, async (a) => ok(await knownJobs(a.jobs)), "internal");
  tool("save_jobs", "Saves judged jobs together with the proof the search program collected.", { run_id: z.string().max(60).nullable().default(null), jobs: z.array(Found).min(1).max(25) }, async (a) => ok(await saveJobs(a.jobs as FoundJob[], await getRules(), a.run_id)), "internal");
  tool("save_run", "Records a finished search: counts, cost and errors per source.", { run_id: z.string().regex(/^[\w-]{1,60}$/), started_at: z.string().datetime({ offset: true }), finished_at: z.string().datetime({ offset: true }), stats: z.record(z.string(), z.unknown()), sources: z.record(z.string(), z.record(z.string(), z.unknown())), errors: z.array(z.string().max(400)).max(100),
    spend: z.array(z.object({ at: z.string().datetime({ offset: true }), endpoint: z.string().max(200), status: z.number().int().nullable(), charge_usd: z.number().min(0).max(100).nullable(), source: z.string().max(80).nullable(), key: z.string().max(100) })).max(3000).default([]) }, async (a) => {
    if (JSON.stringify([a.stats, a.sources]).length > 200_000) return no("Too large."); const r = await getRules();
    await sql.begin(async (tx) => {
      await tx`insert into scrape_runs(run_id,started_at,finished_at,target_min,target_max,verified_fits,stats,sources,errors) values(${a.run_id},${a.started_at},${a.finished_at},0,${r.jobs_per_day},(select count(*)::int from jobs where discovered_run=${a.run_id} and stage='ready'),${tx.json(a.stats as never)},${tx.json(a.sources as never)},${tx.json(a.errors)})
        on conflict (run_id) do update set finished_at=excluded.finished_at, verified_fits=excluded.verified_fits, stats=excluded.stats, sources=excluded.sources, errors=excluded.errors`;
      const account = tenant().owner ? "personal" : "own";
      for (let i = 0; i < a.spend.length; i += 200) await tx`insert into treg_spend ${tx(a.spend.slice(i, i + 200).map((x) => ({ at: x.at, account, workstream: "discovery", endpoint: x.endpoint, http_status: x.status, charge_usd: x.charge_usd, outcome: "ok", run_id: a.run_id, source: x.source, dedupe_key: x.key })))} on conflict (dedupe_key) do nothing`;
    }); return ok("Recorded.");
  }, "internal");
  return s;
}
