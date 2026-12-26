"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Bot, Loader2 } from "lucide-react";
import { useMe } from "./Me";
import { Button, cx, inputCls } from "./ui";
import type { Task } from "@/lib/tasks";

const LOOK: Record<Task["status"], [string, string]> = { waiting: ["Waiting for your AI", "text-slate-500"], working: ["Working on it", "text-indigo-700"], done: ["Done", "text-emerald-700"], failed: ["Needs you", "text-amber-800"], cancelled: ["Cancelled", "text-slate-400"] };
/** Leave an instruction for your own AI. It picks these up when it's running on your computer. */
export function InstructionBox() {
  const me = useMe();
  const [d, setD] = useState<{ ready: boolean; tasks: Task[] } | null>(null), [setup, setSetup] = useState(true);
  const [text, setText] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const load = useCallback(async () => { const r = await fetch("/api/tasks", { cache: "no-store" }).catch(() => null); if (r?.ok) setD(await r.json()); }, []);
  useEffect(() => { load(); if (!me.owner) fetch("/api/rules").then((r) => r.json()).then((j) => setSetup(j.setup_done)).catch(() => {}); }, [load, me.owner]);
  const open = d?.tasks.some((t) => t.status === "waiting" || t.status === "working") ?? false;
  useEffect(() => { if (!open) return; const t = setInterval(() => { if (!document.hidden) load(); }, 15_000); return () => clearInterval(t); }, [open, load]);
  if (!d?.ready) return null; // the owner's dashboard before its database update
  async function add() {
    setBusy(true); setErr("");
    const r = await fetch("/api/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ instruction: text }) }).catch(() => null);
    setBusy(false); if (r?.ok) { setText(""); await load(); } else setErr((await r?.json().catch(() => ({})))?.error || "Couldn’t save it. Try again.");
  }
  return <section className="mb-4 rounded-2xl border border-slate-200 bg-white p-4" data-testid="instruction-box">
    {!setup && <p className="mb-3 rounded-lg bg-indigo-50 p-3 text-sm text-indigo-900" data-testid="setup-banner">Welcome. <Link className="font-medium underline" href="/settings#connect-ai">Connect your AI</Link>, then tell it “set up my job search”. It asks a few questions and finds your first jobs.</p>}
    <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim().length >= 3) add(); }}>
      <Bot className="size-4 text-indigo-600" /><input aria-label="Instruction for your AI" data-testid="instruction-input" className={cx(inputCls, "min-w-48 flex-1")} maxLength={4000} placeholder="Tell your AI what to do, e.g. find new jobs, or stop showing contract roles" value={text} onChange={(e) => setText(e.target.value)} />
      <Button type="submit" variant="primary" data-testid="instruction-add" disabled={busy || text.trim().length < 3}>{busy ? <Loader2 className="size-4 animate-spin" /> : "Add"}</Button></form>
    <p className="mt-1.5 text-xs text-slate-500">Your AI does these on your computer. Say “do my dashboard instructions” to start it.</p>
    {err && <p role="alert" className="mt-2 text-sm text-rose-700">{err}</p>}
    {d.tasks.length > 0 && <ul className="mt-3 max-h-56 divide-y divide-slate-100 overflow-y-auto text-sm">{d.tasks.slice(0, 8).map((t) => <li key={t.id} data-testid="instruction-row" className="flex items-start justify-between gap-3 py-2">
      <div className="min-w-0"><p className="break-words">{t.instruction}</p>{t.result && <p className="mt-0.5 whitespace-pre-wrap break-words text-slate-600">{t.result}</p>}</div>
      <span className={cx("flex shrink-0 items-center gap-2 text-xs", LOOK[t.status][1])}>{LOOK[t.status][0]}{(t.status === "waiting" || t.status === "working") && <button type="button" className="underline" onClick={async () => { await fetch(`/api/tasks?id=${t.id}`, { method: "DELETE" }); await load(); }}>Cancel</button>}</span></li>)}</ul>}
  </section>;
}
