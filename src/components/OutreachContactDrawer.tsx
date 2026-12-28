"use client";

import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { AlertCircle, ArrowUpRight, Briefcase, Check, CheckCircle2, Copy, ExternalLink, FileText, Loader2, Mail, MessageSquare, Sparkles, UserRound, X } from "lucide-react";
import type { LinkedInItem, LinkedInStep, QueueItem } from "@/lib/outreach";
import { isAppliedStage } from "@/lib/stages";
import { useAlumniLabel, useMe } from "./Me";
import { EmailBodyPreview } from "./EmailBodyPreview";
import { PriorityBadge } from "./OutreachPriority";
import { OutreachThreadPanel } from "./OutreachThreadPanel";
import type { SendTarget } from "./SendEmailDialog";
import { Button, copyText, cx, fmtDate, useToast } from "./ui-extra";

const STAGE: Record<string, string> = {
  ready: "Ready", tailoring: "Tailoring", applied: "Applied", screening: "Screening",
  interview: "Interview", offer: "Offer", blocked: "Couldn't apply", rejected: "Rejected", ghosted: "Ghosted",
};

const KIND_LABEL: Record<string, string> = {
  recruiter: "Recruiter", hiring_manager: "Hiring manager", post_author: "Post author", referral: "Referral contact",
};

const LINKEDIN_STATUS_OPTIONS: { value: LinkedInStep; label: string; referralOnly?: boolean }[] = [
  { value: "new", label: "To connect" },
  { value: "invited", label: "Request sent" },
  { value: "connected", label: "Connected" },
  { value: "asked", label: "Message sent (waiting)" },
  { value: "replied", label: "Replied" },
  { value: "referred", label: "Referred", referralOnly: true },
  { value: "no_reply", label: "No reply / closed" },
];

const LINKEDIN_STEP_TONE: Record<LinkedInStep, string> = {
  new: "bg-slate-100 text-slate-700 ring-slate-200",
  invited: "bg-sky-50 text-sky-800 ring-sky-200",
  connected: "bg-indigo-50 text-indigo-800 ring-indigo-200",
  asked: "bg-amber-50 text-amber-900 ring-amber-200",
  replied: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  referred: "bg-emerald-100 text-emerald-900 ring-emerald-300",
  no_reply: "bg-zinc-100 text-zinc-700 ring-zinc-200",
};

const EMAIL_STATUS_OPTIONS: { value: string; label: string; referralOnly?: boolean }[] = [
  { value: "to_contact", label: "To send" },
  { value: "sent", label: "Sent (waiting)" },
  { value: "replied", label: "Replied" },
  { value: "referred", label: "Referred", referralOnly: true },
  { value: "no_reply", label: "No reply / closed" },
];

const EMAIL_STATUS_TONE: Record<string, string> = {
  to_contact: "bg-slate-100 text-slate-700 ring-slate-200",
  sent: "bg-amber-50 text-amber-900 ring-amber-200",
  replied: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  referred: "bg-emerald-100 text-emerald-900 ring-emerald-300",
  no_reply: "bg-zinc-100 text-zinc-700 ring-zinc-200",
};

