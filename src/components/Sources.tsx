"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CircleDollarSign, Radar, Search, Send, Target } from "lucide-react";
import type { Insights, SourceRow } from "@/lib/insights";
import { SOURCE_COVERAGE } from "@/lib/source-coverage";
import { Shell } from "./Shell";
import { AddJobModal } from "./AddJobModal";
import { cx, fmtDateTime, todayIST } from "./ui";

const usd = (n: number | null) => (n === null ? "—" : n === 0 ? "$0" : n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);
const NO_TREG = new Set(["ATS watchlist", "Himalayas"]);
const ACCOUNT: Record<string, string> = { company: "New Treg ID", personal: "Personal Treg" };

function Card({ title, icon: Icon, children, testid, right }: { title: string; icon: typeof Radar; children: React.ReactNode; testid: string; right?: React.ReactNode }) {
  return (
    <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4" data-testid={testid}>
      <div className="mb-3 flex items-center gap-2"><Icon className="size-4 text-indigo-600" /><h2 className="font-semibold">{title}</h2>{right && <div className="ml-auto">{right}</div>}</div>
      {children}
    </section>
  );
}
function Kpi({ label, value, sub, testid }: { label: string; value: React.ReactNode; sub?: React.ReactNode; testid?: string }) {
  return <div className="min-w-0 border-l-2 border-slate-200 pl-2.5 py-1" data-testid={testid}><p className="text-xs font-medium text-slate-500">{label}</p><p className="text-2xl font-semibold tracking-tight tabular-nums leading-tight">{value}</p>{sub && <p className="text-xs text-slate-500">{sub}</p>}</div>;
}

