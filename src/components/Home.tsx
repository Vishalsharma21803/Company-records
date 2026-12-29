"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlarmClock, Archive, CalendarDays, CheckCircle2, FileText, Inbox, Search, ShieldAlert, UserRound } from "lucide-react";
import { STAGES, TERMINAL_STAGES } from "@/lib/stages";
import { byFit, byReadyFit } from "@/lib/fit";
import { isOriginalResume, isTailoredResume } from "@/lib/resume-kind";
import { AddJobModal } from "./AddJobModal";
import { ApplyStats } from "./ApplyStats";
import { StatStrip } from "./StatStrip";
import { Drawer } from "./Drawer";
import { JobTable } from "./JobTable";
import { InstructionBox } from "./InstructionBox";
import { Shell } from "./Shell";
import { cx, dateKeyIST, inputCls, relDay, scrapedDayOptions, todayIST } from "./ui";
import { useJobs, type JobRow } from "./useJobs";

const selectCls = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500";

const VIEWS = [
  { key: "active", label: "All active" },
  { key: "ready", label: "Ready to apply" },
  { key: "applied", label: "Applied" },
  { key: "blocked", label: "Couldn’t apply" },
  { key: "tailoring", label: "Tailoring" },
  { key: "verify", label: "To verify" },
  { key: "saved", label: "Saved" },
  { key: "process", label: "In process" },
  { key: "closed", label: "Closed" },
] as const;

