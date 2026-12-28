"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Check, Copy, Edit3, Loader2, Mail, MessageSquare, Send, Sparkles, Trash2 } from "lucide-react";
import { hasMarkdownLinks } from "@/lib/email-links";
import type { LinkedInItem, QueueItem } from "@/lib/outreach";
import type { CoachDraftPayload, ThreadMessage } from "@/lib/outreach-threads";
import { EmailBodyPreview } from "./EmailBodyPreview";
import { useMe } from "./Me";
import type { SendTarget } from "./SendEmailDialog";
import { Button, copyText, cx, fmtDate, inputCls, useToast } from "./ui-extra";

type ThreadResponse = {
  contact_key: string;
  external_messages: ThreadMessage[];
  coach_messages: ThreadMessage[];
  latest_draft: CoachDraftPayload | null;
  has_inbound_email: boolean;
  needs_reply: boolean;
  email_waiting: boolean;
  linkedin_waiting: boolean;
  jobs: { referral_id: string; job_id: string; title: string; stage: string; url: string | null; applied_at: string | null }[];
};

const QUICK_PROMPTS = [
  { label: "Draft reply", prompt: "Draft a warm, concise reply to their latest message." },
  { label: "Share referral details", prompt: "Format a clean, copy-paste-ready referral packet with my details, job link/ID, resume Drive link, and portfolio." },
  { label: "Shorter & warmer", prompt: "Make the draft shorter, warmer, and easier for a busy engineer to scan in 5 seconds." },
  { label: "Handle gap honestly", prompt: "Handle any missing skill or experience gap honestly without over-claiming, pivoting to my closest verified work." },
];

function fmtTime(iso: string) {
  try {
    return new Date(iso).toLocaleString("en-IN", {
      day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata",
    });
  } catch {
    return fmtDate(iso);
  }
}

function defaultReplySubject(raw: string | null | undefined, jobTitle: string) {
  const base = (raw || `Application for ${jobTitle}`).replace(/^(?:re:\s*)+/i, "").trim();
  return `Re: ${base || jobTitle}`;
}

