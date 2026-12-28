"use client";
import { ArrowUpRight, FileDown, Info, Mail, MapPin, ShieldAlert, Star } from "lucide-react";
import { STAGES, verifyReasons } from "@/lib/stages";
import { isTailoredResume } from "@/lib/resume-kind";
import type { JobRow } from "./useJobs";
import { ReferralButton } from "./ReferralPopover";
import { EvidenceChips } from "./Evidence";
import { Button, cx, MatchPill, PlatformBadge, relDay, stageSelectCls, todayIST } from "./ui-extra";

type Props = {
  jobs: JobRow[];
  onOpen: (id: string) => void;
  onPatch: (id: string, data: Record<string, unknown>, msg?: string) => void;
  onPatchReferral: (jobId: string, refId: string, data: { status?: string }, msg?: string) => void;
};

function ResumeButton({ job }: { job: JobRow }) {
  const r = job.resumes[0];
  if (!r) return (
    <Button size="sm" disabled title={job.stage === "tailoring" ? "Tailored resume is being prepared" : "No resume attached"}>
      <FileDown className="size-3.5" />Resume
    </Button>
  );
  const tailored = isTailoredResume(job);
  return (
    <div className="relative inline-flex gap-1">
    <a href={`/api/resumes/${r.id}?download`} onClick={(e) => e.stopPropagation()} data-testid="resume-link" data-resume-kind={tailored ? "tailored" : "original"} title={r.change_note || r.label}
      className={cx("inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium shadow-sm ring-1",
        tailored ? "bg-indigo-50 text-indigo-800 ring-indigo-200 hover:bg-indigo-100" : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50")}>
      <FileDown className="size-3.5" />{tailored ? "Tailored" : "Original"}
    </a>
    {r.change_note && <details onClick={(e) => e.stopPropagation()} className="relative">
      <summary aria-label="What changed in the resume" title="What changed in the resume" className="grid size-6 cursor-pointer list-none place-items-center rounded text-slate-500 hover:bg-indigo-50"><Info className="size-3.5" /></summary>
      <p className="absolute top-full right-0 z-20 mt-1 w-52 rounded-lg border border-slate-200 bg-white p-2 text-xs leading-relaxed text-slate-700 shadow-lg"><strong className="block">What changed</strong>{r.change_note}</p>
    </details>}
    </div>
  );
}

function recordApplyClick(jobId: string) {
  try {
    if (navigator.sendBeacon) navigator.sendBeacon(`/api/jobs/${jobId}/apply-click`);
    else fetch(`/api/jobs/${jobId}/apply-click`, { method: "POST", keepalive: true }).catch(() => {});
  } catch { /* ignore */ }
}

function ApplyButton({ job }: { job: JobRow }) {
  return (
    <a href={job.apply_url || job.url} target="_blank" rel="noreferrer" onClick={(e) => { e.stopPropagation(); recordApplyClick(job.id); }} data-testid="apply-link"
      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700 shadow-sm">
      Apply<ArrowUpRight className="size-3.5" />
    </a>
  );
}

function StageSelect({ job, onPatch }: { job: JobRow; onPatch: Props["onPatch"] }) {
  return (
    <div className="flex flex-col items-start gap-1" onClick={(e) => e.stopPropagation()}>
    <select aria-label="Stage" data-testid="stage-select" value={job.stage} onClick={(e) => e.stopPropagation()}
      onChange={(e) => onPatch(job.id, { stage: e.target.value }, `Moved to ${STAGES.find((s) => s.key === e.target.value)?.label}`)}
      className={stageSelectCls(job.stage)}>
      {STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
    </select>
    {job.stage === "blocked" && <input key={job.id + (job.blocked_reason ?? "")} defaultValue={job.blocked_reason ?? ""} placeholder="Why? e.g. site down" aria-label="Why couldn’t you apply?" maxLength={500} className="rounded border border-orange-200 px-1.5 py-1 w-36 text-xs" onBlur={(e) => { const v = e.currentTarget.value.trim() || null; if (v !== job.blocked_reason) onPatch(job.id, { blocked_reason: v }, "Reason saved"); }} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />}
    </div>
  );
}

function FollowUp({ job, onPatch }: { job: JobRow; onPatch: Props["onPatch"] }) {
  const due = job.follow_up_at && job.follow_up_at <= todayIST() && !["offer", "rejected", "ghosted"].includes(job.stage);
  return (
    <div onClick={(e) => e.stopPropagation()} className="flex flex-col">
      <input type="date" aria-label={job.stage === "blocked" ? "Retry date" : "Follow-up date"} data-testid="followup-input" value={job.follow_up_at ?? ""}
        onChange={(e) => onPatch(job.id, { follow_up_at: e.target.value || null }, e.target.value ? "Follow-up set" : "Follow-up cleared")}
        className={cx("rounded-md border px-1.5 py-1 text-xs w-[8.5rem] bg-white", due ? "border-rose-300 text-rose-700 bg-rose-50" : "border-slate-200 text-slate-600")} />
      {job.follow_up_at && <span className={cx("text-[11px] mt-0.5", due ? "text-rose-600 font-medium" : "text-slate-400")}>{due ? "Due " : ""}{relDay(job.follow_up_at)}</span>}
    </div>
  );
}

function CompanyCell({ job }: { job: JobRow }) {
  const checks = verifyReasons(job.title, job.stage, job.verify_reasons);
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5">
        {job.priority === 1 && <Star className="size-3.5 fill-amber-400 text-amber-400 shrink-0" aria-label="Top priority" />}
        <span className="font-semibold text-slate-900 truncate">{job.company}</span>
        {job.new_emails > 0 && <span className="inline-flex items-center gap-0.5 rounded-full bg-rose-500 px-1.5 text-[10px] font-bold text-white" title="New email"><Mail className="size-2.5" />{job.new_emails}</span>}
        {job.is_open === false && <span className="rounded bg-zinc-100 px-1 text-[10px] font-semibold text-zinc-500">CLOSED</span>}
      </div>
      <p className="text-sm text-slate-600 truncate" title={job.title}>{job.title}</p>
      <EvidenceChips job={job} className="mt-1" />
      {checks.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {checks.map((c) => (
            <span key={c} data-testid="verify-reason" className="inline-flex items-center gap-1 rounded-full bg-fuchsia-100 px-2 py-0.5 text-[11px] font-medium text-fuchsia-900 ring-1 ring-inset ring-fuchsia-300">
              <ShieldAlert className="size-3 shrink-0" />{c}
            </span>
          ))}
        </div>
      )}
      <p className="text-xs text-slate-500" title="Reported salary">{job.salary_text || "Salary not disclosed"}</p>
    </div>
  );
}

export function JobTable({ jobs, onOpen, onPatch, onPatchReferral }: Props) {
  if (!jobs.length) return <div className="rounded-2xl bg-white ring-1 ring-slate-200 p-12 text-center text-slate-500" data-testid="empty">No jobs match these filters.</div>;
  return (
    <>
      {/* desktop */}
      <div className="hidden md:block rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm overflow-x-auto scrollbar-thin">
        <table className="w-full text-sm" data-testid="jobs-table">
          <thead>
            <tr className="text-left text-xs font-medium uppercase tracking-wide text-slate-500 border-b border-slate-200">
              <th className="px-4 py-3 w-[26%]">Company &amp; role</th>
              <th className="px-2 py-3">Platform</th>
              <th className="px-2 py-3">Match</th>
              <th className="px-2 py-3">Exp.</th>
              <th className="px-2 py-3">Location</th>
              <th className="px-2 py-3">Posted</th>
              <th className="px-2 py-3">Change stage</th>
              <th className="px-2 py-3">Follow-up</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {jobs.map((j) => (
              <tr key={j.id} data-testid="job-row" data-job-id={j.id} data-company={j.company} onClick={() => onOpen(j.id)}
                className={cx("cursor-pointer transition", j.stage === "verify" ? "bg-fuchsia-50/40 hover:bg-fuchsia-50/80" : "hover:bg-indigo-50/40", j.archived && "opacity-60")}>
                <td className="px-4 py-3 max-w-0"><CompanyCell job={j} /></td>
                <td className="px-2 py-3"><PlatformBadge platform={j.platform} /></td>
                <td className="px-2 py-3"><MatchPill pct={j.match_pct} /></td>
                <td className="px-2 py-3 text-slate-600 whitespace-nowrap">{j.experience ?? "—"}</td>
                <td className="px-2 py-3 text-slate-600 max-w-[10rem] truncate" title={j.location ?? ""}>{j.location ?? "—"}</td>
                <td className="px-2 py-3 text-slate-500 whitespace-nowrap">{relDay(j.posted_at)}</td>
                <td className="px-2 py-3"><StageSelect job={j} onPatch={onPatch} /></td>
                <td className="px-2 py-3"><FollowUp job={j} onPatch={onPatch} /></td>
                <td className="px-4 py-3">
                  <div className="flex items-center justify-end gap-1.5">
                    <ApplyButton job={j} />
                    <ResumeButton job={j} />
                    <ReferralButton job={j} onOpenDrawer={() => onOpen(j.id)} onPatch={(rid, d, m) => onPatchReferral(j.id, rid, d, m)} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* mobile */}
      <div className="md:hidden space-y-3" data-testid="jobs-cards">
        {jobs.map((j) => (
          <div key={j.id} data-testid="job-card" onClick={() => onOpen(j.id)} className={cx("rounded-2xl p-4 shadow-sm ring-1", j.stage === "verify" ? "bg-fuchsia-50/40 ring-fuchsia-300" : "bg-white ring-slate-200", j.archived && "opacity-60")}>
            <div className="flex items-start justify-between gap-2">
              <CompanyCell job={j} />
              <MatchPill pct={j.match_pct} />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <PlatformBadge platform={j.platform} />
              {j.location && <span className="inline-flex items-center gap-0.5"><MapPin className="size-3" />{j.location}</span>}
              {j.experience && <span>· {j.experience}</span>}
              <span>· {relDay(j.posted_at)}</span>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <StageSelect job={j} onPatch={onPatch} />
              <FollowUp job={j} onPatch={onPatch} />
            </div>
            <div className="mt-3 flex items-center gap-2">
              <ApplyButton job={j} /><ResumeButton job={j} />
              <ReferralButton job={j} onOpenDrawer={() => onOpen(j.id)} onPatch={(rid, d, m) => onPatchReferral(j.id, rid, d, m)} />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
