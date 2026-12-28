"use client";
import { useEffect, useRef, useState } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, ExternalLink, Loader2, Paperclip, Send } from "lucide-react";
import { isAppliedStage } from "@/lib/stages";
import { hasMarkdownLinks } from "@/lib/email-links";
import { EmailBodyPreview } from "./EmailBodyPreview";
import { Modal } from "./Modal";
import { Button, cx, fmtDate, inputCls, useToast } from "./ui-extra";

const STAGE_LABEL: Record<string, string> = {
  ready: "Ready", tailoring: "Tailoring", applied: "Applied", screening: "Screening",
  interview: "Interview", offer: "Offer", blocked: "Couldn't apply", rejected: "Rejected", ghosted: "Ghosted", saved: "Saved", verify: "To verify",
};

export type SendTarget = {
  referral_id: string; kind: "first" | "followup" | "reply"; name: string; email: string; email_status: string | null;
  subject: string; body: string; attachment: string | null; company: string; job_title: string;
  job_id?: string; has_inbound_email?: boolean;
  job_stage?: string | null; applied_at?: string | null; job_url?: string | null;
};

/** The "Are you sure?" step: nothing is sent until "Send now" is pressed here. The server enforces the same rules again. */
export function SendEmailDialog({ target, mode: initialMode, sentToday, cap, onClose, onSent }: {
  target: SendTarget; mode: "live" | "capture"; sentToday: number; cap: number; onClose: () => void; onSent: (r: { sent_today: number }) => void;
}) {
  const toast = useToast();
  const isReply = target.kind === "reply";
  const [mode] = useState(initialMode);
  const [subject, setSubject] = useState(target.subject);
  const [body, setBody] = useState(target.body);
  const [attachResume, setAttachResume] = useState(!isReply);
  const [risky, setRisky] = useState(false);
  const [sendBeforeApply, setSendBeforeApply] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const clientRequestIdRef = useRef<string>(isReply ? crypto.randomUUID() : "");
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);
  const needsRisky = !["verified", "published"].includes(String(target.email_status)) && !(isReply && target.has_inbound_email);
  const applied = isReply ? true : (target.job_stage ? isAppliedStage(target.job_stage) : true);
  const stageLabel = target.job_stage ? (STAGE_LABEL[target.job_stage] ?? target.job_stage) : "";
  const capped = sentToday >= cap;
  const attachmentOk = isReply ? (!attachResume || !!target.attachment) : !!target.attachment;
  const canSend = !busy && !capped && attachmentOk && subject.trim() && body.trim() && (!needsRisky || risky) && (applied || sendBeforeApply);

  async function checkServerStatus(): Promise<{ status: "sent" | "sending" | "failed" | "none"; sent_today: number } | null> {
    const qs = new URLSearchParams({ referral_id: target.referral_id, kind: target.kind });
    if (isReply && clientRequestIdRef.current) qs.set("client_request_id", clientRequestIdRef.current);
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const check = await fetch(`/api/outreach/send?${qs}`, { cache: "no-store" });
        if (!check.ok) return null;
        const data = (await check.json()) as { status?: "sent" | "sending" | "failed" | "none"; sent_today?: number };
        if (data.status === "sending" && attempt === 0) {
          await new Promise((res) => setTimeout(res, 1200));
          continue;
        }
        return { status: data.status ?? "none", sent_today: data.sent_today ?? sentToday };
      } catch {
        return null;
      }
    }
    return null;
  }

  async function send() {
    if (!canSend || inFlightRef.current) return;
    inFlightRef.current = true;
    setBusy(true); setErr("");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 65_000);
    try {
      const r = await fetch("/api/outreach/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ctrl.signal,
        body: JSON.stringify({
          referral_id: target.referral_id,
          kind: target.kind,
          subject,
          body,
          confirm: true,
          expected_mode: mode,
          confirm_risky: needsRisky ? risky : undefined,
          ...(isReply ? { attach_resume: attachResume, client_request_id: clientRequestIdRef.current, job_id: target.job_id } : {}),
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!mountedRef.current) return;
      if (!r.ok) { setErr(d.error || `Couldn't send (HTTP ${r.status})`); return; }
      toast(d.mode === "live" ? (isReply ? `Reply sent to ${target.name}` : `Email sent to ${target.name}`) : `Test mode: email recorded, not sent`);
      onSent(d); onClose();
    } catch (e) {
      const server = await checkServerStatus();
      if (!mountedRef.current) return;
      if (server?.status === "sent") {
        toast(mode === "live" ? `Email sent to ${target.name} (confirmed after connection drop)` : `Test mode: email recorded, not sent`);
        onSent({ sent_today: server.sent_today }); onClose();
        return;
      }
      if (server?.status === "sending") {
        setErr("Still finishing on the server — wait a few seconds and check Waiting / Gmail Sent before retrying.");
        return;
      }
      const msg = e instanceof Error && e.name === "AbortError" ? "Request timed out after 65s" : (e instanceof Error ? e.message : "Network error");
      setErr(`Connection error (${msg}). Nothing was sent — safe to retry.`);
    } finally {
      clearTimeout(timer);
      inFlightRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  const title = target.kind === "reply" ? "Send this reply?" : target.kind === "followup" ? "Send follow-up email?" : "Send this email?";

  return (
    <Modal title={title} onClose={() => { if (!busy) onClose(); }}>
      <div className="space-y-3" data-testid="send-dialog">
        <div className={cx("flex items-start gap-2 rounded-lg px-3 py-2 text-sm", mode === "live" ? "bg-amber-50 text-amber-900 ring-1 ring-amber-200" : "bg-slate-100 text-slate-700")} data-testid="send-mode">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          {mode === "live"
            ? <span>This sends a <b>real email from your Gmail</b> to {target.name}. It can&apos;t be undone. Read it before you press Send now.</span>
            : <span><b>Test mode:</b> No email is delivered. Test databases record the attempt.</span>}
        </div>
        <p className="text-sm"><span className="font-semibold">To:</span> {target.name} &lt;{target.email}&gt;</p>
        <div className={cx("rounded-lg px-3 py-2 text-xs ring-1", applied ? "bg-emerald-50 text-emerald-900 ring-emerald-200" : "bg-amber-50 text-amber-900 ring-amber-200")} data-testid="send-job-status" data-applied={applied ? "true" : "false"}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-900">Job: {target.job_title} · {target.company}</span>
            <span className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold", applied ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900")}>
              {applied ? <CheckCircle2 className="size-3" /> : <AlertCircle className="size-3" />}
              {isReply ? (stageLabel || "In conversation") : applied ? `${stageLabel || "Applied"}${target.applied_at ? ` · ${fmtDate(target.applied_at)}` : ""}` : `Not applied yet · ${stageLabel}`}
            </span>
          </div>
          {!isReply && !applied && (
            <p className="mt-1.5 text-amber-900" data-testid="not-applied-warning">
              You haven&apos;t applied for this job yet. Apply first before emailing, or confirm below if you want to reach out beforehand.
              {target.job_url && <> <a href={target.job_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-semibold text-indigo-700 underline">Open job listing<ExternalLink className="size-3" /></a></>}
            </p>
          )}
          {applied && target.job_url && (
            <a href={target.job_url} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-0.5 text-indigo-700 hover:underline">Open job listing<ExternalLink className="size-3" /></a>
          )}
        </div>
        {!isReply && !applied && (
          <label className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
            <input type="checkbox" data-testid="confirm-not-applied" checked={sendBeforeApply} onChange={(e) => setSendBeforeApply(e.target.checked)} className="mt-0.5" />
            <span>I know I haven&apos;t applied for <b>{target.job_title}</b> yet. Send this email anyway.</span>
          </label>
        )}
        <label className="block text-xs font-semibold text-slate-600">Subject
          <input aria-label="Subject" className={cx(inputCls, "mt-1 font-normal")} value={subject} onChange={(e) => setSubject(e.target.value)} />
        </label>
        <label className="block text-xs font-semibold text-slate-600">Message
          <textarea aria-label="Message" className={cx(inputCls, "mt-1 min-h-56 font-normal")} value={body} onChange={(e) => setBody(e.target.value)} />
        </label>
        {hasMarkdownLinks(body) && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800" data-testid="email-link-preview">
            <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Preview with clickable links</p>
            <EmailBodyPreview text={body} />
          </div>
        )}
        {isReply ? (
          <label className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700" data-testid="send-attachment">
            <input
              type="checkbox"
              data-testid="attach-resume-checkbox"
              disabled={!target.attachment}
              checked={attachResume && Boolean(target.attachment)}
              onChange={(e) => setAttachResume(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              {target.attachment
                ? <>Attach résumé PDF (<b>{target.attachment}</b>) — leave unchecked for normal replies unless they asked for it.</>
                : "No résumé PDF attached to this job (reply will be sent without an attachment)."}
            </span>
          </label>
        ) : (
          <p className="flex items-center gap-1.5 text-xs text-slate-600" data-testid="send-attachment"><Paperclip className="size-3.5" />
            {target.attachment ? <>Attached: <b>{target.attachment}</b> Your Drive resume link stays in the text.</> : "Attach a résumé PDF to this job before sending."}
          </p>
        )}
        {needsRisky && (
          <label className="flex items-start gap-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800 ring-1 ring-rose-200">
            <input type="checkbox" data-testid="confirm-risky" checked={risky} onChange={(e) => setRisky(e.target.checked)} className="mt-0.5" />
            <span>This address isn&apos;t confirmed ({target.email_status === "catch_all" ? "catch-all server" : "not verified"}) and may bounce. Send anyway.</span>
          </label>
        )}
        <p className={cx("text-xs", capped ? "font-semibold text-rose-700" : "text-slate-500")} data-testid="send-count">Emails today: {sentToday}/{cap}{capped && " · daily limit reached"}</p>
        {err && <p className="text-sm text-rose-600" role="alert" data-testid="send-error">{err}</p>}
        <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
          <Button variant="ghost" disabled={busy} onClick={() => { if (!busy) onClose(); }}>Cancel</Button>
          <Button variant="primary" data-testid="send-now" disabled={!canSend} onClick={send}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}Send now</Button>
        </div>
      </div>
    </Modal>
  );
}
