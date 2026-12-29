"use client";
import { createContext, useCallback, useContext, useState } from "react";
import { clsx } from "clsx";
import { CheckCircle2, XCircle } from "lucide-react";
import { stageMeta } from "@/lib/stages";

export const cx = clsx;

export function StageBadge({ stage }: { stage: string }) {
  const m = stageMeta(stage);
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap", m.color)}>
      <span className={cx("size-1.5 rounded-full", m.dot)} />{m.label}
    </span>
  );
}

const PLATFORM_COLORS: Record<string, string> = {
  LinkedIn: "bg-[#0a66c2]/10 text-[#0a66c2]", Naukri: "bg-sky-100 text-sky-800", Indeed: "bg-blue-100 text-blue-800",
  Glassdoor: "bg-emerald-100 text-emerald-800", Wellfound: "bg-zinc-900/5 text-zinc-800", "Career site": "bg-fuchsia-50 text-fuchsia-800",
};
export function PlatformBadge({ platform }: { platform: string }) {
  return <span className={cx("rounded-md px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap", PLATFORM_COLORS[platform] ?? "bg-slate-100 text-slate-700")}>{platform}</span>;
}

export function MatchPill({ pct }: { pct: number | null }) {
  if (pct == null) return <span className="text-xs text-slate-400">—</span>;
  const c = pct >= 75 ? "text-emerald-700 bg-emerald-50" : pct >= 55 ? "text-amber-700 bg-amber-50" : "text-rose-700 bg-rose-50";
  return <span className={cx("rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums", c)}>{pct}%</span>;
}

export function Button({ variant = "secondary", size = "md", className, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger"; size?: "sm" | "md" }) {
  return (
    <button
      {...p}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500",
        size === "sm" ? "px-2 py-1 text-xs" : "px-3 py-2 text-sm",
        variant === "primary" && "bg-indigo-600 text-white hover:bg-indigo-700 shadow-sm",
        variant === "secondary" && "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 shadow-sm",
        variant === "ghost" && "text-slate-600 hover:bg-slate-100",
        variant === "danger" && "bg-white text-rose-600 ring-1 ring-rose-200 hover:bg-rose-50",
        className,
      )}
    />
  );
}

export const inputCls = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500";

/* ---------- toasts ---------- */
type Toast = { id: number; text: string; ok: boolean };
const ToastCtx = createContext<(text: string, ok?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, ok = true) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, ok }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[70] flex flex-col gap-2 items-center pointer-events-none" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} role="status" className="animate-fade-in pointer-events-auto flex items-center gap-2 rounded-xl bg-slate-900 text-white px-4 py-2.5 text-sm shadow-lg">
            {t.ok ? <CheckCircle2 className="size-4 text-emerald-400" /> : <XCircle className="size-4 text-rose-400" />}{t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* ---------- dates ---------- */
export function todayIST(): string {
  return new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
}
export function dateKeyIST(d: string | null): string {
  if (!d) return "";
  const ms = Date.parse(d);
  return Number.isFinite(ms) ? new Date(ms + 5.5 * 36e5).toISOString().slice(0, 10) : "";
}
export type ScrapedDayOption = { key: string; label: string; count: number };
export function scrapedDayOptions(items: { created_at: string | null }[]): ScrapedDayOption[] {
  const today = todayIST();
  const yesterday = new Date(Date.parse(today) - 864e5).toISOString().slice(0, 10);
  const countsByDay = new Map<string, number>();
  for (const item of items) {
    const k = dateKeyIST(item.created_at);
    if (k) countsByDay.set(k, (countsByDay.get(k) ?? 0) + 1);
  }
  const older = [...countsByDay.keys()].filter((k) => k !== today && k !== yesterday).sort().reverse();
  const fmt = (k: string) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  return [
    { key: "all", label: "All days", count: items.length },
    { key: today, label: "Today", count: countsByDay.get(today) ?? 0 },
    { key: yesterday, label: "Yesterday", count: countsByDay.get(yesterday) ?? 0 },
    ...older.map((k) => ({ key: k, label: fmt(k), count: countsByDay.get(k) ?? 0 })),
  ];
}
export function relDay(d: string | null): string {
  if (!d) return "—";
  const days = Math.round((Date.parse(d.slice(0, 10)) - Date.parse(todayIST())) / 864e5);
  if (days === 0) return "Today";
  if (days === -1) return "Yesterday";
  if (days === 1) return "Tomorrow";
  return days < 0 ? `${-days}d ago` : `in ${days}d`;
}
export function fmtDate(d: string | null): string {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}
export function fmtDateTime(d: string | null): string {
  if (!d) return "—";
  return new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}
