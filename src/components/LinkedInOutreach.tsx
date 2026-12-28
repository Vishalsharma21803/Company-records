"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ArrowUpRight, CheckCircle2, ChevronRight, ExternalLink, MessageSquare, Search } from "lucide-react";
import type { LinkedInItem, LinkedInProgress, LinkedInStep } from "@/lib/outreach";
import { isAppliedStage } from "@/lib/stages";
import { useAlumniLabel } from "./Me";
import { Button, copyText, cx, fmtDate, inputCls, useToast } from "./ui-extra";
import { LinkedInContactDrawer } from "./OutreachContactDrawer";
import { PriorityBadge, PrioritySelect, type PriorityFilter } from "./OutreachPriority";
import type { SendTarget } from "./SendEmailDialog";

const STAGE: Record<string, string> = { ready: "Ready", tailoring: "Tailoring", applied: "Applied", screening: "Screening", interview: "Interview", offer: "Offer", blocked: "Couldn't apply", rejected: "Rejected", ghosted: "Ghosted" };

const QUEUES = {
  new: "To connect", invited: "Requests sent", connected: "Connected · ready to message",
  asked: "Waiting for reply", followup: "Follow-up due", queued: "Backup referrals", replied: "Replied", done: "Referred / closed",
} as const;
type Queue = keyof typeof QUEUES;
const CONTACT_TYPES = { all: "All contacts", hiring: "Hiring contacts", referral: "Referral contacts" } as const;
type ContactType = keyof typeof CONTACT_TYPES;

const HELP: Record<Queue, string> = {
  new: "Open a profile, send the connection request on LinkedIn, then mark it sent — or if already connected, copy the message, send it, and click Connected & message sent.",
  invited: "Check the LinkedIn profile. Once connected, copy your message, send it on LinkedIn, and click Connected & message sent.",
  connected: "Send your saved message on LinkedIn, then record it here.",
  asked: "Your LinkedIn message is recorded. Mark the outcome here when you hear back.",
  followup: "These contacts are due for a follow-up. Open their profile to continue the conversation.",
  queued: "These are backup referral contacts at companies where two referrals are already active or suggested. You can open their profiles or record outreach directly.",
  replied: "Active conversations. Open a person to log replies, discuss with dot, and draft your next response.",
  done: "Review completed referrals and closed conversations.",
};

function queue(item: LinkedInItem): Queue {
  if (item.state === "followup" || item.state === "replied" || item.state === "done") return item.state;
  const step = item.progress.step;
  if (step === "invited" || step === "connected" || step === "asked") return step;
  if (step === "replied") return "replied";
  if (step === "referred" || step === "no_reply") return "done";
  return item.state === "queued" ? "queued" : "new";
}

