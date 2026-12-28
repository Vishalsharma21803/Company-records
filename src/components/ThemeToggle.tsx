"use client";
import { useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";

type Mode = "light" | "dark" | "system";
const NEXT: Record<Mode, Mode> = { light: "dark", dark: "system", system: "light" };
export function applyTheme(mode: Mode) {
  const dark = mode === "dark" || (mode === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}
/** Light → Dark → System. Saved in this browser; the inline script in layout.tsx applies it before the first paint. */
export function ThemeToggle() {
  const [mode, setMode] = useState<Mode>("system");
  useEffect(() => {
    try {
      const saved = localStorage.getItem("theme");
      setMode(saved === "light" || saved === "dark" || saved === "system" ? saved : "system");
    } catch {
      setMode("system");
    }
  }, []);
  useEffect(() => {
    if (mode !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)"); const on = () => applyTheme("system");
    mq.addEventListener("change", on); return () => mq.removeEventListener("change", on);
  }, [mode]);
  const Icon = mode === "dark" ? Moon : mode === "light" ? Sun : Monitor;
  const next = NEXT[mode] ?? "light";
  const label = `Theme: ${mode} (click for ${next})`;
  return <button type="button" data-testid="theme-toggle" aria-label={label} title={label}
    onClick={() => {
      try { localStorage.setItem("theme", next); } catch { /* ignore */ }
      setMode(next); applyTheme(next);
    }}
    className="inline-flex items-center gap-1 rounded-lg p-2 text-slate-600 hover:bg-slate-100"><Icon className="size-4" /><span className="hidden lg:inline text-sm capitalize">{mode}</span></button>;
}
