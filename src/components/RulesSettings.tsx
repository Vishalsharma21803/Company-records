"use client";
import { useCallback, useEffect, useState } from "react";
import { History, ListChecks, X } from "lucide-react";
import { ATS, CONTACT_KINDS, JOB_TYPES, SENIORITY, STRICTNESS, WORK_MODES, type SearchRules } from "@/lib/rules-schema";
import { Button, cx, inputCls, useToast } from "./ui";

type Change = { id: number; actor: string; reason: string | null; before: Partial<SearchRules>; after: Partial<SearchRules>; created_at: string };
type State = { rules: SearchRules; missing: string[]; setup_done: boolean; has_resume: boolean; history: Change[] };

const LABEL: Record<keyof SearchRules, string> = {
  roles: "Job titles to search for", avoid_title_words: "Never show titles with these words", skills_know: "Skills I have", skills_learning: "Skills I’m learning", skills_never: "Never claim these skills",
  experience_total_months: "Total experience (months)", experience_fulltime_months: "Full-time experience (months)", max_years_asked: "Most years a job may ask for", seniority: "Level", job_types: "Job type",
  countries: "Countries (two-letter codes)", cities: "Cities (empty = anywhere in those countries)", work_modes: "Work mode", global_remote: "Also remote jobs open to any country", salary_min: "Minimum salary a year (empty = no minimum)",
  salary_currency: "Currency", max_age_days: "Oldest posting (days)", jobs_per_day: "Most jobs to save a day", strictness: "How strict", allow_agencies: "Show staffing agencies", allow_unnamed_employers: "Show jobs that don’t name the employer",
  avoid_companies: "Never show these companies", career_pages: "Company career pages to check every time", daily_spend_usd: "Most to spend a day on searching (USD)", contact_kinds: "Who to look for", contacts_per_job: "People to find per job (0 = off)", notes: "Anything else my AI should know",
};
const WORDS: Record<string, string> = { intern: "Intern", entry: "Entry", mid: "Mid", senior: "Senior", lead: "Lead", full_time: "Full-time", part_time: "Part-time", internship: "Internship", contract: "Contract", freelance: "Freelance", onsite: "On-site", hybrid: "Hybrid", remote: "Remote",
  strict: "Strict: only close matches", balanced: "Balanced: small gaps are fine", wide: "Wide: neighbouring roles too", recruiter: "Recruiters", hiring_manager: "Hiring managers", referral: "People who could refer me" };
const MISSING: Record<string, string> = { roles: "job titles", skills_know: "skills", countries: "countries" };
export function ruleText(k: string, v: unknown): string {
  if (v === null || v === "" || (Array.isArray(v) && !v.length)) return "empty";
  if (typeof v === "boolean") return v ? "on" : "off";
  if (k === "skills_know") return (v as SearchRules["skills_know"]).map((s) => s.name).join(", ");
  if (k === "career_pages") return (v as SearchRules["career_pages"]).map((s) => s.company).join(", ");
  return Array.isArray(v) ? v.map((x) => WORDS[x] ?? x).join(", ") : WORDS[String(v)] ?? String(v);
}