/** Rules v4 scorecard: are we finding 15–25 verified fits a day, which sources earn them, what outreach went out, what Treg cost. */
export function SourcesPage({ data, slackThread, coverage = SOURCE_COVERAGE }: { data: Insights; slackThread?: string; coverage?: Record<string, string> }) {
  const { target, sources, outreach, spend, runs } = data;
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "verified" | "treg">("all");
  const [sort, setSort] = useState<"verified" | "found" | "name">("verified");
  const configured: SourceRow[] = Object.keys(coverage).filter((source) => !sources.some((row) => row.source === source))
    .map((source) => ({ source, found: 0, added: 0, verified: 0, ready: 0, applied: 0, responses: 0, cost_usd: null, unknown_charges: 0, cost_per_verified: null }));
  const visible = [...sources, ...configured].filter((source) =>
    `${source.source} ${coverage[source.source] || ""}`.toLowerCase().includes(query.trim().toLowerCase()) &&
    (filter === "all" || (filter === "verified" ? source.verified > 0 : source.cost_usd !== null || source.unknown_charges > 0))
  ).sort((a, b) => {
    if (sort === "name") return a.source.localeCompare(b.source);
    return b[sort] - a[sort] || b.added - a.added || Number(Boolean(b.recorded)) - Number(Boolean(a.recorded)) || a.source.localeCompare(b.source);
  });
  function spendLabel(row: SourceRow) {
    if (row.unknown_charges) return row.cost_usd === null ? "Unknown" : `${usd(row.cost_usd)} + unknown`;
    return row.cost_usd === null && NO_TREG.has(row.source) ? "free" : usd(row.cost_usd);
  }
  const today = todayIST();
  const status = target.today < target.min ? "short" : target.today <= target.max ? "met" : "overflow";
  const max = Math.max(target.max, ...target.days.map((d) => d.fits), 1);
  const goalPx = (target.min / max) * 96;
  return (
    <Shell onAdd={() => setAdding(true)} slackThread={slackThread}>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-2 border-b border-slate-200 pb-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-950">Sources</h1>
          <p className="text-sm text-slate-600">Verified jobs, outreach, and provider spend.</p>
        </div>
        <a href="#source-scorecard" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"><Radar className="size-3.5" />Jump to scorecard</a>
      </div>
      <div className="grid gap-3 lg:grid-cols-[1.25fr_1fr_1fr]">
        <Card title="Daily target" icon={Target} testid="target-card" right={<span data-testid="target-status" className={cx("rounded-full px-2 py-0.5 text-xs font-semibold",
          status === "short" ? "bg-amber-100 text-amber-900" : status === "met" ? "bg-emerald-100 text-emerald-800" : "bg-indigo-100 text-indigo-800")}>
          {status === "short" ? `${target.min - target.today} short today` : status === "met" ? "On target" : "Above target"}</span>}>
          <div className="grid grid-cols-2 gap-2">
            <Kpi label="Verified fits today" value={<span data-testid="target-today">{target.today}</span>} sub={`Goal ${target.min}–${target.max} a day`} />
            <Kpi label="Last 14 days" value={target.days.reduce((a, d) => a + d.fits, 0)} sub={(() => { const n = target.days.filter((d) => d.fits >= target.min).length; return `${n} day${n === 1 ? "" : "s"} on target`; })()} />
          </div>
          <div className="relative mt-3 flex h-28 items-end gap-1" role="img" aria-label={`Verified fits per day: ${target.days.map((d) => d.fits).join(", ")}`} data-testid="target-chart">
            <div className="pointer-events-none absolute inset-x-0 border-t border-dashed border-emerald-500/70" style={{ bottom: `${goalPx + 14}px` }} title={`Goal: ${target.min}`} />
            {target.days.map((d) => (
              <div key={d.day} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${d.day}: ${d.fits}`}>
                <span className="text-[10px] tabular-nums text-slate-600">{d.fits || ""}</span>
                <div className={cx("w-full rounded-t", !d.fits ? "bg-slate-200" : d.fits >= target.min ? "bg-emerald-500" : "bg-amber-400", d.day === today && "ring-2 ring-indigo-500")} style={{ height: d.fits ? `${Math.max(5, (d.fits / max) * 96)}px` : "3px" }} />
                <span className={cx("text-[10px] leading-none", d.day === today ? "font-semibold text-indigo-700" : "text-slate-400")}>{Number(d.day.slice(8))}</span>
              </div>
            ))}
          </div>
        </Card>

        <Card title="Outreach" icon={Send} testid="outreach-card">
          <div className="grid grid-cols-2 gap-2">
            <Kpi label="Hiring contacts" value={outreach.hiring_contacts} sub={`${outreach.emails_found} with a work email`} testid="kpi-hiring" />
            <Kpi label="Messages sent" value={outreach.sent} sub={`${outreach.contacts} contacts found`} testid="kpi-sent" />
            <Kpi label="Replies" value={outreach.replied} sub={outreach.sent ? `${Math.round((100 * outreach.replied) / outreach.sent)}% of sent` : "—"} />
            <Kpi label="Referred" value={outreach.referred} sub={outreach.due ? <span className="font-medium text-rose-700">{outreach.due} follow-up{outreach.due > 1 ? "s" : ""} due</span> : "No follow-ups due"} testid="kpi-referred" />
          </div>
        </Card>

        <Card title="Treg spend" icon={CircleDollarSign} testid="spend-card">
          <div className="grid grid-cols-2 gap-2">
            <Kpi label="Today" value={<span data-testid="spend-today">{usd(spend.today)}</span>} />
            <Kpi label="This month" value={<span data-testid="spend-month">{usd(spend.month)}</span>} sub={`${spend.calls_month} calls`} />
          </div>
          <ul className="mt-3 space-y-1 text-sm" data-testid="spend-accounts">
            {spend.by_account.map((a) => <li key={a.account} className="flex justify-between"><span>{ACCOUNT[a.account] ?? a.account}</span><span className="tabular-nums">{usd(a.usd)} · {a.calls} calls</span></li>)}
            {spend.by_workstream.length > 0 && <li className="pt-1 text-xs text-slate-500">By work: {spend.by_workstream.map((w) => `${w.workstream} ${usd(w.usd)}`).join(" · ")}</li>}
            {spend.unknown_month > 0 && <li className="text-xs text-amber-800" data-testid="spend-unknown">{spend.unknown_month} call{spend.unknown_month > 1 ? "s" : ""} this month had no charge reported (counted as unknown, not $0)</li>}
          </ul>
        </Card>
      </div>

      <div className="mt-4 space-y-4">
      <div id="source-scorecard" className="scroll-mt-16">
      <Card title="Source scorecard · last 30 days" icon={Radar} testid="scorecard">
        <p className="mb-3 text-xs text-slate-600">Configured discovery routes and recorded activity. A dash means no measurement is available.</p>
          <div className="mb-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:flex sm:flex-wrap">
            <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-slate-600 sm:max-w-60">
              <Search className="size-3.5 shrink-0" />
              <input type="search" aria-label="Search sources" placeholder="Search sources" value={query} onChange={(event) => setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent text-sm focus-visible:outline-indigo-500" />
            </label>
            <div className="order-last col-span-2 w-fit flex gap-0.5 rounded-lg border border-slate-200 bg-slate-50 p-0.5 sm:order-none" role="group" aria-label="Filter sources">
              {([["all", "All"], ["verified", "Verified fits"], ["treg", "Treg usage"]] as const).map(([id, label]) => (
                <button type="button" key={id} aria-pressed={filter === id} onClick={() => setFilter(id)} className={cx("rounded-md px-2 py-1 text-xs font-medium", filter === id ? "bg-white text-indigo-700 ring-1 ring-slate-200" : "text-slate-600 hover:bg-slate-100")}>{label}</button>
              ))}
            </div>
            <select aria-label="Sort sources" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)} className="ml-auto rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700">
              <option value="verified">Most verified</option><option value="found">Most found</option><option value="name">Source name</option>
            </select>
          </div>
          {visible.length ? <>
          <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 sm:hidden" aria-label="Source activity">
            {visible.map((s) => <li key={s.source} className="px-3 py-2">
              <details>
                <summary className="cursor-pointer text-sm font-semibold">{s.source}
                  {coverage[s.source] && <span className="block pl-4 text-xs font-normal text-slate-500">{coverage[s.source]}</span>}
                  {!s.recorded && <span className="block pl-4 text-xs font-normal text-slate-500">No recorded activity</span>}
                </summary>
                <dl className="mt-2 grid grid-cols-2 gap-2 pl-4 text-xs">
                  {([["Found", s.had_run ? s.found : "—"], ["Added", s.added], ["Verified fits", s.verified], ["Ready now", s.ready], ["Applied", s.applied], ["Responses", s.responses], ["Treg cost", spendLabel(s)], ["Per verified fit", usd(s.cost_per_verified)]] as const).map(([label, value]) =>
                    <div key={label}><dt className="text-slate-500">{label}</dt><dd className="font-semibold tabular-nums">{value}</dd></div>)}
                </dl>
              </details>
            </li>)}
          </ul>
          <div className="hidden overflow-x-auto rounded-lg border border-slate-200 sm:block">

            <table className="w-full min-w-[640px] text-sm" data-testid="scorecard-table">
              <thead><tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-600">
                <th scope="col" className="py-2 pl-3 pr-2">Source</th><th className="px-2 text-right">Found</th><th className="px-2 text-right">Added</th><th className="px-2 text-right">Verified fits</th>
                <th className="px-2 text-right">Ready now</th><th className="px-2 text-right">Applied</th><th className="px-2 text-right">Responses</th><th className="px-2 text-right">Treg cost</th><th className="px-3 text-right">Per verified fit</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {visible.map((s) => (
                  <tr key={s.source} data-testid="scorecard-row" data-source={s.source} className="hover:bg-slate-50">
                    <th scope="row" className="py-2 pl-3 pr-2 text-left font-medium">
                      {s.source}
                      {coverage[s.source] && <span className="block text-xs font-normal text-slate-500">{coverage[s.source]}</span>}
                      {!s.recorded && <span className="block text-xs font-normal text-slate-500">No recorded activity</span>}
                    </th>
                    <td className="px-2 text-right tabular-nums text-slate-600">{s.had_run ? s.found : "—"}</td>
                    <td className="px-2 text-right tabular-nums">{s.added}</td>
                    <td className="px-2 text-right tabular-nums font-semibold text-emerald-700">{s.verified}</td>
                    <td className="px-2 text-right tabular-nums">{s.ready}</td>
                    <td className="px-2 text-right tabular-nums">{s.applied}</td>
                    <td className="px-2 text-right tabular-nums">{s.responses}</td>
                    <td className="px-2 text-right tabular-nums">{spendLabel(s)}</td>
                    <td className="px-3 text-right tabular-nums">{s.cost_per_verified === null ? (s.cost_usd === null && s.verified && !s.unknown_charges && NO_TREG.has(s.source) ? "$0" : "—") : usd(s.cost_per_verified)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div></> : <p role="status" className="rounded-lg bg-slate-50 px-3 py-3 text-sm text-slate-600">No sources match your filters.</p>}
      </Card>
      </div>

      <Card title="Recent runs" icon={Target} testid="runs-card">
        {!runs.length ? <p className="text-sm text-slate-500">No discovery runs have been logged here yet.</p> : (
          <ul className="divide-y divide-slate-100 text-sm" data-testid="runs-list">
            {runs.map((r) => (
              <li key={r.run_id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2">
                <span className="font-medium tabular-nums">{r.finished_at ? fmtDateTime(r.finished_at) : r.run_id}</span>
                <span className="text-slate-600"><b className="font-semibold text-slate-800">{r.verified_fits}</b> verified fits</span>
                {r.expanded && <span className="rounded bg-indigo-50 px-1.5 text-xs text-indigo-700">with expansion pass</span>}
                <span className="text-slate-500">Treg {usd(r.cost_usd)}</span>
                {r.errors.length > 0 && <span className="w-full text-xs text-amber-800">{r.errors.slice(0, 3).join(" · ")}{r.errors.length > 3 ? ` · +${r.errors.length - 3} more` : ""}</span>}
              </li>
            ))}
          </ul>
        )}
      </Card>
      </div>
      {adding && <AddJobModal onClose={() => setAdding(false)} onAdded={() => { setAdding(false); router.push("/?view=saved"); }} />}
    </Shell>
  );
}
