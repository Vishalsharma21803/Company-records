"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { BarChart3, Briefcase, CircleHelp, Download, Inbox, Loader2, MessageCircle, KanbanSquare, LayoutDashboard, LogOut, Plus, Settings, Send } from "lucide-react";
import { STAGES } from "@/lib/stages";
import { triggerGmailSync, triggerInitialReloadSync } from "@/lib/gmail-sync-client";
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
  useEffect(() => {
    setReady(true);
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
  const wordmark = <Link href="/" prefetch={false} onClick={() => { if (path !== "/") setPendingHref("/"); }} className="flex shrink-0 items-center gap-2.5 font-semibold">
    <span className="workspace-mark grid size-8 place-items-center rounded-lg"><Briefcase className="size-4" /></span>
    <span>Company Records</span>
  </Link>;
  function navigation(vertical: boolean) {
    return <nav aria-label="Main navigation" className={vertical ? "flex flex-col gap-1" : "grid grid-cols-6 gap-0.5 px-2 pb-1.5"}>
      {nav.map((item) => {
        const isCurrent = path === item.href;
        const isPending = pendingHref === item.href && !isCurrent;
        return (
          <Link key={item.href} href={item.href} prefetch={false}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              if (!isCurrent) setPendingHref(item.href);
              if (item.href === "/inbox") triggerGmailSync({ reason: "inbox", force: true });
            }}
            aria-current={isCurrent ? "page" : undefined}
            data-pending={isPending ? "true" : undefined}
            className={cx("workspace-nav flex cursor-pointer items-center rounded-lg transition-colors",
              vertical ? "gap-2.5 px-3 py-2 text-sm" : "min-w-0 flex-col justify-center gap-0.5 px-0.5 py-1.5 text-[10.5px] leading-tight",
              isPending && "bg-[var(--workspace-active)] text-[var(--workspace-ink)] font-semibold")}>
            {isPending ? <Loader2 className="size-4 shrink-0 animate-spin text-indigo-600" /> : <item.icon className="size-4 shrink-0" />}
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>;
  }
  return (
    <div className={cx("workspace-shell lg:grid lg:grid-cols-[12.75rem_minmax(0,1fr)]", fullHeight ? "h-dvh overflow-hidden" : "min-h-screen")} data-hydrated={ready ? "1" : undefined}>
      <aside className="workspace-sidebar sticky top-0 hidden h-dvh flex-col gap-5 border-r p-3 lg:flex" aria-label="Workspace sidebar">
        <div className="px-2 pt-2">{wordmark}</div>
        {navigation(true)}
      </aside>
      <div className={cx("flex min-w-0 flex-col", fullHeight && "h-full min-h-0 overflow-hidden")}>
      <header className="workspace-header sticky top-0 z-30 shrink-0 border-b">
        {pendingHref && (
          <div data-testid="nav-progress" role="progressbar" aria-label="Loading page" className="pointer-events-none absolute inset-x-0 top-0 h-0.5 overflow-hidden bg-indigo-100">
            <div className="animate-nav-progress h-full w-1/2 rounded-full bg-indigo-600" />
          </div>
        )}
        <div className="flex h-14 w-full items-center gap-1.5 px-3 sm:gap-3 sm:px-6">
          <div className="lg:hidden">{wordmark}</div>
          <span className="hidden text-sm font-semibold lg:inline">{current?.label}</span>
          <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-2">
            <PageSwitcher pages={nav} />
            <ThemeToggle />
            <button type="button" onClick={() => setGuide(true)} aria-label="Stage guide" title="Stage guide" className="hidden sm:inline-flex items-center gap-1 rounded-lg p-2 text-slate-600 hover:bg-slate-100"><CircleHelp className="size-4" /><span className="hidden lg:inline text-sm">Stages</span></button>
            {slackThread && <a href={slackThread} target="_blank" rel="noreferrer" aria-label="Ask dot in Slack" title="Ask dot in Slack" className="hidden sm:inline-flex items-center gap-1 rounded-lg p-2 text-slate-600 hover:bg-slate-100"><MessageCircle className="size-4" /><span className="hidden lg:inline text-sm">Ask dot</span></a>}
            <a href="/api/export" className="hidden sm:inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100" title="Download everything (CSV + resume PDFs)">
              <Download className="size-4" />Export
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