function Chips({ id, values, onChange, placeholder }: { id: string; values: string[]; onChange: (v: string[]) => void; placeholder: string }) {
  const [text, setText] = useState("");
  const add = (raw: string) => {
    const seen = new Set(values.map((v) => v.toLowerCase()));
    const next = raw.split(/[,\n]/).map((x) => x.trim()).filter((x) => x && !seen.has(x.toLowerCase()) && !!seen.add(x.toLowerCase()));
    if (next.length) onChange([...values, ...next]);
    setText("");
  };
  return <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-300 p-1.5 focus-within:ring-2 focus-within:ring-indigo-500" data-testid={`rule-${id}`}>
    {values.map((v) => <span key={v} className="inline-flex max-w-full items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-sm text-slate-800"><span className="truncate">{v}</span>
      <button type="button" aria-label={`Remove ${v}`} className="text-slate-500 hover:text-rose-700" onClick={() => onChange(values.filter((x) => x !== v))}><X className="size-3.5" /></button></span>)}
    <input id={`rule-input-${id}`} data-testid={`rule-input-${id}`} className="min-w-32 flex-1 bg-transparent px-1 py-0.5 text-sm outline-none" value={text} placeholder={values.length ? "Add more" : placeholder}
      onChange={(e) => (/[,\n]/.test(e.target.value) ? add(e.target.value) : setText(e.target.value))} onBlur={() => add(text)}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(text); } else if (e.key === "Backspace" && !text && values.length) onChange(values.slice(0, -1)); }} />
  </div>;
}
const skillOut = (s: SearchRules["skills_know"][number]) => (s.aliases.length ? `${s.name} = ${s.aliases.join(" / ")}` : s.name);
const skillIn = (t: string) => { const [name, rest = ""] = t.split("="); return { name: name.trim(), aliases: rest.split("/").map((x) => x.trim()).filter(Boolean) }; };
const pageOut = (p: SearchRules["career_pages"][number]) => `${p.company} (${p.ats}:${p.slug})`;
/** Accepts a careers link (boards.greenhouse.io/acme, jobs.lever.co/acme, jobs.ashbyhq.com/acme, careers.smartrecruiters.com/Acme). */
export function pageIn(t: string): SearchRules["career_pages"][number] | null {
  const saved = t.match(/^(.*) \((\w+):([\w.-]+)\)$/);
  if (saved && (ATS as readonly string[]).includes(saved[2])) return { company: saved[1], ats: saved[2] as (typeof ATS)[number], slug: saved[3] };
  const m = t.match(/(greenhouse)\.io\/(?:embed\/job_board\?for=)?([\w.-]+)|(lever)\.co\/([\w.-]+)|(ashby)hq\.com\/([\w.%-]+)|(smartrecruiters)\.com\/([\w.-]+)/i);
  if (!m) return null;
  const ats = (m[1] ?? m[3] ?? m[5] ?? m[7]).toLowerCase() as (typeof ATS)[number], slug = (m[2] ?? m[4] ?? m[6] ?? m[8]);
  return { ats, slug, company: slug.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) };
}

