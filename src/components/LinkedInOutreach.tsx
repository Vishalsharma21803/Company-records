"use client";

import { useState } from "react";
import { ArrowUpRight, ChevronDown, Search } from "lucide-react";
import type { LinkedInItem, LinkedInStep } from "@/lib/outreach";
import { Button, copyText, cx, fmtDate, inputCls, useToast } from "./ui-extra";

const QUEUES = {
  new: "To connect", invited: "Invitation pending", connected: "Ready to message",
  asked: "Waiting for reply", followup: "Follow-up due", queued: "Next in line", done: "Replied / closed",
} as const;
type Queue = keyof typeof QUEUES;

function queue(item: LinkedInItem): Queue {
  if (item.state === "queued" || item.state === "followup" || item.state === "done") return item.state;
  const step = item.progress.step;
  return step === "invited" || step === "connected" || step === "asked" ? step : "new";
}

export function LinkedInOutreach({ items, reload }: { items: LinkedInItem[]; reload: () => Promise<void> }) {
  const toast = useToast();
  const [tab, setTab] = useState<Queue>("new");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const groups = Object.groupBy(items, queue);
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
      <div role="tablist" aria-label="LinkedIn queue" className="flex flex-wrap gap-1">
        {(Object.keys(QUEUES) as Queue[]).map((key) => (
          <button key={key} role="tab" aria-selected={tab === key}
            onClick={() => { setTab(key); setExpanded(null); }}
            className={cx("rounded-lg px-3 py-1.5 text-sm font-medium", tab === key ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100")}>
            {QUEUES[key]} <span className="tabular-nums opacity-80">{groups[key]?.length ?? 0}</span>
          </button>
        ))}
      </div>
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
          const markAsked = () => mark(item, "asked", isReferral ? "Referral ask recorded" : "LinkedIn message recorded");
          const nextStep = progress.step === "referred" ? "Referred" : progress.step === "replied" ? "Replied" : progress.step === "no_reply" ? "No reply" : null;
          return (
            <li key={item.key} data-testid="linkedin-contact" data-step={progress.step}
              className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
              <div className="flex flex-wrap justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">{p.name}
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{isReferral ? "Referral contact" : "Hiring contact"}</span>
                    {p.is_alumni && <span className="text-xs font-medium text-amber-700">LPU alumni</span>}
                  </p>
                  <p className="text-sm text-slate-600">{[p.title, p.company].filter(Boolean).join(" · ")}</p>
                  <p className="text-xs text-slate-500">{[...new Set(item.jobs.map((job) => job.title))].join(" · ")}</p>
                  {tab === "queued" && <p className="text-xs text-indigo-700">After {item.heldBy}{item.heldUntil ? ` · follow-up due ${fmtDate(item.heldUntil)}` : ""}</p>}
                  {progress.step === "invited" && <p className="text-xs text-slate-500">Invitation sent {fmtDate(progress.changed_at)}</p>}
                  {progress.connected_at && <p className="text-xs text-emerald-700">Connected {fmtDate(progress.connected_at)}</p>}
                  {progress.step === "asked" && <p className="text-xs text-slate-500">{isReferral ? "Referral asked" : "Message sent"} {fmtDate(progress.changed_at)}{progress.followup_at ? ` · follow up ${fmtDate(progress.followup_at)}` : ""}</p>}
                  {nextStep && <p className="text-xs font-semibold text-slate-700">{nextStep}</p>}
                </div>
                <div className="flex flex-wrap items-start gap-1.5">
                  {tab === "new" && <>
                    <a className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white"
                      href={p.linkedin_url!} target="_blank" rel="noreferrer"
                      onClick={() => { if (note && note.length <= 200) void copy(note, "Connection note copied"); }}>
                      <ArrowUpRight className="size-3.5" />{note && note.length <= 200 ? "Copy note & open LinkedIn" : "Open LinkedIn"}
                    </a>
                    <Button size="sm" disabled={disabled} onClick={() => mark(item, "invited", "Invitation marked sent")}>Mark invitation sent</Button>
                    <Button size="sm" variant="ghost" disabled={disabled} onClick={() => mark(item, "connected", "Connection recorded")}>Already connected</Button>
                  </>}
                  {tab === "invited" && <>
                    <a href={p.linkedin_url!} target="_blank" rel="noreferrer" className="rounded-lg px-2 py-1.5 text-xs font-semibold text-indigo-700 hover:underline">Check profile</a>
                    <Button size="sm" variant="primary" disabled={disabled} onClick={() => mark(item, "connected", "Connection accepted")}>Mark accepted</Button>
                    <Button size="sm" variant="ghost" disabled={disabled} onClick={() => mark(item, "no_reply", "Closed with no response")}>Close invitation</Button>
                  </>}
                  {tab === "connected" && <>
                    {message && <a className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white"
                      href={p.linkedin_url!} target="_blank" rel="noreferrer" onClick={() => void copy(message, "LinkedIn message copied")}>
                      <ArrowUpRight className="size-3.5" />Copy message & open LinkedIn
                    </a>}
                    <Button size="sm" disabled={disabled} onClick={markAsked}>{isReferral ? "Mark referral asked" : "Mark DM sent"}</Button>
                  </>}
                  {(tab === "asked" || tab === "followup") && <>
                    <Button size="sm" disabled={disabled} onClick={() => mark(item, "replied", "Reply recorded")}>Mark replied</Button>
                    {isReferral && <Button size="sm" disabled={disabled} onClick={() => mark(item, "referred", "Referral recorded")}>Mark referred</Button>}
                    <Button size="sm" variant="ghost" disabled={disabled} onClick={() => mark(item, "no_reply", "Closed with no reply")}>No reply</Button>
                  </>}
                  {tab === "done" && nextStep === "Replied" && isReferral && <Button size="sm" disabled={disabled} onClick={() => mark(item, "referred", "Referral recorded")}>Mark referred</Button>}
                  {tab === "done" && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => mark(item, progress.connected_at ? "connected" : "new", "Contact reopened")}>Reopen</Button>}
                  <button type="button" aria-expanded={detailsOpen} aria-label="Show LinkedIn drafts" onClick={() => setExpanded(detailsOpen ? null : item.key)}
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
                  <a href={p.linkedin_url!} target="_blank" rel="noreferrer">LinkedIn profile</a>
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