export function LinkedInOutreach({
  items, reload, onStatusSaved, onSendReply, onMarkEmailReplied, threadRefreshToken = 0, initialContactId,
}: {
  items: LinkedInItem[];
  reload: () => Promise<void>;
  onStatusSaved: (item: LinkedInItem, progress: LinkedInProgress) => void;
  onSendReply?: (target: SendTarget) => void;
  onMarkEmailReplied?: (ids: string[], name: string) => Promise<void>;
  threadRefreshToken?: number;
  initialContactId?: string | null;
}) {
  const alumniLabel = useAlumniLabel();
  const toast = useToast();
  const [tab, setTab] = useState<Queue>("new");
  const [contactType, setContactType] = useState<ContactType>("all");
  const [prio, setPrio] = useState<PriorityFilter>("all");
  const [search, setSearch] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const saving = useRef(false);
  const [saveError, setSaveError] = useState<{ key: string; message: string } | null>(null);
  const deepLinkedRef = useRef(false);

  useEffect(() => {
    if (!initialContactId || deepLinkedRef.current) return;
    const match = items.find((it) => it.ids.includes(initialContactId));
    if (match) {
      deepLinkedRef.current = true;
      setTab(queue(match));
      setSelectedKey(match.key);
    }
  }, [initialContactId, items]);
  const groups = useMemo(() => {
    const grouped: Partial<Record<Queue, LinkedInItem[]>> = {};
    for (const item of items) {
      const okType = contactType === "all" || (item.kind === "referral" ? contactType === "referral" : contactType === "hiring");
      const okPrio = prio === "all" || item.priority === prio;
      if (!okType || !okPrio) continue;
      const qKey = queue(item);
      (grouped[qKey] ??= []).push(item);
    }
    return grouped;
  }, [items, contactType, prio]);
  const term = search.trim().toLowerCase();
  const visible = (groups[tab] ?? []).filter(({ primary, jobs }) =>
    [primary.name, primary.company, ...jobs.map((job) => job.title)].some((text) => text.toLowerCase().includes(term)));
  const selectedItem = selectedKey ? items.find((it) => it.key === selectedKey) ?? null : null;

  async function mark(item: LinkedInItem, step: LinkedInStep, label: string) {
    if (saving.current) return;
    saving.current = true;
    setBusy(item.key);
    setSaveError(null);
    const endpoint = "/api/outreach/linkedin";
    const id = item.primary.id;
    let progress: LinkedInProgress | null = null;
    let error: string | undefined;
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, step }),
        signal: AbortSignal.timeout(12_000),
      });
      const body = await response.json().catch(() => null);
      if (response.ok && body?.progress?.step === step) progress = body.progress;
      else if (response.status >= 400 && response.status < 500) {
        error = body?.error || "Couldn’t update LinkedIn status. Try again.";
      }
    } catch {
      // A missing response can still mean the server saved the change.
    }

    if (!progress && !error) {
      try {
        const response = await fetch(`${endpoint}?id=${encodeURIComponent(id)}`, {
          cache: "no-store", signal: AbortSignal.timeout(5_000),
        });
        if (response.ok) {
          const body = await response.json();
          if (body?.progress?.step === step) progress = body.progress;
        }
      } catch {
        // Leave the last confirmed status visible.
      }
    }
    saving.current = false;
    setBusy(null);
    if (progress) {
      onStatusSaved(item, progress);
      toast(label);
      void reload();
    } else {
      setSaveError({ key: item.key, message: error ?? "Couldn’t confirm that LinkedIn status was saved. Try again." });
    }
  }

  async function copy(text: string, message: string) {
    const ok = await copyText(text);
    toast(ok ? message : "Couldn’t copy the text", ok);
  }

  return (
    <section aria-label="LinkedIn outreach" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-600">Click any person to open their profile &amp; status panel, or use quick actions on the card.</p>
        <a className="text-sm font-medium text-indigo-700 hover:underline" href="https://www.linkedin.com/mynetwork/invitation-manager/sent/" target="_blank" rel="noreferrer">LinkedIn sent invitations</a>
      </div>
      <div role="group" aria-label="LinkedIn contact type" className="flex flex-wrap gap-1">
        {(Object.keys(CONTACT_TYPES) as ContactType[]).map((type) => (
          <Button key={type} size="sm" aria-pressed={contactType === type} variant={contactType === type ? "primary" : "secondary"}
            onClick={() => { setContactType(type); setTab("new"); setSelectedKey(null); }}>
            {CONTACT_TYPES[type]}
          </Button>
        ))}
        <PrioritySelect value={prio} onChange={(v) => { setPrio(v); setSelectedKey(null); }} />
      </div>
      <div role="tablist" aria-label="LinkedIn queue" className="flex flex-wrap gap-1">
        {(Object.keys(QUEUES) as Queue[]).filter((key) => key !== "connected" || tab === "connected" || (groups.connected?.length ?? 0) > 0).map((key) => (
          <button key={key} role="tab" aria-selected={tab === key}
            onClick={() => { setTab(key); setSelectedKey(null); }}
            className={cx("rounded-lg px-3 py-1.5 text-sm font-medium", tab === key ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100")}>
            {QUEUES[key]} <span className="tabular-nums opacity-80">{groups[key]?.length ?? 0}</span>
          </button>
        ))}
      </div>
      <p className="text-xs text-slate-600">{HELP[tab]}</p>
      {busy && !selectedItem && <p role="status" className="text-sm text-slate-600">Saving LinkedIn status…</p>}
      {saveError && selectedItem?.key !== saveError.key && <p role="alert" className="text-sm text-rose-700">{saveError.message}</p>}
      <label className="relative block sm:max-w-md"><Search className="absolute left-2.5 top-2.5 size-4 text-slate-400" />
        <input aria-label="Search LinkedIn contacts" placeholder="Search person, company or job" className={cx(inputCls, "pl-8")} value={search} onChange={(e) => setSearch(e.target.value)} />
      </label>
      <ul className="space-y-2">
        {!visible.length && <li className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">No LinkedIn contacts in this view.</li>}
        {visible.map((item) => {
          const { primary: p, progress } = item;
          const disabled = busy !== null;
          const note = p.connect_note?.trim();
          const message = p.linkedin_message || (!p.email ? p.message : null);
          const isReferral = item.kind === "referral";
          const isSelected = selectedKey === item.key;
          const canLogInvite = tab === "new" || tab === "queued";
          const markAsked = () => mark(item, "asked", isReferral ? "Referral ask recorded" : "LinkedIn message recorded");
          const nextStep = progress.step === "referred" ? "Referred" : progress.step === "replied" ? "Replied" : progress.step === "no_reply" ? "No reply" : null;
          return (
            <li key={item.key} data-testid="linkedin-contact" data-step={progress.step}
              onClick={() => { if (!window.getSelection()?.toString()) setSelectedKey(item.key); }}
              className={cx(
                "cursor-pointer rounded-xl border bg-white p-3 transition hover:border-slate-300 hover:shadow-sm sm:p-4",
                isSelected ? "border-indigo-400 ring-1 ring-indigo-300" : "border-slate-200"
              )}>
              <div className="flex flex-wrap justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">
                    <button type="button" onClick={(e) => { e.stopPropagation(); setSelectedKey(item.key); }} className="cursor-pointer text-left hover:underline">
                      {p.name}
                    </button>
                    <PriorityBadge priority={item.priority} />
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{isReferral ? "Referral contact" : "Hiring contact"}</span>
                    {p.is_alumni && <span className="text-xs font-medium text-amber-700">{alumniLabel}</span>}
                    {item.needs_reply && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900" data-testid="needs-reply-badge">Needs reply</span>}
                    {(item.message_count ?? 0) > 0 && (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                        <MessageSquare className="size-3" />{item.message_count}
                      </span>
                    )}
                  </p>
                  <p className="text-sm text-slate-600">{[p.title, p.company].filter(Boolean).join(" · ")}</p>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600" data-testid="item-jobs">
                    {item.jobs.map((job) => {
                      const applied = isAppliedStage(job.stage);
                      const stageLabel = STAGE[job.stage] ?? job.stage;
                      return (
                        <span key={job.id} className="inline-flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-slate-700">{job.title}</span>
                          <span data-testid="job-apply-status" data-applied={applied ? "true" : "false"}
                            className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ring-1",
                              applied ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-amber-50 text-amber-900 ring-amber-200")}>
                            {applied ? <CheckCircle2 className="size-3" /> : <AlertCircle className="size-3" />}
                            {applied ? `${stageLabel}${job.applied_at ? ` · ${fmtDate(job.applied_at)}` : ""}` : `Not applied yet · ${stageLabel}`}
                          </span>
                          {job.url && (
                            <a href={job.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-0.5 text-indigo-700 hover:underline">
                              {applied ? "Job" : "Apply first"}<ExternalLink className="size-3" />
                            </a>
                          )}
                        </span>
                      );
                    })}
                  </div>
                  {tab === "queued" && <p className="text-xs text-indigo-700">Suggested first contact: {item.heldBy}{item.heldUntil ? ` · follow-up due ${fmtDate(item.heldUntil)}` : ""}</p>}
                  {progress.step === "invited" && <p className="text-xs text-slate-500">Invitation sent {fmtDate(progress.changed_at)}</p>}
                  {progress.connected_at && <p className="text-xs text-emerald-700">Connected {fmtDate(progress.connected_at)}</p>}
                  {progress.step === "asked" && <p className="text-xs text-slate-500">{isReferral ? "Referral asked" : "Message sent"} {fmtDate(progress.changed_at)}{progress.followup_at ? ` · follow up ${fmtDate(progress.followup_at)}` : ""}</p>}
                  {nextStep && <p className="text-xs font-semibold text-slate-700">{nextStep}</p>}
                </div>
                <div className="flex flex-wrap items-start gap-1.5" onClick={(e) => e.stopPropagation()}>
                  <a className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white"
                    href={p.linkedin_url!} target="_blank" rel="noreferrer">
                    <ArrowUpRight className="size-3.5" />Open LinkedIn profile
                  </a>
                  {canLogInvite && <>
                    {note && note.length <= 200 && <Button size="sm" onClick={() => copy(note, "Connection note copied")}>Copy connection note</Button>}
                    <Button size="sm" disabled={disabled} onClick={() => mark(item, "invited", "Connection request recorded")}>Mark request sent</Button>
                    {message && <Button size="sm" onClick={() => copy(message, "LinkedIn message copied")}>{isReferral ? "Copy referral message" : "Copy DM"}</Button>}
                    <Button size="sm" variant="ghost" disabled={disabled} onClick={() => mark(item, "asked", "Connection & message recorded")}>Connected & message sent</Button>
                  </>}
                  {tab === "invited" && <>
                    {message && <Button size="sm" onClick={() => copy(message, "LinkedIn message copied")}>{isReferral ? "Copy referral message" : "Copy DM"}</Button>}
                    <Button size="sm" variant="primary" disabled={disabled} onClick={() => mark(item, "asked", "Connection & message recorded")}>Connected & message sent</Button>
                    <Button size="sm" variant="ghost" disabled={disabled} onClick={() => mark(item, "no_reply", "Closed with no response")}>Close request</Button>
                  </>}
                  {tab === "connected" && <>
                    {message && <Button size="sm" onClick={() => copy(message, "LinkedIn message copied")}>{isReferral ? "Copy referral message" : "Copy DM"}</Button>}
                    <Button size="sm" disabled={disabled} onClick={markAsked}>{isReferral ? "Mark referral asked" : "Mark DM sent"}</Button>
                  </>}
                  {(tab === "asked" || tab === "followup") && <>
                    <Button size="sm" disabled={disabled} onClick={() => mark(item, "replied", "Reply recorded")}>Mark replied</Button>
                    {isReferral && <Button size="sm" disabled={disabled} onClick={() => mark(item, "referred", "Referral recorded")}>Mark referred</Button>}
                    <Button size="sm" variant="ghost" disabled={disabled} onClick={() => mark(item, "no_reply", "Closed with no reply")}>No reply</Button>
                  </>}
                  {tab === "replied" && <>
                    {isReferral && <Button size="sm" disabled={disabled} onClick={() => mark(item, "referred", "Referral recorded")}>Mark referred</Button>}
                    <Button size="sm" variant="ghost" disabled={disabled} onClick={() => mark(item, "no_reply", "Closed with no reply")}>No reply</Button>
                    <Button size="sm" variant="ghost" disabled={disabled} onClick={() => mark(item, progress.connected_at ? "connected" : "new", "Contact reopened")}>Reopen</Button>
                  </>}
                  {tab === "done" && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => mark(item, progress.connected_at ? "connected" : "new", "Contact reopened")}>Reopen</Button>}
                  <button type="button" aria-label="Open profile details" title="Open profile & status panel" onClick={() => setSelectedKey(item.key)}
                    className="cursor-pointer rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><ChevronRight className="size-4" /></button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {selectedItem && (
        <LinkedInContactDrawer
          key={selectedItem.key}
          item={selectedItem}
          busy={busy === selectedItem.key}
          saveError={saveError?.key === selectedItem.key ? saveError.message : undefined}
          threadRefreshToken={threadRefreshToken}
          onClose={() => setSelectedKey(null)}
          onMark={mark}
          onThreadChanged={() => void reload()}
          onSendReply={onSendReply}
          onMarkOtherChannel={onMarkEmailReplied ? async (ch) => {
            if (ch === "email") await onMarkEmailReplied(selectedItem.ids, selectedItem.primary.name);
          } : undefined}
        />
      )}
    </section>
  );
}
