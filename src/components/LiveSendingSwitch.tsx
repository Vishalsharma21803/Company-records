"use client";
import { useEffect, useState } from "react";
import { Mail, ShieldCheck } from "lucide-react";
import { Modal } from "./Modal";
import { Button, cx, useToast } from "./ui-extra";

type State = { live_switch: boolean; mode: "live" | "capture"; live_blocker: string | null };

/** On/off switch for sending outreach emails from Gmail. Turning it on asks first; every email still has its own "Send now" confirmation. */
export function LiveSendingSwitch({ initial, onChange, compact = false }: { initial?: State; onChange?: (s: State) => void; compact?: boolean }) {
  const toast = useToast();
  const [s, setS] = useState<State | null>(initial ?? null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!initial) fetch("/api/outreach/settings", { cache: "no-store" }).then((r) => r.ok ? r.json() : null).then((d) => d && setS(d)); }, [initial]);
  async function put(live: boolean) {
    setBusy(true);
    const r = await fetch("/api/outreach/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ live, confirm: live || undefined }) });
    setBusy(false); setAsking(false);
    if (!r.ok) { toast("Couldn't change email sending", false); return; }
    const d = (await r.json()) as State; setS(d); onChange?.(d);
    toast(live ? (d.mode === "live" ? "Live sending is on" : "Switched on, but this environment can't send: " + d.live_blocker) : "Live sending is off: emails are only recorded");
  }
  if (!s) return null;
  const on = s.live_switch;
  return (
    <div className={cx("flex flex-wrap items-center gap-2", !compact && "rounded-xl border border-slate-200 bg-white p-3")} data-testid="live-switch">
      <span data-testid="outreach-mode" className={cx("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ring-1",
        s.mode === "live" ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-slate-100 text-slate-700 ring-slate-200")}>
        {s.mode === "live" ? <Mail className="size-3.5" /> : <ShieldCheck className="size-3.5" />}
        {s.mode === "live" ? "Email sending: live (your Gmail)" : "Email sending: test mode (nothing is sent)"}
      </span>
      <button type="button" role="switch" aria-checked={on} aria-label="Live email sending" data-testid="live-toggle" disabled={busy || (!on && !!s.live_blocker)}
        onClick={() => (on ? put(false) : setAsking(true))}
        title={!on && s.live_blocker ? s.live_blocker : on ? "Turn live sending off" : "Turn live sending on"}
        className={cx("relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition disabled:cursor-not-allowed disabled:opacity-50", on ? "bg-emerald-600" : "bg-slate-300")}>
        <span className={cx("inline-block size-5 rounded-full bg-white shadow transition", on ? "translate-x-5" : "translate-x-0.5")} />
      </button>
      {!on && s.live_blocker && <span className="text-xs text-slate-500" data-testid="live-blocker">{s.live_blocker}</span>}
      {asking && (
        <Modal title="Turn on live email sending?" onClose={() => setAsking(false)}>
          <div className="space-y-3 text-sm" data-testid="live-confirm">
            <p>Emails you send from the Outreach page will go out <b>from your Gmail</b> and appear in your Sent folder.</p>
            <ul className="list-disc space-y-1 pl-5 text-slate-600">
              <li>Every email still opens a &quot;Send this email?&quot; check, and nothing goes out until you press Send now.</li>
              <li>At most 40 emails a day, one per job plus one follow-up.</li>
              <li>You can turn this off here at any time.</li>
            </ul>
            <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
              <Button variant="ghost" onClick={() => setAsking(false)}>Cancel</Button>
              <Button variant="primary" data-testid="live-confirm-on" disabled={busy} onClick={() => put(true)}>Turn on</Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
