"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertCircle, Check, CheckCircle2, ChevronDown, ExternalLink, Mail, MessageSquare, Search, Send, UserRound, UsersRound } from "lucide-react";
import type { LinkedInItem, LinkedInProgress, QueueItem, QueueState } from "@/lib/outreach";
import { isAppliedStage } from "@/lib/stages";
import { useAlumniLabel } from "./Me";
import { Shell } from "./Shell";
import { AddJobModal } from "./AddJobModal";
import { EmailBodyPreview } from "./EmailBodyPreview";
import { SendAllEmailsDialog } from "./SendAllEmailsDialog";
import { SendEmailDialog, type SendTarget } from "./SendEmailDialog";
import { LinkedInOutreach } from "./LinkedInOutreach";
import { LiveSendingSwitch } from "./LiveSendingSwitch";
import { EmailContactDrawer } from "./OutreachContactDrawer";
import { PriorityBadge, PrioritySelect, type PriorityFilter } from "./OutreachPriority";
import { Button, cx, fmtDate, inputCls, useToast } from "./ui-extra";

type Queue = { items: QueueItem[]; linkedin: LinkedInItem[]; mode: "live" | "capture"; live_switch: boolean; live_blocker: string | null; cap: number; sent_today: number; today: string; counts: Record<QueueState, number> };
const TABS: [QueueState | "send", string][] = [["send", "To send"], ["followup", "Follow-up due"], ["waiting", "Waiting for reply"], ["replied", "Replied"], ["done", "Referred / closed"]];
const KIND: Record<string, string> = { recruiter: "Recruiter", hiring_manager: "Hiring manager", post_author: "Post author", referral: "Referral" };
const STAGE: Record<string, string> = { ready: "Ready", tailoring: "Tailoring", applied: "Applied", screening: "Screening", interview: "Interview", rejected: "Rejected", ghosted: "Ghosted" };
const STAGE_FILTER_KEYS = ["ready", "tailoring", "applied", "screening", "interview"] as const;
const OUTCOME: Record<string, string> = { replied: "Replied", referred: "Referred", no_reply: "No reply" };

function followupBody(it: QueueItem, resumeLink: string, sender: string) {
  const p = it.primary; const first = p.name.trim().split(/\s+/)[0];
  return `Hi ${first},\n\nI wanted to follow up on my application for the ${p.job_title} role at ${p.company}${p.job_url ? ` (${p.job_url})` : ""}. ` +
    `I'm still very interested and would be glad to share more about my work.\n\n${resumeLink ? `My resume: ${resumeLink}\n\n` : ""}Thank you for your time.\n\nBest regards,\n${sender}`;
}

