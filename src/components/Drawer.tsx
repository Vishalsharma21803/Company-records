"use client";
import Link from "next/link";
import { useAlumniLabel, useMe } from "./Me";
import { useEffect, useState } from "react";
import { Archive, ArchiveRestore, ArrowUpRight, Copy, ExternalLink, FileDown, Loader2, Mail, Pencil, Plus, RefreshCw, Upload, X } from "lucide-react";
import { fetchWithRetry } from "@/lib/fetch-retry";
import { STAGES, verifyReasons } from "@/lib/stages";
import { isTailoredResume } from "@/lib/resume-kind";
import type { JobRow } from "./useJobs";
import { MatchEvidenceCard } from "./Evidence";
import { Button, copyText, cx, fmtDate, fmtDateTime, inputCls, MatchPill, PlatformBadge, StageBadge, stageSelectCls, useToast } from "./ui-extra";

type Detail = {
  jd_text: string | null;
  emails: { id: string; from_addr: string; from_name: string | null; subject: string; snippet: string; received_at: string; kind: string; needs_review: boolean; category: string | null; summary: string | null; due_text: string | null; action_link: string | null; done_at: string | null }[];
  events: { id: string; actor: string; type: string; detail: Record<string, unknown> | null; created_at: string }[];
  resume_reports?: Record<string, string | null>;
};
const TABS = ["Overview", "Resume", "Answers", "Outreach", "Emails", "Job description", "Timeline"] as const;
const CAT_LABEL: Record<string, string> = { action: "Needs your action", update: "Update", receipt: "Application receipt" };
const KIND: Record<string, string> = { applied_ack: "Application received", assessment: "Assessment", interview: "Interview", rejection: "Rejection", offer: "Offer", other: "Other" };
const REF_STATUS = [["to_contact", "Not contacted"], ["sent", "Message sent"], ["replied", "Replied"], ["referred", "Referred"], ["no_reply", "No reply"]];

function describe(e: Detail["events"][number]): string {
  const d = e.detail || {};
  switch (e.type) {
    case "created": return `Added (${(d.source as string) ?? "manual"})`;
    case "stage": return `Stage: ${STAGES.find((s) => s.key === d.from)?.label} → ${STAGES.find((s) => s.key === d.to)?.label}`;
    case "edit": return d.archived === true ? "Archived" : d.archived === false ? "Restored" : `Edited ${(d.fields as string[] | undefined)?.join(", ")}`;
    case "referral": return `Referral ${d.name}: ${String(d.status).replace("_", " ")}`;
    case "referral_added": return `Referral contact added: ${d.name}`;
    case "resume_added": return `Resume added: ${d.label}`;
    case "email": return `Email: ${d.subject ?? ""}`;
    default: return e.type;
  }
}

