"use client";
import { useCallback, useEffect, useState } from "react";
import { Plug } from "lucide-react";
import { Button, copyText, inputCls, cx, useToast } from "./ui";

type Token = { id: string; name: string; last4: string; created_at: string; last_used_at: string | null };
const REPO = "Vishalsharma21803/Company-records";
const TOOLS: [string, string[]][] = [
  ["Claude Code", [`claude plugin marketplace add ${REPO}`, "claude plugin install job-hunt@company-records"]],
  ["Codex", [`codex plugin marketplace add ${REPO}`, "codex plugin add job-hunt@company-records"]],
  ["Antigravity", [`git clone --depth 1 https://github.com/${REPO}.git job-hunt-plugin`, "agy plugin install ./job-hunt-plugin/plugins/job-hunt"]],
];
function Command({ text }: { text: string }) {
  const toast = useToast();
  return <div className="flex items-center gap-2 rounded-lg bg-slate-900 px-3 py-2 text-slate-100"><code className="min-w-0 flex-1 overflow-x-auto whitespace-pre text-xs">{text}</code>
    <button type="button" className="shrink-0 text-xs text-slate-300 hover:text-white" onClick={async () => { if (await copyText(text)) toast("Copied"); }}>Copy</button></div>;
}
export function ConnectAI() {
  const toast = useToast();
  const [tokens, setTokens] = useState<Token[] | null>(null);
  const [name, setName] = useState(""), [fresh, setFresh] = useState(""), [tool, setTool] = useState(0), [origin, setOrigin] = useState("");
  const load = useCallback(async () => { const r = await fetch("/api/tokens", { cache: "no-store" }); if (r.ok) setTokens((await r.json()).tokens); }, []);
  useEffect(() => { setOrigin(window.location.origin); load(); }, [load]);
  async function create() {
    const r = await fetch("/api/tokens", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) }); const j = await r.json().catch(() => ({}));
    if (!r.ok) { toast(j.error || "Couldn’t create a token", false); return; } setFresh(j.token); setName(""); await load();
  }
  async function revoke(t: Token) {
    if (!confirm(`Disconnect “${t.name}”? The AI on that computer loses access straight away.`)) return;
    const r = await fetch(`/api/tokens?id=${t.id}`, { method: "DELETE" }); if (r.ok) { toast("Disconnected"); await load(); }
  }
  return <section className="rounded-2xl border border-slate-200 bg-white p-5" data-testid="connect-ai" id="connect-ai">
    <h2 className="flex items-center gap-2 font-semibold"><Plug className="size-4 text-indigo-600" />Connect your AI</h2>
    <p className="mt-1 text-sm text-slate-600">Use your own Claude Code, Codex or Antigravity. It runs on your computer with your sign-in. Job board keys stay on that computer; they’re never sent here.</p>
    <ol className="mt-4 space-y-4 text-sm">
      <li><p className="font-medium">1. Install the plugin</p>
        <div role="tablist" className="my-2 flex flex-wrap gap-1">{TOOLS.map(([t], i) => <button key={t} role="tab" aria-selected={tool === i} type="button" onClick={() => setTool(i)} className={cx("rounded-lg px-3 py-1", tool === i ? "bg-indigo-50 font-medium text-indigo-800" : "text-slate-600 hover:bg-slate-50")}>{t}</button>)}</div>
        <div className="space-y-1.5">{TOOLS[tool][1].map((c) => <Command key={c} text={c} />)}</div></li>
      <li><p className="font-medium">2. Create a token for this computer</p>
        <div className="mt-2 flex flex-wrap items-center gap-2"><input data-testid="plugin-token-name" aria-label="Computer name" className={cx(inputCls, "max-w-xs")} placeholder="Name, e.g. My laptop" value={name} onChange={(e) => setName(e.target.value)} /><Button data-testid="plugin-token-create" onClick={create}>Create token</Button></div>
        {fresh && <div className="mt-2 rounded-lg bg-amber-50 p-3"><p className="font-medium text-amber-900">Copy it now: it won’t be shown again.</p><code data-testid="plugin-token" className="mt-1 block break-all text-xs">{fresh}</code>
          <Button size="sm" className="mt-2" onClick={async () => { if (await copyText(fresh)) toast("Token copied"); }}>Copy</Button></div>}</li>
      <li><p className="font-medium">3. Connect it</p><p className="mb-2 text-slate-600">Ask your AI “connect my job dashboard”. It gives you one command to run in a terminal. That asks for this address, the token, and your Treg or Bright Data key if you have one. Don’t paste keys into the chat.</p>{origin && <Command text={origin} />}</li>
      <li><p className="font-medium">4. Set it up together</p><p className="text-slate-600">Say “set up my job search” and give it your résumé. It asks a few questions, suggests answers, and fills in the rules below.</p></li>
    </ol>
    {tokens && tokens.length > 0 && <ul className="mt-4 divide-y divide-slate-100 rounded-lg border border-slate-200">{tokens.map((t) => <li key={t.id} data-testid="plugin-token-row" className="flex items-center justify-between gap-3 p-3 text-sm">
      <span><span className="font-medium">{t.name}</span> <span className="text-slate-500">· ends in {t.last4} · {t.last_used_at ? `last used ${new Date(t.last_used_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}` : "not used yet"}</span></span><Button size="sm" onClick={() => revoke(t)}>Disconnect</Button></li>)}</ul>}
  </section>;
}