export function OutreachPage({ initial, slackThread, resumeLink, sender }: { initial: Queue; slackThread?: string; resumeLink: string; sender: string }) {
  const alumniLabel = useAlumniLabel();
  const toast = useToast();
  const searchParams = useSearchParams();
  const deepContactId = searchParams.get("contact");
  const [q, setQ] = useState(initial);
  const [tab, setTab] = useState<QueueState | "send">("send");
  const [stage, setStage] = useState("all");
  const [prio, setPrio] = useState<PriorityFilter>("all");
  const [channel, setChannel] = useState<"email" | "linkedin">("email");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [drawerKey, setDrawerKey] = useState<string | null>(null);
  const [sending, setSending] = useState<SendTarget | null>(null);
  const [sendingAll, setSendingAll] = useState(false);
  const [adding, setAdding] = useState(false);
  const [threadRefreshToken, setThreadRefreshToken] = useState(0);
  const refreshRef = useRef<AbortController | null>(null);
  const deepLinkedRef = useRef(false);

  useEffect(() => {
    if (!deepContactId || deepLinkedRef.current) return;
    const emailMatch = q.items.find((it) => it.ids.includes(deepContactId));
    if (emailMatch) {
      deepLinkedRef.current = true;
      setChannel("email");
      setTab(emailMatch.state === "to_send" ? "send" : emailMatch.state);
      setDrawerKey(emailMatch.key);
      return;
    }
    const liMatch = q.linkedin.find((it) => it.ids.includes(deepContactId));
    if (liMatch) {
      deepLinkedRef.current = true;
      setChannel("linkedin");
    }
  }, [deepContactId, q.items, q.linkedin]);

  async function reload() {
    refreshRef.current?.abort();
    const refresh = new AbortController();
    refreshRef.current = refresh;
    try {
      const signal = AbortSignal.any([refresh.signal, AbortSignal.timeout(12_000)]);
      const response = await fetch("/api/outreach", { cache: "no-store", signal });
      if (!response.ok) return;
      const snapshot: Queue = await response.json();
      if (!signal.aborted) setQ(snapshot);
    } catch {
      // The last confirmed status stays visible if a refresh fails or is superseded.
    }
  }
  function applyLinkedInStatus(contact: LinkedInItem, progress: LinkedInProgress) {
    const { step } = progress;
    const isReplied = step === "replied";
    const closed = step === "referred" || step === "no_reply";
    setQ((current) => ({
      ...current,
      linkedin: current.linkedin.map((item) => {
        if (item.primary.linkedin_url !== contact.primary.linkedin_url) return item;
        const state: QueueState = isReplied ? "replied" : closed ? "done" : step === "asked" ? "waiting" : "to_send";
        return { ...item, state, progress, outcome: (isReplied || closed) ? step : undefined, heldBy: undefined, heldUntil: undefined };
      }),
    }));
  }
  async function setStatus(ids: string[], status: string, msg: string) {
    const r = await fetch("/api/outreach/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids, status }) }).catch(() => null);
    if (!r?.ok) { toast("Couldn't update", false); return; }
    toast(msg); await reload();
  }
  async function markLinkedInRepliedById(referralId: string) {
    const r = await fetch("/api/outreach/linkedin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: referralId, step: "replied" }),
    }).catch(() => null);
    if (!r?.ok) { toast("Couldn't update LinkedIn status", false); return; }
    toast("LinkedIn marked replied");
    await reload();
  }
  const shown = useMemo(() => q.items.filter((i) => {
    const inTab = tab === "send" ? i.state === "to_send" : i.state === tab;
    const st = stage === "all" ? true
      : stage === "applied_any" ? i.jobs.some((j) => isAppliedStage(j.stage))
      : stage === "not_applied" ? i.jobs.every((j) => !isAppliedStage(j.stage))
      : i.jobs.some((j) => j.stage === stage);
    const s = search.trim().toLowerCase();
    const se = !s || `${i.primary.name} ${i.primary.company} ${i.primary.job_title}`.toLowerCase().includes(s);
    return inTab && st && se && (prio === "all" || i.priority === prio);
  }), [q, tab, stage, search, prio]);
  const count = (t: QueueState | "send") => (t === "send" ? q.counts.to_send : q.counts[t]);

  const bulkBatch = useMemo(() => {
    const empty = { targets: [] as SendTarget[], skippedSameJob: 0, skippedMissingResume: 0, skippedEmptyMessage: 0 };
    if (channel !== "email" || (tab !== "send" && tab !== "followup")) return empty;
    const isConfirmed = (status: string | null) => ["verified", "published"].includes(String(status));
    let skippedSameJob = 0;
    let skippedMissingResume = 0;
    let skippedEmptyMessage = 0;
    const targets: SendTarget[] = [];

    if (tab === "send") {
      const candidates = shown
        .filter((i) => !!i.primary.email && i.state === "to_send" && !i.primary.job_emailed_by)
        .map((item, idx) => ({ item, idx }))
        .sort((a, b) => Number(isConfirmed(b.item.primary.email_status)) - Number(isConfirmed(a.item.primary.email_status)) || a.idx - b.idx)
        .map((x) => x.item);
      const seenJobKind = new Set<string>();
      for (const i of candidates) {
        const p = i.primary;
        if (!(p.message || "").trim()) { skippedEmptyMessage++; continue; }
        if (!p.resume_filename) { skippedMissingResume++; continue; }
        const jk = `${p.job_id}|${i.kind === "referral" ? "ref" : "hire"}`;
        if (seenJobKind.has(jk)) { skippedSameJob++; continue; }
        seenJobKind.add(jk);
        targets.push({
          referral_id: p.id, kind: "first", name: p.name, email: p.email!, email_status: p.email_status,
          subject: p.subject || `Application for ${p.job_title} – ${sender}`, body: p.message || "",
          attachment: p.resume_filename, company: p.company, job_title: p.job_title,
          job_stage: p.stage, applied_at: p.applied_at, job_url: p.job_url,
        });
      }
    } else {
      for (const i of shown) {
        const p = i.primary;
        if (!p.email || i.state !== "followup" || !p.first_email_at) continue;
        if (!p.resume_filename) { skippedMissingResume++; continue; }
        targets.push({
          referral_id: p.id, kind: "followup", name: p.name, email: p.email, email_status: p.email_status,
          subject: `Re: ${p.subject || `Application for ${p.job_title}`}`, body: followupBody(i, resumeLink, sender),
          attachment: p.resume_filename, company: p.company, job_title: p.job_title,
          job_stage: p.stage, applied_at: p.applied_at, job_url: p.job_url,
        });
      }
    }
    return { targets, skippedSameJob, skippedMissingResume, skippedEmptyMessage };
  }, [channel, tab, shown, resumeLink, sender]);

  return (
    <Shell onAdd={() => setAdding(true)} slackThread={slackThread}>
      <div className="space-y-4" data-testid="outreach-page">
        <header className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Outreach</h1>
            {channel === "email" && <p className="text-sm text-slate-600" data-testid="outreach-counter">
              <b>{q.counts.to_send}</b> to send · <b>{q.counts.followup}</b> follow-ups due · emails today <b>{q.sent_today}/{q.cap}</b>
            </p>}
          </div>
          {channel === "email" && <LiveSendingSwitch compact initial={{ live_switch: q.live_switch, mode: q.mode, live_blocker: q.live_blocker }} onChange={(d) => setQ({ ...q, mode: d.mode, live_switch: d.live_switch, live_blocker: d.live_blocker })} />}
        </header>
        <div role="group" aria-label="Outreach channel" className="inline-flex gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
          <Button size="sm" variant={channel === "email" ? "primary" : "ghost"} aria-pressed={channel === "email"} onClick={() => { setChannel("email"); setDrawerKey(null); }}><Mail className="size-4" />Email</Button>
          <Button size="sm" variant={channel === "linkedin" ? "primary" : "ghost"} aria-pressed={channel === "linkedin"} onClick={() => { setChannel("linkedin"); setDrawerKey(null); }}><UsersRound className="size-4" />LinkedIn</Button>
        </div>
        {channel === "linkedin" ? (
          <LinkedInOutreach
            items={q.linkedin}
            reload={reload}
            onStatusSaved={applyLinkedInStatus}
            onSendReply={(target) => setSending(target)}
            onMarkEmailReplied={(ids, name) => setStatus(ids, "replied", `${name} marked replied on Email`)}
            threadRefreshToken={threadRefreshToken}
            initialContactId={deepContactId}
          />
        ) : <section aria-label="Email outreach" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div role="tablist" aria-label="Email queue" className="flex min-w-0 gap-1 overflow-x-auto scrollbar-thin">
            {TABS.map(([k, l]) => (
              <button key={k} role="tab" aria-selected={tab === k} data-testid={`tab-${k}`} onClick={() => { setTab(k); setOpen(null); }}
                className={cx("shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium", tab === k ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100")}>
                {l} <span className="tabular-nums opacity-80">{count(k)}</span>
              </button>
            ))}
          </div>
          {(tab === "send" || tab === "followup") && bulkBatch.targets.length > 0 && (
            <Button
              size="sm"
              variant="primary"
              data-testid="send-all-emails"
              disabled={q.sent_today >= q.cap}
              title={q.sent_today >= q.cap ? `Daily limit reached (${q.cap}/day)` : undefined}
              onClick={() => setSendingAll(true)}
            >
              <Send className="size-3.5" />
              {tab === "followup" ? `Send all follow-ups (${bulkBatch.targets.length})` : `Send all emails (${bulkBatch.targets.length})`}
            </Button>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <label className="relative min-w-48 flex-1"><Search className="absolute left-2.5 top-2.5 size-4 text-slate-400" />
            <input aria-label="Search outreach" placeholder="Search person, company or job" className={cx(inputCls, "pl-8")} value={search} onChange={(e) => setSearch(e.target.value)} /></label>
          <select aria-label="Job stage" className={cx(inputCls, "w-auto")} value={stage} onChange={(e) => setStage(e.target.value)}>
            <option value="all">All stages</option>
            <option value="applied_any">Applied only</option>
            <option value="not_applied">Not applied yet</option>
            {STAGE_FILTER_KEYS.map((k) => <option key={k} value={k}>{STAGE[k]}</option>)}
          </select>
          <PrioritySelect value={prio} onChange={setPrio} />
        </div>

        <ul className="space-y-2" data-testid="outreach-list">
          {!shown.length && <li className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">Nothing here.</li>}
          {shown.map((i) => {
            const p = i.primary; const isOpen = open === i.key;
            const canEmailFirst = !!p.email && i.state === "to_send" && !p.job_emailed_by;
            const canFollowup = !!p.email && i.state === "followup" && !!p.first_email_at;
            return (
              <li key={i.key} onClick={() => { if (!window.getSelection()?.toString()) setDrawerKey(i.key); }} className={cx("cursor-pointer rounded-xl border bg-white p-3 transition hover:border-slate-300 hover:shadow-sm", drawerKey === i.key ? "border-indigo-400 ring-1 ring-indigo-300" : "border-slate-200")} data-testid="outreach-item" data-state={i.state} data-kind={i.kind}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-1.5 font-semibold">
                      <UserRound className="size-4 text-slate-400" />
                      <button type="button" onClick={(e) => { e.stopPropagation(); setDrawerKey(i.key); }} className="cursor-pointer text-left hover:underline">{p.name}</button>
                      <PriorityBadge priority={i.priority} />
                      <span className="rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold text-slate-600 ring-1 ring-slate-200">{KIND[i.kind] ?? i.kind}</span>
                      {p.is_alumni && <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-800 ring-1 ring-amber-200">{alumniLabel}</span>}
                      {i.needs_reply && <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-900" data-testid="needs-reply-badge">Needs reply</span>}
                      {(i.message_count ?? 0) > 0 && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-600">
                          <MessageSquare className="size-3" />{i.message_count}
                        </span>
                      )}
                      {i.outcome && <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-emerald-800">{OUTCOME[i.outcome]}</span>}
                    </p>
                    <p className="text-xs text-slate-500">{p.title ? `${p.title} · ` : ""}<b className="text-slate-700">{p.company}</b></p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-700" data-testid="item-jobs">
                      {i.jobs.map((j) => {
                        const applied = isAppliedStage(j.stage);
                        const stageLabel = STAGE[j.stage] ?? j.stage;
                        return (
                          <span key={j.id} className="inline-flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-slate-800">{j.title}</span>
                            <span data-testid="job-apply-status" data-applied={applied ? "true" : "false"}
                              className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ring-1",
                                applied ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-amber-50 text-amber-900 ring-amber-200")}>
                              {applied ? <CheckCircle2 className="size-3" /> : <AlertCircle className="size-3" />}
                              {applied ? `${stageLabel}${j.applied_at ? ` · ${fmtDate(j.applied_at)}` : ""}` : `Not applied yet · ${stageLabel}`}
                            </span>
                            {j.url && (
                              <a href={j.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-0.5 text-indigo-700 hover:underline">
                                {applied ? "Job" : "Apply first"}<ExternalLink className="size-3" />
                              </a>
                            )}
                          </span>
                        );
                      })}
                    </div>
                    {p.hook && <p className="mt-0.5 text-xs text-slate-500">Personalised on: {p.hook}</p>}
                    {i.state === "waiting" && p.followup_at && <p className="mt-1 text-xs text-slate-500">Sent {p.sent_at ? fmtDate(p.sent_at) : ""} · follow up {fmtDate(p.followup_at)}</p>}
                    {p.job_emailed_by && i.state === "to_send" && <p className="mt-1 text-xs text-slate-500" data-testid="job-emailed">Already emailed {p.job_emailed_by} about this job.</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                    {canEmailFirst && <Button size="sm" variant="primary" data-testid="send-email" onClick={() => setSending({ referral_id: p.id, kind: "first", name: p.name, email: p.email!, email_status: p.email_status,
                      subject: p.subject || `Application for ${p.job_title} – ${sender}`, body: p.message || "", attachment: p.resume_filename, company: p.company, job_title: p.job_title,
                      job_stage: p.stage, applied_at: p.applied_at, job_url: p.job_url })}><Mail className="size-3.5" />Send email</Button>}
                    {canFollowup && <Button size="sm" variant="primary" data-testid="send-followup" onClick={() => setSending({ referral_id: p.id, kind: "followup", name: p.name, email: p.email!, email_status: p.email_status,
                      subject: `Re: ${p.subject || `Application for ${p.job_title}`}`, body: followupBody(i, resumeLink, sender), attachment: p.resume_filename, company: p.company, job_title: p.job_title,
                      job_stage: p.stage, applied_at: p.applied_at, job_url: p.job_url })}><Mail className="size-3.5" />Send follow-up</Button>}
                    {i.state === "to_send" && <Button size="sm" data-testid="mark-sent" onClick={() => setStatus(i.ids, "sent", `Marked sent to ${p.name} · follow-up in 5 business days`)}><Check className="size-3.5" />Mark sent</Button>}
                    {(i.state === "waiting" || i.state === "followup") && <>
                      <Button size="sm" data-testid="mark-replied" onClick={() => setStatus(i.ids, "replied", `${p.name} replied`)}>Replied</Button>
                      <Button size="sm" variant="ghost" data-testid="mark-no-reply" onClick={() => setStatus(i.ids, "no_reply", `Closed: no reply from ${p.name}`)}>No reply</Button>
                    </>}
                    {i.state === "replied" && <>
                      {i.kind === "referral" && <Button size="sm" onClick={() => setStatus(i.ids, "referred", `${p.name} referred you`)}>Mark referred</Button>}
                      <Button size="sm" variant="ghost" onClick={() => setStatus(i.ids, "no_reply", `Closed: no reply from ${p.name}`)}>No reply</Button>
                      <Button size="sm" variant="ghost" onClick={() => setStatus(i.ids, "to_contact", "Moved back to To send")}>Reopen</Button>
                    </>}
                    {i.state === "done" && <Button size="sm" variant="ghost" onClick={() => setStatus(i.ids, "to_contact", "Moved back to To send")}>Reopen</Button>}
                    <button type="button" aria-expanded={isOpen} aria-label="Show messages" data-testid="toggle-item" onClick={() => setOpen(isOpen ? null : i.key)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><ChevronDown className={cx("size-4 transition", isOpen && "rotate-180")} /></button>
                  </div>
                </div>
                {isOpen && (
                  <div className="mt-2 space-y-2 border-t border-slate-100 pt-2 text-sm" data-testid="item-detail" onClick={(e) => e.stopPropagation()}>
                    {(p.evidence || p.reason) && <p className="text-xs italic text-slate-500">{p.evidence || p.reason}</p>}
                    {p.email && p.message && <div className="rounded-lg bg-slate-50 px-3 py-2" data-testid="email-draft-preview"><p className="text-[11px] font-semibold uppercase text-slate-500">Email to {p.email} · {p.email_status ?? "unverified"}</p><EmailBodyPreview text={p.message} /></div>}
                    <div className="flex flex-wrap gap-3 text-xs">
                      {p.job_url && <a href={p.job_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-indigo-700 hover:underline">Job listing<ExternalLink className="size-3" /></a>}
                      {p.first_email_at && <span className="inline-flex items-center gap-1 text-slate-500"><Send className="size-3" />Emailed {fmtDate(p.first_email_at)}</span>}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        </section>}
      </div>
      {(() => {
        const drawerItem = drawerKey ? q.items.find((it) => it.key === drawerKey) ?? null : null;
        if (!drawerItem) return null;
        const p = drawerItem.primary;
        const canEmailFirst = !!p.email && drawerItem.state === "to_send" && !p.job_emailed_by;
        const canFollowup = !!p.email && drawerItem.state === "followup" && !!p.first_email_at;
        return (
          <EmailContactDrawer
            key={drawerItem.key}
            item={drawerItem}
            threadRefreshToken={threadRefreshToken}
            onClose={() => setDrawerKey(null)}
            onSetStatus={setStatus}
            onThreadChanged={() => void reload()}
            onSendReply={(target) => setSending(target)}
            onMarkOtherChannel={async (ch) => {
              if (ch === "linkedin") await markLinkedInRepliedById(p.id);
            }}
            onSendEmail={canEmailFirst ? () => {
              setDrawerKey(null);
              setSending({
                referral_id: p.id, kind: "first", name: p.name, email: p.email!, email_status: p.email_status,
                subject: p.subject || `Application for ${p.job_title} – ${sender}`, body: p.message || "", attachment: p.resume_filename,
                company: p.company, job_title: p.job_title, job_stage: p.stage, applied_at: p.applied_at, job_url: p.job_url,
              });
            } : undefined}
            onSendFollowup={canFollowup ? () => {
              setDrawerKey(null);
              setSending({
                referral_id: p.id, kind: "followup", name: p.name, email: p.email!, email_status: p.email_status,
                subject: `Re: ${p.subject || `Application for ${p.job_title}`}`, body: followupBody(drawerItem, resumeLink, sender),
                attachment: p.resume_filename, company: p.company, job_title: p.job_title, job_stage: p.stage, applied_at: p.applied_at, job_url: p.job_url,
              });
            } : undefined}
          />
        );
      })()}
      {sending && (
        <SendEmailDialog
          target={sending}
          mode={q.mode}
          sentToday={q.sent_today}
          cap={q.cap}
          onClose={() => setSending(null)}
          onSent={() => {
            setThreadRefreshToken((t) => t + 1);
            void reload();
          }}
        />
      )}
      {sendingAll && (
        <SendAllEmailsDialog
          targets={bulkBatch.targets}
          skippedSameJob={bulkBatch.skippedSameJob}
          skippedMissingResume={bulkBatch.skippedMissingResume}
          skippedEmptyMessage={bulkBatch.skippedEmptyMessage}
          kind={tab === "followup" ? "followup" : "first"}
          mode={q.mode}
          liveOffOnProd={!q.live_switch && q.live_blocker === null}
          sentToday={q.sent_today}
          cap={q.cap}
          onClose={() => setSendingAll(false)}
          onDone={() => reload()}
        />
      )}
      {adding && <AddJobModal onClose={() => setAdding(false)} onAdded={() => setAdding(false)} />}
    </Shell>
  );
}