export function Drawer({ job, onClose, onPatch, onPatchReferral, reload }: {
  job: JobRow; onClose: () => void;
  onPatch: (id: string, data: Record<string, unknown>, msg?: string) => Promise<boolean>;
  onPatchReferral: PatchRef;
  reload: () => Promise<void>;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Overview");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailError, setDetailError] = useState(false);
  const [notes, setNotes] = useState(job.notes ?? "");
  const [jd, setJd] = useState("");
  const { owner } = useMe();
  const toast = useToast();

  const loadDetail = async (signal?: AbortSignal) => {
    setDetailError(false);
    try {
      const r = await fetchWithRetry(`/api/jobs/${job.id}`, { cache: "no-store", signal });
      if (signal?.aborted) return;
      if (r.ok) { const d = await r.json(); setDetail(d); setJd(d.jd_text ?? ""); }
      else setDetailError(true);
    } catch {
      if (!signal?.aborted) setDetailError(true);
    }
  };
  useEffect(() => {
    const ctrl = new AbortController();
    setNotes(job.notes ?? ""); setDetail(null); setDetailError(false);
    void loadDetail(ctrl.signal);
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job.id]);
  useEffect(() => { const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose(); document.addEventListener("keydown", esc); return () => document.removeEventListener("keydown", esc); }, [onClose]);

  const patch = async (data: Record<string, unknown>, msg?: string) => { const ok = await onPatch(job.id, data, msg); if (ok) loadDetail(); return ok; };

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={`${job.company} details`}>
      <div className="absolute inset-0 bg-slate-900/30" onClick={onClose} />
      <aside className="workspace-detail animate-slide-in absolute inset-y-0 right-0 flex w-full max-w-3xl flex-col bg-white shadow-2xl sm:inset-y-3 sm:right-3 sm:rounded-2xl sm:border sm:border-slate-200" data-testid="drawer">
        <div className="workspace-detail-header shrink-0 rounded-t-[inherit] border-b border-slate-200 px-4 pt-5 pb-3 sm:px-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-semibold text-slate-600">{job.company}</span>
                <PlatformBadge platform={job.platform} /><MatchPill pct={job.match_pct} />
                {job.archived && <span className="rounded bg-zinc-100 px-1.5 text-xs text-zinc-600">Archived</span>}
              </div>
              <h2 className="mt-1 break-words text-xl font-semibold tracking-tight sm:text-2xl">{job.title}</h2>
            </div>
            <button onClick={onClose} aria-label="Close" className="rounded-lg p-2 hover:bg-slate-100" data-testid="drawer-close"><X className="size-5" /></button>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <a href={job.apply_url || job.url} target="_blank" rel="noreferrer" onClick={() => { try { if (navigator.sendBeacon) navigator.sendBeacon(`/api/jobs/${job.id}/apply-click`); else fetch(`/api/jobs/${job.id}/apply-click`, { method: "POST", keepalive: true }).catch(() => {}); } catch { /* ignore */ } }} className="workspace-primary inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700">Apply<ArrowUpRight className="size-4" /></a>
            <select aria-label="Stage" value={job.stage} onChange={(e) => patch({ stage: e.target.value }, "Stage updated")} className={cx(stageSelectCls(job.stage), "text-sm py-1.5")}>
              {STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
            <Button size="sm" variant={job.archived ? "secondary" : "danger"} className="ml-auto" data-testid="archive-btn"
              onClick={() => patch({ archived: !job.archived }, job.archived ? "Restored" : "Archived (hidden from Home)")}>
              {job.archived ? <><ArchiveRestore className="size-3.5" />Restore</> : <><Archive className="size-3.5" />Archive</>}
            </Button>
          </div>
          <nav className="mt-4 -mb-3 flex gap-x-0.5 overflow-x-auto scrollbar-thin sm:flex-wrap sm:overflow-visible" role="tablist" aria-label="Job details">
            {TABS.map((t) => {
              const badge = t === "Outreach" ? job.referrals.length : t === "Emails" ? job.email_count : t === "Resume" ? job.resumes.length : 0;
              return (
                <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
                  className={cx("shrink-0 whitespace-nowrap border-b-2 px-2.5 py-2 text-sm font-medium sm:px-2", tab === t ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500 hover:text-slate-800")}>
                  {t}{badge > 0 && <span className="ml-1 rounded-full bg-slate-100 px-1.5 text-xs">{badge}</span>}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 scrollbar-thin">
          {tab === "Overview" && (() => {
            const curResume = job.resumes[0];
            const isTailored = isTailoredResume(job);
            return (
            <div className="space-y-5">
              <div data-testid="drawer-resume-banner"
                className={cx("flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 ring-1",
                  curResume ? (isTailored ? "bg-indigo-50/80 ring-indigo-200 text-indigo-950" : "bg-slate-50 ring-slate-200 text-slate-800")
                    : "bg-amber-50/70 ring-amber-200 text-amber-950")}>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cx("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold",
                      curResume ? (isTailored ? "bg-indigo-600 text-white" : "bg-slate-700 text-white") : "bg-amber-200 text-amber-950")}>
                      {curResume ? (isTailored ? "Use tailored resume" : "Use original resume") : "No resume attached"}
                    </span>
                    {curResume && <span className="truncate text-xs font-medium text-slate-600">{curResume.filename}</span>}
                    {!curResume && job.resume_plan && <span className="text-xs text-amber-800">Plan: {job.resume_plan}</span>}
                  </div>
                  {curResume?.change_note && <p className="mt-1 text-xs text-slate-600">{curResume.change_note}</p>}
                </div>
                {curResume && (
                  <a href={`/api/resumes/${curResume.id}?download`}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50">
                    <FileDown className="size-3.5" />Download PDF
                  </a>
                )}
              </div>
              {verifyReasons(job.title, job.stage, job.verify_reasons).length > 0 && (
                <div className="rounded-xl bg-fuchsia-50 p-3 text-sm text-fuchsia-950 ring-1 ring-fuchsia-300" data-testid="drawer-verify-box">
                  <p className="text-xs font-semibold uppercase tracking-wide text-fuchsia-800">What to verify</p>
                  <ul className="mt-1 list-disc pl-5 text-xs space-y-0.5">
                    {verifyReasons(job.title, job.stage, job.verify_reasons).map((r) => <li key={r}>{r}</li>)}
                  </ul>
                </div>
              )}
              <MatchEvidenceCard job={job} />
              <div className="grid grid-cols-2 gap-4">
                <Field label="Applied on"><input type="date" className={inputCls} value={job.applied_at ? job.applied_at.slice(0, 10) : ""} onChange={(e) => patch({ applied_at: e.target.value || null }, "Saved")} /></Field>
                <Field label={job.stage === "blocked" ? "Retry date" : "Follow-up"}><input type="date" className={inputCls} value={job.follow_up_at ?? ""} onChange={(e) => patch({ follow_up_at: e.target.value || null }, "Saved")} /></Field>
                <Field label="Priority">
                  <select className={inputCls} value={job.priority ?? ""} onChange={(e) => patch({ priority: e.target.value ? Number(e.target.value) : null }, "Saved")}>
                    <option value="">—</option><option value="1">1 · Top</option><option value="2">2 · Good</option><option value="3">3 · Stretch</option>
                  </select>
                </Field>
                {job.stage === "blocked" && <EditText label="Why couldn’t you apply?" value={job.blocked_reason} onSave={(v) => patch({ blocked_reason: v || null }, "Reason saved")} />}
                <Info label="Reported salary">{job.salary_text || "Not disclosed"}{job.salary_text && job.salary_source_url && <> · <a className="text-indigo-700 underline" href={job.salary_source_url} target="_blank" rel="noreferrer">Source</a></>}</Info>
                <EditText label="Experience asked" value={job.experience} onSave={(v) => patch({ experience: v || null }, "Saved")} />
                <EditText label="Location" value={job.location} onSave={(v) => patch({ location: v || null }, "Saved")} />
                <EditText label="Work mode" value={job.work_mode} onSave={(v) => patch({ work_mode: v || null }, "Saved")} />
              </div>
              <EditText label="Apply link" value={job.apply_url} onSave={(v) => patch({ apply_url: v || null }, "Saved")} />
              {job.why_fit && <Info label="Why it fits">{job.why_fit}</Info>}
              {job.gaps && <Info label={owner ? "Gaps / notes from dot" : "Gaps"} tone="amber">{job.gaps}</Info>}
              {job.resume_plan && <Info label="Resume plan">{job.resume_plan}</Info>}
              <Field label="Your notes">
                <textarea data-testid="notes" className={cx(inputCls, "min-h-28")} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Recruiter name, salary discussed, interview prep…" />
                <div className="mt-2 flex justify-end">
                  <Button size="sm" variant="primary" data-testid="save-notes" disabled={notes === (job.notes ?? "")} onClick={() => patch({ notes }, "Notes saved")}>Save notes</Button>
                </div>
              </Field>
              <p className="text-xs text-slate-400">Added {fmtDate(job.created_at)} by {job.created_by} · posted {fmtDate(job.posted_at)}{job.applicants != null ? ` · ${job.applicants} applicants when checked` : ""}{job.easy_apply ? " · Easy Apply" : ""}</p>
            </div>
            );
          })()}

          {tab === "Resume" && <ResumeTab job={job} reports={detail?.resume_reports} reload={reload} />}
          {tab === "Answers" && <AnswersTab job={job} />}
          {tab === "Outreach" && <OutreachTab job={job} onPatchReferral={onPatchReferral} reload={reload} />}

          {tab === "Emails" && (
            <div className="space-y-3">
              {!detail && !detailError && <Loader2 className="size-5 animate-spin text-slate-400" />}
              {detailError && !detail && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
                  <span>Couldn’t load job emails.</span>
                  <Button size="sm" onClick={() => void loadDetail()} data-testid="drawer-detail-retry"><RefreshCw className="size-3.5" />Try again</Button>
                </div>
              )}
              {detail && !detail.emails.length && <Empty icon={<Mail className="size-5" />}>No emails linked yet. Gmail sync attaches recruiter emails here automatically.</Empty>}
              {detail?.emails.map((m) => {
                const action = m.category === "action" && !m.done_at;
                return <div key={m.id} data-testid="drawer-email" className={cx("rounded-xl border p-3", action ? "border-rose-200 bg-rose-50/40 dark:bg-rose-500/5" : "border-slate-200")}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">{CAT_LABEL[m.category ?? ""] ?? KIND[m.kind]}{m.done_at ? " · done" : ""}</span>
                    <span className="text-xs text-slate-400">{fmtDateTime(m.received_at)}</span>
                  </div>
                  <p className="mt-1 font-medium">{m.subject}</p>
                  <p className="text-xs text-slate-500">{m.from_name ? `${m.from_name} · ` : ""}{m.from_addr}</p>
                  {m.summary ? <p className="mt-1 text-sm text-slate-700">{m.summary}{m.due_text ? <span className="font-medium"> · Due {m.due_text}</span> : null}</p>
                    : m.snippet && <p className="mt-1 text-sm text-slate-600">{m.snippet}</p>}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Link href={`/inbox?id=${m.id}`} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium hover:bg-slate-50">Read full email</Link>
                    {m.action_link && <a href={m.action_link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium hover:bg-slate-50">Open link</a>}
                    {action && <Button size="sm" onClick={async () => {
                      await fetch(`/api/emails/${m.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ done: true }) });
                      await Promise.all([loadDetail(), reload()]); toast("Marked done");
                    }}>Mark done</Button>}
                  </div>
                </div>;
              })}
            </div>
          )}

          {tab === "Job description" && (
            <div>
              <textarea className={cx(inputCls, "min-h-[50vh] font-mono text-xs leading-relaxed")} value={jd} onChange={(e) => setJd(e.target.value)} placeholder="Paste the job description here" />
              <div className="mt-2 flex justify-end"><Button size="sm" variant="primary" disabled={!detail || jd === (detail.jd_text ?? "")} onClick={() => patch({ jd_text: jd || null }, "Job description saved")}>Save</Button></div>
            </div>
          )}

          {tab === "Timeline" && (
            <ol className="relative border-l border-slate-200 ml-2 space-y-4" data-testid="timeline">
              {detail?.events.map((e) => (
                <li key={e.id} className="ml-4">
                  <span className="absolute -left-1.5 mt-1.5 size-3 rounded-full bg-white ring-2 ring-indigo-400" />
                  <p className="text-sm">{describe(e)}</p>
                  <p className="text-xs text-slate-400">{fmtDateTime(e.created_at)} · {e.actor}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
      </aside>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block"><span className="block text-xs font-medium text-slate-500 mb-1">{label}</span>{children}</label>;
}
function Info({ label, children, tone }: { label: string; children: React.ReactNode; tone?: "amber" }) {
  return <div className={cx("rounded-xl p-3 text-sm", tone === "amber" ? "bg-amber-50 text-amber-900" : "bg-slate-50 text-slate-700")}><p className="text-xs font-semibold uppercase tracking-wide opacity-70 mb-1">{label}</p>{children}</div>;
}
function Empty({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500"><div className="mx-auto mb-2 grid size-9 place-items-center rounded-full bg-slate-100 text-slate-400">{icon}</div>{children}</div>;
}
function EditText({ label, value, onSave }: { label: string; value: string | null; onSave: (v: string) => void }) {
  const [v, setV] = useState(value ?? "");
  useEffect(() => setV(value ?? ""), [value]);
  return <Field label={label}><input className={inputCls} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v !== (value ?? "") && onSave(v.trim())} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} /></Field>;
}

function ResumeTab({ job, reports, reload }: { job: JobRow; reports?: Record<string, string | null>; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  async function upload(f: File) {
    setBusy(true);
    const fd = new FormData(); fd.append("file", f); fd.append("label", "Uploaded by you");
    const r = await fetch(`/api/jobs/${job.id}/resumes`, { method: "POST", body: fd });
    setBusy(false);
    if (r.ok) { await reload(); toast("Resume uploaded"); } else toast((await r.json().catch(() => ({}))).error || "Upload failed", false);
  }
  return (
    <div className="space-y-3">
      {!job.resumes.length && <Empty icon={<FileDown className="size-5" />}>{job.stage === "tailoring" ? "dot is preparing a tailored resume for this job." : "No resume attached yet."}</Empty>}
      {job.resumes.map((r, i) => {
        const reportText = r.report ?? reports?.[r.id] ?? null;
        return (
        <div key={r.id} className="rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="font-medium truncate">{r.label}{i === 0 && <span className="ml-2 rounded bg-emerald-50 px-1.5 text-xs text-emerald-700">use this</span>}</p>
            <p className="text-xs text-slate-500 truncate">{r.filename} · {fmtDate(r.created_at)}
              {r.tailored_score != null && ` · draft keyword match ${r.base_score ?? "?"}% → ${r.tailored_score}%`}{r.reviewer_decision && ` · reviewer: ${r.reviewer_decision}`}</p>
            {r.change_note && <p className="mt-1 text-xs text-slate-700" data-testid="resume-change">What changed · {r.change_note}</p>}
            {reportText && <details className="mt-1" data-testid="resume-report"><summary className="cursor-pointer text-xs font-medium text-indigo-700">Why and what changed (full notes)</summary>
              <div className="mt-1 whitespace-pre-wrap rounded-lg bg-slate-50 p-2 text-xs leading-relaxed text-slate-700">{reportText.replace(/\*\*/g, "").replace(/^# /gm, "")}</div></details>}
          </div>
          <div className="flex gap-2 shrink-0">
            <a href={`/api/resumes/${r.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium ring-1 ring-slate-200 hover:bg-slate-50"><ExternalLink className="size-3.5" />View</a>
            <a href={`/api/resumes/${r.id}?download`} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700"><FileDown className="size-3.5" />Download</a>
          </div>
        </div>
        );
      })}
      <label className="inline-flex items-center gap-2 cursor-pointer rounded-lg px-3 py-2 text-sm font-medium ring-1 ring-slate-200 hover:bg-slate-50">
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}Upload a PDF
        <input type="file" accept="application/pdf" className="hidden" data-testid="resume-upload" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
      </label>
    </div>
  );
}

const KIND_LABEL: Record<string, string> = { recruiter: "Recruiter", hiring_manager: "Hiring manager", post_author: "Hiring post author", referral: "Referral" };
type Contact = JobRow["referrals"][number];
type RefPatch = { status?: string; message?: string; subject?: string; email?: string; linkedin_message?: string; connect_note?: string };
type PatchRef = (jobId: string, refId: string, data: RefPatch, msg?: string) => void;
const NOTE_MAX = 300;
const words = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;

/** The LinkedIn message: new rows keep it in linkedin_message; older rows without an email kept it in message. */
export function linkedinText(r: Contact): string | null { return r.linkedin_message || (!r.email ? r.message : null) || null; }

function MessageBlock({ label, meta, text, testid, children }: { label: string; meta?: React.ReactNode; text: string; testid: string; children?: React.ReactNode }) {
  return (
    <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
      <p className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500"><span>{label}</span>{meta && <span className="font-medium normal-case tracking-normal">{meta}</span>}</p>
      <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700" data-testid={testid}>{text}</p>
      {children && <div className="mt-2 flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

function ContactCard({ job, r, onPatchReferral }: { job: JobRow; r: Contact; onPatchReferral: PatchRef }) {
  const alumniLabel = useAlumniLabel();
  const toast = useToast();
  const hiring = r.kind !== "referral";
  const subject = r.subject || `Application: ${job.title} at ${job.company}`;
  const li = linkedinText(r);
  const emailBody = r.email ? r.message : null;
  const mailto = r.email ? `mailto:${r.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(emailBody ?? "")}` : null;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ linkedin_message: li ?? "", connect_note: r.connect_note ?? "", message: emailBody ?? "", subject });
  const noteLen = draft.connect_note.length;
  async function copy(text: string, ok: string) { toast((await copyText(text)) ? ok : "Couldn't copy", true); }
  async function copyAndOpen() {
    const copied = await copyText(li!);
    if (r.linkedin_url) window.open(r.linkedin_url, "_blank", "noopener,noreferrer");
    toast(copied ? "Message copied · paste it in LinkedIn" : "Couldn't copy");
  }
  function save() {
    if (noteLen > NOTE_MAX) return;
    const d: RefPatch = { linkedin_message: draft.linkedin_message, connect_note: draft.connect_note };
    if (r.email) { d.message = draft.message; d.subject = draft.subject; }
    onPatchReferral(job.id, r.id, d, "Messages saved"); setEditing(false);
  }
  return (
    <div className={cx("rounded-xl border p-3", hiring ? "border-slate-200 border-l-2 border-l-indigo-500 bg-white" : "border-slate-200 bg-white")} data-testid={hiring ? "contact-card" : "referral-card"} data-kind={r.kind}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="font-semibold">{r.name}</p>
            <span className="rounded-full bg-white px-1.5 py-0.5 text-[10.5px] font-semibold text-slate-600 ring-1 ring-slate-200">{KIND_LABEL[r.kind] ?? r.kind}</span>
            {r.is_alumni && <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-800 ring-1 ring-amber-200" data-testid="alumni-badge">{alumniLabel}</span>}
            {r.tenure_months != null && <span className="text-[11px] text-slate-500">{r.tenure_months < 12 ? `${r.tenure_months} mo` : `${(r.tenure_months / 12).toFixed(1)} yrs`} at {job.company}</span>}
          </div>
          {r.title && <p className="text-xs text-slate-500">{r.title}</p>}
        </div>
        <select aria-label="Contact status" data-testid="referral-status" value={r.status} onChange={(e) => onPatchReferral(job.id, r.id, { status: e.target.value }, "Status updated")} className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs">
          {REF_STATUS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      {(r.evidence || r.reason) && <p className="mt-1 text-xs italic text-slate-500">{r.evidence || r.reason}</p>}
      {r.hook && <p className="mt-1 text-xs text-slate-600" data-testid="contact-hook"><span className="font-semibold">Personalised on:</span> {r.hook}</p>}
      {r.email && (
        <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs" data-testid="contact-email">
          <Mail className="size-3.5 text-slate-400" /><span className="font-medium">{r.email}</span>
          <span className={cx("rounded px-1 text-[10.5px] font-semibold", r.email_status === "verified" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800")}>{r.email_status === "verified" ? "verified" : r.email_status === "catch_all" ? "catch-all: may bounce" : r.email_status === "published" ? "published by the company" : "not verified"}</span>
        </p>
      )}
      {editing ? (
        <div className="mt-2 space-y-2" data-testid="message-editor">
          <label className="block text-xs font-semibold text-slate-600">LinkedIn message
            <textarea aria-label="LinkedIn message" className={cx(inputCls, "mt-1 min-h-28 font-normal")} value={draft.linkedin_message} onChange={(e) => setDraft({ ...draft, linkedin_message: e.target.value })} />
          </label>
          <label className="block text-xs font-semibold text-slate-600">Connection note <span className={cx("font-medium", noteLen > NOTE_MAX ? "text-rose-600" : "text-slate-400")}>{noteLen}/{NOTE_MAX}</span>
            <textarea aria-label="Connection note" className={cx(inputCls, "mt-1 min-h-16 font-normal")} value={draft.connect_note} onChange={(e) => setDraft({ ...draft, connect_note: e.target.value })} />
          </label>
          {r.email && <>
            <label className="block text-xs font-semibold text-slate-600">Email subject<input aria-label="Email subject" className={cx(inputCls, "mt-1 font-normal")} value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} /></label>
            <label className="block text-xs font-semibold text-slate-600">Email<textarea aria-label="Email body" className={cx(inputCls, "mt-1 min-h-28 font-normal")} value={draft.message} onChange={(e) => setDraft({ ...draft, message: e.target.value })} /></label>
          </>}
          {noteLen > NOTE_MAX && <p className="text-xs text-rose-600">LinkedIn limits connection notes to {NOTE_MAX} characters.</p>}
          <div className="flex justify-end gap-2"><Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button><Button size="sm" variant="primary" data-testid="save-messages" disabled={noteLen > NOTE_MAX} onClick={save}>Save</Button></div>
        </div>
      ) : (<>
        {li ? (
          <MessageBlock label="LinkedIn message" meta={`${words(li)} words`} text={li} testid="linkedin-message">
            <Button size="sm" variant="primary" data-testid="copy-linkedin-open" onClick={copyAndOpen}><Copy className="size-3.5" />{r.linkedin_url ? "Copy & open LinkedIn" : "Copy message"}</Button>
            {r.linkedin_url && <Button size="sm" data-testid="copy-linkedin" onClick={() => copy(li, "Message copied")}><Copy className="size-3.5" />Copy only</Button>}
          </MessageBlock>
        ) : r.linkedin_url ? (
          <p className="mt-2 rounded-lg border border-dashed border-slate-300 px-3 py-2 text-xs text-slate-500" data-testid="no-linkedin-message">No LinkedIn message drafted yet. Use Edit messages to write one.</p>
        ) : null}
        {r.connect_note && (
          <MessageBlock label="Connection request note" meta={`${r.connect_note.length}/${NOTE_MAX} characters`} text={r.connect_note} testid="connect-note">
            <Button size="sm" data-testid="copy-note" onClick={() => copy(r.connect_note!, "Note copied")}><Copy className="size-3.5" />Copy note</Button>
          </MessageBlock>
        )}
        {emailBody && (
          <MessageBlock label="Email" meta={<span><span className="font-semibold">Subject:</span> {subject}</span>} text={emailBody} testid="contact-message">
            <Button size="sm" variant={li ? "secondary" : "primary"} data-testid="copy-message" onClick={() => copy(`Subject: ${subject}\n\n${emailBody}`, "Draft copied")}><Copy className="size-3.5" />Copy email</Button>
            {r.status === "to_contact" && <Link href="/outreach" data-testid="send-from-outreach" className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-indigo-700 ring-1 ring-indigo-200 bg-white hover:bg-indigo-50"><Mail className="size-3.5" />Send from Outreach</Link>}
            {mailto && <a href={mailto} data-testid="mailto" className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium ring-1 ring-slate-200 bg-white hover:bg-slate-50"><Mail className="size-3.5" />Open in mail app</a>}
          </MessageBlock>
        )}
      </>)}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {r.linkedin_url && <a href={r.linkedin_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-[#0a66c2] hover:underline">LinkedIn profile<ExternalLink className="size-3" /></a>}
        {!editing && <Button size="sm" variant="ghost" data-testid="edit-messages" onClick={() => { setDraft({ linkedin_message: li ?? "", connect_note: r.connect_note ?? "", message: emailBody ?? "", subject }); setEditing(true); }}><Pencil className="size-3.5" />Edit messages</Button>}
        {r.status === "to_contact" && <Button size="sm" data-testid="mark-sent" onClick={() => onPatchReferral(job.id, r.id, { status: "sent" }, "Marked sent · follow-up in 5 business days")}>Mark sent</Button>}
        {(r.status === "sent" || r.status === "replied") && (
          <Link href={`/outreach?contact=${encodeURIComponent(r.id)}`} data-testid="open-thread-link" className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-indigo-700 ring-1 ring-indigo-200 bg-white hover:bg-indigo-50">
            <Mail className="size-3" />Open thread
          </Link>
        )}
        {r.sent_at && <span className="text-xs text-slate-400">sent {fmtDate(r.sent_at)}</span>}
        {r.followup_at && r.status === "sent" && <span className="text-xs font-medium text-indigo-700" data-testid="followup-date">Follow up {fmtDate(r.followup_at)}</span>}
      </div>
    </div>
  );
}

function OutreachTab({ job, onPatchReferral, reload }: { job: JobRow; onPatchReferral: PatchRef; reload: () => Promise<void> }) {
  const [adding, setAdding] = useState(false);
  const blank = { name: "", title: "", linkedin_url: "", message: "", kind: "referral", email: "" };
  const [f, setF] = useState(blank);
  const [err, setErr] = useState("");
  const toast = useToast();
  const hiring = job.referrals.filter((r) => r.kind !== "referral");
  const referrals = job.referrals.filter((r) => r.kind === "referral");
  const st = job.outreach_status;
  async function add(e: React.FormEvent) {
    e.preventDefault(); setErr("");
    const body = { ...f, ...(f.email ? {} : { linkedin_message: f.message, message: "" }) };
    const r = await fetch(`/api/jobs/${job.id}/referrals`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) { setErr((await r.json().catch(() => ({}))).error || "Couldn't add"); return; }
    setF(blank); setAdding(false); await reload(); toast("Contact added");
  }
  return (
    <div className="space-y-4" data-testid="outreach-tab">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
        <h2 className="text-base font-semibold text-slate-900">Outreach</h2>
        {!adding && <Button size="sm" onClick={() => setAdding(true)}><Plus className="size-3.5" />Add contact</Button>}
      </div>
      <p className="text-xs text-slate-600" data-testid="outreach-rules">
        Ask up to two referrals per company first, email the hiring contact after applying, and follow up once after five business days. Messages are drafts: read them before sending.
      </p>
      {st?.checked_at && <p className="text-[11px] text-slate-500" data-testid="outreach-checked">dot searched for contacts {fmtDate(st.checked_at)}.</p>}
      <section className="space-y-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-800">Referrals <span className="rounded-md bg-slate-100 px-1.5 text-xs font-medium tabular-nums text-slate-600">{referrals.length}</span></h3>
        {!referrals.length && !adding && <Empty icon={<Plus className="size-5" />}>No referral contacts yet. {st?.referral_note ? <span data-testid="referral-note">{st.referral_note}</span> : <>Ask dot to find people at {job.company}, or add one yourself.</>}</Empty>}
        {referrals.map((r) => <ContactCard key={r.id} job={job} r={r} onPatchReferral={onPatchReferral} />)}
      </section>
      <section className="space-y-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-800">Hiring contacts <span className="rounded-md bg-slate-100 px-1.5 text-xs font-medium tabular-nums text-slate-600">{hiring.length}</span></h3>
        {!hiring.length && <Empty icon={<Mail className="size-5" />}>{st?.hiring_note ? <>No hiring contact yet. <span data-testid="hiring-note">{st.hiring_note}</span></> : "No recruiter or hiring manager found yet. dot looks one up once the job is a verified fit."}</Empty>}
        {hiring.map((r) => <ContactCard key={r.id} job={job} r={r} onPatchReferral={onPatchReferral} />)}
      </section>
      {adding ? (
        <form onSubmit={add} className="rounded-xl border border-indigo-200 bg-indigo-50/30 p-3 space-y-2">
          <select aria-label="Contact type" className={inputCls} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
            <option value="referral">Referral</option><option value="recruiter">Recruiter</option><option value="hiring_manager">Hiring manager</option>
          </select>
          <input className={inputCls} placeholder="Name *" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <input className={inputCls} placeholder="Role at the company" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
          <input className={inputCls} placeholder="Work email (optional)" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          <input className={inputCls} placeholder="LinkedIn profile URL" value={f.linkedin_url} onChange={(e) => setF({ ...f, linkedin_url: e.target.value })} />
          <textarea className={cx(inputCls, "min-h-20")} placeholder={f.email ? "Email message (optional)" : "LinkedIn message (optional)"} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} />
          {err && <p className="text-sm text-rose-600">{err}</p>}
          <div className="flex gap-2 justify-end"><Button type="button" variant="ghost" size="sm" onClick={() => setAdding(false)}>Cancel</Button><Button type="submit" variant="primary" size="sm">Add contact</Button></div>
        </form>
      ) : null}
    </div>
  );
}

export { StageBadge };

type SavedAnswer = { id: string; question: string; answer: string; source: string; model: string | null; created_at: string };
function AnswersTab({ job }: { job: JobRow }) {
  const toast = useToast();
  const [list, setList] = useState<SavedAnswer[] | null>(null);
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState("");
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<{ id: string; text: string } | null>(null);
  const load = async () => { const r = await fetch(`/api/jobs/${job.id}/answers`, { cache: "no-store" }); if (r.ok) setList(await r.json()); };
  useEffect(() => { load(); }, [job.id]); // eslint-disable-line react-hooks/exhaustive-deps
  async function ask() {
    setBusy(true);
    const r = await fetch(`/api/jobs/${job.id}/answers`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: q, max_length: limit ? Number(limit) : null }) });
    const j = await r.json().catch(() => ({})); setBusy(false);
    if (!r.ok) { toast(j.error || "Couldn’t write the answer", false); return; }
    if (j.warning) toast(j.warning, false);
    if (j.fallback) toast(j.fallback);
    if (j.answer) { setQ(""); setLimit(""); await load(); }
  }
  async function saveEdit() {
    if (!edit) return;
    const r = await fetch(`/api/answers/${edit.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answer: edit.text }) });
    if (r.ok) { setEdit(null); toast("Answer saved"); await load(); } else toast("Couldn’t save", false);
  }
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-indigo-100 bg-indigo-50/40 p-3">
        <p className="text-sm font-medium">Ask for an answer</p>
        <p className="text-xs text-slate-500">Paste a question from the application. dot writes it as you, from your resume facts and this job’s description.</p>
        <textarea data-testid="answer-question" className={cx(inputCls, "mt-2 min-h-16")} placeholder="Why do you want to join us?" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="mt-2 flex items-center gap-2">
          <input aria-label="Character limit" className={cx(inputCls, "w-36")} inputMode="numeric" placeholder="Default: 500" value={limit} onChange={(e) => setLimit(e.target.value.replace(/\D/g, ""))} />
          <Button variant="primary" data-testid="answer-ask" disabled={busy || q.trim().length < 3} onClick={ask}>{busy ? <Loader2 className="size-4 animate-spin" /> : null}Write answer</Button>
        </div>
      </div>
      {!list && <Loader2 className="size-5 animate-spin text-slate-400" />}
      {list && !list.length && <Empty icon={<Mail className="size-5" />}>No saved answers yet. Answers written here or by the extension are kept on this job.</Empty>}
      {list?.map((a) => (
        <div key={a.id} data-testid="saved-answer" className="rounded-xl border border-slate-200 p-3">
          <p className="text-sm font-medium">{a.question}</p>
          {edit?.id === a.id
            ? <><textarea className={cx(inputCls, "mt-2 min-h-24")} value={edit.text} onChange={(e) => setEdit({ id: a.id, text: e.target.value })} />
                <div className="mt-2 flex gap-2"><Button size="sm" variant="primary" onClick={saveEdit}>Save</Button><Button size="sm" onClick={() => setEdit(null)}>Cancel</Button></div></>
            : <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{a.answer}</p>}
          <div className="mt-2 flex items-center gap-2">
            <Button size="sm" onClick={async () => { if (await copyText(a.answer)) toast("Copied"); }}><Copy className="size-3.5" />Copy</Button>
            {edit?.id !== a.id && <Button size="sm" variant="ghost" onClick={() => setEdit({ id: a.id, text: a.answer })}>Edit</Button>}
            <span className="ml-auto text-xs text-slate-400">{a.answer.length} chars · {a.source === "edited" ? "edited by you" : a.model} · {fmtDateTime(a.created_at)}</span>
          </div>
        </div>
      ))}
    </div>
  );
}
