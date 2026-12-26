// Reads ALL incoming Gmail inbox emails and classifies what needs Vishal's attention.
// Runs on dot's computer: Antigravity (free), Gemini Flash as backup. Never replies to or changes anything in Gmail.
// Uses FOR UPDATE SKIP LOCKED atomic claims so dot and Vercel's cloud fallback never double-process an email.
// Usage: TRIAGE_SCHEMA=public|test… DATABASE_URL=… node worker/email_triage.mjs [--once]
import { setTimeout as wait } from "node:timers/promises";
import postgres from "postgres";
import { runAntigravity } from "./agy.mjs";
import { SYSTEM, buildTask, companyMatches, extractLinks, parseVerdict, nextStage, stageKind, normCompany, resolveTriageJobId, storageForCategory } from "./email_triage_lib.mjs";

const MAX_TRIES = 3;
const MAX_RETRY_ROUNDS = 3;

async function gemini(task) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("No Gemini key");
  for (const model of ["gemini-flash-lite-latest", "gemini-3-flash-preview", "gemini-3.5-flash"]) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key }, signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents: [{ role: "user", parts: [{ text: task }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0 } }),
    }).catch(() => null);
    if (!r?.ok) continue;
    const j = await r.json().catch(() => null);
    const text = j?.candidates?.[0]?.content?.parts?.filter((p) => !p.thought).map((p) => p.text ?? "").join("");
    if (text) return text;
  }
  throw new Error("Gemini unavailable");
}

export async function judge(email, engines = { agy: runAntigravity, gemini }) {
  const task = buildTask(email);
  const links = extractLinks(email.body_html || "", email.body_text || "");
  try {
    return { ...parseVerdict(await engines.agy({ system: SYSTEM, task, reasoning: "low" }, 30_000), links), by: "antigravity" };
  } catch {
    return { ...parseVerdict(await engines.gemini(task), links), by: "gemini" };
  }
}

async function resolveCompanyJobId(db, companyName) {
  const want = normCompany(companyName);
  if (want.length < 3) return null;
  const companies = await db`select id, name from companies`;
  const matched = companies.filter((c) => companyMatches(want, c.name));
  if (matched.length !== 1) return null;
  const jobs = await db`select id from jobs where company_id=${matched[0].id} and not archived`;
  return jobs.length === 1 ? jobs[0].id : null;
}

