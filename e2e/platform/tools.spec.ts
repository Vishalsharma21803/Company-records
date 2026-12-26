import { expect, test } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { RESUME, RULES, job, newUser, owner, pluginFor } from "./helpers";

test("the AI can set a person up, and rule changes can be undone from the dashboard", async () => {
  const u = await newUser(await owner(), "dev"), p = await pluginFor(u.c);
  const tools = (await (await p.rpc("tools/list", {})).json()).result.tools as { name: string; _meta?: { internal?: boolean } }[];
  expect(tools.filter((t) => t._meta?.internal).map((t) => t.name).sort()).toEqual(["known_jobs", "save_jobs", "save_run", "search_config"]);
  expect(tools.some((t) => /send|delete/i.test(t.name))).toBe(false);
  // the plugin ships this list, so an AI sees the tools before the computer is connected. After a tool change: UPDATE_TOOLS=1 npm run test:platform
  const file = "plugins/job-hunt/server/tools.json", now = tools.filter((t) => !t._meta?.internal).map((t) => Object.fromEntries(["name", "description", "inputSchema", "annotations"].filter((k) => k in t).map((k) => [k, t[k as "name"]])));
  if (process.env.UPDATE_TOOLS) writeFileSync(file, JSON.stringify(now, null, 1) + "\n");
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(now);
  expect((await p.call("get_started")).data.setup_finished).toBe(false);
  expect((await p.call("get_setup")).data.still_missing).toEqual(["roles", "skills_know", "countries"]);
  expect((await p.call("finish_setup")).error).toBe(true);
  expect((await p.call("update_rules", { changes: RULES, reason: "first setup" })).error).toBe(false);
  expect((await p.call("save_resume", RESUME)).data.ids[0]).toMatchObject({ id: "e1", lines: 3 });
  expect((await p.call("finish_setup")).error).toBe(false); expect((await p.call("get_started")).data.setup_finished).toBe(true);
  expect((await p.call("update_rules", { changes: { skills_never: ["SEO"] }, reason: "x" })).text).toContain("both as a skill you have");
  expect((await p.call("update_rules", { changes: { nonsense: 1 }, reason: "x" })).error).toBe(true); expect((await p.call("update_rules", { changes: { countries: ["India"] }, reason: "x" })).error).toBe(true);
  await p.call("update_rules", { changes: { max_age_days: 3 }, reason: "asked for newer jobs" });
  const s = await (await u.c.get("/api/rules")).json(); expect(s.rules.max_age_days).toBe(3); expect(s.history[0]).toMatchObject({ actor: "your AI", reason: "asked for newer jobs" });
  await u.c.put("/api/rules", { data: { jobs_per_day: 7 } }); // a later change must survive the undo
  const undone = await (await u.c.post("/api/rules", { data: { undo: s.history[0].id } })).json(); expect(undone.rules).toMatchObject({ max_age_days: 14, jobs_per_day: 7 });
  await Promise.all([p.call("update_rules", { changes: { cities: ["Pune"] }, reason: "a" }), u.c.put("/api/rules", { data: { notes: "both kept" } })]);
  expect((await p.call("get_rules")).data).toMatchObject({ cities: ["Pune"], notes: "both kept" });
});

test("jobs: Ready only with proof, no duplicates, no scams, no more than the daily number", async () => {
  const u = await newUser(await owner(), "eli"), p = await pluginFor(u.c); await p.call("update_rules", { changes: RULES, reason: "setup" });
  const at = (h: number) => new Date(Date.now() - h * 3600_000).toISOString(); const save = async (...jobs: object[]) => (await p.call("save_jobs", { run_id: "r1", jobs })).data as { result: string; note?: string; id?: string }[];
  const r = await save(job(1), job(2, { open: { status: "unconfirmed", evidence: "", checked_at: at(0) } }), job(3, { open: { status: "closed", evidence: "page says closed", checked_at: at(0) } }), job(4, { description: job(4).description + " A refundable deposit is needed to start." }),
    job(1, { url: "https://other.example/9", title: "Marketing Executive 1", company: "Company 1 Pvt Ltd" }), job(5, { verdict: "skip", reason: "Sales work, not marketing." }), job(6, { reason: "Good match" }), job(7, { quote: "10 years of astronaut training" }));
  expect(r.map((x) => x.result)).toEqual(["ready", "verify", "refused", "refused", "duplicate", "skipped", "refused", "verify"]);
  expect(r[7].note).toContain("isn’t in the description");
  const more = await save(job(8, { open: { status: "open", evidence: "live", checked_at: at(72) } }), job(9), job(10)); expect(more.map((x) => x.result)).toEqual(["verify", "over_limit", "over_limit"]);
  expect((await p.call("known_jobs", { jobs: [{ url: "https://jobs.example.com/view/1?utm_source=x" }, { url: "https://jobs.example.com/view/99" }] })).data).toEqual([0]);
  const list = await (await u.c.get("/api/jobs")).json(); expect(list.find((j: { title: string }) => j.title === "Marketing Executive 1")).toMatchObject({ stage: "ready", open_status: "open", experience_status: "met", ready_fit_tier: 5, created_by: "ai" });
  expect((await p.call("update_job", { job_id: r[1].id, stage: "ready" })).error).toBe(true); expect((await p.call("update_job", { job_id: r[0].id, stage: "applied" })).error).toBe(true); expect((await p.call("update_job", { job_id: r[0].id, stage: "applied", said_by_person: true })).error).toBe(false);
  expect((await p.call("save_run", { run_id: "r1", started_at: at(1), finished_at: at(0), stats: { found: 10 }, sources: { Lever: { found: 10, cost_usd: 0.01 } }, errors: [], spend: [{ at: at(1), endpoint: "x", status: 200, charge_usd: 0.01, source: "Lever", key: "k1" }] })).error).toBe(false);
  expect((await u.c.get("/sources")).status()).toBe(200);
});

