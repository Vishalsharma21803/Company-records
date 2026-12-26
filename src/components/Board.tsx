"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, MapPin, Search, ShieldAlert, Star, X } from "lucide-react";
import { STAGES, verifyReasons, type StageKey } from "@/lib/stages";
import { AddJobModal } from "./AddJobModal";
import { Drawer } from "./Drawer";
import { Shell } from "./Shell";
import { StatStrip } from "./StatStrip";
import { byFit, byReadyFit } from "@/lib/fit";
import { Button, cx, dateKeyIST, inputCls, MatchPill, PlatformBadge, relDay, scrapedDayOptions } from "./ui";
import { useJobs, type JobRow } from "./useJobs";
import { EvidenceChips } from "./Evidence";

const PAGE_SIZE = 20;

const CARD_STRIPE: Record<StageKey, string> = {
  ready: "border-l-emerald-500",
  applied: "border-l-sky-500",
  blocked: "border-l-orange-500",
  tailoring: "border-l-amber-500",
  verify: "border-l-fuchsia-500",
  saved: "border-l-slate-400",
  screening: "border-l-violet-500",
  interview: "border-l-indigo-500",
  offer: "border-l-green-600",
  rejected: "border-l-rose-500",
  ghosted: "border-l-zinc-400",
};

const COL_TOP: Record<StageKey, string> = {
  ready: "border-t-emerald-500",
  applied: "border-t-sky-500",
  blocked: "border-t-orange-500",
  tailoring: "border-t-amber-500",
  verify: "border-t-fuchsia-500",
  saved: "border-t-slate-400",
  screening: "border-t-violet-500",
  interview: "border-t-indigo-500",
  offer: "border-t-green-600",
  rejected: "border-t-rose-500",
  ghosted: "border-t-zinc-400",
};

function stagePageOffsets(board: HTMLDivElement): number[] {
  const row = board.querySelector<HTMLElement>("[data-board-row]") ?? board;
  const [first, second] = Array.from(row.children) as HTMLElement[];
  if (!first || !second || !board.clientWidth) return [0];
  const stride = second.offsetLeft - first.offsetLeft;
  if (stride <= 0) return [0];
  const columnsPerPage = Math.max(1, Math.round(board.clientWidth / stride));
  const max = Math.max(0, board.scrollWidth - board.clientWidth);
  return Array.from({ length: Math.ceil(row.children.length / columnsPerPage) },
    (_, i) => Math.min(max, i * stride * columnsPerPage));
}

function isTailoredResume(j: JobRow): boolean {
  const r = j.resumes[0];
  return Boolean(r && (/tailor/i.test(r.label) || (r.filename && r.filename !== "vishal_sharma_resume.pdf" && !/^(base|original)/i.test(r.label))));
}

