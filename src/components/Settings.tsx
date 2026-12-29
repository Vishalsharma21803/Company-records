"use client";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, KeyRound, Loader2, Sparkles, UserRound, Wand2 } from "lucide-react";
import { AddJobModal } from "./AddJobModal";
import { Shell } from "./Shell";
import { ProfileDetails } from "./ProfileDetails";
import { EMPTY_PROFILE_PLACEHOLDER, type ProfileShape } from "./ProfileDetails";
import { Button, copyText, cx, inputCls, useToast } from "./ui";
import { ScraperSettingsSection } from "./ScraperSettings";
import { LiveSendingSwitch } from "./LiveSendingSwitch";
import { RulesSettings } from "./RulesSettings";
import { ConnectAI } from "./ConnectAI";
import { BaseResume, GmailSettings, PasswordSettings, PeopleSettings } from "./AccountSettings";
import type { ScraperHealth, ScraperSettings } from "@/lib/scraper-settings";

type Profile = ProfileShape;
type Keys = Record<string, { set: boolean; last4: string | null; from: string | null }>;
type Data = { profile: Profile; ai: { provider: string; model: string; reasoning: string }; keys: Keys; tokens: { id: string; name: string; last4: string; created_at: string }[];
  providers: { id: string; label: string }[]; reasoning: string[]; scraper: ScraperSettings; scraperHealth: ScraperHealth | null };

const GROUPS: { title: string; fields: [string, string, ("area" | "check")?][] }[] = [
  { title: "Contact", fields: [["full_name", "Full name"], ["email", "Email"], ["phone", "Phone"], ["city", "Current city"], ["linkedin", "LinkedIn URL"], ["github", "GitHub URL"], ["portfolio", "Portfolio / website"], ["resume_link", "Original resume link (Google Drive)"]] },
  { title: "Education", fields: [["college", "College"], ["degree", "Degree"], ["graduation_year", "Graduation year"], ["cgpa", "CGPA"]] },
  { title: "Work", fields: [["current_company", "Current company"], ["current_title", "Current title"], ["current_title_since", "In current title since"], ["total_experience", "Total experience"]] },
  { title: "Standard answers", fields: [["notice_period", "Notice period"], ["earliest_joining", "Earliest joining"], ["current_ctc", "Current CTC (INR/year)"], ["expected_ctc", "Expected CTC (INR/year)"],
    ["expected_ctc_only_when_asked", "Give expected CTC only when a form asks for it", "check"], ["relocation", "Relocation"], ["work_authorization", "Work authorization"], ["needs_sponsorship", "Needs visa sponsorship"],
    ["gender", "Gender"], ["disability", "Disability"], ["why_change", "Why I'm looking to change jobs", "area"], ["extra_notes", "Other facts the AI may use", "area"]] },
];
const DOT_MODELS: Record<string, string[]> = {
  "dot-claude": ["sonnet", "haiku", "opus"],
  "dot-codex": ["default"],
  "dot-antigravity": [
    "default",
    "gemini-4-neon-low",
    "gemini-4-neon-medium",
    "gemini-4-neon-high",
    "gemini-4-neon-xhigh",
    "gemini-4-carbon-low",
    "gemini-4-carbon-medium",
    "gemini-4-carbon-high",
    "gemini-4-hydrogen-low",
    "gemini-4-hydrogen-medium",
    "gemini-4-hydrogen-high",
    "gemini-4-hydrogen-xhigh",
    "claude-sonnet-5-5-low",
    "claude-sonnet-5-5-medium",
    "claude-sonnet-5-5-high",
    "claude-opus-5-5-low",
    "claude-opus-5-5-medium",
    "claude-opus-5-5-high",
  ],
};
const isDot = (p: string) => p in DOT_MODELS;
const DOT_MODEL_LABEL: Record<string, string> = {
  sonnet: "Sonnet (recommended)",
  haiku: "Haiku (fastest)",
  opus: "Opus (best, slowest)",
  default: "Default",
  "gemini-4-neon-low": "Gemini 4 Neon (Low)",
  "gemini-4-neon-medium": "Gemini 4 Neon (Medium)",
  "gemini-4-neon-high": "Gemini 4 Neon (High)",
  "gemini-4-neon-xhigh": "Gemini 4 Neon (XHigh)",
  "gemini-4-carbon-low": "Gemini 4 Carbon (Low)",
  "gemini-4-carbon-medium": "Gemini 4 Carbon (Medium)",
  "gemini-4-carbon-high": "Gemini 4 Carbon (High)",
  "gemini-4-hydrogen-low": "Gemini 4 Hydrogen (Low)",
  "gemini-4-hydrogen-medium": "Gemini 4 Hydrogen (Medium)",
  "gemini-4-hydrogen-high": "Gemini 4 Hydrogen (High)",
  "gemini-4-hydrogen-xhigh": "Gemini 4 Hydrogen (XHigh)",
  "claude-sonnet-5-5-low": "Claude Sonnet 5.5 (Low)",
  "claude-sonnet-5-5-medium": "Claude Sonnet 5.5 (Medium)",
  "claude-sonnet-5-5-high": "Claude Sonnet 5.5 (High)",
  "claude-opus-5-5-low": "Claude Opus 5.5 (Low)",
  "claude-opus-5-5-medium": "Claude Opus 5.5 (Medium)",
  "claude-opus-5-5-high": "Claude Opus 5.5 (High)",
};
const REASON_LABEL: Record<string, string> = { off: "Off (fastest)", low: "Low", medium: "Medium", high: "High (slowest)" };

