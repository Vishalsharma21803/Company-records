"use client";
import { useMemo, useRef, useState } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Loader2, Paperclip, Send, Square, XCircle } from "lucide-react";
import { isAppliedStage } from "@/lib/stages";
import { Modal } from "./Modal";
import type { SendTarget } from "./SendEmailDialog";
import { Button, cx, useToast } from "./ui-extra";

type ItemResult = { state: "idle" | "sending" | "sent" | "failed" | "skipped"; error?: string };

const RUN_WIDE_STOP_CODES = new Set(["daily_cap", "live_disabled", "mode_changed"]);

export function SendAllEmailsDialog({
  targets,
  skippedSameJob = 0,
  skippedMissingResume = 0,
  skippedEmptyMessage = 0,
  kind,
  mode,
  liveOffOnProd = false,
  sentToday,
  cap,
  onClose,
  onDone,
}: {
  targets: SendTarget[];
  skippedSameJob?: number;
  skippedMissingResume?: number;
  skippedEmptyMessage?: number;
  kind: "first" | "followup";
  mode: "live" | "capture";
  liveOffOnProd?: boolean;
  sentToday: number;
  cap: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  // Snapshot targets on mount so background reload() after sending never removes rows from the summary view.
  const [snapshotTargets] = useState(targets);
  const remaining = Math.max(0, cap - sentToday);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set(snapshotTargets.slice(0, remaining).map((t) => t.referral_id)));
  const [confirmRisky, setConfirmRisky] = useState(false);
  const [confirmNotApplied, setConfirmNotApplied] = useState(false);
  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0, sent: 0, failed: 0 });
  const [results, setResults] = useState<Record<string, ItemResult>>({});
  const [stopError, setStopError] = useState("");
  const stopRef = useRef(false);
  const inFlightRef = useRef(false);

  const selectedTargets = useMemo(() => snapshotTargets.filter((t) => selectedIds.has(t.referral_id)), [snapshotTargets, selectedIds]);
  const riskySelected = useMemo(
    () => selectedTargets.filter((t) => !["verified", "published"].includes(String(t.email_status))),
    [selectedTargets],
  );
  const notAppliedSelected = useMemo(
    () => selectedTargets.filter((t) => (t.job_stage ? !isAppliedStage(t.job_stage) : false)),
    [selectedTargets],
  );
  const overCap = selectedTargets.length > remaining;
  const canStart =
    !running &&
    !finished &&
    !liveOffOnProd &&
    selectedTargets.length > 0 &&
    !overCap &&
    (riskySelected.length === 0 || confirmRisky) &&
    (notAppliedSelected.length === 0 || confirmNotApplied);

  function toggleOne(id: string) {
    if (running || finished) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function uncheckRisky() {
    if (running || finished) return;
    const riskyIds = new Set(riskySelected.map((t) => t.referral_id));
    setSelectedIds((prev) => new Set([...prev].filter((id) => !riskyIds.has(id))));
  }

  function uncheckNotApplied() {
    if (running || finished) return;
    const unappliedIds = new Set(notAppliedSelected.map((t) => t.referral_id));
    setSelectedIds((prev) => new Set([...prev].filter((id) => !unappliedIds.has(id))));
  }

  async function runBatch() {
    if (!canStart || inFlightRef.current) return;
    inFlightRef.current = true;
    stopRef.current = false;
    setRunning(true);
    setStopError("");
    const batch = [...selectedTargets];
    setProgress({ done: 0, total: batch.length, sent: 0, failed: 0 });
    let sent = 0;
    let failed = 0;
    let haltedEarly = false;

    for (let idx = 0; idx < batch.length; idx++) {
      const t = batch[idx];
      if (stopRef.current || haltedEarly) {
        setResults((prev) => ({ ...prev, [t.referral_id]: { state: "skipped", error: haltedEarly ? "Stopped after error" : "Stopped by you" } }));
        continue;
      }
      setResults((prev) => ({ ...prev, [t.referral_id]: { state: "sending" } }));
      const needsRisky = !["verified", "published"].includes(String(t.email_status));
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 65_000);
      try {
        const r = await fetch("/api/outreach/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: ctrl.signal,
          body: JSON.stringify({
            referral_id: t.referral_id,
            kind: t.kind,
            subject: t.subject,
            body: t.body,
            confirm: true,
            expected_mode: mode,
            confirm_risky: needsRisky ? true : undefined,
          }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) {
          failed++;
          const errMsg = d.error || `Couldn't send (HTTP ${r.status})`;
          setResults((prev) => ({ ...prev, [t.referral_id]: { state: "failed", error: errMsg } }));
          if (RUN_WIDE_STOP_CODES.has(String(d.code))) {
            setStopError(errMsg);
            haltedEarly = true;
          }
        } else {
          sent++;
          setResults((prev) => ({ ...prev, [t.referral_id]: { state: "sent" } }));
        }
      } catch (e) {
        let serverStatus: "sent" | "sending" | "failed" | "none" = "none";
        const qs = new URLSearchParams({ referral_id: t.referral_id, kind: t.kind });
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const check = await fetch(`/api/outreach/send?${qs}`, { cache: "no-store" });
            if (check.ok) {
              const data = (await check.json()) as { status?: "sent" | "sending" | "failed" | "none" };
              serverStatus = data.status ?? "none";
              if (serverStatus === "sending" && attempt === 0) {
                await new Promise((res) => setTimeout(res, 1200));
                continue;
              }
            }
          } catch {
            /* ignore */
          }
          break;
        }
        if (serverStatus === "sent") {
          sent++;
          setResults((prev) => ({ ...prev, [t.referral_id]: { state: "sent" } }));
        } else if (serverStatus === "sending") {
          failed++;
          setResults((prev) => ({ ...prev, [t.referral_id]: { state: "failed", error: "Still finishing on server — check Waiting / Gmail Sent before retrying" } }));
        } else {
          failed++;
          const msg = e instanceof Error && e.name === "AbortError" ? "Timed out (65s)" : (e instanceof Error ? e.message : "Network error");
          setResults((prev) => ({ ...prev, [t.referral_id]: { state: "failed", error: `Connection error (${msg}) — not sent` } }));
        }
      } finally {
        clearTimeout(timer);
      }
      setProgress({ done: idx + 1, total: batch.length, sent, failed });
    }

    inFlightRef.current = false;
    setRunning(false);
    setFinished(true);
    onDone();
    if (sent > 0) {
      toast(
        mode === "live"
          ? `Sent ${sent} of ${batch.length} email${batch.length === 1 ? "" : "s"}${failed ? ` (${failed} failed)` : ""}`
          : `Test mode: recorded ${sent} of ${batch.length} email${batch.length === 1 ? "" : "s"} (not sent)`,
      );
    } else if (failed > 0) {
      toast(`Couldn't send emails (${failed} failed)`, false);
    }
  }

  const labelWord = kind === "followup" ? "follow-up" : "email";
  const labelPlural = kind === "followup" ? "follow-ups" : "emails";

  return (
    <Modal title={kind === "followup" ? "Send all follow-ups?" : "Send all emails?"} onClose={() => { if (!running) onClose(); }}>
      <div className="space-y-3" data-testid="send-all-dialog">
        <div
          className={cx(
            "flex items-start gap-2 rounded-lg px-3 py-2 text-sm",
            mode === "live" ? "bg-amber-50 text-amber-900 ring-1 ring-amber-200" : "bg-slate-100 text-slate-700",
          )}
          data-testid="send-all-mode"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          {mode === "live" ? (
            <span>
              This sends <b>{selectedTargets.length} real {selectedTargets.length === 1 ? labelWord : labelPlural} from your Gmail</b> with your résumé PDF attached. It can&apos;t be undone.
            </span>
          ) : liveOffOnProd ? (
            <span>
              <b>Live email sending is off.</b> Turn on the live switch at the top of Outreach before sending real emails.
            </span>
          ) : (
            <span>
              <b>Test mode:</b> No emails are delivered. Test databases record each attempt.
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <span data-testid="send-all-count">
            Selected: <b>{selectedTargets.length}</b> of {snapshotTargets.length} · Emails today:{" "}
            <b className={cx(overCap && "text-rose-700")}>
              {sentToday}/{cap}
            </b>{" "}
            ({remaining} left)
          </span>
          {!running && !finished && snapshotTargets.length > 1 && (
            <div className="flex gap-2">
              <button
                type="button"
                className="text-indigo-700 hover:underline"
                onClick={() => setSelectedIds(new Set(snapshotTargets.slice(0, remaining).map((t) => t.referral_id)))}
              >
                Select all{snapshotTargets.length > remaining ? ` (${remaining})` : ""}
              </button>
              <button type="button" className="text-slate-500 hover:underline" onClick={() => setSelectedIds(new Set())}>
                Clear
              </button>
            </div>
          )}
        </div>

        {(skippedSameJob > 0 || skippedMissingResume > 0 || skippedEmptyMessage > 0 || snapshotTargets.length > remaining) && (
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600" data-testid="send-all-skipped-note">
            {[
              skippedSameJob > 0 && `${skippedSameJob} skipped (one email per job per contact type)`,
              skippedMissingResume > 0 && `${skippedMissingResume} skipped (no résumé PDF attached)`,
              skippedEmptyMessage > 0 && `${skippedEmptyMessage} skipped (no email draft yet)`,
              snapshotTargets.length > remaining && `capped to ${remaining} remaining under the ${cap}/day limit`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}

        <ul className="max-h-64 space-y-1.5 overflow-y-auto pr-1" data-testid="send-all-list">
          {snapshotTargets.map((t) => {
            const checked = selectedIds.has(t.referral_id);
            const applied = t.job_stage ? isAppliedStage(t.job_stage) : true;
            const risky = !["verified", "published"].includes(String(t.email_status));
            const res = results[t.referral_id];
            return (
              <li
                key={t.referral_id}
                data-testid="send-all-row"
                data-status={res?.state ?? "idle"}
                className={cx(
                  "flex items-start gap-2 rounded-lg border px-2.5 py-2 text-xs",
                  res?.state === "sent"
                    ? "border-emerald-200 bg-emerald-50/50"
                    : res?.state === "failed"
                      ? "border-rose-200 bg-rose-50/50"
                      : "border-slate-200 bg-white",
                )}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={running || finished}
                  onChange={() => toggleOne(t.referral_id)}
                  aria-label={`Select ${t.name}`}
                  className="mt-0.5 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-slate-900">{t.name}</span>
                    <span className="truncate text-slate-500">&lt;{t.email}&gt;</span>
                    {!applied && (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 ring-1 ring-amber-200">
                        <AlertCircle className="size-2.5" />
                        Not applied
                      </span>
                    )}
                    {risky && (
                      <span className="rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800 ring-1 ring-rose-200">
                        {t.email_status === "catch_all" ? "Catch-all" : "Unverified"}
                      </span>
                    )}
                  </div>
                  <p className="truncate text-slate-600">
                    {t.job_title} · <b>{t.company}</b>
                  </p>
                  <p className="flex items-center gap-1 text-[11px] text-slate-500">
                    <Paperclip className="size-3 shrink-0" />
                    <span className="truncate">{t.attachment}</span>
                  </p>
                  {res?.error && <p className="mt-0.5 font-medium text-rose-700">{res.error}</p>}
                </div>
                <div className="shrink-0 pt-0.5">
                  {res?.state === "sending" && <Loader2 className="size-4 animate-spin text-indigo-600" />}
                  {res?.state === "sent" && <CheckCircle2 className="size-4 text-emerald-600" />}
                  {res?.state === "failed" && <XCircle className="size-4 text-rose-600" />}
                  {res?.state === "skipped" && <span className="text-[11px] text-slate-400">Skipped</span>}
                </div>
              </li>
            );
          })}
        </ul>

        {!running && !finished && notAppliedSelected.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50/70 px-3 py-2 text-xs text-amber-950 ring-1 ring-amber-200">
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                data-testid="bulk-confirm-not-applied"
                checked={confirmNotApplied}
                onChange={(e) => setConfirmNotApplied(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Include <b>{notAppliedSelected.length}</b> {notAppliedSelected.length === 1 ? "email" : "emails"} for jobs not applied to yet.
              </span>
            </label>
            <button type="button" data-testid="bulk-skip-not-applied" onClick={uncheckNotApplied} className="font-semibold text-indigo-700 hover:underline">
              Uncheck not-applied ({notAppliedSelected.length})
            </button>
          </div>
        )}

        {!running && !finished && riskySelected.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-900 ring-1 ring-rose-200">
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                data-testid="bulk-confirm-risky"
                checked={confirmRisky}
                onChange={(e) => setConfirmRisky(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Include <b>{riskySelected.length}</b> unconfirmed / catch-all {riskySelected.length === 1 ? "address" : "addresses"} (may bounce).
              </span>
            </label>
            <button type="button" data-testid="bulk-skip-risky" onClick={uncheckRisky} className="font-semibold text-indigo-700 hover:underline">
              Uncheck unconfirmed ({riskySelected.length})
            </button>
          </div>
        )}

        {overCap && !running && !finished && (
          <p className="text-xs font-semibold text-rose-700" role="alert">
            Only {remaining} email{remaining === 1 ? "" : "s"} left under today&apos;s {cap}/day limit. Uncheck {selectedTargets.length - remaining} to continue.
          </p>
        )}

        {(running || finished) && (
          <div className="space-y-1.5 rounded-lg bg-slate-50 px-3 py-2 text-xs" data-testid="send-all-progress">
            <div className="flex items-center justify-between font-medium text-slate-700">
              <span>
                {running
                  ? `Sending ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…`
                  : `Finished: ${progress.sent} sent${progress.failed ? ` · ${progress.failed} failed` : ""}`}
              </span>
              <span className="tabular-nums">
                {progress.done}/{progress.total}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-slate-200">
              <div
                className={cx("h-full transition-all", progress.failed > 0 && progress.sent === 0 ? "bg-rose-500" : "bg-indigo-600")}
                style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%` }}
              />
            </div>
            {stopError && <p className="font-medium text-rose-700" role="alert">{stopError}</p>}
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
          {running ? (
            <Button variant="danger" data-testid="send-all-stop" onClick={() => { stopRef.current = true; }}>
              <Square className="size-3.5" />
              Stop
            </Button>
          ) : finished ? (
            <Button variant="primary" data-testid="send-all-done" onClick={onClose}>
              Done
            </Button>
          ) : (
            <>
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button variant="primary" data-testid="send-all-now" disabled={!canStart} onClick={runBatch}>
                <Send className="size-4" />
                Send all {selectedTargets.length} {selectedTargets.length === 1 ? labelWord : labelPlural}
              </Button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
