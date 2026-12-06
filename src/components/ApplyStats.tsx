"use client";
import { useMemo, useState } from "react";
import { BarChart3, ChevronDown } from "lucide-react";
import { cx, todayIST } from "./ui";
import type { JobRow } from "./useJobs";

const istDay = (iso: string) => new Date(Date.parse(iso) + 5.5 * 36e5).toISOString().slice(0, 10);
const shift = (day: string, n: number) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
const AFTER = ["screening", "interview", "offer"];

/** Application progress for Home. Everything is derived from jobs with an applied date (set when a job moves to Applied). */
export function ApplyStats({ jobs }: { jobs: JobRow[] }) {
  const [open, setOpen] = useState(true);
  const s = useMemo(() => {
    const today = todayIST();
    const applied = jobs.filter((j) => j.applied_at);
    const days = applied.map((j) => istDay(j.applied_at!));
    const week = Array.from({ length: 7 }, (_, i) => shift(today, i - 6));
    const perDay = week.map((d) => ({ d, n: days.filter((x) => x === d).length }));
    const byPlatform = Object.entries(applied.reduce<Record<string, number>>((a, j) => { a[j.platform] = (a[j.platform] ?? 0) + 1; return a; }, {})).sort((a, b) => b[1] - a[1]);
    const stage = (k: string) => applied.filter((j) => j.stage === k).length;
    const responded = applied.filter((j) => AFTER.includes(j.stage) || j.stage === "rejected").length;
    const referralsSent = jobs.reduce((a, j) => a + j.referrals.filter((r) => r.status !== "to_contact").length, 0);
    const referralsReady = jobs.filter((j) => !j.archived && ["ready", "tailoring"].includes(j.stage)).reduce((a, j) => a + j.referrals.filter((r) => r.status === "to_contact").length, 0);
    return {
      total: applied.length, today: days.filter((d) => d === today).length,
      week: days.filter((d) => d >= week[0]).length, perDay, byPlatform,
      funnel: [["Applied, waiting", stage("applied")], ["Screening", stage("screening")], ["Interview", stage("interview")], ["Offer", stage("offer")], ["Rejected", stage("rejected")], ["Ghosted", stage("ghosted")]] as [string, number][],
      responseRate: applied.length ? Math.round((100 * responded) / applied.length) : 0,
      couldnt: jobs.filter((j) => j.stage === "blocked" && !j.archived).length, referralsSent, referralsReady,
    };
  }, [jobs]);
  const max = Math.max(1, ...s.perDay.map((x) => x.n));
  return <section className="mb-5 rounded-2xl border border-slate-200 bg-white" data-testid="apply-stats">
    <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-2 px-4 py-3 text-left">
      <BarChart3 className="size-4 text-indigo-600" /><span className="font-semibold">Applications</span>
      <span className="text-sm text-slate-500">· {s.today} today · {s.week} this week · {s.total} total</span>
      <ChevronDown className={cx("ml-auto size-4 text-slate-400 transition", open && "rotate-180")} />
    </button>
    {open && <div className="grid gap-4 border-t border-slate-100 p-4 md:grid-cols-4">
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Applied</p>
        <div className="mt-1 grid grid-cols-3 gap-2 text-center">
          {[["Today", s.today], ["7 days", s.week], ["Total", s.total]].map(([l, v]) => <div key={l} className="rounded-xl bg-slate-50 p-2" data-testid={`applied-${String(l).toLowerCase().replace(" ", "")}`}><p className="text-xl font-semibold">{v}</p><p className="text-xs text-slate-500">{l}</p></div>)}
        </div>
        <p className="mt-2 text-xs text-slate-500">Response rate {s.responseRate}% · couldn’t apply {s.couldnt}</p>
      </div>
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Last 7 days</p>
        <div className="mt-2 flex h-20 items-end gap-1.5" aria-label="Applications per day, last 7 days">
          {s.perDay.map((x) => <div key={x.d} className="flex flex-1 flex-col items-center gap-1" title={`${x.d}: ${x.n}`}>
            <span className="text-[10px] text-slate-500">{x.n || ""}</span>
            <div className="w-full rounded-t bg-indigo-500" style={{ height: `${(x.n / max) * 48}px`, minHeight: x.n ? 3 : 1, opacity: x.n ? 1 : 0.15 }} />
            <span className="text-[10px] text-slate-400">{new Date(x.d).toLocaleDateString("en-IN", { weekday: "narrow" })}</span>
          </div>)}
        </div>
      </div>
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">By platform</p>
        <ul className="mt-1 space-y-1 text-sm" data-testid="applied-by-platform">
          {s.byPlatform.length === 0 && <li className="text-slate-400">No applications yet</li>}
          {s.byPlatform.slice(0, 6).map(([p, n]) => <li key={p} className="flex items-center gap-2"><span className="w-24 truncate text-slate-600">{p}</span>
            <span className="h-2 rounded bg-sky-400" style={{ width: `${(n / s.total) * 100}%`, maxWidth: "60%" }} /><span className="text-xs text-slate-500">{n}</span></li>)}
        </ul>
      </div>
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Where they stand</p>
        <ul className="mt-1 space-y-0.5 text-sm">
          {s.funnel.map(([l, n]) => <li key={l} className="flex justify-between"><span className="text-slate-600">{l}</span><span className="font-medium">{n}</span></li>)}
        </ul>
        <p className="mt-2 text-xs text-slate-500">Referrals: {s.referralsSent} contacted · {s.referralsReady} ready to send</p>
      </div>
    </div>}
  </section>;
}
