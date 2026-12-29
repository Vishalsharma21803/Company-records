"use client";
import { useEffect, useMemo, useState } from "react";
import { BarChart3, ChevronDown, TrendingDown, TrendingUp } from "lucide-react";
import { cx, todayIST } from "./ui";
import type { JobRow } from "./useJobs";

const istDay = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t + 5.5 * 36e5).toISOString().slice(0, 10) : "";
};
const shift = (day: string, n: number) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
const OUTCOMES = [
  { key: "applied", label: "Waiting", color: "bg-sky-400" },
  { key: "screening", label: "Screening", color: "bg-violet-500" },
  { key: "interview", label: "Interview", color: "bg-indigo-500" },
  { key: "offer", label: "Offer", color: "bg-emerald-500" },
  { key: "rejected", label: "Rejected", color: "bg-rose-400" },
  { key: "ghosted", label: "No reply", color: "bg-slate-400" },
] as const;

/** Applications summary on Home: what you applied to, when, where, and what came back. Derived from each job's applied date. */
export function ApplyStats({ jobs }: { jobs: JobRow[] }) {
  const [open, setOpen] = useState(true);
  const [allPlatforms, setAllPlatforms] = useState(false);
  useEffect(() => {
    try {
      const saved = localStorage.getItem("applyStatsOpen");
      setOpen(saved ? saved === "1" : window.innerWidth >= 640);
    } catch {
      setOpen(window.innerWidth >= 640);
    }
  }, []);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try { localStorage.setItem("applyStatsOpen", next ? "1" : "0"); } catch { /* ignore */ }
  };
  const s = useMemo(() => {
    const today = todayIST();
    const applied = jobs.filter((j) => j.applied_at);
    const days = applied.map((j) => istDay(j.applied_at!));
    const span = Array.from({ length: 14 }, (_, i) => shift(today, i - 13));
    const perDay = span.map((d) => ({ d, n: days.filter((x) => x === d).length }));
    const week = days.filter((d) => d > shift(today, -7)).length;
    const lastWeek = days.filter((d) => d > shift(today, -14) && d <= shift(today, -7)).length;
    const byPlatform = Object.entries(applied.reduce<Record<string, number>>((a, j) => { a[j.platform] = (a[j.platform] ?? 0) + 1; return a; }, {})).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const outcome = OUTCOMES.map((o) => ({ ...o, n: applied.filter((j) => j.stage === o.key).length }));
    const heard = applied.filter((j) => ["screening", "interview", "offer", "rejected"].includes(j.stage)).length;
    const contacted = jobs.reduce((a, j) => a + j.referrals.filter((r) => r.status !== "to_contact").length, 0);
    const toSend = jobs.filter((j) => ["ready", "tailoring"].includes(j.stage)).reduce((a, j) => a + j.referrals.filter((r) => r.status === "to_contact").length, 0);
    return { total: applied.length, today: days.filter((d) => d === today).length, week, lastWeek, perDay, byPlatform, outcome,
      rate: applied.length ? Math.round((100 * heard) / applied.length) : 0, heard, contacted, toSend, todayKey: today };
  }, [jobs]);
  const max = Math.max(1, ...s.perDay.map((x) => x.n));
  const delta = s.week - s.lastWeek;
  const Kpi = ({ id, label, value, sub }: { id: string; label: string; value: string | number; sub?: React.ReactNode }) => (
    <div className="rounded-xl bg-slate-50 px-3 py-2.5" data-testid={id}>
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="text-2xl font-semibold tabular-nums leading-tight">{value}</p>
      {sub && <p className="text-xs text-slate-500">{sub}</p>}
    </div>
  );
  return <section className="mb-5 rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm" data-testid="apply-stats">
    <button type="button" onClick={toggle} aria-expanded={open} className="flex w-full items-center gap-2 px-4 py-3 text-left">
      <BarChart3 className="size-4 shrink-0 text-indigo-600" /><span className="font-semibold">Applications</span>
      <span className="truncate text-sm text-slate-500"><b className="font-semibold text-slate-700">{s.today}</b> today · <b className="font-semibold text-slate-700">{s.week}</b> this week · <b className="font-semibold text-slate-700">{s.total}</b> total</span>
      <ChevronDown className={cx("ml-auto size-4 shrink-0 text-slate-400 transition", open && "rotate-180")} />
    </button>
    {open && <div className="grid gap-4 border-t border-slate-100 p-4 lg:grid-cols-5">
      <div className="space-y-4 lg:col-span-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Kpi id="applied-today" label="Today" value={s.today} />
          <Kpi id="applied-7days" label="Last 7 days" value={s.week}
            sub={<span className={cx("inline-flex items-center gap-0.5", delta > 0 ? "text-emerald-700" : delta < 0 ? "text-rose-700" : "")}>
              {delta > 0 ? <TrendingUp className="size-3" /> : delta < 0 ? <TrendingDown className="size-3" /> : null}{delta === 0 ? "same as week before" : `${delta > 0 ? "+" : ""}${delta} vs week before`}</span>} />
          <Kpi id="applied-total" label="Total applied" value={s.total} />
          <Kpi id="applied-rate" label="Heard back" value={`${s.rate}%`} sub={`${s.heard} of ${s.total}`} />
        </div>
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Applications per day · last 14 days</p>
          <div className="flex h-32 items-end gap-1" role="img" aria-label={`Applications per day: ${s.perDay.map((x) => x.n).join(", ")}`}>
            {s.perDay.map((x) => <div key={x.d} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${x.d}: ${x.n}`}>
              <span className="text-[11px] tabular-nums text-slate-600">{x.n || ""}</span>
              <div className={cx("w-full rounded-t-md", x.d === s.todayKey ? "bg-indigo-600" : "bg-indigo-400/70", !x.n && "bg-slate-200")}
                style={{ height: x.n ? `${Math.max(6, (x.n / max) * 84)}px` : "3px" }} />
              <span className={cx("text-[10px] leading-none", x.d === s.todayKey ? "font-semibold text-indigo-700" : "text-slate-400")}>
                {new Date(x.d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", timeZone: "UTC" })}</span>
            </div>)}
          </div>
        </div>
      </div>
      <div className="space-y-4 lg:col-span-2">
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Where you applied</p>
          <ul className="space-y-1.5 text-sm" data-testid="applied-by-platform">
            {s.byPlatform.length === 0 && <li className="text-slate-400">No applications yet</li>}
            {(allPlatforms ? s.byPlatform : s.byPlatform.slice(0, 6)).map(([p, n]) => <li key={p} className="grid grid-cols-[6.5rem_1fr_3.5rem] items-center gap-2">
              <span className="truncate text-slate-700">{p}</span>
              <span className="h-2.5 overflow-hidden rounded-full bg-slate-100"><span className="block h-full rounded-full bg-sky-500" style={{ width: `${(n / s.total) * 100}%` }} /></span>
              <span className="text-right text-xs tabular-nums text-slate-600">{n} · {Math.round((n / s.total) * 100)}%</span>
            </li>)}
          </ul>
          {s.byPlatform.length > 6 && <button type="button" onClick={() => setAllPlatforms(!allPlatforms)}
            aria-expanded={allPlatforms} className="mt-2 rounded py-1 text-xs font-semibold text-indigo-700">
            {allPlatforms ? "Show fewer platforms" : `Show all ${s.byPlatform.length} platforms`}
          </button>}
        </div>
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">What happened next</p>
          <div className="flex h-3 overflow-hidden rounded-full bg-slate-100" aria-hidden>
            {s.outcome.filter((o) => o.n).map((o) => <span key={o.key} className={o.color} style={{ width: `${(o.n / Math.max(1, s.total)) * 100}%` }} />)}
          </div>
          <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
            {s.outcome.map((o) => <li key={o.key} className="flex items-center gap-1.5"><span className={cx("size-2 rounded-full", o.color)} /><span className="text-slate-600">{o.label}</span><span className="ml-auto font-semibold tabular-nums">{o.n}</span></li>)}
          </ul>
          <p className="mt-2 text-xs text-slate-500">Referral messages: {s.contacted} sent · {s.toSend} ready to send</p>
        </div>
      </div>
    </div>}
  </section>;
}
