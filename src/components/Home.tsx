"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlarmClock, Archive, CheckCircle2, Inbox, Rocket, Search, Send, Sparkles, UserRound } from "lucide-react";
import { STAGES, TERMINAL_STAGES } from "@/lib/stages";
import { AddJobModal } from "./AddJobModal";
import { ApplyStats } from "./ApplyStats";
import { Drawer } from "./Drawer";
import { JobTable } from "./JobTable";
import { Shell } from "./Shell";
import { cx, inputCls, relDay, todayIST } from "./ui";
import { useJobs, type JobRow } from "./useJobs";

const selectCls = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500";

const VIEWS = [
  { key: "active", label: "All active" },
  { key: "ready", label: "Ready to apply" },
  { key: "tailoring", label: "Tailoring" },
  { key: "blocked", label: "Couldn’t apply" },
  { key: "applied", label: "Applied" },
  { key: "process", label: "In process" },
  { key: "closed", label: "Closed" },
  { key: "saved", label: "Saved" },
] as const;

export function Home({ initial, unmatched, slackThread }: { initial: JobRow[]; unmatched: number; slackThread?: string }) {
  const { jobs, reload, patchJob, patchReferral } = useJobs(initial);
  const [view, setView] = useState<string>("active");
  const [q, setQ] = useState("");
  const [platform, setPlatform] = useState("");
  const [sort, setSort] = useState("priority");
  const [showArchived, setShowArchived] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const router = useRouter();
  const goInbox = (tab: "unread"|"unmatched") => router.push(`/inbox?tab=${tab}`);
  const [unmatchedCount] = useState(unmatched);
  const today = todayIST();

  const live = jobs.filter((j) => !j.archived);
  const due = live.filter((j) => j.follow_up_at && j.follow_up_at <= today && !TERMINAL_STAGES.includes(j.stage as never));
  const newMail = live.reduce((a, j) => a + j.new_emails, 0) + unmatchedCount;
  const toContact = live.filter((j) => ["tailoring", "ready", "saved"].includes(j.stage) && j.referrals.some((r) => r.status === "to_contact"));
  const stats = [
    { key: "ready", label: "Ready to apply", value: live.filter((j) => j.stage === "ready").length, icon: Rocket, tone: "text-emerald-600 bg-emerald-50" },
    { key: "applied", label: "Applied", value: live.filter((j) => j.stage === "applied").length, icon: Send, tone: "text-sky-600 bg-sky-50" },
    { key: "process", label: "In process", value: live.filter((j) => ["screening", "interview"].includes(j.stage)).length, icon: Sparkles, tone: "text-indigo-600 bg-indigo-50" },
    { key: "due", label: "Follow-ups due", value: due.length, icon: AlarmClock, tone: "text-rose-600 bg-rose-50" },
    { key: "mail", label: "New emails", value: newMail, icon: Inbox, tone: "text-amber-600 bg-amber-50" },
  ];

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
    if (platform) r = r.filter((j) => j.platform === platform);
    if (s) r = r.filter((j) => `${j.company} ${j.title} ${j.location ?? ""} ${j.notes ?? ""}`.toLowerCase().includes(s));
    const order = STAGES.map((x) => x.key) as string[];
    const by: Record<string, (a: JobRow, b: JobRow) => number> = {
      priority: (a, b) => (a.priority ?? 9) - (b.priority ?? 9) || order.indexOf(b.stage) - order.indexOf(a.stage) || (b.match_pct ?? 0) - (a.match_pct ?? 0),
      match: (a, b) => (b.match_pct ?? -1) - (a.match_pct ?? -1),
      posted: (a, b) => (b.posted_at ?? "").localeCompare(a.posted_at ?? ""),
      followup: (a, b) => (a.follow_up_at ?? "9999").localeCompare(b.follow_up_at ?? "9999"),
      updated: (a, b) => b.updated_at.localeCompare(a.updated_at),
    };
    return [...r].sort(by[sort]);
  }, [jobs, view, q, platform, sort, showArchived, due]);

  const counts = (k: string) => live.filter((j) => {
    if (k === "active") return !TERMINAL_STAGES.includes(j.stage as never);
    if (k === "process") return ["screening", "interview"].includes(j.stage);
    if (k === "closed") return TERMINAL_STAGES.includes(j.stage as never);
    return j.stage === k;
  }).length;
  const open = jobs.find((j) => j.id === openId) ?? null;

  return (
    <Shell onAdd={() => setAdding(true)} slackThread={slackThread}>
      <div className="flex flex-wrap items-end justify-between gap-2 mb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Today</h1>
          <p className="text-sm text-slate-500">{new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })} · {live.length} jobs tracked</p>
        </div>
      </div>

      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-5" data-testid="stats">
        {stats.map((s) => (
          <button key={s.key} data-testid={`stat-${s.key}`} onClick={() => { if (s.key === "mail") { goInbox(unmatchedCount ? "unmatched" : "unread"); return; } setShowArchived(false); setView(s.key); }}
            className={cx("text-left rounded-2xl bg-white p-4 ring-1 shadow-sm transition hover:shadow-md", view === s.key ? "ring-indigo-400" : "ring-slate-200")}>
            <div className="flex items-center justify-between">
              <span className="text-sm text-slate-500">{s.label}</span>
              <span className={cx("grid size-8 place-items-center rounded-lg", s.tone)}><s.icon className="size-4" /></span>
            </div>
            <p className="mt-2 text-3xl font-semibold tabular-nums" data-testid={`stat-${s.key}-value`}>{s.value}</p>
            {s.key === "mail" && <span className="text-xs font-medium text-indigo-700">Open inbox · Check Gmail</span>}
          </button>
        ))}
      </section>

      <ApplyStats jobs={live} />

      {(due.length > 0 || toContact.length > 0 || unmatchedCount > 0) && (
        <section className="mb-5 rounded-2xl bg-gradient-to-r from-amber-50 to-rose-50 ring-1 ring-amber-200/70 p-4" data-testid="attention">
          <p className="text-sm font-semibold text-amber-900 mb-2">Needs attention</p>
          <div className="flex flex-wrap gap-2">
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
            {unmatchedCount > 0 && <button onClick={() => goInbox("unmatched")} className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-medium ring-1 ring-amber-200 text-amber-800 hover:bg-amber-50"><Inbox className="size-3.5" />{unmatchedCount} job email{unmatchedCount > 1 ? "s" : ""} not matched to a company yet</button>}
          </div>
        </section>
      )}

      <section className="mb-3 space-y-3">
        <div className="flex gap-1 overflow-x-auto scrollbar-thin rounded-xl bg-white p-1 ring-1 ring-slate-200 shadow-sm w-fit max-w-full" role="tablist" data-testid="views">
          {VIEWS.map((v) => (
            <button key={v.key} role="tab" aria-selected={!showArchived && view === v.key} onClick={() => { setShowArchived(false); setView(v.key); }}
              className={cx("whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium", !showArchived && view === v.key ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100")}>
              {v.label}<span className={cx("ml-1.5 text-xs", !showArchived && view === v.key ? "text-indigo-200" : "text-slate-400")}>{counts(v.key)}</span>
            </button>
          ))}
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
            <option value="priority">Sort: Priority</option><option value="match">Sort: Match %</option><option value="posted">Sort: Newest posted</option>
            <option value="followup">Sort: Follow-up date</option><option value="updated">Sort: Recently updated</option>
          </select>
          <button onClick={() => setShowArchived((s) => !s)} data-testid="archived-toggle" aria-pressed={showArchived}
            className={cx("inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium ring-1", showArchived ? "bg-slate-800 text-white ring-slate-800" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50")}>
            <Archive className="size-4" />Archived
          </button>
          <span className="ml-auto text-sm text-slate-500" data-testid="result-count">{filtered.length} shown</span>
        </div>
      </section>

      {!showArchived && view === "ready" && filtered.length > 0 && (
        <p className="mb-3 inline-flex items-center gap-1.5 text-sm text-emerald-700"><CheckCircle2 className="size-4" />These have a resume ready. Hit Apply, then set the stage to Applied.</p>
      )}

      <JobTable jobs={filtered} onOpen={setOpenId} onPatch={patchJob} onPatchReferral={patchReferral} />

      {open && <Drawer job={open} onClose={() => setOpenId(null)} onPatch={patchJob} onPatchReferral={patchReferral} reload={reload} />}
      {adding && <AddJobModal onClose={() => setAdding(false)} onAdded={async (id) => { setAdding(false); await reload(); setShowArchived(false); setView("saved"); setOpenId(id); }} />}
    </Shell>
  );
}
