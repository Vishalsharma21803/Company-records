"use client";
import { useEffect, useState } from "react";
import { Briefcase, Loader2 } from "lucide-react";
const field = "w-full rounded-lg border border-slate-300 px-3 py-2 mb-4 outline-none focus:ring-2 focus:ring-indigo-500";
export default function SignupPage() {
  const [f, setF] = useState({ code: "", name: "", username: "", password: "" }), [err, setErr] = useState(""), [busy, setBusy] = useState(false), [ready, setReady] = useState(false);
  useEffect(() => { const code = new URLSearchParams(window.location.search).get("code"); if (code) { setF((x) => ({ ...x, code })); window.history.replaceState(null, "", "/signup"); } setReady(true); }, []);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr("");
    const r = await fetch("/api/signup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f) }).catch(() => null);
    if (r?.ok) { window.location.href = "/settings#connect-ai"; return; }
    setErr((await r?.json().catch(() => ({})))?.error || "Sign-up failed. Try again."); setBusy(false);
  }
  const input = (k: keyof typeof f, label: string, extra: object = {}) => <><label className="mb-1 block text-sm font-medium text-slate-700" htmlFor={k}>{label}</label><input id={k} className={field} required value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...extra} /></>;
  return <main className="grid min-h-screen place-items-center bg-gradient-to-br from-indigo-50 via-white to-sky-50 px-4"><form method="post" onSubmit={submit} className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-xl shadow-indigo-100 ring-1 ring-slate-200">
    <div className="mb-6 flex items-center gap-3"><div className="grid size-10 place-items-center rounded-xl bg-indigo-600 text-white"><Briefcase className="size-5" /></div><div><h1 className="text-lg font-semibold">Create your dashboard</h1><p className="text-sm text-slate-500">Private to you</p></div></div>
    {input("code", "Invite code", { autoComplete: "off" })}{input("name", "Your name", { autoComplete: "name" })}{input("username", "Username", { autoComplete: "username", minLength: 3 })}{input("password", "Password (10 or more characters)", { type: "password", autoComplete: "new-password", minLength: 10 })}
    <p className="mb-4 text-xs text-slate-500">Other people here can’t see your data. The person who runs this dashboard controls the server it’s stored on.</p>
    {err && <p role="alert" className="mb-3 text-sm text-rose-600">{err}</p>}
    <button type="submit" disabled={!ready || busy} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 font-medium text-white hover:bg-indigo-700 disabled:opacity-60">{busy && <Loader2 className="size-4 animate-spin" />}{busy ? "Creating…" : "Create"}</button>
    <p className="mt-4 text-center text-sm text-slate-500">Have an account? <a className="text-indigo-700 underline" href="/login">Sign in</a></p></form></main>;
}