/** Escape closes (unless a nested <dialog> is open or unsaved text is in progress), Tab stays inside the panel, and focus returns on close. */
function useDialogKeys(onClose: () => void, dirtyRef: MutableRefObject<boolean>) {
  const ref = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      // Never intercept Escape or Tab when a nested native <dialog> (e.g. SendEmailDialog) is open above the drawer.
      if (document.querySelector("dialog[open]")) return;
      if (e.key === "Escape") {
        const active = document.activeElement as HTMLElement | null;
        if (dirtyRef.current && active && (active.tagName === "TEXTAREA" || active.tagName === "INPUT")) {
          active.blur();
          return;
        }
        if (dirtyRef.current && !window.confirm("You have unsaved message text. Close anyway?")) return;
        closeRef.current();
        return;
      }
      const panel = ref.current;
      if (e.key !== "Tab" || !panel) return;
      const stops = [...panel.querySelectorAll<HTMLElement>(
        'a[href], button:not(:disabled), select:not(:disabled), input:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      )];
      if (!stops.length) return;
      const first = stops[0];
      const last = stops[stops.length - 1];
      const active = document.activeElement;
      const outside = !panel.contains(active);
      if (e.shiftKey ? (active === first || active === panel || outside) : (active === last || outside)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [dirtyRef]);
  return ref;
}

function stepToastLabel(step: LinkedInStep, isReferral: boolean): string {
  switch (step) {
    case "new": return "Moved to To connect";
    case "invited": return "Connection request recorded";
    case "connected": return "Marked connected";
    case "asked": return isReferral ? "Referral ask recorded" : "LinkedIn message recorded";
    case "replied": return "Reply recorded";
    case "referred": return "Referral recorded";
    case "no_reply": return "Closed with no reply";
  }
}

function emailStatusToast(status: string, name: string): string {
  switch (status) {
    case "to_contact": return "Moved back to To send";
    case "sent": return `Marked sent to ${name}`;
    case "replied": return `${name} replied`;
    case "referred": return `${name} referred you`;
    case "no_reply": return `Closed: no reply from ${name}`;
    default: return "Status updated";
  }
}

export function LinkedInContactDrawer({
  item,
  busy,
  saveError,
  threadRefreshToken = 0,
  onClose,
  onMark,
  onThreadChanged,
  onSendReply,
  onMarkOtherChannel,
}: {
  item: LinkedInItem;
  busy: boolean;
  saveError?: string;
  threadRefreshToken?: number;
  onClose: () => void;
  onMark: (item: LinkedInItem, step: LinkedInStep, label: string) => Promise<void>;
  onThreadChanged?: () => void;
  onSendReply?: (target: SendTarget) => void;
  onMarkOtherChannel?: (channel: "linkedin" | "email") => Promise<void>;
}) {
  const alumniLabel = useAlumniLabel();
  const { owner } = useMe();
  const toast = useToast();
  const [copied, setCopied] = useState<string | null>(null);
  const { primary: p, progress } = item;
  const isReferral = item.kind === "referral";
  const note = p.connect_note?.trim() || null;
  const message = p.linkedin_message || (!p.email ? p.message : null);
  const options = LINKEDIN_STATUS_OPTIONS.filter((o) => (!o.referralOnly || isReferral)
    && (o.value !== "connected" || progress.step === "connected")); // connecting is recorded together with the message
  const currentStep = progress.step;

  const defaultInnerTab: "profile" | "thread" =
    item.needs_reply || currentStep === "asked" || currentStep === "replied" ? "thread" : "profile";
  const [innerTab, setInnerTab] = useState<"profile" | "thread">(defaultInnerTab);
  const dirtyRef = useRef(false);
  const panelRef = useDialogKeys(onClose, dirtyRef);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 1800);
    return () => clearTimeout(t);
  }, [copied]);

  async function copy(text: string, key: string, label: string) {
    const ok = await copyText(text);
    if (ok) setCopied(key);
    toast(ok ? label : "Couldn’t copy the text", ok);
  }

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={`${p.name} LinkedIn details`}>
      <div className="absolute inset-0 bg-slate-900/30" onClick={onClose} data-testid="linkedin-drawer-backdrop" />
      <aside
        ref={panelRef}
        tabIndex={-1}
        className="workspace-detail animate-slide-in outline-none absolute inset-y-0 right-0 flex w-full max-w-2xl flex-col bg-white shadow-2xl sm:inset-y-3 sm:right-3 sm:rounded-2xl sm:border sm:border-slate-200"
        data-testid="linkedin-contact-drawer"
      >
        {/* Header — matches Board Drawer style */}
        <div className="workspace-detail-header shrink-0 rounded-t-[inherit] border-b border-slate-200 px-4 pt-5 pb-4 sm:px-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <PriorityBadge priority={item.priority} />
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                  {KIND_LABEL[item.kind] ?? "Hiring contact"}
                </span>
                {p.is_alumni && (
                  <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                    {alumniLabel}
                  </span>
                )}
              </div>
              <h2 className="mt-1.5 break-words text-xl font-semibold tracking-tight">{p.name}</h2>
              <p className="mt-0.5 text-sm text-slate-600">
                {[p.title, p.company].filter(Boolean).join(" · ")}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              data-testid="linkedin-drawer-close"
              className="shrink-0 cursor-pointer rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            >
              <X className="size-5" />
            </button>
          </div>

          {/* Primary actions + Status selector */}
          <div className="mt-3.5 flex flex-wrap items-center gap-2">
            {p.linkedin_url && (
              <a
                href={p.linkedin_url}
                target="_blank"
                rel="noreferrer"
                className="workspace-primary inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                <ArrowUpRight className="size-4" />Open LinkedIn
              </a>
            )}
            <label className="inline-flex items-center gap-1.5">
              <span className="sr-only">LinkedIn status</span>
              <select
                aria-label="LinkedIn status"
                data-testid="linkedin-drawer-status"
                disabled={busy}
                value={currentStep}
                onChange={(e) => {
                  const next = e.target.value as LinkedInStep;
                  if (next !== currentStep) void onMark(item, next, stepToastLabel(next, isReferral));
                }}
                className={cx(
                  "cursor-pointer rounded-lg px-2.5 py-1.5 text-sm font-semibold ring-1 outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60",
                  LINKEDIN_STEP_TONE[currentStep]
                )}
              >
                {options.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </label>
            {busy && <Loader2 className="size-4 animate-spin text-indigo-600" aria-label="Updating status" />}
          </div>

          {saveError && <p role="alert" className="mt-2 text-sm text-rose-700">{saveError}</p>}

          {/* Contextual one-click quick status buttons */}
          <div className="mt-2.5 flex flex-wrap gap-1.5" data-testid="linkedin-drawer-quick-actions">
            {currentStep === "new" && (
              <>
                <Button size="sm" disabled={busy} onClick={() => void onMark(item, "invited", "Connection request recorded")}>
                  Mark request sent
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void onMark(item, "asked", "Connection & message recorded")}>
                  Connected &amp; message sent
                </Button>
              </>
            )}
            {currentStep === "invited" && (
              <>
                <Button size="sm" variant="primary" disabled={busy} onClick={() => void onMark(item, "asked", "Connection & message recorded")}>
                  Connected &amp; message sent
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void onMark(item, "no_reply", "Closed with no response")}>
                  Close request
                </Button>
              </>
            )}
            {currentStep === "connected" && (
              <Button size="sm" variant="primary" disabled={busy} onClick={() => void onMark(item, "asked", isReferral ? "Referral ask recorded" : "LinkedIn message recorded")}>
                {isReferral ? "Mark referral asked" : "Mark DM sent"}
              </Button>
            )}
            {currentStep === "asked" && (
              <>
                <Button size="sm" variant="primary" disabled={busy} onClick={() => void onMark(item, "replied", "Reply recorded")}>
                  Mark replied
                </Button>
                {isReferral && (
                  <Button size="sm" disabled={busy} onClick={() => void onMark(item, "referred", "Referral recorded")}>
                    Mark referred
                  </Button>
                )}
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void onMark(item, "no_reply", "Closed with no reply")}>
                  No reply
                </Button>
              </>
            )}
            {(currentStep === "replied" || currentStep === "referred" || currentStep === "no_reply") && (
              <>
                {currentStep === "replied" && isReferral && (
                  <Button size="sm" variant="primary" disabled={busy} onClick={() => void onMark(item, "referred", "Referral recorded")}>
                    Mark referred
                  </Button>
                )}
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void onMark(item, progress.connected_at ? "connected" : "new", "Contact reopened")}>
                  Reopen
                </Button>
              </>
            )}
          </div>
          {/* Inner drawer tabs (flex-wrap for 375px zero horizontal overflow) */}
          <div role="tablist" aria-label="Contact sections" className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-100 pt-2.5">
            <button
              type="button"
              role="tab"
              aria-selected={innerTab === "thread"}
              data-testid="drawer-tab-thread"
              onClick={() => setInnerTab("thread")}
              className={cx(
                "inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold",
                innerTab === "thread" ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200",
              )}
            >
              <MessageSquare className="size-3.5" />
              Conversation &amp; {owner ? "dot" : "AI"}
              {(item.message_count ?? 0) > 0 && <span className="tabular-nums opacity-80">{item.message_count}</span>}
              {item.needs_reply && <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">Reply</span>}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={innerTab === "profile"}
              data-testid="drawer-tab-profile"
              onClick={() => setInnerTab("profile")}
              className={cx(
                "inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold",
                innerTab === "profile" ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200",
              )}
            >
              <UserRound className="size-3.5" />Profile &amp; Jobs
            </button>
          </div>
        </div>

        {/* Scrollable details body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 scrollbar-thin sm:px-6 sm:py-5">
          {innerTab === "thread" ? (
            <OutreachThreadPanel
              key={item.key}
              item={item}
              defaultChannel="linkedin"
              refreshToken={threadRefreshToken}
              onSendReply={onSendReply}
              onThreadChanged={() => onThreadChanged?.()}
              onMarkOtherChannel={onMarkOtherChannel}
              onMarkStatus={async (st) => {
                if (st === "referred" && !isReferral) return;
                await onMark(item, st, stepToastLabel(st, isReferral));
              }}
              onDirtyChange={(d) => { dirtyRef.current = d; }}
            />
          ) : (
            <>
          {/* Profile & context info */}
          <section className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-sm">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <UserRound className="size-3.5" />Profile info
            </h3>
            {p.hook && (
              <p className="flex items-start gap-2 text-slate-700">
                <Sparkles className="mt-0.5 size-3.5 shrink-0 text-indigo-600" />
                <span><span className="font-medium text-slate-900">Personalised on:</span> {p.hook}</span>
              </p>
            )}
            {p.evidence && <p className="text-xs leading-relaxed text-slate-600">{p.evidence}</p>}
            {p.reason && p.reason !== p.evidence && <p className="text-xs italic leading-relaxed text-slate-600">{p.reason}</p>}
            <dl className="grid gap-1.5 pt-1 text-xs">
              {p.linkedin_url && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <dt className="text-slate-500">LinkedIn</dt>
                  <dd className="flex min-w-0 items-center gap-1.5">
                    <a href={p.linkedin_url} target="_blank" rel="noreferrer" className="truncate font-medium text-indigo-700 hover:underline">
                      {p.linkedin_url.replace(/^https?:\/\/(www\.)?/i, "")}
                    </a>
                    <button
                      type="button"
                      onClick={() => void copy(p.linkedin_url!, "url", "LinkedIn URL copied")}
                      aria-label="Copy LinkedIn URL"
                      className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                    >
                      {copied === "url" ? <Check className="size-3 text-emerald-600" /> : <Copy className="size-3" />}
                    </button>
                  </dd>
                </div>
              )}
              {p.email && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <dt className="text-slate-500">Email</dt>
                  <dd className="flex items-center gap-1.5 font-medium text-slate-700">
                    <span>{p.email}</span>
                    {p.email_status && <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] text-slate-600">{p.email_status}</span>}
                  </dd>
                </div>
              )}
              {p.resume_filename && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <dt className="text-slate-500">Resume</dt>
                  <dd className="inline-flex items-center gap-1 font-medium text-slate-700">
                    <FileText className="size-3 text-slate-400" />{p.resume_filename}
                  </dd>
                </div>
              )}
              {progress.step === "invited" && (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500">Request sent</dt>
                  <dd className="font-medium text-slate-700">{fmtDate(progress.changed_at)}</dd>
                </div>
              )}
              {progress.connected_at && (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500">Connected</dt>
                  <dd className="font-medium text-emerald-700">{fmtDate(progress.connected_at)}</dd>
                </div>
              )}
              {progress.step === "asked" && (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500">{isReferral ? "Referral asked" : "Message sent"}</dt>
                  <dd className="font-medium text-slate-700">
                    {fmtDate(progress.changed_at)}
                    {progress.followup_at ? ` · follow up ${fmtDate(progress.followup_at)}` : ""}
                  </dd>
                </div>
              )}
              {item.state === "queued" && item.heldBy && (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500">Queue note</dt>
                  <dd className="font-medium text-indigo-700">
                    Suggested first: {item.heldBy}{item.heldUntil ? ` · follow-up ${fmtDate(item.heldUntil)}` : ""}
                  </dd>
                </div>
              )}
            </dl>
          </section>

          {/* Target role(s) */}
          <section className="space-y-2">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <Briefcase className="size-3.5" />Target role{item.jobs.length > 1 ? "s" : ""} at {p.company}
            </h3>
            <div className="space-y-2">
              {item.jobs.map((job) => {
                const applied = isAppliedStage(job.stage);
                const stageLabel = STAGE[job.stage] ?? job.stage;
                return (
                  <div key={job.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm">
                    <div className="min-w-0 space-y-1">
                      <p className="font-medium text-slate-900">{job.title}</p>
                      <span
                        className={cx(
                          "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1",
                          applied ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-amber-50 text-amber-900 ring-amber-200"
                        )}
                      >
                        {applied ? <CheckCircle2 className="size-3" /> : <AlertCircle className="size-3" />}
                        {applied ? `${stageLabel}${job.applied_at ? ` · ${fmtDate(job.applied_at)}` : ""}` : `Not applied yet · ${stageLabel}`}
                      </span>
                    </div>
                    {job.url && (
                      <a href={job.url} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-50">
                        {applied ? "View job" : "Apply first"}<ExternalLink className="size-3" />
                      </a>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Connection note */}
          {note && (
            <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-3.5" data-testid="linkedin-drawer-note">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Connection note ({note.length}/200)
                </h3>
                {note.length <= 200 && (
                  <Button size="sm" onClick={() => void copy(note, "note", "Connection note copied")}>
                    {copied === "note" ? <><Check className="size-3.5 text-emerald-600" />Copied</> : <><Copy className="size-3.5" />Copy note</>}
                  </Button>
                )}
              </div>
              <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm leading-relaxed text-slate-800">{note}</p>
              {note.length > 200 && (
                <p className="text-xs text-amber-700">Shorten this note to 200 characters or fewer in the job’s Outreach tab before sending.</p>
              )}
            </section>
          )}

          {/* Full LinkedIn DM / referral message */}
          {message && (
            <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-3.5" data-testid="linkedin-drawer-message">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {isReferral ? "Referral message (after connecting)" : "LinkedIn message"}
                </h3>
                <Button size="sm" onClick={() => void copy(message, "message", "LinkedIn message copied")}>
                  {copied === "message" ? <><Check className="size-3.5 text-emerald-600" />Copied</> : <><Copy className="size-3.5" />Copy message</>}
                </Button>
              </div>
              <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm leading-relaxed text-slate-800">{message}</p>
            </section>
          )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}

export function EmailContactDrawer({
  item,
  threadRefreshToken = 0,
  onClose,
  onSetStatus,
  onSendEmail,
  onSendFollowup,
  onSendReply,
  onThreadChanged,
  onMarkOtherChannel,
}: {
  item: QueueItem;
  threadRefreshToken?: number;
  onClose: () => void;
  onSetStatus: (ids: string[], status: string, msg: string) => Promise<void>;
  onSendEmail?: () => void;
  onSendFollowup?: () => void;
  onSendReply?: (target: SendTarget) => void;
  onThreadChanged?: () => void;
  onMarkOtherChannel?: (channel: "linkedin" | "email") => Promise<void>;
}) {
  const alumniLabel = useAlumniLabel();
  const { owner } = useMe();
  const [busy, setBusy] = useState(false);
  const p = item.primary;
  const isReferral = item.kind === "referral";
  const options = EMAIL_STATUS_OPTIONS.filter((o) => !o.referralOnly || isReferral);
  const currentStatus = p.status || "to_contact";

  const defaultInnerTab: "profile" | "thread" =
    item.needs_reply || currentStatus === "sent" || currentStatus === "replied" ? "thread" : "profile";
  const [innerTab, setInnerTab] = useState<"profile" | "thread">(defaultInnerTab);
  const dirtyRef = useRef(false);
  const panelRef = useDialogKeys(onClose, dirtyRef);

  async function updateStatus(next: string) {
    setBusy(true);
    try {
      await onSetStatus(item.ids, next, emailStatusToast(next, p.name));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={`${p.name} email outreach details`}>
      <div className="absolute inset-0 bg-slate-900/30" onClick={onClose} data-testid="email-drawer-backdrop" />
      <aside
        ref={panelRef}
        tabIndex={-1}
        className="workspace-detail animate-slide-in outline-none absolute inset-y-0 right-0 flex w-full max-w-2xl flex-col bg-white shadow-2xl sm:inset-y-3 sm:right-3 sm:rounded-2xl sm:border sm:border-slate-200"
        data-testid="email-contact-drawer"
      >
        <div className="workspace-detail-header shrink-0 rounded-t-[inherit] border-b border-slate-200 px-4 pt-5 pb-4 sm:px-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <PriorityBadge priority={item.priority} />
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                  {KIND_LABEL[item.kind] ?? item.kind}
                </span>
                {p.is_alumni && (
                  <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                    {alumniLabel}
                  </span>
                )}
              </div>
              <h2 className="mt-1.5 break-words text-xl font-semibold tracking-tight">{p.name}</h2>
              <p className="mt-0.5 text-sm text-slate-600">{[p.title, p.company].filter(Boolean).join(" · ")}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              data-testid="email-drawer-close"
              className="shrink-0 cursor-pointer rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            >
              <X className="size-5" />
            </button>
          </div>
          <div className="mt-3.5 flex flex-wrap items-center gap-2">
            {onSendEmail && (
              <Button size="sm" variant="primary" onClick={onSendEmail}>
                <Mail className="size-3.5" />Send email
              </Button>
            )}
            {onSendFollowup && (
              <Button size="sm" variant="primary" onClick={onSendFollowup}>
                <Mail className="size-3.5" />Send follow-up
              </Button>
            )}
            <label className="inline-flex items-center gap-1.5">
              <span className="sr-only">Email outreach status</span>
              <select
                aria-label="Email outreach status"
                data-testid="email-drawer-status"
                disabled={busy}
                value={currentStatus}
                onChange={(e) => { if (e.target.value !== currentStatus) void updateStatus(e.target.value); }}
                className={cx(
                  "cursor-pointer rounded-lg px-2.5 py-1.5 text-sm font-semibold ring-1 outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60",
                  EMAIL_STATUS_TONE[currentStatus] ?? EMAIL_STATUS_TONE.to_contact
                )}
              >
                {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
            {busy && <Loader2 className="size-4 animate-spin text-indigo-600" aria-label="Updating status" />}
          </div>
          <div role="tablist" aria-label="Contact sections" className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-100 pt-2.5">
            <button
              type="button"
              role="tab"
              aria-selected={innerTab === "thread"}
              data-testid="drawer-tab-thread"
              onClick={() => setInnerTab("thread")}
              className={cx(
                "inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold",
                innerTab === "thread" ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200",
              )}
            >
              <MessageSquare className="size-3.5" />
              Conversation &amp; {owner ? "dot" : "AI"}
              {(item.message_count ?? 0) > 0 && <span className="tabular-nums opacity-80">{item.message_count}</span>}
              {item.needs_reply && <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">Reply</span>}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={innerTab === "profile"}
              data-testid="drawer-tab-profile"
              onClick={() => setInnerTab("profile")}
              className={cx(
                "inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold",
                innerTab === "profile" ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200",
              )}
            >
              <UserRound className="size-3.5" />Profile &amp; Jobs
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 scrollbar-thin sm:px-6 sm:py-5">
          {innerTab === "thread" ? (
            <OutreachThreadPanel
              key={item.key}
              item={item}
              defaultChannel="email"
              refreshToken={threadRefreshToken}
              onSendReply={onSendReply}
              onThreadChanged={() => onThreadChanged?.()}
              onMarkOtherChannel={onMarkOtherChannel}
              onMarkStatus={async (st) => {
                if (st === "referred" && !isReferral) return;
                await updateStatus(st);
              }}
              onDirtyChange={(d) => { dirtyRef.current = d; }}
            />
          ) : (
            <>
          <section className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-sm">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <UserRound className="size-3.5" />Profile info
            </h3>
            {p.hook && (
              <p className="flex items-start gap-2 text-slate-700">
                <Sparkles className="mt-0.5 size-3.5 shrink-0 text-indigo-600" />
                <span><span className="font-medium text-slate-900">Personalised on:</span> {p.hook}</span>
              </p>
            )}
            {(p.evidence || p.reason) && <p className="text-xs italic leading-relaxed text-slate-600">{p.evidence || p.reason}</p>}
            <dl className="grid gap-1.5 pt-1 text-xs">
              {p.email && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <dt className="text-slate-500">Email</dt>
                  <dd className="flex items-center gap-1.5 font-medium text-slate-700">
                    <span>{p.email}</span>
                    {p.email_status && <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] text-slate-600">{p.email_status}</span>}
                  </dd>
                </div>
              )}
              {p.linkedin_url && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <dt className="text-slate-500">LinkedIn</dt>
                  <dd>
                    <a href={p.linkedin_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-indigo-700 hover:underline">
                      Open profile<ExternalLink className="size-3" />
                    </a>
                  </dd>
                </div>
              )}
              {p.resume_filename && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <dt className="text-slate-500">Attachment</dt>
                  <dd className="inline-flex items-center gap-1 font-medium text-slate-700">
                    <FileText className="size-3 text-slate-400" />{p.resume_filename}
                  </dd>
                </div>
              )}
              {p.first_email_at && (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500">Emailed</dt>
                  <dd className="font-medium text-slate-700">
                    {fmtDate(p.first_email_at)}
                    {p.followup_at ? ` · follow up ${fmtDate(p.followup_at)}` : ""}
                  </dd>
                </div>
              )}
            </dl>
          </section>

          <section className="space-y-2">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <Briefcase className="size-3.5" />Target role{item.jobs.length > 1 ? "s" : ""} at {p.company}
            </h3>
            <div className="space-y-2">
              {item.jobs.map((job) => {
                const applied = isAppliedStage(job.stage);
                const stageLabel = STAGE[job.stage] ?? job.stage;
                return (
                  <div key={job.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm">
                    <div className="min-w-0 space-y-1">
                      <p className="font-medium text-slate-900">{job.title}</p>
                      <span
                        className={cx(
                          "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1",
                          applied ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-amber-50 text-amber-900 ring-amber-200"
                        )}
                      >
                        {applied ? <CheckCircle2 className="size-3" /> : <AlertCircle className="size-3" />}
                        {applied ? `${stageLabel}${job.applied_at ? ` · ${fmtDate(job.applied_at)}` : ""}` : `Not applied yet · ${stageLabel}`}
                      </span>
                    </div>
                    {job.url && (
                      <a href={job.url} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-50">
                        {applied ? "View job" : "Apply first"}<ExternalLink className="size-3" />
                      </a>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {p.message && (
            <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-3.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Email draft{p.subject ? ` · ${p.subject}` : ""}
              </h3>
              <div className="rounded-lg bg-slate-50 p-3">
                <EmailBodyPreview text={p.message} />
              </div>
            </section>
          )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