export function SettingsPage({ slackThread, owner, username }: { slackThread?: string; owner: boolean; username: string }) {
  const toast = useToast();
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [d, setD] = useState<Data | null>(null);
  const [profileRevision, setProfileRevision] = useState(0);
  const [profile, setProfile] = useState<Profile>(EMPTY_PROFILE_PLACEHOLDER);
  const [ai, setAI] = useState({ provider: "gemini", model: "", reasoning: "low" });
  const [models, setModels] = useState<string[]>([]);
  const [modelErr, setModelErr] = useState("");
  const [keyInput, setKeyInput] = useState("");
  const [busy, setBusy] = useState("");
  const [test, setTest] = useState<{ answer?: string; ms?: number; fallback?: string; error?: string } | null>(null);
  const [token, setToken] = useState("");
  const [tokenName, setTokenName] = useState("");
  const [loadErr, setLoadErr] = useState("");
  const load = useCallback(async () => {
    const r = await fetch("/api/settings", { cache: "no-store" }).catch(() => null);
    if (r?.status === 401) { window.location.href = "/login"; return; }
    if (!r?.ok) { setLoadErr("Couldn’t load settings. Reload the page to try again."); return; }
    const j: Data = await r.json(); setLoadErr(""); setD(j); setProfile(j.profile); setProfileRevision((v) => v + 1); setAI(j.ai);
  }, []);
  useEffect(() => { load(); }, [load]);
  const loadModels = useCallback(async (p: string) => {
    setModels([]); setModelErr("");
    const r = await fetch(`/api/settings/models?provider=${p}`);
    const j = await r.json().catch(() => ({}));
    if (r.ok) setModels(j.models); else setModelErr(j.error || "Couldn’t load models");
  }, []);
  useEffect(() => { if (d && !isDot(ai.provider) && d.keys[ai.provider]?.set) loadModels(ai.provider); else { setModels([]); setModelErr(""); } }, [ai.provider, d, loadModels]);

  async function save(body: object, msg: string) {
    setBusy("save");
    const r = await fetch("/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setBusy(""); if (r.ok) { toast(msg); await load(); } else toast((await r.json().catch(() => ({}))).error || "Couldn’t save", false);
  }
  async function saveKey(remove = false) {
    setBusy("key");
    const r = await fetch("/api/settings/keys", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: ai.provider, key: remove ? null : keyInput }) });
    setBusy(""); setKeyInput("");
    if (r.ok) { toast(remove ? "Key removed" : "Key saved"); await load(); } else toast((await r.json().catch(() => ({}))).error || "Couldn’t save key", false);
  }
  async function runTest() {
    setBusy("test"); setTest(null);
    const r = await fetch("/api/settings/test", { method: "POST" }); const j = await r.json().catch(() => ({}));
    setBusy(""); setTest(r.ok ? { answer: j.answer, ms: j.ms, fallback: j.fallback } : { error: j.error || "Test failed" });
  }
  async function newToken() {
    const r = await fetch("/api/settings/token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: tokenName }) });
    const j = await r.json(); setToken(j.token); setTokenName(""); await load();
  }
  async function revokeToken(id: string, name: string) {
    if (!confirm(`Disconnect “${name}”? That browser's extension stops working until you give it a new token.`)) return;
    const r = await fetch(`/api/settings/token?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    if (r.ok) { toast("Token revoked"); await load(); } else toast("Couldn’t revoke the token", false);
  }
  if (!d) return <Shell onAdd={() => setAdding(true)} slackThread={slackThread}><p role={loadErr ? "alert" : undefined} className={cx("text-sm", loadErr ? "text-rose-700" : "text-slate-500")}>{loadErr || "Loading settings…"}</p>{adding && <AddJobModal onClose={() => setAdding(false)} onAdded={() => { setAdding(false); router.push("/?view=saved"); }} />}</Shell>;
  const key = d.keys[ai.provider];
  const onDot = isDot(ai.provider);
  const dirty = JSON.stringify(profile) !== JSON.stringify(d.profile);
  return <Shell onAdd={() => setAdding(true)} slackThread={slackThread}>
    <div className="w-full space-y-6 pb-24">
      <div><h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="text-sm text-slate-500">{owner ? "What the Apply Assistant knows about you, which AI writes your answers, and how dot scrapes jobs." : "Your AI, what it searches for, and the details used in applications."}</p></div>

      {!owner && <><ConnectAI /><RulesSettings /><BaseResume /></>}
      <section className="rounded-2xl border border-slate-200 bg-white p-5" data-testid="ai-settings">
        <h2 className="flex items-center gap-2 font-semibold"><Sparkles className="size-4 text-indigo-600" />AI for written answers</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <label className="text-sm"><span className="mb-1 block text-slate-600">Provider</span>
            <select data-testid="ai-provider" className={inputCls} value={ai.provider} onChange={(e) => setAI({ ...ai, provider: e.target.value, model: isDot(e.target.value) ? DOT_MODELS[e.target.value][0] : "", reasoning: isDot(e.target.value) && ai.reasoning === "off" ? "low" : ai.reasoning })}>
              {d.providers.filter((p) => owner || !isDot(p.id)).map((p) => <option key={p.id} value={p.id}>{p.label}{isDot(p.id) || d.keys[p.id]?.set ? "" : " (no key)"}</option>)}
            </select></label>
          <label className="text-sm"><span className="mb-1 block text-slate-600">Model</span>
            {onDot ? <select data-testid="ai-model" className={inputCls} value={ai.model} onChange={(e) => setAI({ ...ai, model: e.target.value })}>
              {DOT_MODELS[ai.provider].map((m) => <option key={m} value={m}>{DOT_MODEL_LABEL[m] ?? m}</option>)}
            </select> : models.length ? <select data-testid="ai-model" className={inputCls} value={ai.model} onChange={(e) => setAI({ ...ai, model: e.target.value })}>
              {!models.includes(ai.model) && <option value={ai.model}>{ai.model || "Choose a model"}</option>}
              {models.map((m) => <option key={m} value={m}>{m}</option>)}
            </select> : <input data-testid="ai-model" className={inputCls} value={ai.model} placeholder={key?.set ? "Loading models…" : "Add a key first"} onChange={(e) => setAI({ ...ai, model: e.target.value })} />}
            {modelErr && <span className="mt-1 block text-xs text-rose-700">{modelErr}</span>}</label>
          <label className="text-sm"><span className="mb-1 block text-slate-600">Reasoning</span>
            <select data-testid="ai-reasoning" className={inputCls} value={ai.reasoning} onChange={(e) => setAI({ ...ai, reasoning: e.target.value })}>
              {d.reasoning.filter((r) => !onDot || r !== "off").map((r) => <option key={r} value={r}>{REASON_LABEL[r]}</option>)}
            </select></label>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="primary" data-testid="ai-save" disabled={busy !== "" || !ai.model || JSON.stringify(ai) === JSON.stringify(d.ai)} onClick={() => save({ ai }, "AI choice saved")}>Save AI choice</Button>
          <Button data-testid="ai-test" disabled={busy !== "" || (!isDot(d.ai.provider) && !d.keys[d.ai.provider]?.set)} onClick={runTest}>{busy === "test" ? <Loader2 className="size-4 animate-spin" /> : <Wand2 className="size-4" />}Test saved choice</Button>
          <span className="text-xs text-slate-500">Saved: {d.providers.find((p) => p.id === d.ai.provider)?.label} · {d.ai.model} · reasoning {d.ai.reasoning}</span>
        </div>
        {test && <p data-testid="ai-test-result" className={cx("mt-2 rounded-lg p-3 text-sm", test.error ? "bg-rose-50 text-rose-800" : "bg-emerald-50 text-emerald-900")}>{test.error ?? `“${test.answer}” · ${((test.ms ?? 0) / 1000).toFixed(1)}s${test.fallback ? ` · ${test.fallback}` : ""}`}</p>}
        {onDot ? <p className="mt-3 text-xs text-slate-500">No API key required: this runs on the dot computer with its own sign-in, the same way dot answers in Slack. If it can’t answer, Claude or Antigravity on the dot computer tries next, then Gemini, and the panel tells you which one wrote the answer.</p> : <div className="mt-4 rounded-xl bg-slate-50 p-3">
          <p className="flex items-center gap-2 text-sm font-medium"><KeyRound className="size-4" />{d.providers.find((p) => p.id === ai.provider)?.label} key</p>
          <p className="mt-1 text-xs text-slate-500" data-testid="key-status">{key?.set ? `Saved (ends in ${key.last4}${key.from === "server" ? ", set on the server" : ""}). Keys are stored encrypted and never shown again.` : "No key yet."}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <input data-testid="key-input" type="password" autoComplete="off" className={cx(inputCls, "max-w-md")} placeholder="Paste API key" value={keyInput} onChange={(e) => setKeyInput(e.target.value)} />
            <Button disabled={busy !== "" || keyInput.trim().length < 10} onClick={() => saveKey()}>Save key</Button>
            {key?.from === "dashboard" && <Button variant="ghost" disabled={busy !== ""} onClick={() => saveKey(true)}>Remove</Button>}
          </div>
        </div>}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5" data-testid="profile-settings">
        <h2 className="flex items-center gap-2 font-semibold"><UserRound className="size-4 text-indigo-600" />Your details</h2>
        <p className="text-xs text-slate-500">Filled straight into forms, no AI. Written answers use these plus your resume facts.</p>
        {GROUPS.map((g) => <div key={g.title} className="mt-4">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{g.title}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {g.fields.map(([k, label, kind]) => kind === "check"
              ? <label key={k} className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={Boolean(profile[k])} onChange={(e) => setProfile({ ...profile, [k]: e.target.checked })} />{label}</label>
              : <label key={k} className={cx("text-sm", kind === "area" && "sm:col-span-2")}><span className="mb-1 block text-slate-600">{label}</span>
                {kind === "area" ? <textarea data-testid={`p-${k}`} className={cx(inputCls, "min-h-20")} value={String(profile[k] ?? "")} onChange={(e) => setProfile({ ...profile, [k]: e.target.value })} />
                  : <input data-testid={`p-${k}`} className={inputCls} value={String(profile[k] ?? "")} onChange={(e) => setProfile({ ...profile, [k]: e.target.value })} />}</label>)}
          </div>
        </div>)}
        <ProfileDetails key={profileRevision} profile={profile} update={(patch) => setProfile((p) => ({ ...p, ...patch }))} />
        <div className="mt-4">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Resume facts (from your master resume)</h3>
          <p className="mb-2 text-xs text-slate-500">The AI may only use what is written here and above. Keep the Do Not Claim list in it.</p>
          <textarea data-testid="p-resume_facts" className={cx(inputCls, "min-h-64 font-mono text-xs")} value={String(profile.resume_facts ?? "")} onChange={(e) => setProfile({ ...profile, resume_facts: e.target.value })} />
        </div>
      </section>

      <ScraperSettingsSection owner={owner} key={JSON.stringify(d.scraper)} saved={d.scraper} health={d.scraperHealth} busy={busy !== ""} onSave={(scraper) => save({ scraper }, "Scraping choices saved")} />

      {!owner && <GmailSettings />}
      <section className="rounded-2xl border border-slate-200 bg-white p-5" data-testid="email-sending-settings">
        <h2 className="font-semibold">Outreach email sending</h2>
        <p className="mt-1 mb-3 text-sm text-slate-600">When on, emails you send from the Outreach page go from your Gmail. Each one still asks before it goes.</p>
        <LiveSendingSwitch compact />
      </section>
      <section className="rounded-2xl border border-slate-200 bg-white p-5" data-testid="token-settings">
        <h2 className="font-semibold">Chrome extension</h2>
        <p className="mt-1 text-sm text-slate-600">Each browser gets its own token, used instead of your password. Several can be connected at once; adding one never disconnects the others.</p>
        <ul className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200" data-testid="token-list">
          {d.tokens.length === 0 && <li className="p-3 text-sm text-slate-500">Not connected yet.</li>}
          {d.tokens.map((t) => <li key={t.id} data-testid="token-row" className="flex items-center justify-between gap-3 p-3 text-sm">
            <span><span className="font-medium">{t.name}</span> <span className="text-slate-500">· ends in {t.last4}{t.created_at ? ` · added ${new Date(t.created_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}` : ""}</span></span>
            <Button size="sm" data-testid="token-revoke" onClick={() => revokeToken(t.id, t.name)}>Revoke</Button></li>)}
        </ul>
        {token && <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm"><p className="font-medium text-amber-900">Copy it now: it won’t be shown again.</p>
          <code data-testid="new-token" className="mt-1 block break-all text-xs">{token}</code>
          <Button size="sm" className="mt-2" onClick={async () => { if (await copyText(token)) toast("Token copied"); }}>Copy</Button></div>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input data-testid="token-name" className={cx(inputCls, "max-w-xs")} placeholder="Name, e.g. Laptop Chrome" value={tokenName} onChange={(e) => setTokenName(e.target.value)} />
          <Button data-testid="token-btn" onClick={newToken}>Add a token</Button>
        </div>
      </section>
      {owner ? <><ConnectAI /><RulesSettings /><PeopleSettings /></> : <PasswordSettings username={username} />}
    </div>
    {dirty && <div data-testid="settings-save-bar" className="workspace-sidebar-offset fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:px-6 lg:left-[var(--sidebar-width,236px)]">
      <div className="flex w-full items-center justify-end gap-2"><span className="text-sm text-slate-500">Unsaved changes</span>
        <Button onClick={() => { setProfile(d.profile); setProfileRevision((v) => v + 1); }}>Discard</Button>
        <Button variant="primary" data-testid="profile-save" disabled={busy !== ""} onClick={() => save({ profile }, "Details saved")}><CheckCircle2 className="size-4" />Save details</Button></div>
    </div>}
    {adding && <AddJobModal onClose={() => setAdding(false)} onAdded={() => { setAdding(false); router.push("/?view=saved"); }} />}
  </Shell>;
}
