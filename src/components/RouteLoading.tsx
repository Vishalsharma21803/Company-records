"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, Briefcase, Inbox, KanbanSquare, LayoutDashboard, Loader2, PanelLeftClose, PanelLeftOpen, Send, Settings } from "lucide-react";
import { cx } from "./ui";

const NAV = [
  { href: "/", label: "Home", icon: LayoutDashboard },
  { href: "/board", label: "Board", icon: KanbanSquare },
  { href: "/inbox", label: "Inbox", icon: Inbox },
  { href: "/outreach", label: "Outreach", icon: Send },
  { href: "/sources", label: "Sources", icon: BarChart3 },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function RouteLoading() {
  const path = usePathname();
  const current = NAV.find((n) => n.href === path);
  function wordmark(inSidebar: boolean) {
    return (
      <Link href="/" prefetch={false} title="Company Records" className={cx("flex min-w-0 items-center gap-2.5 font-semibold", inSidebar ? "workspace-sidebar-brand" : "shrink-0")}>
        <span className="workspace-mark grid size-8 shrink-0 place-items-center rounded-lg"><Briefcase className="size-4" /></span>
        <span className={inSidebar ? "workspace-sidebar-label truncate" : "truncate"}>Company Records</span>
      </Link>
    );
  }
  return (
    <div className="workspace-shell min-h-screen lg:grid lg:grid-cols-[var(--sidebar-width,236px)_minmax(0,1fr)]" data-testid="route-loading">
      <aside className="workspace-sidebar sticky top-0 z-[31] hidden h-dvh flex-col border-r lg:flex" aria-label="Workspace sidebar">
        <div className="workspace-sidebar-inner flex min-h-0 flex-1 flex-col gap-5 overflow-x-hidden overflow-y-auto p-3">
          <div className="workspace-sidebar-head flex items-center px-2 pt-2">{wordmark(true)}</div>
          <nav aria-label="Main navigation" className="flex flex-col gap-1">
            {NAV.map((item) => (
              <Link key={item.href} href={item.href} prefetch={false} aria-current={path === item.href ? "page" : undefined}
                className="workspace-nav flex min-w-0 items-center gap-2.5 rounded-lg px-3 py-2 text-sm">
                {path === item.href ? <Loader2 className="size-4 shrink-0 animate-spin text-indigo-600" /> : <item.icon className="size-4 shrink-0" />}
                <span className="workspace-sidebar-label truncate">{item.label}</span>
              </Link>
            ))}
          </nav>
        </div>
      </aside>
      <div className="flex min-w-0 flex-col">
        <header className="workspace-header sticky top-0 z-30 shrink-0 border-b">
          <div role="progressbar" aria-label="Loading page" className="pointer-events-none absolute inset-x-0 top-0 h-0.5 overflow-hidden bg-indigo-100">
            <div className="animate-nav-progress h-full w-1/2 rounded-full bg-indigo-600" />
          </div>
          <div className="flex h-14 w-full items-center gap-2 px-3 sm:px-6">
            <div className="min-w-0 lg:hidden">{wordmark(false)}</div>
            <div className="hidden min-w-0 items-center gap-2 lg:flex">
              <span aria-hidden="true" className="inline-flex shrink-0 items-center justify-center rounded-lg p-1.5 text-[var(--workspace-muted)] opacity-60">
                <PanelLeftClose className="workspace-sidebar-icon-collapse size-4" />
                <PanelLeftOpen className="workspace-sidebar-icon-expand size-4" />
              </span>
              <span className="truncate text-sm font-semibold">{current?.label ?? "Loading…"}</span>
            </div>
            <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-slate-500">
              <Loader2 className="size-3.5 animate-spin text-indigo-600" />Loading…
            </span>
          </div>
          <div className="lg:hidden">
            <nav aria-label="Main navigation" className="grid grid-cols-6 gap-0.5 px-2 pb-1.5">
              {NAV.map((item) => (
                <Link key={item.href} href={item.href} prefetch={false} aria-current={path === item.href ? "page" : undefined}
                  className={cx("workspace-nav flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 py-1.5 text-[10.5px] leading-tight")}>
                  <item.icon className="size-4 shrink-0" /><span>{item.label}</span>
                </Link>
              ))}
            </nav>
          </div>
        </header>
        <main className="w-full min-w-0 px-4 py-4 sm:px-6 sm:py-6" aria-busy="true">
          <div className="space-y-4">
            <div className="h-7 w-48 animate-pulse rounded-lg bg-slate-200/80" />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-14 animate-pulse rounded-xl bg-white ring-1 ring-slate-200/80" />
              ))}
            </div>
            <div className="space-y-2 rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-10 w-full animate-pulse rounded-lg bg-slate-100" />
              ))}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
