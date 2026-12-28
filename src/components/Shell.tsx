"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { BarChart3, Briefcase, CircleHelp, Download, Inbox, Loader2, MessageCircle, KanbanSquare, LayoutDashboard, LogOut, PanelLeftClose, PanelLeftOpen, Plus, Settings, Send } from "lucide-react";
import { STAGES } from "@/lib/stages";
import { triggerGmailSync, triggerInitialReloadSync } from "@/lib/gmail-sync-client";
import {
  applySidebarDom,
  clampSidebarWidth,
  DEFAULT_SIDEBAR_STATE,
  effectiveSidebarWidth,
  getMaxSidebarWidth,
  readSidebarState,
  SIDEBAR_COLLAPSE_THRESHOLD,
  SIDEBAR_COLLAPSED_WIDTH,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_DESKTOP_BREAKPOINT,
  SIDEBAR_EXPAND_THRESHOLD,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_STORAGE_KEY,
  type SidebarState,
  writeSidebarState,
} from "@/lib/sidebar-state";
import { Modal } from "./Modal";
import { PageSwitcher } from "./PageSwitcher";
import { ThemeToggle } from "./ThemeToggle";
import { Button, cx } from "./ui";

export function Shell({ children, onAdd, slackThread, fullHeight = false }: { children: React.ReactNode; onAdd: () => void; slackThread?: string; fullHeight?: boolean }) {
  const [guide, setGuide] = useState(false);
  const descriptions: Record<string, string> = {
    saved: "Keep for later or review fit. This is outside the apply queue.",
    verify: "A promising lead with one named check left — for example confirming it’s still open, the experience asked, the tech stack, or the role behind a hiring post.",
    tailoring: "A role-specific resume is being prepared or reviewed.",
    ready: "Verified open and a fit for your stack and experience, with the resume ready. Apply, mark it Applied, then email the hiring contact.",
    blocked: "You tried to apply but couldn’t submit. Add a reason and a retry date if useful.",
    applied: "You submitted an application and are waiting for a response.",
    screening: "An assessment, recruiter screen, or initial review is in progress.",
    interview: "An interview is scheduled or in progress.",
    offer: "The employer made an offer.",
    rejected: "The employer declined or closed your application.",
    ghosted: "You closed the application after getting no reply.",
  };
  const path = usePathname();
  const [ready, setReady] = useState(false);
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [sidebar, setSidebar] = useState<SidebarState>(DEFAULT_SIDEBAR_STATE);
  const [viewportWidth, setViewportWidth] = useState<number | undefined>(undefined);
  const [resizing, setResizing] = useState(false);
  const sidebarRef = useRef<HTMLElement>(null);
  const stateRef = useRef<SidebarState>(DEFAULT_SIDEBAR_STATE);
  const cleanupDragRef = useRef<(() => void) | null>(null);

  const commitSidebar = useCallback((next: SidebarState, persist = true) => {
    const vw = typeof window !== "undefined" ? window.innerWidth : undefined;
    const clean: SidebarState = {
      width: clampSidebarWidth(next.width),
      collapsed: next.collapsed === true,
    };
    stateRef.current = clean;
    setSidebar(clean);
    applySidebarDom(clean, vw);
    if (persist) writeSidebarState(clean);
  }, []);

  const toggleCollapsed = useCallback(() => {
    const cur = stateRef.current;
    commitSidebar({ width: cur.width, collapsed: !cur.collapsed });
  }, [commitSidebar]);

  const resetSidebarWidth = useCallback(() => {
    commitSidebar({ width: SIDEBAR_DEFAULT_WIDTH, collapsed: false });
  }, [commitSidebar]);

  useEffect(() => {
    setReady(true);
    const vw = window.innerWidth;
    const initial = readSidebarState();
    stateRef.current = initial;
    setSidebar(initial);
    setViewportWidth(vw);
    applySidebarDom(initial, vw);

    const onResize = () => {
      const nextVw = window.innerWidth;
      setViewportWidth(nextVw);
      applySidebarDom(stateRef.current, nextVw);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key !== SIDEBAR_STORAGE_KEY) return;
      const synced = readSidebarState();
      stateRef.current = synced;
      setSidebar(synced);
      applySidebarDom(synced, window.innerWidth);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat) return;
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      if (e.key !== "b" && e.key !== "B") return;
      if (window.innerWidth < SIDEBAR_DESKTOP_BREAKPOINT) return;
      if (document.documentElement.dataset.sidebarResizing === "true") return;
      const active = document.activeElement as HTMLElement | null;
      if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.tagName === "SELECT" || active.isContentEditable)) return;
      if (document.querySelector("dialog[open], [role='dialog']")) return;
      e.preventDefault();
      toggleCollapsed();
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("storage", onStorage);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("keydown", onKeyDown);
      cleanupDragRef.current?.();
    };
  }, [toggleCollapsed]);

  useEffect(() => {
    // Avoid firing background IMAP + DB-lock sync while on Outreach sending emails.
    if (path !== "/outreach") triggerInitialReloadSync();
  }, [path]);
  useEffect(() => {
    setPendingHref(null);
  }, [path]);
  useEffect(() => {
    if (!pendingHref) return;
    const t = setTimeout(() => setPendingHref(null), 12_000);
    return () => clearTimeout(t);
  }, [pendingHref]);

  function startResize(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    cleanupDragRef.current?.();
    const target = e.currentTarget;
    const pointerId = e.pointerId;
    try { target.setPointerCapture?.(pointerId); } catch { /* synthetic pointer events */ }

    const cur = stateRef.current;
    const leftOffset = sidebarRef.current?.getBoundingClientRect().left ?? 0;
    const restoreWidth = cur.width;
    let nextState: SidebarState = { ...cur };

    setResizing(true);
    document.documentElement.dataset.sidebarResizing = "true";

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (ev.pointerType === "mouse" && ev.buttons === 0) {
        finish();
        return;
      }
      const vw = window.innerWidth;
      const x = ev.clientX - leftOffset;
      if (nextState.collapsed) {
        if (x >= SIDEBAR_EXPAND_THRESHOLD) {
          nextState = { width: clampSidebarWidth(x, vw), collapsed: false };
        } else {
          return;
        }
      } else if (x <= SIDEBAR_COLLAPSE_THRESHOLD) {
        nextState = { width: restoreWidth, collapsed: true };
      } else {
        nextState = { width: clampSidebarWidth(x, vw), collapsed: false };
      }
      stateRef.current = nextState;
      applySidebarDom(nextState, vw);
      setSidebar(nextState);
    };

    const finish = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      window.removeEventListener("blur", finish);
      target.removeEventListener("lostpointercapture", finish);
      try { if (target.hasPointerCapture?.(pointerId)) target.releasePointerCapture(pointerId); } catch { /* ignore */ }
      cleanupDragRef.current = null;
      delete document.documentElement.dataset.sidebarResizing;
      setResizing(false);
      writeSidebarState(stateRef.current);
    };

    cleanupDragRef.current = finish;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    window.addEventListener("blur", finish);
    target.addEventListener("lostpointercapture", finish);
  }

  function onResizerKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const step = e.shiftKey ? 32 : 16;
    const vw = typeof window !== "undefined" ? window.innerWidth : undefined;
    const cur = stateRef.current;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      if (cur.collapsed) return;
      const currentClamped = clampSidebarWidth(cur.width, vw);
      if (currentClamped <= SIDEBAR_MIN_WIDTH) {
        commitSidebar({ width: cur.width, collapsed: true });
      } else {
        commitSidebar({ width: clampSidebarWidth(currentClamped - step, vw), collapsed: false });
      }
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      if (cur.collapsed) {
        commitSidebar({ width: cur.width, collapsed: false });
      } else {
        const currentClamped = clampSidebarWidth(cur.width, vw);
        const maxForVw = getMaxSidebarWidth(vw);
        if (currentClamped >= maxForVw) return;
        commitSidebar({ width: clampSidebarWidth(currentClamped + step, vw), collapsed: false });
      }
    } else if (e.key === "Home") {
      e.preventDefault();
      commitSidebar({ width: cur.width, collapsed: true });
    } else if (e.key === "End") {
      e.preventDefault();
      commitSidebar({ width: getMaxSidebarWidth(vw), collapsed: false });
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggleCollapsed();
    }
  }

  async function logout() {
    await fetch("/api/logout", { method: "POST" });
    window.location.href = "/login";
  }
  const nav = [
    { href: "/", label: "Home", icon: LayoutDashboard },
    { href: "/board", label: "Board", icon: KanbanSquare },
    { href: "/inbox", label: "Inbox", icon: Inbox },
    { href: "/outreach", label: "Outreach", icon: Send },
    { href: "/sources", label: "Sources", icon: BarChart3 },
    { href: "/settings", label: "Settings", icon: Settings },
  ];
  const current = nav.find((item) => path === item.href);
  function wordmark(inSidebar: boolean) {
    return (
      <Link
        href="/"
        prefetch={false}
        title="Company Records"
        onClick={() => { if (path !== "/") setPendingHref("/"); }}
        className={cx("flex min-w-0 items-center gap-2.5 font-semibold", inSidebar ? "workspace-sidebar-brand" : "shrink-0")}
      >
        <span className="workspace-mark grid size-8 shrink-0 place-items-center rounded-lg"><Briefcase className="size-4" /></span>
        <span className={inSidebar ? "workspace-sidebar-label truncate" : "truncate"}>Company Records</span>
      </Link>
    );
  }
  function navigation(vertical: boolean) {
    return <nav aria-label="Main navigation" className={vertical ? "flex flex-col gap-1" : "grid grid-cols-6 gap-0.5 px-2 pb-1.5"}>
      {nav.map((item) => {
        const isCurrent = path === item.href;
        const isPending = pendingHref === item.href && !isCurrent;
        return (
          <Link key={item.href} href={item.href} prefetch={false}
            title={vertical && sidebar.collapsed ? item.label : undefined}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              if (!isCurrent) setPendingHref(item.href);
              if (item.href === "/inbox") triggerGmailSync({ reason: "inbox", force: true });
            }}
            aria-current={isCurrent ? "page" : undefined}
            data-pending={isPending ? "true" : undefined}
            className={cx("workspace-nav flex cursor-pointer items-center rounded-lg transition-colors",
              vertical ? "min-w-0 gap-2.5 px-3 py-2 text-sm" : "min-w-0 flex-col justify-center gap-0.5 px-0.5 py-1.5 text-[10.5px] leading-tight",
              isPending && "bg-[var(--workspace-active)] text-[var(--workspace-ink)] font-semibold")}>
            {isPending ? <Loader2 className="size-4 shrink-0 animate-spin text-indigo-600" /> : <item.icon className="size-4 shrink-0" />}
            <span className={vertical ? "workspace-sidebar-label truncate" : "truncate"}>{item.label}</span>
          </Link>
        );
      })}
    </nav>;
  }
  const maxSidebarWidth = getMaxSidebarWidth(viewportWidth);
  const currentEffectiveWidth = effectiveSidebarWidth(sidebar, viewportWidth);

  return (
    <div
      className={cx("workspace-shell lg:grid lg:grid-cols-[var(--sidebar-width,204px)_minmax(0,1fr)]", fullHeight ? "h-dvh overflow-hidden" : "min-h-screen")}
      data-hydrated={ready ? "1" : undefined}
    >
      <aside
        id="workspace-sidebar"
        ref={sidebarRef}
        data-testid="workspace-sidebar"
        data-collapsed={sidebar.collapsed ? "true" : "false"}
        className="workspace-sidebar sticky top-0 z-[31] hidden h-dvh flex-col border-r lg:flex"
        aria-label="Workspace sidebar"
      >
        <div className="workspace-sidebar-inner flex min-h-0 flex-1 flex-col gap-5 overflow-x-hidden overflow-y-auto p-3">
          <div className="workspace-sidebar-head flex items-center px-2 pt-2">{wordmark(true)}</div>
          {navigation(true)}
        </div>
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          aria-valuemin={SIDEBAR_COLLAPSED_WIDTH}
          aria-valuemax={maxSidebarWidth}
          aria-valuenow={currentEffectiveWidth}
          aria-valuetext={sidebar.collapsed ? "Collapsed" : `${currentEffectiveWidth}px`}
          tabIndex={0}
          title="Drag to resize sidebar · Double-click to reset"
          data-testid="sidebar-resizer"
          data-resizing={resizing ? "true" : undefined}
          onPointerDown={startResize}
          onDoubleClick={resetSidebarWidth}
          onKeyDown={onResizerKeyDown}
          className="workspace-sidebar-resizer group absolute inset-y-0 -right-1.5 z-20 hidden w-3 cursor-col-resize select-none touch-none items-center justify-center focus:outline-none lg:flex"
        >
          <span className="workspace-sidebar-resizer-line pointer-events-none h-full w-0.5 transition-colors" />
          <span className="workspace-sidebar-resizer-pill pointer-events-none absolute top-1/2 h-8 w-1 -translate-y-1/2 rounded-full opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
        </div>
      </aside>
      <div className={cx("flex min-w-0 flex-col", fullHeight && "h-full min-h-0 overflow-hidden")}>
      <header className="workspace-header sticky top-0 z-30 shrink-0 border-b">
        {pendingHref && (
          <div data-testid="nav-progress" role="progressbar" aria-label="Loading page" className="pointer-events-none absolute inset-x-0 top-0 h-0.5 overflow-hidden bg-indigo-100">
            <div className="animate-nav-progress h-full w-1/2 rounded-full bg-indigo-600" />
          </div>
        )}
        <div className="flex h-14 w-full items-center gap-1.5 px-3 sm:gap-3 sm:px-6">
          <div className="min-w-0 lg:hidden">{wordmark(false)}</div>
          <div className="hidden min-w-0 items-center gap-2 lg:flex">
            <button
              type="button"
              onClick={toggleCollapsed}
              data-testid="sidebar-toggle"
              aria-label={sidebar.collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!sidebar.collapsed}
              aria-controls="workspace-sidebar"
              title={sidebar.collapsed ? "Expand sidebar (Ctrl+B)" : "Collapse sidebar (Ctrl+B)"}
              className="inline-flex shrink-0 cursor-pointer items-center justify-center rounded-lg p-1.5 text-[var(--workspace-muted)] transition-colors hover:bg-[var(--workspace-active)] hover:text-[var(--workspace-ink)]"
            >
              <PanelLeftClose className="workspace-sidebar-icon-collapse size-4" aria-hidden="true" />
              <PanelLeftOpen className="workspace-sidebar-icon-expand size-4" aria-hidden="true" />
            </button>
            <span className="truncate text-sm font-semibold">{current?.label}</span>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-2">
            <PageSwitcher pages={nav} />
            <ThemeToggle />
            <button type="button" onClick={() => setGuide(true)} aria-label="Stage guide" title="Stage guide" className="hidden sm:inline-flex items-center gap-1 rounded-lg p-2 text-slate-600 hover:bg-slate-100"><CircleHelp className="size-4" /><span className="hidden xl:inline text-sm">Stages</span></button>
            {slackThread && <a href={slackThread} target="_blank" rel="noreferrer" aria-label="Ask dot in Slack" title="Ask dot in Slack" className="hidden sm:inline-flex items-center gap-1 rounded-lg p-2 text-slate-600 hover:bg-slate-100"><MessageCircle className="size-4" /><span className="hidden xl:inline text-sm">Ask dot</span></a>}
            <a href="/api/export" aria-label="Export data" className="hidden sm:inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100 xl:px-3" title="Download everything (CSV + resume PDFs)">
              <Download className="size-4" /><span className="hidden xl:inline">Export</span>
            </a>
            <Button variant="primary" className="workspace-primary" onClick={onAdd} data-testid="add-job-btn"><Plus className="size-4" /><span className="hidden sm:inline">Add job</span></Button>
            <button onClick={logout} aria-label="Sign out" title="Sign out" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><LogOut className="size-4" /></button>
          </div>
        </div>
        <div className="lg:hidden">{navigation(false)}</div>
      </header>
      {guide && <Modal title="Stage guide" onClose={() => setGuide(false)}><dl className="space-y-2">
        {STAGES.map((s) => <div key={s.key} className="grid gap-1 rounded-lg bg-slate-50 px-3 py-2 sm:grid-cols-[9rem_1fr]"><dt className="font-semibold text-sm">{s.label}</dt><dd className="text-sm text-slate-600">{descriptions[s.key]}</dd></div>)}
      </dl></Modal>}
      <main data-testid="workspace-main" className={fullHeight ? "flex w-full flex-1 min-h-0 flex-col overflow-hidden px-3 sm:px-6 pt-3 pb-2" : "w-full min-w-0 px-4 sm:px-6 py-4 sm:py-6"}>{children}</main>
      </div>
    </div>
  );
}
