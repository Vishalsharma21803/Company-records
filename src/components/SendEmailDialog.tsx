"use client";
import { useState } from "react";
import { AlertTriangle, Loader2, Paperclip, Send } from "lucide-react";
import { Modal } from "./Modal";
import { Button, cx, inputCls, useToast } from "./ui-extra";

export type SendTarget = {
  referral_id: string; kind: "first" | "followup"; name: string; email: string; email_status: string | null;
  subject: string; body: string; attachment: string | null; company: string; job_title: string;
};

/** The "Are you sure?" step: nothing is sent until "Send now" is pressed here. The server enforces the same rules again. */
export function SendEmailDialog({ target, mode: initialMode, sentToday, cap, onClose, onSent }: {
  target: SendTarget; mode: "live" | "capture"; sentToday: number; cap: number; onClose: () => void; onSent: (r: { sent_today: number }) => void;
}) {
  const toast = useToast();
  const [mode] = useState(initialMode);
  const [subject, setSubject] = useState(target.subject);
  const [body, setBody] = useState(target.body);
  const [risky, setRisky] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const needsRisky = !["verified", "published"].includes(String(target.email_status));
  const capped = sentToday >= cap;
  const canSend = !busy && !capped && subject.trim() && body.trim() && (!needsRisky || risky);
  async function send() {
    if (!canSend) return;
    setBusy(true); setErr("");
    const r = await fetch("/api/outreach/send", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ referral_id: target.referral_id, kind: target.kind, subject, body, confirm: true, expected_mode: mode, confirm_risky: needsRisky ? risky : undefined }) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setErr(d.error || "Couldn't send"); return; }
    toast(d.mode === "live" ? `Email sent to ${target.name}` : `Test mode: email recorded, not sent`);
    onSent(d); onClose();
  }
  return (
    <Modal title={target.kind === "followup" ? "Send follow-up email?" : "Send this email?"} onClose={onClose}>
      <div className="space-y-3" data-testid="send-dialog">
        <div className={cx("flex items-start gap-2 rounded-lg px-3 py-2 text-sm", mode === "live" ? "bg-amber-50 text-amber-900 ring-1 ring-amber-200" : "bg-slate-100 text-slate-700")} data-testid="send-mode">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          {mode === "live"
            ? <span>This sends a <b>real email from your Gmail</b> to {target.name}. It can&apos;t be undone. Read it before you press Send now.</span>
            : <span><b>Test mode:</b> No email is delivered. Test databases record the attempt.</span>}
        </div>
        <p className="text-sm"><span className="font-semibold">To:</span> {target.name} &lt;{target.email}&gt; <span className="text-xs text-slate-500">· {target.job_title} at {target.company}</span></p>
        <label className="block text-xs font-semibold text-slate-600">Subject
          <input aria-label="Subject" className={cx(inputCls, "mt-1 font-normal")} value={subject} onChange={(e) => setSubject(e.target.value)} />
        </label>
        <label className="block text-xs font-semibold text-slate-600">Message
          <textarea aria-label="Message" className={cx(inputCls, "mt-1 min-h-56 font-normal")} value={body} onChange={(e) => setBody(e.target.value)} />
        </label>
        <p className="flex items-center gap-1.5 text-xs text-slate-600" data-testid="send-attachment"><Paperclip className="size-3.5" />
          {target.attachment ? <>Attached: <b>{target.attachment}</b> (this job&apos;s resume). Your Drive resume link stays in the text.</> : "No resume PDF on this job: only the Drive link is included."}
        </p>
        {needsRisky && (
          <label className="flex items-start gap-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800 ring-1 ring-rose-200">
            <input type="checkbox" data-testid="confirm-risky" checked={risky} onChange={(e) => setRisky(e.target.checked)} className="mt-0.5" />
            <span>This address isn&apos;t confirmed ({target.email_status === "catch_all" ? "catch-all server" : "not verified"}) and may bounce. Send anyway.</span>
          </label>
        )}
        <p className={cx("text-xs", capped ? "font-semibold text-rose-700" : "text-slate-500")} data-testid="send-count">Emails today: {sentToday}/{cap}{capped && " · daily limit reached"}</p>
        {err && <p className="text-sm text-rose-600" role="alert" data-testid="send-error">{err}</p>}
        <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" data-testid="send-now" disabled={!canSend} onClick={send}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}Send now</Button>
        </div>
      </div>
    </Modal>
  );
}