export function Home({ initial, unmatched, slackThread }: { initial: JobRow[]; unmatched: number; slackThread?: string }) {
  const { jobs, reload, patchJob, patchReferral } = useJobs(initial);
  const [view, setView] = useState<string>("active");
  const [q, setQ] = useState("");
  const [platform, setPlatform] = useState("");
  const [cvFilter, setCvFilter] = useState<"all" | "tailored" | "original">("all");
  const [verifyDay, setVerifyDay] = useState("all");
  const [sort, setSort] = useState("best");
  const [page, setPage] = useState(1);
  const [showArchived, setShowArchived] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const router = useRouter();
  const goInbox = () => router.push("/inbox?tab=action");
  const [unmatchedCount] = useState(unmatched);
  useEffect(() => { const v = new URLSearchParams(window.location.search).get("view"); if (v) setView(v); }, []);
  const today = todayIST();

  const live = jobs.filter((j) => !j.archived);
  const due = live.filter((j) => j.follow_up_at && j.follow_up_at <= today && !TERMINAL_STAGES.includes(j.stage as never));
  const toVerify = useMemo(() => jobs.filter((j) => !j.archived && j.stage === "verify"), [jobs]);
  const readyJobs = useMemo(() => jobs.filter((j) => !j.archived && j.stage === "ready"), [jobs]);
  const toContact = live.filter((j) => ["tailoring", "ready", "saved"].includes(j.stage) && j.referrals.some((r) => r.status === "to_contact"));

  const verifyDays = useMemo(() => scrapedDayOptions(toVerify), [toVerify]);
  const readyCvCounts = useMemo(() => ({
    all: readyJobs.length,
    tailored: readyJobs.filter(isTailoredResume).length,
    original: readyJobs.filter(isOriginalResume).length,
  }), [readyJobs]);


  const platforms = useMemo(() => [...new Set(jobs.map((j) => j.platform))].sort(), [jobs]);
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    let r = jobs.filter((j) => (showArchived ? j.archived : !j.archived));
    if (!showArchived) {
      r = r.filter((j) => {
        switch (view) {
          case "active": return !TERMINAL_STAGES.includes(j.stage as never);
          case "process": return ["screening", "interview"].includes(j.stage);
          case "closed": return TERMINAL_STAGES.includes(j.stage as never);
          case "due": return due.some((d) => d.id === j.id);
          case "mail": return j.new_emails > 0;
          default: return j.stage === view;
        }
      });
    }
    if (!showArchived && view === "verify" && verifyDay !== "all") {
      r = r.filter((j) => dateKeyIST(j.created_at) === verifyDay);
    }
    if (!showArchived && view === "ready" && cvFilter !== "all") {
      r = r.filter((j) => (cvFilter === "tailored" ? isTailoredResume(j) : isOriginalResume(j)));
    }
    if (platform) r = r.filter((j) => j.platform === platform);
    if (s) r = r.filter((j) => `${j.company} ${j.title} ${j.location ?? ""} ${j.notes ?? ""}`.toLowerCase().includes(s));
    const order = STAGES.map((x) => x.key) as string[];
    const by: Record<string, (a: JobRow, b: JobRow) => number> = {
      best: view === "ready" && !showArchived ? byReadyFit : (a, b) => byFit(a, b) || b.updated_at.localeCompare(a.updated_at),
      priority: (a, b) => (a.priority ?? 9) - (b.priority ?? 9) || order.indexOf(b.stage) - order.indexOf(a.stage) || (b.match_pct ?? 0) - (a.match_pct ?? 0),
      match: (a, b) => (b.match_pct ?? -1) - (a.match_pct ?? -1),
      posted: (a, b) => (b.posted_at ?? "").localeCompare(a.posted_at ?? ""),
      followup: (a, b) => (a.follow_up_at ?? "9999").localeCompare(b.follow_up_at ?? "9999"),
      updated: (a, b) => b.updated_at.localeCompare(a.updated_at),
    };
    return [...r].sort(by[sort]);
  }, [jobs, view, q, platform, cvFilter, verifyDay, sort, showArchived, due]);

  const PAGE = 25;
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  useEffect(() => { setPage(1); }, [view, q, platform, cvFilter, verifyDay, sort, showArchived]);
  useEffect(() => { if (view !== "verify") setVerifyDay("all"); if (view !== "ready") setCvFilter("all"); }, [view]);
  const cur = Math.min(page, pages);
  const shown = filtered.slice((cur - 1) * PAGE, cur * PAGE);
  const counts = (k: string) => live.filter((j) => {
    if (k === "active") return !TERMINAL_STAGES.includes(j.stage as never);
    if (k === "process") return ["screening", "interview"].includes(j.stage);
    if (k === "closed") return TERMINAL_STAGES.includes(j.stage as never);
    return j.stage === k;
  }).length;
  const open = jobs.find((j) => j.id === openId) ?? null;

  return (
    <Shell onAdd={() => setAdding(true)} slackThread={slackThread}>
      <StatStrip jobs={jobs} unmatched={unmatchedCount} active={view}
        onSelect={(k) => { if (k === "mail") { goInbox(); return; } setShowArchived(false); setView(k); }} />

      <div className="flex flex-wrap items-end justify-between gap-2 mb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Today</h1>
          <p className="text-sm text-slate-500" suppressHydrationWarning>{new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" })} · {live.length} jobs tracked</p>
        </div>
      </div>

      <InstructionBox />
      <ApplyStats jobs={live} />

      {(due.length > 0 || toVerify.length > 0 || toContact.length > 0 || unmatchedCount > 0) && (
        <section className="mb-5 rounded-2xl bg-gradient-to-r from-amber-50 to-rose-50 ring-1 ring-amber-200/70 p-4" data-testid="attention">
          <p className="text-sm font-semibold text-amber-900 mb-2">Needs attention</p>
          <div className="flex flex-wrap gap-2">
            {toVerify.length > 0 && (
              <button onClick={() => { setShowArchived(false); setView("verify"); }} data-testid="attention-verify"
                className="inline-flex items-center gap-1.5 rounded-full bg-fuchsia-600 px-3 py-1 text-xs font-semibold text-white shadow-sm hover:bg-fuchsia-700">
                <ShieldAlert className="size-3.5" />{toVerify.length} job{toVerify.length > 1 ? "s" : ""} to verify
              </button>
            )}
            {due.map((j) => (
              <button key={j.id} onClick={() => setOpenId(j.id)} className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-medium ring-1 ring-rose-200 text-rose-700 hover:bg-rose-50">
                <AlarmClock className="size-3.5" />Follow up {j.company} · {relDay(j.follow_up_at)}
              </button>
            ))}
            {toContact.slice(0, 8).map((j) => (
              <button key={j.id + "r"} onClick={() => setOpenId(j.id)} className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-medium ring-1 ring-indigo-200 text-indigo-700 hover:bg-indigo-50">
                <UserRound className="size-3.5" />Ask for a referral at {j.company}
              </button>
            ))}
            {unmatchedCount > 0 && <button onClick={() => goInbox()} className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-medium ring-1 ring-amber-200 text-amber-800 hover:bg-amber-50"><Inbox className="size-3.5" />{unmatchedCount} email{unmatchedCount > 1 ? "s" : ""} need{unmatchedCount > 1 ? "" : "s"} your action (not linked to a job)</button>}
          </div>
        </section>
      )}

      <section className="mb-3 space-y-3">
        <div className="flex gap-1 overflow-x-auto scrollbar-thin rounded-xl bg-white p-1 ring-1 ring-slate-200 shadow-sm w-full sm:w-fit sm:max-w-full" role="tablist" data-testid="views">
          {VIEWS.map((v) => {
            const activeTab = !showArchived && view === v.key;
            const n = counts(v.key);
            const highlightVerify = v.key === "verify" && n > 0;
            return (
              <button key={v.key} role="tab" aria-selected={activeTab} onClick={() => { setShowArchived(false); setView(v.key); }}
                className={cx("whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium",
                  activeTab ? (v.key === "verify" ? "bg-fuchsia-600 text-white" : "bg-indigo-600 text-white")
                    : highlightVerify ? "bg-fuchsia-50 text-fuchsia-800 ring-1 ring-inset ring-fuchsia-200 hover:bg-fuchsia-100"
                    : "text-slate-600 hover:bg-slate-100")}>
                {v.label}<span className={cx("ml-1.5 text-xs",
                  activeTab ? (v.key === "verify" ? "text-fuchsia-100" : "text-indigo-200")
                    : highlightVerify ? "text-fuchsia-700 font-semibold" : "text-slate-400")}>{n}</span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative grow basis-64 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
            <input className={cx(inputCls, "pl-9")} placeholder="Search company, role, city, notes…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="search" aria-label="Search" />
          </div>
          <select className={selectCls} value={platform} onChange={(e) => setPlatform(e.target.value)} aria-label="Platform">
            <option value="">All platforms</option>{platforms.map((p) => <option key={p}>{p}</option>)}
          </select>
          <select className={selectCls} value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">
            <option value="best">Sort: Best fit</option><option value="priority">Sort: Priority</option><option value="match">Sort: Match %</option><option value="posted">Sort: Newest posted</option>
            <option value="followup">Sort: Follow-up date</option><option value="updated">Sort: Recently updated</option>
          </select>
          <button onClick={() => setShowArchived((s) => !s)} data-testid="archived-toggle" aria-pressed={showArchived}
            className={cx("inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium ring-1", showArchived ? "bg-slate-800 text-white ring-slate-800" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50")}>
            <Archive className="size-4" />Archived
          </button>
          <span className="ml-auto text-sm text-slate-500" data-testid="result-count">{filtered.length ? `${(cur - 1) * PAGE + 1}–${Math.min(cur * PAGE, filtered.length)} of ${filtered.length}` : "0 shown"}</span>
        </div>
      </section>

      {!showArchived && view === "ready" && (
        <div className="mb-3 space-y-2">
          {readyJobs.length > 0 && (
            <p className="inline-flex items-center gap-1.5 text-sm text-emerald-700"><CheckCircle2 className="size-4" />These have a resume ready. Hit Apply, then set the stage to Applied.</p>
          )}
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter Ready to apply by resume type" data-testid="ready-cv-filter">
            <span className="inline-flex items-center gap-1 mr-1 text-xs font-medium text-slate-500"><FileText className="size-3.5" />Resume:</span>
            {([
              { key: "all", label: "All CVs", count: readyCvCounts.all },
              { key: "tailored", label: "Tailored", count: readyCvCounts.tailored },
              { key: "original", label: "Original", count: readyCvCounts.original },
            ] as const).map((opt) => {
              const active = cvFilter === opt.key;
              return (
                <button key={opt.key} type="button" aria-pressed={active} data-testid={`ready-cv-${opt.key}`}
                  onClick={() => setCvFilter(opt.key)}
                  className={cx("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition",
                    active ? "bg-indigo-600 text-white shadow-sm"
                      : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-indigo-50")}>
                  <span>{opt.label}</span>
                  <span className={cx("tabular-nums", active ? "text-indigo-100" : "text-slate-400")}>{opt.count}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      {!showArchived && view === "verify" && (
        <div className="mb-3 space-y-2">
          {toVerify.length > 0 && (
            <p className="inline-flex items-center gap-1.5 rounded-xl bg-fuchsia-50 px-3 py-2 text-sm text-fuchsia-900 ring-1 ring-fuchsia-200" data-testid="verify-banner">
              <ShieldAlert className="size-4 shrink-0 text-fuchsia-700" />Check each listing for the reason highlighted below, then move it to Ready to apply, Tailoring, or Saved.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter To verify by scraped day" data-testid="verify-day-filter">
            <span className="inline-flex items-center gap-1 mr-1 text-xs font-medium text-slate-500"><CalendarDays className="size-3.5" />Scraped:</span>
            {verifyDays.map((d) => {
              const active = verifyDay === d.key;
              return (
                <button key={d.key} type="button" aria-pressed={active} data-testid={`verify-day-${d.label.toLowerCase().replace(/\s+/g, "-")}`}
                  onClick={() => setVerifyDay(d.key)}
                  className={cx("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition",
                    active ? "bg-fuchsia-600 text-white shadow-sm"
                      : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-fuchsia-50")}>
                  <span>{d.label}</span>
                  <span className={cx("tabular-nums", active ? "text-fuchsia-100" : "text-slate-400")}>{d.count}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <JobTable jobs={shown} onOpen={setOpenId} onPatch={patchJob} onPatchReferral={patchReferral} />
      {pages > 1 && <Pager page={cur} pages={pages} onPage={(p) => { setPage(p); window.scrollTo({ top: 0, behavior: "smooth" }); }} />}

      {open && <Drawer job={open} onClose={() => setOpenId(null)} onPatch={patchJob} onPatchReferral={patchReferral} reload={reload} />}
      {adding && <AddJobModal onClose={() => setAdding(false)} onAdded={async (id) => { setAdding(false); await reload(); setShowArchived(false); setView("saved"); setOpenId(id); }} />}
    </Shell>
  );
}

function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  const nums = [...new Set([1, page - 1, page, page + 1, pages].filter((n) => n >= 1 && n <= pages))].sort((a, b) => a - b);
  const btn = "min-w-9 rounded-lg px-3 py-1.5 text-sm font-medium ring-1 ring-slate-200 disabled:opacity-40";
  return <nav aria-label="Pages" data-testid="pager" className="mt-4 flex flex-wrap items-center justify-center gap-1.5">
    <button className={cx(btn, "bg-white hover:bg-slate-50")} disabled={page === 1} onClick={() => onPage(page - 1)} data-testid="page-prev">Previous</button>
    {nums.map((n, i) => <span key={n} className="flex items-center gap-1.5">{i > 0 && n - nums[i - 1] > 1 && <span className="text-slate-400">…</span>}
      <button aria-current={n === page ? "page" : undefined} data-testid={`page-${n}`} onClick={() => onPage(n)}
        className={cx(btn, n === page ? "bg-indigo-600 text-white ring-indigo-600" : "bg-white hover:bg-slate-50")}>{n}</button></span>)}
    <button className={cx(btn, "bg-white hover:bg-slate-50")} disabled={page === pages} onClick={() => onPage(page + 1)} data-testid="page-next">Next</button>
  </nav>;
}
