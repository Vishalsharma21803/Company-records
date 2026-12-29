"use client";
import { useCallback, useEffect, useState } from "react";
import { FileText, Mail, Users } from "lucide-react";
import { Button, copyText, cx, inputCls, useToast } from "./ui";

const send = async (url: string, method: string, body?: object | FormData) => {
  const r = await fetch(url, { method, ...(body instanceof FormData ? { body } : body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) }).catch(() => null);
  return { ok: !!r?.ok, data: (await r?.json().catch(() => ({}))) ?? {} };
};
const card = "rounded-2xl border border-slate-200 bg-white p-5";

export function BaseResume() {
  const toast = useToast(); const [name, setName] = useState<string | null>(null);
  useEffect(() => { fetch("/api/settings/resume").then((r) => r.json()).then((j) => setName(j.filename)).catch(() => {}); }, []);
  return <section className={card} data-testid="base-resume"><h2 className="flex items-center gap-2 font-semibold"><FileText className="size-4 text-indigo-600" />Your résumé (PDF)</h2>
    <p className="mt-1 mb-3 text-sm text-slate-600">{name ? <>Saved: <span className="font-medium">{name}</span>. Used for every job without a tailored one.</> : "Used for every job without a tailored one."}</p>
    <input type="file" accept="application/pdf" aria-label="Résumé PDF" data-testid="base-resume-file" className="text-sm" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; const form = new FormData(); form.set("file", f); const r = await send("/api/settings/resume", "POST", form); if (r.ok) { setName(r.data.filename); toast("Résumé saved"); } else toast(r.data.error || "Couldn’t save it", false); }} />
  </section>;
}
export function GmailSettings() {
  const toast = useToast(); const [s, setS] = useState<{ address: string | null; from: string | null } | null>(null);
  const [address, setA] = useState(""), [password, setP] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => { fetch("/api/settings/gmail").then((r) => r.json()).then(setS).catch(() => {}); }, []);
  async function save() { setBusy(true); setErr(""); const r = await send("/api/settings/gmail", "PUT", { address, password }); setBusy(false); setP(""); if (r.ok) { setS(r.data); toast("Gmail connected"); } else setErr(r.data.error || "Couldn’t connect"); }
  return <section className={card} data-testid="gmail-settings"><h2 className="flex items-center gap-2 font-semibold"><Mail className="size-4 text-indigo-600" />Gmail</h2>
    <p className="mt-1 text-sm text-slate-600">Reads replies from employers into your Inbox, and sends an email only when you press Send. Optional.</p>
    {s?.address ? <div className="mt-3 flex flex-wrap items-center gap-3 text-sm"><span>Connected: <span className="font-medium">{s.address}</span></span><Button size="sm" onClick={async () => { if (!confirm("Disconnect Gmail? Emails already in your Inbox stay.")) return; const r = await send("/api/settings/gmail", "DELETE"); if (r.ok) setS(r.data); }}>Disconnect</Button></div>
      : <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label className="text-sm"><span className="mb-1 block text-slate-600">Gmail address</span><input type="email" autoComplete="off" className={inputCls} value={address} onChange={(e) => setA(e.target.value)} /></label>
        <label className="text-sm"><span className="mb-1 block text-slate-600">App password</span><input type="password" autoComplete="off" className={inputCls} value={password} onChange={(e) => setP(e.target.value)} /></label>
        <p className="text-xs text-slate-500 sm:col-span-2">Google → Security → 2-Step Verification → App passwords gives you 16 letters. Not your normal password. It’s stored encrypted, and you can cancel it at Google any time.</p>
        {err && <p role="alert" className="text-sm text-rose-700 sm:col-span-2">{err}</p>}<div><Button type="submit" disabled={busy || !address || password.replace(/\s/g, "").length < 16}>{busy ? "Checking…" : "Connect Gmail"}</Button></div></form>}
  </section>;
}
export function PasswordSettings({ username }: { username: string }) {
  const toast = useToast(); const [current, setC] = useState(""), [next, setN] = useState(""), [err, setErr] = useState("");
  return <section className={card} data-testid="password-settings"><h2 className="font-semibold">Password</h2><p className="mt-1 mb-3 text-sm text-slate-600">Signed in as {username}. Changing it signs out your other devices.</p>
    <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); setErr(""); const r = await send("/api/account", "PUT", { current, next }); if (r.ok) { setC(""); setN(""); toast("Password changed"); } else setErr(r.data.error || "Couldn’t change it"); }}>
      <input type="password" autoComplete="current-password" aria-label="Current password" placeholder="Current password" className={cx(inputCls, "max-w-52")} value={current} onChange={(e) => setC(e.target.value)} />
      <input type="password" autoComplete="new-password" aria-label="New password" placeholder="New password (10+ characters)" className={cx(inputCls, "max-w-64")} value={next} onChange={(e) => setN(e.target.value)} /><Button type="submit" disabled={!current || next.length < 10}>Change</Button></form>
    {err && <p role="alert" className="mt-2 text-sm text-rose-700">{err}</p>}</section>;
}
type People = { ready: boolean; users: { id: string; username: string; display_name: string; disabled: boolean; created_at: string }[]; invites: { id: string; last4: string; note: string | null; expires_at: string }[] };
export function PeopleSettings() {
  const toast = useToast(); const [d, setD] = useState<People | null>(null); const [note, setNote] = useState(""), [code, setCode] = useState("");
  const load = useCallback(async () => { const r = await fetch("/api/people", { cache: "no-store" }); if (r.ok) setD(await r.json()); }, []);
  useEffect(() => { load(); }, [load]);
  if (!d) return null;
  return <section className={card} data-testid="people-settings"><h2 className="flex items-center gap-2 font-semibold"><Users className="size-4 text-indigo-600" />People</h2>
    <p className="mt-1 text-sm text-slate-600">Invite someone to their own private dashboard. They can’t see your data or use your keys, and you can’t see theirs here.</p>
    {!d.ready ? <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900" data-testid="people-not-ready">Accounts need a one-time database update before you can invite anyone.</p> : <>
      <div className="mt-3 flex flex-wrap items-center gap-2"><input aria-label="Who is it for" data-testid="invite-note" className={cx(inputCls, "max-w-xs")} placeholder="Who is it for?" value={note} onChange={(e) => setNote(e.target.value)} />
        <Button data-testid="invite-create" onClick={async () => { const r = await send("/api/people", "POST", { note }); if (r.ok) { setCode(r.data.code); setNote(""); await load(); } else toast(r.data.error || "Couldn’t create it", false); }}>Create invite code</Button></div>
      {code && <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm"><p className="text-amber-900">Works once, for 7 days, at {window.location.origin}/signup</p><code data-testid="invite-code" className="mt-1 block text-base font-semibold">{code}</code><Button size="sm" className="mt-2" onClick={async () => { if (await copyText(`${window.location.origin}/signup?code=${code}`)) toast("Link copied"); }}>Copy sign-up link</Button></div>}
      <ul className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
        {!d.users.length && !d.invites.length && <li className="p-3 text-slate-500">Only you so far.</li>}
        {d.users.map((u) => <li key={u.id} data-testid="person-row" className="flex items-center justify-between gap-3 p-3"><span><span className="font-medium">{u.display_name}</span> <span className="text-slate-500">· {u.username}{u.disabled ? " · turned off" : ""}</span></span>
          <Button size="sm" onClick={async () => { if (!u.disabled && !confirm(`Turn off ${u.display_name}’s account? They’re signed out at once. Their data is kept.`)) return; await send("/api/people", "PATCH", { id: u.id, disabled: !u.disabled }); await load(); }}>{u.disabled ? "Turn on" : "Turn off"}</Button></li>)}
        {d.invites.map((i) => <li key={i.id} className="flex items-center justify-between gap-3 p-3"><span>Invite ending {i.last4}{i.note ? ` · ${i.note}` : ""} <span className="text-slate-500">· until {new Date(i.expires_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}</span></span><Button size="sm" onClick={async () => { await send(`/api/people?invite=${i.id}`, "DELETE"); await load(); }}>Cancel</Button></li>)}</ul></>}
  </section>;
}
