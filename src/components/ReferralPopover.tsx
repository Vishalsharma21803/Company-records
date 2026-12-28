"use client";
import { useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, Send, UserRound, X } from "lucide-react";
import type { JobRow } from "./useJobs";
import { Button, copyText, cx, useToast } from "./ui";

const STATUS_LABEL: Record<string, string> = { to_contact: "Not contacted", sent: "Message sent", replied: "Replied", referred: "Referred ✓", no_reply: "No reply" };

export function ReferralButton({ job, onPatch, onOpenDrawer }: {
  job: JobRow; onPatch: (refId: string, data: { status?: string }, msg?: string) => void; onOpenDrawer: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; placeAbove: boolean } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const toast = useToast();
  const n = job.referrals.length;
  const sent = job.referrals.some((r) => r.status !== "to_contact");

  useEffect(() => {
    if (!open) return;
    const updatePos = () => {
      const rect = ref.current?.getBoundingClientRect();
      if (!rect) return;
      const panelW = Math.min(352, window.innerWidth - 32);
      const left = Math.max(16, Math.min(rect.right - panelW, window.innerWidth - panelW - 16));
      const spaceBelow = window.innerHeight - rect.bottom;
      const placeAbove = spaceBelow < 260 && rect.top > spaceBelow;
      const top = placeAbove ? Math.max(16, rect.top - 8) : Math.min(window.innerHeight - 16, rect.bottom + 8);
      setPos({ top, left, placeAbove });
    };
    updatePos();
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    window.addEventListener("resize", updatePos);
    window.addEventListener("scroll", updatePos, true);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
      window.removeEventListener("resize", updatePos);
      window.removeEventListener("scroll", updatePos, true);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref} onClick={(e) => e.stopPropagation()}>
      <Button size="sm" variant="secondary" onClick={() => setOpen((o) => !o)} data-testid="referral-btn"
        className={cx(n === 0 && "text-slate-400", sent && "ring-emerald-300 text-emerald-700")} title={n ? `${n} referral contact${n > 1 ? "s" : ""}` : "No referral contact yet"}>
        <UserRound className="size-3.5" />{n ? n : "–"}
      </Button>
      {open && pos && (
        <div
          role="dialog"
          aria-label="Referral contacts"
          style={{ top: pos.top, left: pos.left, transform: pos.placeAbove ? "translateY(-100%)" : undefined }}
          className="animate-fade-in fixed z-50 w-[22rem] max-w-[calc(100vw-2rem)] rounded-xl bg-white shadow-xl ring-1 ring-slate-200 p-3 text-left"
        >
          <div className="flex items-center justify-between mb-2">
            <p className="text-sm font-semibold">Outreach at {job.company}</p>
            <button onClick={() => setOpen(false)} className="p-1 rounded hover:bg-slate-100" aria-label="Close"><X className="size-4" /></button>
          </div>
          {n === 0 && (
            <div className="text-sm text-slate-500 py-2">
              No contact yet. Ask your AI to find referrals for this company, or add someone yourself.
              <div className="mt-2"><Button size="sm" onClick={() => { setOpen(false); onOpenDrawer(); }}>Add a contact</Button></div>
            </div>
          )}
          <div className="space-y-3 max-h-[60vh] overflow-auto scrollbar-thin">
            {job.referrals.map((r) => (
              <div key={r.id} className="rounded-lg border border-slate-200 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold">{r.name}{r.kind && r.kind !== "referral" && <span className="ml-1.5 rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">{r.kind === "recruiter" ? "Recruiter" : r.kind === "hiring_manager" ? "Hiring manager" : "Post author"}</span>}</p>
                    {r.title && <p className="text-xs text-slate-500">{r.title}</p>}
                  </div>
                  {r.linkedin_url && (
                    <a href={r.linkedin_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-[#0a66c2] hover:underline">
                      Profile <ExternalLink className="size-3" />
                    </a>
                  )}
                </div>
                {r.reason && <p className="mt-1 text-xs text-slate-500 italic">{r.reason}</p>}
                {(() => { const m = r.linkedin_message || r.message; return m ? <>
                  <p className="mt-2 whitespace-pre-wrap rounded-md bg-slate-50 p-2 text-xs leading-relaxed text-slate-700" data-testid="referral-message">{m}</p>
                  <div className="mt-2 flex items-center gap-2">
                    <Button size="sm" variant="primary" data-testid="copy-referral" onClick={async () => {
                      const ok = await copyText(m);
                      toast(ok ? (r.linkedin_message || !r.email ? "Message copied: paste it in LinkedIn" : "Email copied") : "Couldn't copy", ok);
                    }}><Copy className="size-3.5" />{r.linkedin_message || !r.email ? "Copy LinkedIn message" : "Copy email"}</Button>
                  </div></> : null; })()}
                <div className="mt-2 flex items-center gap-2">
                  {r.status === "to_contact" ? (
                    <Button size="sm" data-testid="mark-sent" onClick={() => onPatch(r.id, { status: "sent" }, `Marked as sent to ${r.name}`)}><Send className="size-3.5" />Mark sent</Button>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700"><Check className="size-3.5" />{STATUS_LABEL[r.status]}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
