"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowUpRight, Search, X, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { cx } from "./ui";

type Page = { href: string; label: string; icon: LucideIcon };

export function PageSwitcher({ pages }: { pages: Page[] }) {
  const modal = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const router = useRouter();
  const path = usePathname();
  const matches = pages.filter((page) => page.label.toLowerCase().includes(query.trim().toLowerCase()));

  const open = useCallback(() => {
    if (!modal.current || modal.current.open || document.querySelector('[aria-modal="true"]')) return;
    setQuery("");
    setActive(0);
    modal.current.showModal();
    input.current?.focus();
  }, []);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k" || event.defaultPrevented) return;
      event.preventDefault();
      open();
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [open]);

  return <>
    <button ref={button} type="button" onClick={open} aria-label="Switch page" title="Switch page (Ctrl or Command + K)" className="hidden items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-slate-600 hover:bg-slate-100 sm:inline-flex">
      <Search className="size-4" /><kbd className="hidden text-[10px] lg:inline">Ctrl K</kbd>
    </button>
    <dialog ref={modal} aria-labelledby="page-switcher-title" onClose={() => button.current?.focus()} className="fixed top-[12vh] left-1/2 m-0 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 overflow-hidden rounded-xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/45">
      <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3">
        <Search className="size-4 shrink-0 text-indigo-600" />
        <h2 id="page-switcher-title" className="sr-only">Switch page</h2>
        <input ref={input} aria-label="Find a page" placeholder="Find a page" value={query} onChange={(event) => { setQuery(event.target.value); setActive(0); }} onKeyDown={(event) => {
          if (!matches.length) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const delta = event.key === "ArrowDown" ? 1 : -1;
            setActive((index) => (index + delta + matches.length) % matches.length);
          } else if (event.key === "Enter") {
            event.preventDefault();
            modal.current?.close();
            router.push(matches[active].href);
          }
        }} className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
        <button type="button" aria-label="Close page switcher" onClick={() => modal.current?.close()} className="rounded p-1 text-slate-600 hover:bg-slate-100"><X className="size-4" /></button>
      </div>
      <ul className="space-y-0.5 p-2">
        {matches.map(({ href, label, icon: Icon }, index) => (
          <li key={href}><Link href={href} prefetch={false} onClick={() => modal.current?.close()} className={cx("flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-slate-700 hover:bg-slate-100", index === active && "bg-indigo-50 text-indigo-700")} aria-current={path === href ? "page" : undefined}><Icon className="size-4" />{label}<ArrowUpRight className="ml-auto size-3.5" /></Link></li>
        ))}
        {!matches.length && <li className="p-2 text-sm text-slate-600" role="status">No pages match.</li>}
      </ul>
      <div className="border-t border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-600">↑ ↓ Move · Enter Open · Esc Close</div>
    </dialog>
  </>;
}