export function Board({ initial, slackThread, unmatched = 0 }: { initial: JobRow[]; slackThread?: string; unmatched?: number }) {
  const { jobs, reload, patchJob, patchReferral } = useJobs(initial);
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [over, setOver] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const draggingIdRef = useRef<string | null>(null);
  const [boardPage, setBoardPage] = useState(1);
  const [q, setQ] = useState("");
  const [platform, setPlatform] = useState("");
  const [cvFilter, setCvFilter] = useState<"" | "tailored" | "original">("");
  const [verifyDay, setVerifyDay] = useState("all");
  const boardRef = useRef<HTMLDivElement>(null);
  const [stagePager, setStagePager] = useState({ page: 0, count: 1 });

  const platforms = useMemo(() => [...new Set(jobs.filter((j) => !j.archived).map((j) => j.platform))].sort(), [jobs]);
  const live = useMemo(() => {
    const s = q.trim().toLowerCase();
    return jobs.filter((j) => {
      if (j.archived) return false;
      if (platform && j.platform !== platform) return false;
      if (cvFilter === "tailored" && !isTailoredResume(j)) return false;
      if (cvFilter === "original" && (!j.resumes[0] || isTailoredResume(j))) return false;
      if (s && !`${j.company} ${j.title} ${j.location ?? ""} ${j.platform}`.toLowerCase().includes(s)) return false;
      return true;
    });
  }, [jobs, q, platform, cvFilter]);
  const verifyDays = useMemo(() => scrapedDayOptions(live.filter((j) => j.stage === "verify")), [live]);
  const cols = useMemo(() => Object.fromEntries(
    STAGES.map((s) => {
      let list = live.filter((j) => j.stage === s.key);
      if (s.key === "verify" && verifyDay !== "all") {
        list = list.filter((j) => dateKeyIST(j.created_at) === verifyDay);
      }
      return [s.key, list.sort(s.key === "ready" ? byReadyFit : byFit)];
    })
  ) as Record<StageKey, JobRow[]>, [live, verifyDay]);
  const totalPages = Math.max(1, ...STAGES.map((s) => Math.ceil(cols[s.key].length / PAGE_SIZE)));
  const curPage = Math.min(boardPage, totalPages);
  const start = (curPage - 1) * PAGE_SIZE;
  const open = jobs.find((j) => j.id === openId) ?? null;
  const hasFilters = Boolean(q.trim() || platform || cvFilter || verifyDay !== "all");

  useEffect(() => { setBoardPage(1); }, [q, platform, cvFilter, verifyDay]);

  useEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    const sync = () => {
      const offsets = stagePageOffsets(board);
      const page = offsets.reduce((nearest, left, i) =>
        Math.abs(left - board.scrollLeft) < Math.abs(offsets[nearest] - board.scrollLeft) ? i : nearest, 0);
      setStagePager((prev) => prev.page === page && prev.count === offsets.length ? prev : { page, count: offsets.length });
    };
    const observer = new ResizeObserver(sync);
    observer.observe(board);
    board.addEventListener("scroll", sync, { passive: true });
    sync();
    return () => { observer.disconnect(); board.removeEventListener("scroll", sync); };
  }, []);

  function moveStagePage(page: number) {
    const board = boardRef.current;
    if (!board) return;
    const offsets = stagePageOffsets(board);
    board.scrollTo({ left: offsets[Math.max(0, Math.min(offsets.length - 1, page))] });
  }

  function changeBoardPage(next: number) {
    setBoardPage(next);
    boardRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <Shell fullHeight onAdd={() => setAdding(true)} slackThread={slackThread}>
      <div className="shrink-0">
      <StatStrip jobs={jobs} unmatched={unmatched} onSelect={(k) => { window.location.href = k === "mail" ? "/inbox?tab=action" : `/?view=${k}`; }} />
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-2">
          <h1 className="text-lg font-semibold tracking-tight">Board</h1>
          <p className="text-xs text-slate-500">Drag a card to another column or click to inspect.</p>
        </div>
      </div>

      {/* Azure Boards-style toolbar */}
      <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl bg-white p-2 ring-1 ring-slate-200 shadow-sm">
        <div className="relative grow basis-44 max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-slate-400" />
          <input className={cx(inputCls, "pl-8 py-1 text-xs")} placeholder="Filter board…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter board" data-testid="board-filter" />
        </div>
        <select aria-label="Filter by platform" value={platform} onChange={(e) => setPlatform(e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-indigo-500">
          <option value="">All platforms</option>
          {platforms.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <select aria-label="Filter by resume type" value={cvFilter} onChange={(e) => setCvFilter(e.target.value as "" | "tailored" | "original")}
          className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-indigo-500">
          <option value="">All CVs</option>
          <option value="tailored">Tailored CV</option>
          <option value="original">Original CV</option>
        </select>
        {hasFilters && (
          <button type="button" onClick={() => { setQ(""); setPlatform(""); setCvFilter(""); setVerifyDay("all"); }}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100">
            <X className="size-3" />Clear
          </button>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <nav aria-label="Board pages" data-testid="board-pager" className="flex items-center gap-1.5">
            <Button type="button" size="sm" aria-label="Previous board page" disabled={curPage === 1}
              onClick={() => changeBoardPage(curPage - 1)}>Previous</Button>
            <span className="text-xs tabular-nums text-slate-600" aria-live="polite">Page {curPage} of {totalPages} · {PAGE_SIZE}/queue</span>
            <Button type="button" size="sm" aria-label="Next board page" disabled={curPage >= totalPages}
              onClick={() => changeBoardPage(curPage + 1)}>Next</Button>
          </nav>
          <nav aria-label="Board stage pages" className="flex items-center gap-1.5">
            <Button type="button" size="sm" aria-label="Previous stage page" disabled={stagePager.page === 0}
              onClick={() => moveStagePage(stagePager.page - 1)}>← Previous</Button>
            <span className="text-xs tabular-nums text-slate-500" aria-live="polite">Stages · {stagePager.page + 1} of {stagePager.count}</span>
            <Button type="button" size="sm" aria-label="Next stage page" disabled={stagePager.page + 1 >= stagePager.count}
              onClick={() => moveStagePage(stagePager.page + 1)}>Next →</Button>
          </nav>
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
            <span className="sr-only sm:not-sr-only">Jump</span>
            <select aria-label="Jump to stage" className="min-w-0 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700"
              value="" onChange={(e) => {
                const heading = document.getElementById(`board-stage-${e.target.value}`);
                const board = boardRef.current;
                const column = heading?.closest<HTMLElement>("[data-board-stage]");
                heading?.focus({ preventScroll: true });
                if (board && column) board.scrollTo({ left: column.offsetLeft });
              }}>
              <option value="" disabled>Choose a stage</option>
              {STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </label>
        </div>
      </div>
      </div>

      {/* Exact remaining viewport height: zero outer page scroll, both horizontal and vertical scrollbars always visible on screen */}
      <div ref={boardRef} data-testid="board"
        className="board-scroll relative flex-1 min-h-0 min-w-0 overflow-x-scroll overflow-y-scroll rounded-2xl border border-slate-200 bg-slate-50/70 p-2">
        <div data-board-row className="flex min-h-full w-full items-stretch gap-3">
          {STAGES.map((s) => {
            const col = cols[s.key];
            const slice = col.slice(start, start + PAGE_SIZE);
            return (
              <div key={s.key} data-testid={`col-${s.key}`} data-board-stage
                onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (over !== s.key) setOver(s.key); }}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((cur) => (cur === s.key ? null : cur)); }}
                onDrop={(e) => {
                  e.preventDefault();
                  setOver(null);
                  const id = e.dataTransfer.getData("text/plain") || draggingIdRef.current;
                  draggingIdRef.current = null;
                  setDraggingId(null);
                  if (!id) return;
                  const j = jobs.find((x) => x.id === id);
                  if (j && j.stage !== s.key) patchJob(id, { stage: s.key }, `Moved to ${s.label}`);
                }}
                className={cx("flex w-full min-w-0 shrink-0 flex-col rounded-xl border-t-2 p-2 transition md:w-[calc((100%_-_0.75rem)/2)] lg:w-[calc((100%_-_1.5rem)/3)] xl:w-[calc((100%_-_2.25rem)/4)]",
                  COL_TOP[s.key],
                  over === s.key ? "bg-indigo-100/80 ring-2 ring-indigo-400"
                    : s.key === "verify" ? "bg-fuchsia-50/90 ring-1 ring-fuchsia-300"
                    : "bg-slate-100/80 ring-1 ring-slate-200/70")}>
                <div className={cx("sticky top-0 z-10 -mx-1 mb-2 rounded-lg px-2 py-1.5 backdrop-blur-sm",
                  s.key === "verify" ? "bg-fuchsia-50/95 space-y-1.5" : "bg-slate-100/95")}>
                  <div className="flex items-center justify-between">
                    <h2 id={`board-stage-${s.key}`} tabIndex={-1} className={cx("inline-flex scroll-mt-20 items-center gap-2 text-sm font-semibold", s.key === "verify" ? "text-fuchsia-900" : "text-slate-800")}>
                      <span className={cx("size-2 rounded-full", s.dot)} />{s.label}
                    </h2>
                    <span data-testid={`col-count-${s.key}`}
                      className={cx("rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ring-1",
                        s.key === "verify" ? "bg-fuchsia-100 text-fuchsia-900 ring-fuchsia-300" : "bg-white text-slate-700 ring-slate-200")}>
                      {col.length > PAGE_SIZE ? `${slice.length ? `${start + 1}–${start + slice.length}` : "0"} / ${col.length}` : col.length}
                    </span>
                  </div>
                  {s.key === "verify" && (
                    <label className="flex items-center gap-1.5" data-testid="board-verify-day-filter">
                      <CalendarDays className="size-3.5 shrink-0 text-fuchsia-700" aria-hidden="true" />
                      <span className="sr-only">Filter To verify by scraped day</span>
                      <select
                        aria-label="Filter To verify by scraped day"
                        data-testid="board-verify-day"
                        value={verifyDay}
                        onChange={(e) => setVerifyDay(e.target.value)}
                        className="w-full min-w-0 rounded-md border border-fuchsia-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 outline-none focus:ring-2 focus:ring-fuchsia-500">
                        {verifyDays.map((d) => (
                          <option key={d.key} value={d.key}>Scraped: {d.label} ({d.count})</option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
                <div key={curPage} data-testid={`col-cards-${s.key}`} className="flex-1 min-h-24 space-y-2">
                  {s.key === "verify" && verifyDay !== "all" && slice.length === 0 && (
                    <p data-testid="board-verify-empty" className="rounded-lg border border-dashed border-fuchsia-200 px-3 py-4 text-center text-xs text-slate-500">
                      No jobs scraped on this day.
                    </p>
                  )}
                  {slice.map((j) => {
                    const checks = verifyReasons(j.title, j.stage, j.verify_reasons);
                    const curResume = j.resumes[0];
                    const tailored = isTailoredResume(j);
                    return (
                      <div key={j.id} draggable data-testid="board-card" data-company={j.company}
                        onDragStart={(e) => {
                          draggingIdRef.current = j.id;
                          setDraggingId(j.id);
                          e.dataTransfer.setData("text/plain", j.id);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onDragEnd={() => { draggingIdRef.current = null; setDraggingId(null); setOver(null); }}
                        onClick={() => setOpenId(j.id)}
                        className={cx("select-none cursor-grab active:cursor-grabbing rounded-lg border-l-4 bg-white p-3 shadow-sm ring-1 transition hover:shadow hover:ring-indigo-300",
                          CARD_STRIPE[s.key],
                          j.stage === "verify" ? "ring-fuchsia-300" : "ring-slate-200",
                          draggingId === j.id && "opacity-50 ring-2 ring-indigo-400")}>
                        <div className="flex items-start justify-between gap-2">
                          <p className="inline-flex min-w-0 items-center gap-1 break-words font-semibold text-sm leading-tight text-slate-900">
                            {j.priority === 1 && <Star className="size-3 shrink-0 fill-amber-400 text-amber-400" aria-label="Top priority" />}
                            <span className="truncate">{j.company}</span>
                          </p>
                          <MatchPill pct={j.match_pct} />
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-xs text-slate-600">{j.title}</p>
                        <EvidenceChips job={j} className="mt-1" />
                        {(j.location || j.experience) && (
                          <p className="mt-1 flex items-center gap-1.5 truncate text-[11px] text-slate-500">
                            {j.location && <span className="inline-flex min-w-0 items-center gap-0.5 truncate"><MapPin className="size-2.5 shrink-0" />{j.location}</span>}
                            {j.experience && <span className="shrink-0">· {j.experience}</span>}
                          </p>
                        )}
                        {checks.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {checks.map((c) => (
                              <span key={c} data-testid="verify-reason" className="inline-flex items-center gap-1 rounded-full bg-fuchsia-100 px-2 py-0.5 text-[10px] font-medium text-fuchsia-900 ring-1 ring-inset ring-fuchsia-300">
                                <ShieldAlert className="size-2.5 shrink-0" />{c}
                              </span>
                            ))}
                          </div>
                        )}
                        {j.stage === "blocked" && j.blocked_reason && <p className="mt-1 text-xs text-orange-800">{j.blocked_reason}</p>}
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                          <PlatformBadge platform={j.platform} />
                          {curResume && (
                            <span className={cx("rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                              tailored ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200" : "bg-slate-100 text-slate-600")}>
                              {tailored ? "Tailored CV" : "Original CV"}
                            </span>
                          )}
                          {j.follow_up_at && <span>{j.stage === "blocked" ? "retry" : "follow-up"} {relDay(j.follow_up_at)}</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {open && <Drawer job={open} onClose={() => setOpenId(null)} onPatch={patchJob} onPatchReferral={patchReferral} reload={reload} />}
      {adding && <AddJobModal onClose={() => setAdding(false)} onAdded={async (id) => { setAdding(false); await reload(); setOpenId(id); }} />}
    </Shell>
  );
}
