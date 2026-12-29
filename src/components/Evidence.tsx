"use client";
import { BadgeCheck, CircleHelp, CircleX, ExternalLink, GraduationCap, Layers, Megaphone, Radar } from "lucide-react";
import type { JobRow } from "./useJobs";
import { cx } from "./ui";

/** "3h ago" / "2d ago" for evidence timestamps. */
export function ago(iso: string | null): string {
  if (!iso) return "";
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return "just now";
  const h = ms / 36e5;
  if (h < 1) return `${Math.max(1, Math.round(ms / 6e4))}m ago`;
  if (h < 48) return `${Math.round(h)}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

const OPEN = {
  open: { label: "Open", tone: "bg-emerald-50 text-emerald-800 ring-emerald-200", icon: BadgeCheck },
  unconfirmed: { label: "Open?", tone: "bg-amber-50 text-amber-800 ring-amber-200", icon: CircleHelp },
  closed: { label: "Closed", tone: "bg-zinc-100 text-zinc-600 ring-zinc-200", icon: CircleX },
} as const;
const EXP = {
  met: { label: "Exp fits", tone: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  unknown: { label: "Exp ?", tone: "bg-amber-50 text-amber-800 ring-amber-200" },
  gap: { label: "Exp gap", tone: "bg-rose-50 text-rose-700 ring-rose-200" },
} as const;

export const hasEvidence = (j: JobRow) => Boolean(j.open_status || j.experience_status || j.skills_total || (j.source && j.source !== j.platform));

/** Compact evidence chips for list rows and board cards. Old rows (before Rules v4) render nothing. */
export function EvidenceChips({ job, className }: { job: JobRow; className?: string }) {
  if (!hasEvidence(job)) return null;
  const o = job.open_status ? OPEN[job.open_status as keyof typeof OPEN] : null;
  const e = job.experience_status ? EXP[job.experience_status as keyof typeof EXP] : null;
  const chip = "inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10.5px] font-medium ring-1 ring-inset whitespace-nowrap";
  return (
    <div className={cx("flex flex-wrap items-center gap-1", className)} data-testid="evidence-chips">
      {o && <span data-testid="chip-open" className={cx(chip, o.tone)} title={job.open_evidence ?? undefined} suppressHydrationWarning><o.icon className="size-3" />{o.label}{job.open_status === "open" && job.open_checked_at ? ` · ${ago(job.open_checked_at)}` : ""}</span>}
      {e && <span data-testid="chip-exp" className={cx(chip, e.tone)} title={job.experience_evidence ?? undefined}><GraduationCap className="size-3" />{e.label}</span>}
      {job.skills_total ? <span data-testid="chip-skills" className={cx(chip, "bg-slate-50 text-slate-700 ring-slate-200")} title="Required skills you have / skills the job names">{job.skills_matched ?? 0}/{job.skills_total} skills</span> : null}
      {job.source && job.source !== job.platform && <span data-testid="chip-source" className={cx(chip, "bg-indigo-50/70 text-indigo-800 ring-indigo-200")}><Radar className="size-3" />{job.source}</span>}
    </div>
  );
}

function Row({ icon: Icon, label, tone, children, testid }: { icon: typeof Radar; label: string; tone: string; children: React.ReactNode; testid?: string }) {
  return (
    <div className="min-w-0 flex gap-2 border-b border-slate-100 py-2" data-testid={testid}>
      <span className={cx("mt-0.5 grid size-6 shrink-0 place-items-center rounded-md", tone)}><Icon className="size-3.5" /></span>
      <div className="min-w-0 text-sm"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>{children}</div>
    </div>
  );
}

/** Drawer card: why dot thinks this job is open and a fit (Rules v4 §2). */
export function MatchEvidenceCard({ job }: { job: JobRow }) {
  if (!hasEvidence(job)) return null;
  const o = job.open_status ? OPEN[job.open_status as keyof typeof OPEN] : null;
  const e = job.experience_status ? EXP[job.experience_status as keyof typeof EXP] : null;
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white" data-testid="match-evidence">
      <h3 className="border-b border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-semibold text-slate-900">Match evidence</h3>
      <div className="grid gap-x-4 px-3.5 sm:grid-cols-2">
      {o && (
        <Row icon={o.icon} label="Still open?" tone={o.tone} testid="ev-open">
          <p className="font-medium" suppressHydrationWarning>{job.open_status === "open" ? "Yes — checked" : job.open_status === "closed" ? "Closed" : "Not confirmed yet"}{job.open_checked_at ? ` ${ago(job.open_checked_at)}` : ""}</p>
          {job.open_evidence && <p className="text-xs text-slate-600">{job.open_evidence}</p>}
        </Row>
      )}
      {e && (
        <Row icon={GraduationCap} label="Experience" tone={e.tone} testid="ev-exp">
          <p className="font-medium">{job.experience_status === "met" ? "Your experience fits" : job.experience_status === "gap" ? "Asks for more than you have" : "Not stated — check before applying"}</p>
          {job.experience_evidence && <blockquote className="mt-0.5 border-l-2 border-slate-300 pl-2 text-xs italic text-slate-600">“{job.experience_evidence}”</blockquote>}
        </Row>
      )}
      {job.skills_total ? (
        <Row icon={Layers} label="Skills" tone="bg-slate-100 text-slate-700" testid="ev-skills">
          <p className="font-medium">{job.skills_matched ?? 0} of {job.skills_total} skills the job names are on your resume{job.fit_status === "insufficient" ? " (thin description)" : ""}</p>
          {job.gaps && <p className="text-xs text-amber-800">{job.gaps}</p>}
        </Row>
      ) : null}
      {(job.source || job.apply_route) && (
        <Row icon={Radar} label="Found via" tone="bg-indigo-50 text-indigo-700" testid="ev-source">
          <p className="font-medium">{job.source ?? job.platform}{job.apply_route ? <span className="font-normal text-slate-600"> · applies via {job.apply_route}</span> : null}</p>
          {job.also_on?.length > 0 && <p className="text-xs text-slate-600">Also on: {job.also_on.map((a, i) => <span key={a.url}>{i > 0 && ", "}<a className="text-indigo-700 hover:underline" href={a.url} target="_blank" rel="noreferrer">{a.platform}</a></span>)}</p>}
        </Row>
      )}
      {job.lead_url && (
        <Row icon={Megaphone} label="Hiring post" tone="bg-sky-50 text-sky-700" testid="ev-post">
          <a href={job.lead_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-indigo-700 hover:underline">Open the original post<ExternalLink className="size-3" /></a>
        </Row>
      )}
      </div>
    </section>
  );
}
