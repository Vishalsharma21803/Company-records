"use client";

import { useState } from "react";
import { AlertCircle, ArrowUpRight, CheckCircle2, ChevronDown, ExternalLink, Search } from "lucide-react";
import type { LinkedInItem, LinkedInStep } from "@/lib/outreach";
import { isAppliedStage } from "@/lib/stages";
import { useAlumniLabel } from "./Me";
import { Button, copyText, cx, fmtDate, inputCls, useToast } from "./ui-extra";
import { PriorityBadge, PrioritySelect, type PriorityFilter } from "./OutreachPriority";

const STAGE: Record<string, string> = { ready: "Ready", tailoring: "Tailoring", applied: "Applied", screening: "Screening", interview: "Interview", offer: "Offer", blocked: "Couldn't apply", rejected: "Rejected", ghosted: "Ghosted" };

const QUEUES = {
  new: "To connect", invited: "Requests sent", connected: "Connected · ready to message",
  asked: "Waiting for reply", followup: "Follow-up due", queued: "Backup referrals", done: "Replied / closed",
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
  done: "Review replies, successful referrals, and closed conversations.",
};

function queue(item: LinkedInItem): Queue {
  if (item.state === "followup" || item.state === "done") return item.state;
  const step = item.progress.step;
  if (step === "invited" || step === "connected" || step === "asked") return step;
  return item.state === "queued" ? "queued" : "new";
}

export function LinkedInOutreach({ items, reload }: { items: LinkedInItem[]; reload: () => Promise<void> }) {
  const alumniLabel = useAlumniLabel();
  const toast = useToast();
  const [tab, setTab] = useState<Queue>("new");
  const [contactType, setContactType] = useState<ContactType>("all");
  const [prio, setPrio] = useState<PriorityFilter>("all");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const matchesType = (item: LinkedInItem) => (contactType === "all" || (item.kind === "referral" ? contactType === "referral" : contactType === "hiring"))
    && (prio === "all" || item.priority === prio);
  const groups = Object.groupBy(items.filter(matchesType), queue);
  const term = search.trim().toLowerCase();
  const visible = (groups[tab] ?? []).filter(({ primary, jobs }) =>
    [primary.name, primary.company, ...jobs.map((job) => job.title)].some((text) => text.toLowerCase().includes(term)));

  async function mark(item: LinkedInItem, step: LinkedInStep, label: string) {
    setBusy(item.key);
    try {
      const result = await fetch("/api/outreach/linkedin", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: item.primary.id, step }),
      });
      if (!result.ok) throw new Error("Couldn’t update LinkedIn status");
      await reload();
      setExpanded((cur) => (cur === item.key ? null : cur));
      toast(label);
    } catch { toast("Couldn’t update LinkedIn status", false); }
    finally { setBusy(null); }
  }

  async function copy(text: string, message: string) {
    const ok = await copyText(text);
    toast(ok ? message : "Couldn’t copy the text", ok);
  }

  return (
    <section aria-label="LinkedIn outreach" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-600">Send invitations and messages on LinkedIn, then record what happened here.</p>
        <a className="text-sm font-medium text-indigo-700 hover:underline" href="https://www.linkedin.com/mynetwork/invitation-manager/sent/" target="_blank" rel="noreferrer">LinkedIn sent invitations</a>
      </div>
      <div role="group" aria-label="LinkedIn contact type" className="flex flex-wrap gap-1">
        {(Object.keys(CONTACT_TYPES) as ContactType[]).map((type) => (
          <Button key={type} size="sm" aria-pressed={contactType === type} variant={contactType === type ? "primary" : "secondary"}
            onClick={() => { setContactType(type); setTab("new"); setExpanded(null); }}>
            {CONTACT_TYPES[type]}
          </Button>
        ))}
        <PrioritySelect value={prio} onChange={(v) => { setPrio(v); setExpanded(null); }} />
      </div>
      <div role="tablist" aria-label="LinkedIn queue" className="flex flex-wrap gap-1">
        {(Object.keys(QUEUES) as Queue[]).filter((key) => key !== "connected" || tab === "connected" || (groups.connected?.length ?? 0) > 0).map((key) => (
          <button key={key} role="tab" aria-selected={tab === key}
            onClick={() => { setTab(key); setExpanded(null); }}
            className={cx("rounded-lg px-3 py-1.5 text-sm font-medium", tab === key ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100")}>
            {QUEUES[key]} <span className="tabular-nums opacity-80">{groups[key]?.length ?? 0}</span>
          </button>
        ))}
      </div>
      <p className="text-xs text-slate-600">{HELP[tab]}</p>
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
          const detailsOpen = expanded === item.key;
          const canLogInvite = tab === "new" || tab === "queued";
          const markAsked = () => mark(item, "asked", isReferral ? "Referral ask recorded" : "LinkedIn message recorded");
          const nextStep = progress.step === "referred" ? "Referred" : progress.step === "replied" ? "Replied" : progress.step === "no_reply" ? "No reply" : null;
          return (
            <li key={item.key} data-testid="linkedin-contact" data-step={progress.step}
              className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
              <div className="flex flex-wrap justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">{p.name}
                    <PriorityBadge priority={item.priority} />
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{isReferral ? "Referral contact" : "Hiring contact"}</span>
                    {p.is_alumni && <span className="text-xs font-medium text-amber-700">{alumniLabel}</span>}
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
                            <a href={job.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-indigo-700 hover:underline">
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
                <div className="flex flex-wrap items-start gap-1.5">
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
                  {tab === "done" && nextStep === "Replied" && isReferral && <Button size="sm" disabled={disabled} onClick={() => mark(item, "referred", "Referral recorded")}>Mark referred</Button>}
                  {tab === "done" && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => mark(item, progress.connected_at ? "connected" : "new", "Contact reopened")}>Reopen</Button>}
                  <button type="button" aria-expanded={detailsOpen} aria-label="Show drafts and details" onClick={() => setExpanded(detailsOpen ? null : item.key)}
                    className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><ChevronDown className={cx("size-4", detailsOpen && "rotate-180")} /></button>
                </div>
              </div>
              {detailsOpen && <div className="mt-3 space-y-3 border-t border-slate-200 pt-3 text-sm">
                {p.evidence && <p className="text-xs text-slate-600">{p.evidence}</p>}
                {note && <div className="space-y-1 rounded-lg bg-slate-50 p-3">
                  <p className="text-xs font-semibold text-slate-600">Connection note ({note.length}/200)</p>
                  <p className="whitespace-pre-wrap">{note}</p>
                  {note.length <= 200 ? <Button size="sm" onClick={() => copy(note, "Connection note copied")}>Copy note</Button> :
                    <p className="text-xs text-slate-600">Shorten this note in the job’s Outreach tab before sending it.</p>}
                </div>}
                {message && <div className="space-y-1 rounded-lg bg-slate-50 p-3">
                  <p className="text-xs font-semibold text-slate-600">{isReferral ? "Referral message" : "LinkedIn message"}</p>
                  <p className="whitespace-pre-wrap">{message}</p>
                  {tab !== "queued" && <Button size="sm" onClick={() => copy(message, "LinkedIn message copied")}>Copy message</Button>}
                  {tab === "new" && <Button size="sm" variant="ghost" disabled={disabled} onClick={markAsked}>Record message sent via Open Profile</Button>}
                </div>}
                <div className="flex gap-4 text-xs font-semibold text-indigo-700">
                  {p.job_url && <a href={p.job_url} target="_blank" rel="noreferrer">Job listing</a>}
                </div>
              </div>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