test("a tailored résumé can only say what the facts say", async () => {
  const u = await newUser(await owner(), "fay"), p = await pluginFor(u.c); await p.call("update_rules", { changes: RULES, reason: "setup" }); await p.call("save_resume", RESUME);
  const [{ id }] = (await p.call("save_jobs", { run_id: null, jobs: [job(1)] })).data; const good = { summary: "Marketing executive who runs Google Ads and SEO.", experience: [{ id: "e1", points: [{ from: ["e1.2"], text: "Grew the newsletter from 2,000 to 5,500 readers" }, { from: ["e1.1"], text: "Ran Google Ads on ₹3 lakh a month" }] }, { id: "e2", points: [{ from: ["e2.1"], text: "Scheduled Instagram posts for four clients" }] }], skills: [{ group: "", items: ["SEO", "Google Ads"] }] };
  const tryIt = async (change: (d: typeof good) => void) => { const d = structuredClone(good); change(d); const r = await p.call("save_tailored_resume", { job_id: id, draft: d, what_changed: "Put the most relevant lines first." }); return r.error ? r.text : "SAVED"; };
  expect(await tryIt((d) => { d.experience[0].points[0].text = "Grew the newsletter from 2,000 to 9,500 readers"; })).toContain("the number 9500");
  expect(await tryIt((d) => { d.experience[0].points[1].text = "Ran Google Ads and HubSpot journeys on ₹3 lakh a month"; })).toContain("HubSpot"); expect(await tryIt((d) => { d.skills[0].items.push("Photoshop"); })).toContain("never-claim");
  expect(await tryIt((d) => { d.experience[1].points[0].from = ["e1.1"]; })).toContain("isn’t part of"); expect(await tryIt((d) => { d.experience.pop(); })).toContain("Every job has to stay"); expect(await tryIt((d) => { d.summary = "8 years of marketing"; })).toContain("the number 8");
  expect(await tryIt(() => {})).toBe("SAVED");
  const [j] = await (await u.c.get("/api/jobs")).json(); const pdf = await u.c.get(`/api/resumes/${j.resumes[0].id}`); expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-"); expect(j.resumes[0].label).toBe("Tailored resume");
});

test("contacts and instructions", async () => {
  const u = await newUser(await owner(), "gus"), p = await pluginFor(u.c); await p.call("update_rules", { changes: { ...RULES, contacts_per_job: 1 }, reason: "setup" }); const [{ id }] = (await p.call("save_jobs", { run_id: null, jobs: [job(1)] })).data;
  const c = (name: string, x: object = {}) => ({ name, kind: "recruiter", linkedin_url: `https://www.linkedin.com/in/${name.toLowerCase()}`, evidence: "Current role on LinkedIn: Recruiter at Company 1", ...x });
  expect((await p.call("save_contacts", { job_id: id, contacts: [c("Rita"), c("Rita"), c("Sam")] })).data).toMatchObject({ saved: ["Rita"] }); expect((await p.call("save_contacts", { job_id: id, contacts: [c("Bad", { linkedin_url: "https://evil.example/in/x" })] })).error).toBe(true);
  await u.c.post("/api/tasks", { data: { instruction: "Find jobs in Pune" } }); await u.c.post("/api/tasks", { data: { instruction: "Second" } });
  const two = await Promise.all([p.call("next_task"), p.call("next_task")]); expect(new Set(two.map((t) => t.data.id)).size).toBe(2); // never the same one twice
  expect((await p.call("next_task")).data).toMatchObject({ nothing_new: true, started_but_not_finished: { started_minutes_ago: 0 } }); // left halfway: offered, but marked as already started
  const first = two.find((t) => t.data.instruction === "Find jobs in Pune")!; expect((await p.call("finish_task", { id: first.data.id, ok: true, result: "Saved 3 jobs." })).error).toBe(false); expect((await p.call("finish_task", { id: first.data.id, ok: true, result: "again" })).error).toBe(true);
  expect((await (await u.c.get("/api/tasks")).json()).tasks.find((t: { id: string }) => t.id === first.data.id)).toMatchObject({ status: "done", result: "Saved 3 jobs." });
});