export function OutreachThreadPanel({
  item,
  defaultChannel,
  refreshToken = 0,
  onSendReply,
  onThreadChanged,
  onMarkOtherChannel,
  onMarkStatus,
  onDirtyChange,
}: {
  item: QueueItem | LinkedInItem;
  defaultChannel: "linkedin" | "email";
  refreshToken?: number;
  onSendReply?: (target: SendTarget) => void;
  onThreadChanged: () => void;
  onMarkOtherChannel?: (channel: "linkedin" | "email") => Promise<void>;
  onMarkStatus?: (status: "replied" | "referred" | "no_reply") => Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { owner } = useMe();
  const toast = useToast();
  const aiName = owner ? "dot" : "AI";
  const p = item.primary;
  const hasLinkedIn = Boolean(p.linkedin_url);
  const hasEmail = Boolean(p.email);

  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState("");
  const [data, setData] = useState<ThreadResponse | null>(null);
  const [activeJobId, setActiveJobId] = useState(p.job_id);
  const [draftChannel, setDraftChannel] = useState<"linkedin" | "email">(defaultChannel);

  // Manual message paste state
  const [pasteDirection, setPasteDirection] = useState<"inbound" | "outbound">("inbound");
  const [pasteText, setPasteText] = useState("");
  const [savingPaste, setSavingPaste] = useState(false);
  const [otherWaiting, setOtherWaiting] = useState<"linkedin" | "email" | null>(null);

  // Inline edit state for manual/initial external messages
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingBody, setEditingBody] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  // Private coach chat state
  const [coachInput, setCoachInput] = useState("");
  const [coaching, setCoaching] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [coachErr, setCoachErr] = useState("");
  const [coachMeta, setCoachMeta] = useState<{ provider?: string; fallback?: string | null } | null>(null);
  const [suggestedStatus, setSuggestedStatus] = useState<"replied" | "referred" | "no_reply" | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  // Pinned editable draft card state
  const [draftSubject, setDraftSubject] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [copied, setCopied] = useState(false);
  const [loggingSent, setLoggingSent] = useState(false);

  const activeJob = item.jobs.find((j) => j.id === activeJobId) ?? item.jobs[0];
  const activeReferralId = data?.jobs.find((j) => j.job_id === activeJobId)?.referral_id ?? p.id;

  useEffect(() => {
    const dirty = Boolean(pasteText.trim() || coachInput.trim() || editingId);
    onDirtyChange?.(dirty);
  }, [pasteText, coachInput, editingId, onDirtyChange]);

  const applyDraftFromPayload = useCallback((payload: CoachDraftPayload | null) => {
    if (!payload) return;
    setWarnings(payload.warnings ?? []);
    setSuggestedStatus(payload.suggested_status ?? null);
    if (payload.draft?.body) {
      setDraftChannel(payload.draft.channel);
      setDraftBody(payload.draft.body);
      if (payload.draft.channel === "email") {
        setDraftSubject(payload.draft.subject || defaultReplySubject(p.subject, activeJob?.title ?? p.job_title));
      }
    }
  }, [p.subject, p.job_title, activeJob?.title]);

  const loadThread = useCallback(async () => {
    setLoading(true);
    setLoadErr("");
    try {
      // Reading is safe to repeat, so a dropped connection or a server hiccup gets two more tries.
      let r: Response | null = null;
      let d = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt) await new Promise((resolve) => setTimeout(resolve, attempt * 700));
        try {
          r = await fetch(`/api/outreach/thread?referral_id=${encodeURIComponent(p.id)}`, {
            cache: "no-store", signal: AbortSignal.timeout(12_000),
          });
          d = await r.json().catch(() => null);
          if ((r.ok && d) || (r.status >= 400 && r.status < 500)) break;
        } catch { r = null; d = null; }
      }
      if (!r) {
        setLoadErr("Couldn't reach the dashboard. Your messages are saved. Check your connection, then try again.");
        return;
      }
      if (!r.ok || !d) {
        setLoadErr(d?.error || `Couldn't load conversation history (error ${r.status}).`);
        return;
      }
      const tr = d as ThreadResponse;
      setData(tr);
      if (tr.latest_draft) applyDraftFromPayload(tr.latest_draft);
      if (defaultChannel === "linkedin" && tr.email_waiting && tr.needs_reply) setOtherWaiting("email");
      else if (defaultChannel === "email" && tr.linkedin_waiting && tr.needs_reply) setOtherWaiting("linkedin");
    } catch {
      setLoadErr("Couldn't load conversation history.");
    } finally {
      setLoading(false);
    }
  }, [p.id, defaultChannel, applyDraftFromPayload]);

  useEffect(() => {
    void loadThread();
  }, [loadThread, refreshToken]);

  async function saveManualMessage() {
    if (!pasteText.trim() || savingPaste) return;
    setSavingPaste(true);
    setCoachErr("");
    try {
      const r = await fetch("/api/outreach/thread/message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          referral_id: activeReferralId,
          job_id: activeJobId,
          channel: draftChannel,
          direction: pasteDirection,
          body: pasteText.trim(),
        }),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok) {
        toast(d?.error || "Couldn't save message", false);
        return;
      }
      setPasteText("");
      if (d?.other_channel_waiting) setOtherWaiting(d.other_channel_waiting);
      toast(pasteDirection === "inbound" ? `${p.name}'s reply saved` : "Your message logged");
      await loadThread();
      onThreadChanged();
    } finally {
      setSavingPaste(false);
    }
  }

  /** The connection can drop while the server is still drafting. Look for this turn's saved answer instead of failing. */
  async function recoverCoachTurn(turnId: string): Promise<{ thread: ThreadResponse | null; answer: ThreadMessage | null }> {
    const deadline = Date.now() + 60_000; // the server stops at 60 s
    let thread: ThreadResponse | null = null;
    while (Date.now() < deadline) {
      try {
        const r = await fetch(`/api/outreach/thread?referral_id=${encodeURIComponent(p.id)}`, {
          cache: "no-store", signal: AbortSignal.timeout(10_000),
        });
        if (r.ok) {
          thread = await r.json() as ThreadResponse;
          const answer = thread.coach_messages.find((m) => m.direction === "assistant" && m.meta?.client_turn_id === turnId);
          if (answer) return { thread, answer };
        }
      } catch { /* still offline; keep trying until the deadline */ }
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
    return { thread, answer: null };
  }

  async function runCoach(promptText: string, includeInbound = false) {
    const inbound = includeInbound ? pasteText.trim() : "";
    const msg = promptText.trim();
    if ((!msg && !inbound) || coaching) return;
    setCoaching(true);
    setCoachErr("");
    const clientTurnId = crypto.randomUUID();
    try {
      const r = await fetch("/api/outreach/coach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          referral_id: activeReferralId,
          job_id: activeJobId,
          channel: draftChannel,
          message: msg || undefined,
          inbound_reply: inbound || undefined,
          client_turn_id: clientTurnId,
        }),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok || !d?.ok) {
        if (d?.saved_inbound) {
          setPasteText("");
          await loadThread();
          onThreadChanged();
        }
        setCoachErr(d?.error || `Couldn't get a reply from ${aiName}.`);
        return;
      }
      if (inbound) setPasteText("");
      if (msg === coachInput.trim()) setCoachInput("");
      if (d.other_channel_waiting) setOtherWaiting(d.other_channel_waiting);
      setCoachMeta({ provider: d.provider, fallback: d.fallback });
      setData((prev) => prev ? {
        ...prev,
        external_messages: d.external_messages,
        coach_messages: d.coach_messages,
        latest_draft: d.latest_draft,
        has_inbound_email: d.has_inbound_email,
        needs_reply: d.needs_reply,
      } : prev);
      applyDraftFromPayload(d.result as CoachDraftPayload);
      if (inbound) onThreadChanged();
    } catch {
      setRecovering(true);
      const { thread, answer } = await recoverCoachTurn(clientTurnId);
      if (thread) {
        setData(thread);
        if (inbound && thread.external_messages.some((m) => m.external_msg_id === `paste:${clientTurnId}`)) {
          setPasteText("");
          onThreadChanged();
        }
      }
      if (answer) {
        if (msg === coachInput.trim()) setCoachInput("");
        const meta = answer.meta as { provider?: string; fallback?: string | null } | null;
        setCoachMeta(meta?.fallback ? { provider: aiName, fallback: meta.fallback } : null);
        applyDraftFromPayload(answer.draft_json);
      } else {
        setCoachErr(`The connection dropped and no answer from ${aiName} was saved. Try again.`);
      }
    } finally {
      setRecovering(false);
      setCoaching(false);
    }
  }

  async function saveEdit(msgId: string) {
    if (!editingBody.trim() || savingEdit) return;
    setSavingEdit(true);
    try {
      const r = await fetch(`/api/outreach/thread/message/${encodeURIComponent(msgId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: editingBody.trim(), referral_id: p.id }),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok) { toast(d?.error || "Couldn't update message", false); return; }
      setEditingId(null);
      setEditingBody("");
      toast("Message updated");
      await loadThread();
      onThreadChanged();
    } finally {
      setSavingEdit(false);
    }
  }

  async function deleteMessage(msgId: string) {
    const r = await fetch(`/api/outreach/thread/message/${encodeURIComponent(msgId)}?referral_id=${encodeURIComponent(p.id)}`, { method: "DELETE" });
    const d = await r.json().catch(() => null);
    if (!r.ok) { toast(d?.error || "Couldn't delete message", false); return; }
    toast("Message deleted");
    await loadThread();
    onThreadChanged();
  }

  async function clearCoach() {
    const r = await fetch(`/api/outreach/thread/coach?referral_id=${encodeURIComponent(p.id)}`, { method: "DELETE" });
    if (!r.ok) { toast("Couldn't clear chat", false); return; }
    setCoachMeta(null);
    setSuggestedStatus(null);
    setWarnings([]);
    setDraftBody("");
    setDraftSubject("");
    toast("Private chat cleared");
    await loadThread();
  }

  async function copyAndLogLinkedInSent() {
    if (!draftBody.trim() || loggingSent) return;
    setLoggingSent(true);
    try {
      const ok = await copyText(draftBody.trim());
      if (ok) {
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }
      const r = await fetch("/api/outreach/thread/message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          referral_id: activeReferralId,
          job_id: activeJobId,
          channel: "linkedin",
          direction: "outbound",
          body: draftBody.trim(),
        }),
      });
      if (!r.ok) {
        toast("Copied, but couldn't log sent message", false);
        return;
      }
      toast(ok ? "Copied & logged as sent" : "Logged as sent");
      await loadThread();
      onThreadChanged();
    } finally {
      setLoggingSent(false);
    }
  }

  function openEmailReplyDialog() {
    if (!onSendReply || !p.email || !draftBody.trim()) return;
    const subj = draftSubject.trim() || defaultReplySubject(p.subject, activeJob?.title ?? p.job_title);
    onSendReply({
      referral_id: activeReferralId,
      kind: "reply",
      job_id: activeJobId,
      has_inbound_email: data?.has_inbound_email ?? false,
      name: p.name,
      email: p.email,
      email_status: p.email_status,
      subject: subj,
      body: draftBody.trim(),
      attachment: activeJob?.resume_filename ?? p.resume_filename,
      company: p.company,
      job_title: activeJob?.title ?? p.job_title,
      job_stage: activeJob?.stage ?? p.stage,
      applied_at: activeJob?.applied_at ?? p.applied_at,
      job_url: activeJob?.url ?? p.job_url,
    });
  }

  if (loading && !data) {
    return (
      <div className="flex items-center gap-2 py-8 text-sm text-slate-500" data-testid="thread-loading">
        <Loader2 className="size-4 animate-spin text-indigo-600" />Loading conversation…
      </div>
    );
  }

  if (loadErr && !data) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">
        <p>{loadErr}</p>
        <Button size="sm" className="mt-2" data-testid="thread-retry-btn" onClick={() => void loadThread()}>Try again</Button>
      </div>
    );
  }

  const external = data?.external_messages ?? [];
  const coach = data?.coach_messages ?? [];

  return (
    <div className="space-y-4" data-testid="outreach-thread-panel">
      {/* Context controls: active role (multi-job) + channel toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs">
        {item.jobs.length > 1 ? (
          <label className="flex flex-wrap items-center gap-1.5 font-medium text-slate-700">
            <span>Regarding role:</span>
            <select
              aria-label="Regarding role"
              data-testid="thread-role-select"
              value={activeJobId}
              onChange={(e) => setActiveJobId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800"
            >
              {item.jobs.map((j) => (
                <option key={j.id} value={j.id}>{j.title}</option>
              ))}
            </select>
          </label>
        ) : (
          <span className="font-medium text-slate-700">Role: {activeJob?.title ?? p.job_title}</span>
        )}
        {hasLinkedIn && hasEmail && (
          <div role="group" aria-label="Draft channel" className="inline-flex flex-wrap gap-1">
            <Button size="sm" variant={draftChannel === "linkedin" ? "primary" : "secondary"} onClick={() => setDraftChannel("linkedin")}>
              LinkedIn
            </Button>
            <Button size="sm" variant={draftChannel === "email" ? "primary" : "secondary"} onClick={() => setDraftChannel("email")}>
              Email
            </Button>
          </div>
        )}
      </div>

      {/* Cross-channel active follow-up warning */}
      {otherWaiting && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="cross-channel-banner">
          <span>Also waiting on <b>{otherWaiting === "email" ? "Email" : "LinkedIn"}</b> — mark replied there too so no extra follow-up goes out?</span>
          {onMarkOtherChannel && (
            <Button size="sm" onClick={async () => { await onMarkOtherChannel(otherWaiting); setOtherWaiting(null); }}>
              Mark {otherWaiting === "email" ? "Email" : "LinkedIn"} replied
            </Button>
          )}
        </div>
      )}

      {/* 1. External Conversation History */}
      <section className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3.5" data-testid="external-thread-section">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
            <MessageSquare className="size-3.5" />Conversation with {p.name}
          </h3>
          {data?.needs_reply && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900" data-testid="thread-needs-reply-badge">
              Needs reply
            </span>
          )}
        </div>

        <div className="max-h-64 space-y-2 overflow-y-auto pr-1 scrollbar-thin" data-testid="external-messages-list">
          {!external.length && (
            <p className="rounded-lg border border-dashed border-slate-200 p-3 text-xs text-slate-500">
              No messages recorded yet. Paste {p.name}&apos;s reply below to log it and draft a response with {aiName}.
            </p>
          )}
          {external.map((m) => {
            const isInbound = m.direction === "inbound";
            const canEdit = m.source === "manual_paste" || m.source === "initial";
            const canDelete = m.source === "manual_paste";
            const isAutoReply = m.meta?.auto_reply === true;
            return (
              <div
                key={m.id}
                data-testid="external-message"
                data-direction={m.direction}
                className={cx(
                  "rounded-xl border p-2.5 text-xs",
                  isInbound ? "border-indigo-200 bg-indigo-50 text-slate-800" : "border-slate-200 bg-slate-50 text-slate-800",
                )}
              >
                <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-slate-600">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-slate-900">{isInbound ? p.name : "You"}</span>
                    <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-medium uppercase text-slate-600 ring-1 ring-slate-200">
                      {m.channel}
                    </span>
                    {isAutoReply && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">Auto-reply</span>
                    )}
                    <span>{fmtTime(m.created_at)}</span>
                  </div>
                  {(canEdit || canDelete) && editingId !== m.id && (
                    <div className="flex items-center gap-1">
                      {canEdit && (
                        <button
                          type="button"
                          aria-label="Edit message"
                          onClick={() => { setEditingId(m.id); setEditingBody(m.body); }}
                          className="cursor-pointer rounded p-1 text-slate-500 hover:bg-white hover:text-slate-800"
                        >
                          <Edit3 className="size-3" />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          aria-label="Delete message"
                          onClick={() => void deleteMessage(m.id)}
                          className="cursor-pointer rounded p-1 text-slate-500 hover:bg-white hover:text-rose-700"
                        >
                          <Trash2 className="size-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {m.subject && <p className="mb-1 font-medium text-slate-700">Subject: {m.subject}</p>}
                {editingId === m.id ? (
                  <div className="space-y-2">
                    <textarea
                      aria-label="Edit message text"
                      className={cx(inputCls, "min-h-20 text-xs")}
                      value={editingBody}
                      onChange={(e) => setEditingBody(e.target.value)}
                    />
                    <div className="flex flex-wrap gap-1.5">
                      <Button size="sm" variant="primary" disabled={savingEdit || !editingBody.trim()} onClick={() => void saveEdit(m.id)}>Save</Button>
                      <Button size="sm" variant="ghost" onClick={() => { setEditingId(null); setEditingBody(""); }}>Cancel</Button>
                    </div>
                  </div>
                ) : !isInbound && m.channel === "email" && hasMarkdownLinks(m.body) ? (
                  <EmailBodyPreview text={m.body} />
                ) : (
                  <p className="whitespace-pre-wrap break-words leading-relaxed text-slate-800">{m.body}</p>
                )}
              </div>
            );
          })}
        </div>

        {/* Log inbound / outbound message composer */}
        <div className="space-y-2 border-t border-slate-100 pt-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700">Log a message</span>
            <div role="group" aria-label="Message sender" className="inline-flex flex-wrap gap-1">
              <Button size="sm" variant={pasteDirection === "inbound" ? "primary" : "secondary"} onClick={() => setPasteDirection("inbound")}>
                From {p.name.split(/\s+/)[0]}
              </Button>
              <Button size="sm" variant={pasteDirection === "outbound" ? "primary" : "secondary"} onClick={() => setPasteDirection("outbound")}>
                From me
              </Button>
            </div>
          </div>
          <textarea
            aria-label="Paste message"
            data-testid="paste-reply-input"
            placeholder={pasteDirection === "inbound"
              ? `Paste what ${p.name} wrote on ${draftChannel === "email" ? "email" : "LinkedIn"}…`
              : `Paste a message you already sent on ${draftChannel === "email" ? "email" : "LinkedIn"}…`}
            className={cx(inputCls, "min-h-20 text-xs")}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
          />
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" disabled={!pasteText.trim() || savingPaste || coaching} data-testid="save-paste-btn" onClick={() => void saveManualMessage()}>
              {savingPaste ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {pasteDirection === "inbound" ? "Save reply" : "Save sent message"}
            </Button>
            {pasteDirection === "inbound" && (
              <Button
                size="sm"
                variant="primary"
                disabled={!pasteText.trim() || savingPaste || coaching}
                data-testid="save-and-ask-dot-btn"
                onClick={() => void runCoach(coachInput, true)}
              >
                {coaching ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
                Save &amp; ask {aiName}
              </Button>
            )}
          </div>
        </div>
      </section>

      {/* 2. Private Discuss with dot / AI Chat */}
      <section className="space-y-2.5 rounded-xl border border-indigo-200 bg-slate-50 p-3.5" data-testid="coach-section">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-indigo-800">
              <Sparkles className="size-3.5" />Discuss with {aiName}
            </h3>
            <p className="text-[11px] text-slate-600">Private — never sent to {p.name}. Give feedback to refine the reply.</p>
          </div>
          {coach.length > 0 && (
            <Button size="sm" variant="ghost" data-testid="clear-coach-btn" onClick={() => void clearCoach()}>
              Clear chat
            </Button>
          )}
        </div>

        {/* Quick prompt chips (flex-wrap, no horizontal scroll for 375px D3 compliance) */}
        <div className="flex flex-wrap gap-1.5">
          {QUICK_PROMPTS.map((q) => (
            <button
              key={q.label}
              type="button"
              disabled={coaching}
              onClick={() => void runCoach(q.prompt, false)}
              className="cursor-pointer rounded-full border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-medium text-indigo-800 hover:bg-indigo-50 disabled:opacity-50"
            >
              {q.label}
            </button>
          ))}
        </div>

        {coach.length > 0 && (
          <div className="max-h-56 space-y-2 overflow-y-auto pr-1 scrollbar-thin" data-testid="coach-messages-list">
            {coach.map((m) => {
              const isUser = m.direction === "user";
              return (
                <div
                  key={m.id}
                  data-testid="coach-message"
                  data-direction={m.direction}
                  className={cx(
                    "rounded-xl border p-2.5 text-xs",
                    isUser ? "border-slate-200 bg-white text-slate-800" : "border-indigo-200 bg-indigo-50 text-slate-800",
                  )}
                >
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-600">
                    <span className="font-semibold text-slate-900">{isUser ? "You" : aiName}</span>
                    <span>{fmtTime(m.created_at)}</span>
                  </div>
                  <p className="whitespace-pre-wrap break-words leading-relaxed text-slate-800">{m.body}</p>
                </div>
              );
            })}
          </div>
        )}

        {coachMeta?.provider && (
          <p className="text-[11px] text-slate-600">
            Answered by <b>{coachMeta.provider}</b>{coachMeta.fallback ? ` · ${coachMeta.fallback}` : ""}
          </p>
        )}

        {suggestedStatus && onMarkStatus && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-900">
            <span>{aiName} suggests updating status to <b>{suggestedStatus}</b></span>
            <Button size="sm" onClick={async () => { await onMarkStatus(suggestedStatus); setSuggestedStatus(null); }}>
              Apply status
            </Button>
          </div>
        )}

        {recovering && (
          <p className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-700" role="status" data-testid="coach-recovering">
            Connection dropped. Checking for {aiName}&apos;s saved answer…
          </p>
        )}

        {coachErr && (
          <p className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs text-rose-800" role="alert" data-testid="coach-error">
            {coachErr}
          </p>
        )}

        <div className="space-y-2">
          <textarea
            aria-label={`Message ${aiName}`}
            data-testid="coach-input"
            placeholder={`Ask ${aiName} anything about this reply (e.g., "make it shorter", "how should I answer their Next.js question?")…`}
            className={cx(inputCls, "min-h-16 bg-white text-xs")}
            value={coachInput}
            onChange={(e) => setCoachInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void runCoach(coachInput, false);
              }
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500">Enter to send · Shift+Enter for new line</span>
            <Button size="sm" variant="primary" disabled={coaching || !coachInput.trim()} data-testid="coach-send-btn" onClick={() => void runCoach(coachInput, false)}>
              {coaching ? <><Loader2 className="size-3.5 animate-spin" />{aiName} is thinking…</> : <><Send className="size-3.5" />Ask {aiName}</>}
            </Button>
          </div>
        </div>
      </section>

      {/* 3. Pinned Editable Draft Card */}
      <section className="space-y-2.5 rounded-xl border border-emerald-200 bg-white p-3.5" data-testid="draft-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
            Reply draft ({draftChannel === "email" ? "Email" : "LinkedIn"})
          </h3>
          {draftBody.trim() && (
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                const ok = await copyText(draftBody.trim());
                if (ok) { setCopied(true); setTimeout(() => setCopied(false), 1800); }
                toast(ok ? "Draft copied" : "Couldn't copy", ok);
              }}
            >
              {copied ? <><Check className="size-3.5 text-emerald-600" />Copied</> : <><Copy className="size-3.5" />Copy only</>}
            </Button>
          )}
        </div>

        {warnings.length > 0 && (
          <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-900" data-testid="draft-warnings">
            {warnings.map((w, idx) => (
              <p key={idx} className="flex items-start gap-1.5">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <span>{w}</span>
              </p>
            ))}
          </div>
        )}

        {draftChannel === "email" && (
          <label className="block text-xs font-medium text-slate-700">
            Subject
            <input
              aria-label="Reply subject"
              data-testid="draft-subject-input"
              className={cx(inputCls, "mt-1 text-xs")}
              value={draftSubject}
              placeholder={defaultReplySubject(p.subject, activeJob?.title ?? p.job_title)}
              onChange={(e) => setDraftSubject(e.target.value)}
            />
          </label>
        )}

        <label className="block text-xs font-medium text-slate-700">
          Draft text (editable)
          <textarea
            aria-label="Reply draft"
            data-testid="draft-body-input"
            className={cx(inputCls, "mt-1 min-h-28 text-xs")}
            placeholder={`Ask ${aiName} above to generate a draft, or type your reply directly…`}
            value={draftBody}
            onChange={(e) => setDraftBody(e.target.value)}
          />
        </label>

        {draftChannel === "email" && hasMarkdownLinks(draftBody) && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs">
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">Email link preview</p>
            <EmailBodyPreview text={draftBody} />
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {draftChannel === "linkedin" ? (
            <Button
              size="sm"
              variant="primary"
              disabled={!draftBody.trim() || loggingSent}
              data-testid="copy-and-log-sent-btn"
              onClick={() => void copyAndLogLinkedInSent()}
            >
              {loggingSent ? <Loader2 className="size-3.5 animate-spin" /> : <Copy className="size-3.5" />}
              Copy &amp; log sent
            </Button>
          ) : (
            <Button
              size="sm"
              variant="primary"
              disabled={!draftBody.trim() || !p.email || !onSendReply}
              data-testid="review-and-send-reply-btn"
              onClick={openEmailReplyDialog}
            >
              <Mail className="size-3.5" />Review &amp; send reply
            </Button>
          )}
        </div>
      </section>
    </div>
  );
}