async function main() {
  const schema = process.env.TRIAGE_SCHEMA;
  if (!schema || !/^(public|test[a-z0-9_]*)$/.test(schema)) throw new Error("Set TRIAGE_SCHEMA explicitly");
  if (!process.env.DATABASE_URL) throw new Error("Missing DATABASE_URL");
  const url = new URL(process.env.DATABASE_URL);
  // A dedicated Supavisor session suits this long-lived polling worker.
  if (url.hostname.endsWith(".pooler.supabase.com") && url.port === "6543") url.port = "5432";
  const db = postgres(url.href, { max: 1, prepare: false, connect_timeout: 10, idle_timeout: 12,
    connection: { search_path: `${schema},pg_catalog`, application_name: "company-records-email-triage" } });
  const tries = new Map();
  const retryRounds = new Map();
  let active = false;
  let stopping = false, lastError = 0, lastHeartbeat = Date.now(), lastRequeueCheck = 0;
  function reportDatabaseError(error) {
    if (Date.now() - lastError < 30_000) return;
    const code = typeof error?.code === "string" && /^[A-Z0-9_]+$/.test(error.code) ? ` (${error.code})` : "";
    console.error(`email triage: database unavailable${code}; retrying`);
    lastError = Date.now();
  }
  const heartbeat = () => db`insert into meta(key,value) values ('email_triage_heartbeat', ${active ? "reviewing" : "idle"})
    on conflict (key) do update set value=excluded.value, updated_at=now()`.then(() => { lastHeartbeat = Date.now(); }).catch(reportDatabaseError);
  for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => { stopping = true; });
  const once = process.argv.includes("--once");
  const watchdog = setInterval(() => {
    if (Date.now() - lastHeartbeat < 90_000) return;
    console.error("email triage: heartbeat stalled; supervisor will restart the worker");
    process.exit(1);
  }, 10_000).unref();
  await heartbeat();
  let pinging = false;
  const heartbeatTimer = setInterval(async () => {
    if (pinging) return;
    pinging = true;
    try { await heartbeat(); } finally { pinging = false; }
  }, 20_000);
  while (!stopping) {
    try {
      // Periodically retry transient 'failed' rows (>10 min, up to MAX_RETRY_ROUNDS).
      if (Date.now() - lastRequeueCheck > 60_000) {
        lastRequeueCheck = Date.now();
        const staleFailed = await db`select id from emails where triage_state='failed' and nullif(btrim(body_text),'') is not null and triaged_at < now() - interval '10 minutes' limit 5`;
        for (const f of staleFailed) {
          const r = retryRounds.get(f.id) ?? 0;
          if (r < MAX_RETRY_ROUNDS) {
            retryRounds.set(f.id, r + 1);
            await db`update emails set triage_state='pending', triaged_at=null where id=${f.id} and triage_state='failed'`;
          }
        }
      }

      // Atomically lease the newest pending email using triaged_at as a 2-minute lease so cloud fallback never collides.
      const [e] = await db.begin(async (tx) => {
        const [picked] = await tx`
          with next_one as (
            select e.id from emails e
            left join jobs j on j.id=e.job_id
            where e.triage_state='pending' and e.body_text is not null
              and (e.triaged_at is null or e.triaged_at < now() - interval '2 minutes')
              and (j.id is null or not j.archived)
            order by e.received_at desc nulls last, e.created_at desc, e.id
            limit 1
            for update of e skip locked
          )
          update emails e set triaged_at=now()
          from next_one where e.id=next_one.id
          returning e.*`;
        if (!picked) return [];
        const [meta] = picked.job_id
          ? await tx`select c.name as company, j.title as job_title from jobs j join companies c on c.id=j.company_id where j.id=${picked.job_id}`
          : [];
        return [{ ...picked, company: meta?.company ?? null, job_title: meta?.job_title ?? null }];
      });

      if (!e) { if (once) break; await wait(5_000); continue; }
      active = true;
      await heartbeat();
      let v;
      try { v = await judge(e); }
      catch {
        const n = (tries.get(e.id) ?? 0) + 1; tries.set(e.id, n);
        if (n >= MAX_TRIES) {
          await db`update emails set triage_state='failed', triaged_at=now() where id=${e.id} and triage_state='pending'`;
          tries.delete(e.id);
          console.warn(`email triage: message ${e.id.slice(0, 8)} needs manual review after ${n} attempts`);
        } else {
          await db`update emails set triaged_at=null where id=${e.id} and triage_state='pending'`;
        }
        await wait(3_000); continue;
      } finally {
        active = false;
        await heartbeat();
      }

      const needsLookup = v.category !== "noise" && Boolean(v.company_name) && (
        !e.job_id || (Boolean(e.company) && !companyMatches(v.company_name, e.company))
      );
      const matchedJobId = needsLookup ? await resolveCompanyJobId(db, v.company_name).catch(() => null) : null;
      const linkedJobId = resolveTriageJobId({
        currentJobId: e.job_id,
        currentCompany: e.company,
        category: v.category,
        companyName: v.company_name,
        matchedJobId,
      });
      const trimmed = storageForCategory(v.category, e.body_text, e.body_html);

      await db.begin(async (tx) => {
        const [row] = await tx`update emails set
            job_id=${linkedJobId},
            category=${v.category}, summary=${v.summary || null}, due_text=${v.due}, action_link=${v.link},
            kind=case when ${stageKind(v.kind)} <> 'other' then ${stageKind(v.kind)} else kind end,
            needs_review=case when ${v.category} in ('receipt','noise') then false else needs_review end,
            body_text=${trimmed.bodyText}, body_html=${trimmed.bodyHtml},
            triage_state='ai', triaged_at=now()
          where id=${e.id} and triage_state='pending' returning id, job_id, received_at`;
        if (!row?.job_id || !["action", "update"].includes(v.category) || !["interview", "assessment", "take_home", "offer", "rejection"].includes(v.kind)) return;
        const [job] = await tx`select stage, applied_at from jobs where id=${row.job_id} and not archived for update`;
        if (!job) return;
        // An older email must not move a newer application (same guard as the Gmail sync).
        if (job.applied_at && row.received_at && new Date(row.received_at).getTime() < new Date(job.applied_at).getTime() - 86400000) return;
        const next = nextStage(job.stage, v.kind);
        if (!next) return;
        await tx`update jobs set stage=${next}, updated_at=now() where id=${row.job_id}`;
        await tx`insert into events(job_id,actor,type,detail) values(${row.job_id},'gmail','stage',${tx.json({ from: job.stage, to: next, by: "dot email triage", summary: v.summary })})`;
      });
      tries.delete(e.id);
      retryRounds.delete(e.id);
      console.log(`triaged ${e.id.slice(0, 8)} -> ${v.category}/${v.kind} (${v.by})`);
    } catch (error) {
      reportDatabaseError(error);
      if (once) { clearInterval(heartbeatTimer); await db.end(); throw error; }
      await wait(5_000);
    }
  }
  clearInterval(heartbeatTimer);
  clearInterval(watchdog);
  await db.end();
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((err) => { console.error("email triage could not start:", err.message); process.exitCode = 1; });