export function RulesSettings() {
  const toast = useToast();
  const [d, setD] = useState<State | null>(null);
  const [r, setR] = useState<SearchRules | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const take = (s: State) => { setD(s); setR(s.rules); };
  const load = useCallback(async () => { const x = await fetch("/api/rules", { cache: "no-store" }).catch(() => null); if (x?.ok) take(await x.json()); else setErr("Couldn’t load your search rules. Reload the page."); }, []);
  useEffect(() => { load(); }, [load]);
  async function send(method: "PUT" | "POST", body: object, msg: string) {
    setBusy(true); setErr("");
    const x = await fetch("/api/rules", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const j = await x?.json().catch(() => ({})) ?? {};
    setBusy(false);
    if (x?.ok) { take(j); toast(msg); } else setErr(j.error || "Couldn’t save. Try again.");
  }
  if (!d || !r) return <section className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-500">{err || "Loading search rules…"}</section>;
  const set = <K extends keyof SearchRules>(k: K, v: SearchRules[K]) => setR({ ...r, [k]: v });
  const changed = (Object.keys(r) as (keyof SearchRules)[]).filter((k) => JSON.stringify(r[k]) !== JSON.stringify(d.rules[k]));
  const save = () => send("PUT", Object.fromEntries(changed.map((k) => [k, r[k]])), "Search rules saved");

  const chips = (k: "roles" | "avoid_title_words" | "skills_learning" | "skills_never" | "countries" | "cities" | "avoid_companies", ph: string) =>
    <div className="text-sm"><label htmlFor={`rule-input-${k}`} className="mb-1 block text-slate-600">{LABEL[k]}</label><Chips id={k} values={r[k]} placeholder={ph} onChange={(v) => set(k, k === "countries" ? v.map((x) => x.toUpperCase()) : v)} /></div>;
  const num = (k: "experience_total_months" | "experience_fulltime_months" | "max_years_asked" | "max_age_days" | "jobs_per_day" | "daily_spend_usd" | "contacts_per_job", step = 1) =>
    <label className="text-sm"><span className="mb-1 block text-slate-600">{LABEL[k]}</span><input type="number" min={0} step={step} data-testid={`rule-${k}`} className={inputCls} value={Number.isNaN(r[k]) ? "" : r[k]} onChange={(e) => set(k, e.target.valueAsNumber)} /></label>;
  const picks = <K extends "seniority" | "job_types" | "work_modes" | "contact_kinds">(k: K, all: readonly string[]) =>
    <fieldset className="text-sm"><legend className="mb-1 text-slate-600">{LABEL[k]}</legend><div className="flex flex-wrap gap-x-4 gap-y-1">{all.map((x) => <label key={x} className="flex items-center gap-1.5"><input type="checkbox" data-testid={`rule-${k}-${x}`} checked={(r[k] as string[]).includes(x)}
      onChange={(e) => set(k, all.filter((y) => (y === x ? e.target.checked : (r[k] as string[]).includes(y))) as SearchRules[K])} />{WORDS[x]}</label>)}</div></fieldset>;
  const tick = (k: "global_remote" | "allow_agencies" | "allow_unnamed_employers") => <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid={`rule-${k}`} checked={r[k]} onChange={(e) => set(k, e.target.checked)} />{LABEL[k]}</label>;
  const head = (t: string) => <h3 className="mt-5 mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{t}</h3>;

  return <section className="rounded-2xl border border-slate-200 bg-white p-5" data-testid="rules-settings" id="search-rules">
    <h2 className="flex items-center gap-2 font-semibold"><ListChecks className="size-4 text-indigo-600" />Search rules</h2>
    <p className="mt-1 text-sm text-slate-600">What your AI searches for and what it leaves out. Your AI fills these in with you the first time; change them here or by telling it. They apply from the next search.</p>
    {d.missing.length > 0 && <p data-testid="rules-missing" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">A search needs these first: {d.missing.map((m) => MISSING[m] ?? m).join(", ")}.</p>}
    {head("What work")}
    <div className="grid gap-3">{chips("roles", "e.g. Marketing executive, Brand manager")}{chips("avoid_title_words", "e.g. Sales, Intern")}{chips("avoid_companies", "e.g. your current employer")}</div>
    <div className="mt-3 grid gap-3 sm:grid-cols-2">{picks("seniority", SENIORITY)}{picks("job_types", JOB_TYPES)}</div>
    {head("Skills")}
    <div className="grid gap-3">
      <div className="text-sm"><label htmlFor="rule-input-skills_know" className="mb-1 block text-slate-600">{LABEL.skills_know} <span className="text-slate-400">(other names after “=”, like Excel = MS Excel / Spreadsheets)</span></label>
        <Chips id="skills_know" values={r.skills_know.map(skillOut)} placeholder="Skills you can defend in an interview" onChange={(v) => set("skills_know", v.map(skillIn).filter((s) => s.name))} /></div>
      {chips("skills_learning", "Counted as a gap, not a match")}{chips("skills_never", "Kept out of every résumé and answer")}
    </div>
    {head("Experience")}
    <div className="grid gap-3 sm:grid-cols-3">{num("experience_total_months")}{num("experience_fulltime_months")}{num("max_years_asked", 0.5)}</div>
    {head("Where and how much")}
    <div className="grid gap-3 sm:grid-cols-2">{chips("countries", "e.g. IN")}{chips("cities", "e.g. Pune, Mumbai")}</div>
    <div className="mt-3 grid gap-3 sm:grid-cols-2">{picks("work_modes", WORK_MODES)}<div className="self-end">{tick("global_remote")}</div>
      <label className="text-sm"><span className="mb-1 block text-slate-600">{LABEL.salary_min}</span><input type="number" min={0} data-testid="rule-salary_min" className={inputCls} value={r.salary_min ?? ""} onChange={(e) => set("salary_min", e.target.value === "" ? null : e.target.valueAsNumber)} /></label>
      <label className="text-sm"><span className="mb-1 block text-slate-600">{LABEL.salary_currency}</span><input data-testid="rule-salary_currency" className={inputCls} maxLength={3} value={r.salary_currency} onChange={(e) => set("salary_currency", e.target.value.toUpperCase())} /></label></div>
    {head("How many and how strict")}
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="text-sm"><span className="mb-1 block text-slate-600">{LABEL.strictness}</span><select data-testid="rule-strictness" className={inputCls} value={r.strictness} onChange={(e) => set("strictness", e.target.value as SearchRules["strictness"])}>{STRICTNESS.map((s) => <option key={s} value={s}>{WORDS[s]}</option>)}</select></label>
      {num("jobs_per_day")}{num("max_age_days")}</div>
    <div className="mt-3 grid gap-2 sm:grid-cols-2">{tick("allow_agencies")}{tick("allow_unnamed_employers")}</div>
    {head("Career pages, cost and contacts")}
    <div className="text-sm"><label htmlFor="rule-input-career_pages" className="mb-1 block text-slate-600">{LABEL.career_pages} <span className="text-slate-400">(free; paste a Greenhouse, Lever, Ashby or SmartRecruiters link)</span></label>
      <Chips id="career_pages" values={r.career_pages.map(pageOut)} placeholder="e.g. jobs.lever.co/acme" onChange={(v) => { const pages = v.map(pageIn); if (pages.some((p) => !p)) setErr("That link isn’t from Greenhouse, Lever, Ashby or SmartRecruiters."); else setErr(""); set("career_pages", pages.filter((p) => p !== null)); }} /></div>
    <div className="mt-3 grid gap-3 sm:grid-cols-3">{num("daily_spend_usd", 0.25)}{num("contacts_per_job")}{picks("contact_kinds", CONTACT_KINDS)}</div>
    <label className="mt-3 block text-sm"><span className="mb-1 block text-slate-600">{LABEL.notes}</span><textarea data-testid="rule-notes" className={cx(inputCls, "min-h-20")} maxLength={4000} value={r.notes} onChange={(e) => set("notes", e.target.value)} /></label>
    <p className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Always on, for everyone: every job is checked to be open before it’s Ready, no duplicates, no jobs that ask for money, no résumé claims without a fact behind them, and nothing is sent without your click.</p>
    {err && <p role="alert" data-testid="rules-error" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{err}</p>}
    <div className="mt-4 flex flex-wrap items-center gap-2"><Button variant="primary" data-testid="rules-save" disabled={busy || !changed.length} onClick={save}>Save search rules</Button>
      {changed.length > 0 && <Button variant="ghost" onClick={() => { setR(d.rules); setErr(""); }}>Discard</Button>}{changed.length > 0 && <span className="text-xs text-slate-500">Not saved: {changed.map((k) => LABEL[k].split(" (")[0].toLowerCase()).join(", ")}</span>}</div>
    {d.history.length > 0 && <details className="mt-5 text-sm" data-testid="rules-history"><summary className="flex cursor-pointer items-center gap-2 font-medium text-slate-700"><History className="size-4" />Recent changes</summary>
      <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200">{d.history.map((c) => <li key={c.id} className="flex items-start justify-between gap-3 p-3">
        <div className="min-w-0"><p className="text-xs text-slate-500">{new Date(c.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} · {c.actor === "you" ? "You" : "Your AI"}{c.reason ? ` · ${c.reason}` : ""}</p>
          {Object.keys(c.after).map((k) => <p key={k} className="break-words">{LABEL[k as keyof SearchRules]?.split(" (")[0]}: <span className="text-slate-500 line-through">{ruleText(k, c.before[k as keyof SearchRules])}</span> → {ruleText(k, c.after[k as keyof SearchRules])}</p>)}</div>
        <Button size="sm" data-testid="rules-undo" disabled={busy} onClick={() => send("POST", { undo: c.id }, "Change undone")}>Undo</Button></li>)}</ul></details>}
  </section>;
}
