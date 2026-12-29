"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, ArrowLeft, CheckCircle2, ChevronDown, Clock, ExternalLink, Inbox as InboxIcon, Link2, Loader2, Mail, MailOpen,
  Newspaper, Paperclip, RefreshCw, Search, Sparkles, Undo2 } from "lucide-react";
import { AddJobModal } from "./AddJobModal";
import { Drawer } from "./Drawer";
import { useMe } from "./Me";
import { Shell } from "./Shell";
import { Button, cx, dateKeyIST, todayIST, useToast } from "./ui";
import type { InboxJobOption, JobRow } from "@/lib/queries";
import { fetchWithRetry } from "@/lib/fetch-retry";
import { gmailLink } from "@/lib/gmail-link";
import { subscribeGmailSync, triggerGmailSync, type SyncOutcome } from "@/lib/gmail-sync-client";

type Category = "action" | "update" | "receipt" | "noise";
type Mail = { id:string; gmail_msgid:string|null; job_id:string|null; from_addr:string|null; from_name:string|null; subject:string|null; snippet:string|null;
  received_at:string|null; kind:string; needs_review:boolean; category:Category; triage_state:string; summary:string|null; due_text:string|null;
  action_link:string|null; done_at:string|null; attachment_count:number; company:string|null; job_title:string|null };
type Full = Mail & { to_addr:string|null; cc_addr:string|null; body_text:string|null; body_html:string|null; attachments:{ name:string; type?:string; size?:number|null }[] };
type InboxData = { messages:Mail[]; actionCount:number; pending:number; lastSync:string|null; triageOnline:boolean; retryable:number; reviewing:boolean; cloudActive?:boolean; cloudFallbackReady?:boolean };
export type InboxTab = "action"|"update"|"receipt"|"done"|"noise"|"all";

const TABS: { key:InboxTab; label:string; hint:string; icon:typeof Mail }[] = [
  { key:"action", label:"Needs action", hint:"Interviews, assessments, take-homes, recruiter requests and offers you haven't marked done.", icon:AlertCircle },
  { key:"update", label:"Updates", hint:"Real news about an application that needs nothing from you: shortlisted, viewed, rejected.", icon:Sparkles },
  { key:"receipt", label:"Receipts", hint:"“Application received” confirmations. Nothing to do.", icon:CheckCircle2 },
  { key:"done", label:"Done", hint:"Action emails you've marked done.", icon:MailOpen },
  { key:"noise", label:"Not job-related", hint:"Platform nudges, job alerts and newsletters. Hidden everywhere else.", icon:Newspaper },
  { key:"all", label:"All mail", hint:"Every job email, newest first.", icon:InboxIcon },
];
const CAT: Record<Category,{ label:string; tone:string }> = {
  action:{ label:"Needs action", tone:"bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300" },
  update:{ label:"Update", tone:"bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300" },
  receipt:{ label:"Receipt", tone:"bg-slate-100 text-slate-700 dark:bg-slate-500/15 dark:text-slate-300" },
  noise:{ label:"Not job-related", tone:"bg-slate-100 text-slate-500 dark:bg-slate-500/15 dark:text-slate-400" },
};
const inTab = (m:Mail, t:InboxTab) => t === "all" ? m.category !== "noise" : t === "done" ? m.category === "action" && Boolean(m.done_at)
  : t === "action" ? m.category === "action" && !m.done_at : m.category === t;

const IST = "Asia/Kolkata";
const sender = (m:{from_name:string|null; from_addr:string|null}) => m.from_name?.trim() || m.from_addr?.split("@")[0] || "Unknown sender";
function shortTime(d:string|null) {
  if (!d) return "";
  const t = new Date(d);
  const today = todayIST(), dk = dateKeyIST(d);
  if (dk && dk === today) return t.toLocaleTimeString("en-IN", { hour:"2-digit", minute:"2-digit", timeZone: IST });
  return t.toLocaleDateString("en-IN", { day:"numeric", month:"short", timeZone: IST, ...(dk && dk.slice(0, 4) !== today.slice(0, 4) ? { year:"numeric" } : {}) });
}
function fullTime(d:string|null) {
  if (!d) return "Date unknown";
  const t = new Date(d), mins = Math.round((Date.now() - t.getTime()) / 60000);
  const ago = mins < 60 ? `${Math.max(mins,1)} min ago` : mins < 1440 ? `${Math.round(mins/60)} h ago` : `${Math.round(mins/1440)} days ago`;
  return `${t.toLocaleString("en-IN", { weekday:"short", day:"numeric", month:"short", year:"numeric", hour:"2-digit", minute:"2-digit", timeZone: IST })} (${ago})`;
}
function Avatar({ name }:{ name:string }) {
  const hue = [...name].reduce((a,c)=>a+c.charCodeAt(0),0) % 360;
  return <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full text-sm font-semibold text-white" style={{ background:`hsl(${hue} 55% 45%)` }}>{name.slice(0,1).toUpperCase()}</span>;
}

export function InboxPage({ initial, slackThread, gmailAccount }: { initial: InboxJobOption[]; slackThread?: string; gmailAccount?: string }) {
  const toast = useToast();
  const [jobOptions, setJobOptions] = useState<InboxJobOption[]>(initial);
  const [openJob, setOpenJob] = useState<JobRow | null>(null);
  const params = useSearchParams(); const router = useRouter();
  const urlTab = params.get("tab") as InboxTab | null;
  const { owner } = useMe();
  const [tab,setTab]=useState<InboxTab>(urlTab && TABS.some((t)=>t.key===urlTab) ? urlTab : "action");
  const [selected,setSelected]=useState<string|null>(params.get("id"));
  const [data,setData]=useState<InboxData|null>(null);
  const [loadingList,setLoadingList]=useState(true);
  const [busy,setBusy]=useState("");
  const [syncing,setSyncing]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const seenOutcome=useRef<SyncOutcome | null>(null);
  const [query,setQuery]=useState("");
  const [unlinkedOnly,setUnlinkedOnly]=useState(false);
  const [adding,setAdding]=useState(false);

  const loadJobById = useCallback(async (id: string) => {
    try {
      const r = await fetchWithRetry(`/api/jobs/${id}?full=1`, { cache: "no-store" });
      if (r.status === 401) { window.location.href = "/login"; return null; }
      if (!r.ok) { toast("Couldn’t load job details.", false); return null; }
      const d = await r.json();
      if (d?.job) {
        const j = d.job as JobRow;
        setOpenJob(j);
        setJobOptions((prev) => prev.some((x) => x.id === j.id)
          ? prev.map((x) => (x.id === j.id ? { id: j.id, company: j.company, title: j.title, archived: j.archived } : x))
          : [{ id: j.id, company: j.company, title: j.title, archived: j.archived }, ...prev]);
        return j;
      }
      return null;
    } catch {
      toast("Network error loading job details. Please try again.", false);
      return null;
    }
  }, [toast]);

  const reloadOpenJob = useCallback(async () => {
    if (openJob) await loadJobById(openJob.id);
  }, [openJob, loadJobById]);

  const patchJob = useCallback(async (id: string, changes: Partial<JobRow> & Record<string, unknown>, msg?: string) => {
    let r: Response;
    try {
      r = await fetch(`/api/jobs/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(changes) });
    } catch {
      toast("Network error — couldn’t save. Please try again.", false);
      return false;
    }
    if (!r.ok) {
      toast((await r.json().catch(() => ({}))).error || "Couldn’t save", false);
      return false;
    }
    const res = await r.json();
    setOpenJob((cur) => (cur && cur.id === id ? { ...cur, ...changes, ...res, updated_at: new Date().toISOString() } : cur));
    setJobOptions((prev) => prev.map((x) => (x.id === id ? { ...x, ...(changes.title ? { title: String(changes.title) } : {}), ...(changes.archived !== undefined ? { archived: Boolean(changes.archived) } : {}) } : x)));
    if (msg) toast(msg);
    return true;
  }, [toast]);

  const patchReferral = useCallback(async (jobId: string, refId: string, changes: { status?: string; message?: string; subject?: string; email?: string; linkedin_message?: string; connect_note?: string }, msg?: string) => {
    let r: Response;
    try {
      r = await fetch(`/api/referrals/${refId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(changes) });
    } catch {
      toast("Network error — couldn’t update referral", false);
      return;
    }
    if (!r.ok) { toast("Couldn’t update referral", false); return; }
    const res = await r.json();
    setOpenJob((cur) => (!cur || cur.id !== jobId ? cur : { ...cur, referrals: cur.referrals.map((f) => (f.id === refId ? { ...f, ...changes, sent_at: res.sent_at, followup_at: res.followup_at ?? f.followup_at } : f)) }));
    if (msg) toast(msg);
  }, [toast]);

  const refresh=useCallback(async () => {
    setLoadingList((cur) => cur || !data);
    const r=await fetchWithRetry("/api/emails",{cache:"no-store"});
    if (r.status===401) { window.location.href="/login"; return null; }
    if (!r.ok) throw new Error(`Couldn’t load the inbox (HTTP ${r.status}).`);
    const d:InboxData=await r.json(); setData(d); setError(""); setLoadingList(false); return d;
  },[data]);

  const loadInitial = useCallback(() => {
    setError("");
    setLoadingList(true);
    refresh()
      .then(() => { triggerGmailSync({ reason: "inbox", force: true }); })
      .catch((err) => {
        setLoadingList(false);
        setError(err instanceof Error && err.message.startsWith("Couldn’t") ? err.message : "Couldn’t reach the inbox (network interrupted). Click Try again.");
      });
  }, [refresh]);

  useEffect(() => {
    loadInitial();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Subscribe to any in-flight background Gmail sync.
  useEffect(() => {
    const unsub = subscribeGmailSync(({ syncing: s, lastOutcome }) => {
      setSyncing(s);
      if (lastOutcome && lastOutcome !== seenOutcome.current) {
        seenOutcome.current = lastOutcome;
        if (lastOutcome.ok) {
          const res = lastOutcome.result;
          refresh().catch(() => {});
          setError("");
          setNotice(`Checked ${res.scanned} emails · ${res.inserted} new${res.filled ? ` · ${res.filled} full texts loaded` : ""}${res.cloudTriaged ? ` · ${res.cloudTriaged} read by cloud fallback` : ""}`);
        } else if (lastOutcome.manual) {
          setError(lastOutcome.error);
        }
      }
    });
    return unsub;
  }, [refresh]);
  const hasPending = Boolean(data?.pending);
  const triageOnline = Boolean(data?.triageOnline);
  const cloudFallbackReady = Boolean(data?.cloudFallbackReady);
  // Keep polling even if an individual request fails; if dot is offline and cloud fallback is available, drain a batch automatically.
  useEffect(() => {
    if (!hasPending) return;
    let waiting = false;
    const timer = setInterval(async () => {
      if (waiting) return;
      waiting = true;
      try {
        if (!triageOnline && cloudFallbackReady) {
          await fetch("/api/emails/review", { method: "POST" }).catch(() => {});
        }
        await refresh();
      } catch { /* The next poll retries. */ }
      finally { waiting = false; }
    }, 8000);
    return () => clearInterval(timer);
  }, [hasPending, triageOnline, cloudFallbackReady, refresh]);
  const initialDeepLink = useRef(Boolean(params.get("id")));
  // Opening an email from a link (?id=) shows the section it lives in — once on initial load, never after status changes.
  useEffect(() => {
    if (!data || !initialDeepLink.current) return;
    initialDeepLink.current = false;
    if (!selected) return;
    const m = data.messages.find((x) => x.id === selected);
    if (m && !inTab(m, tab)) setTab(m.category === "noise" ? "noise" : m.category === "action" && m.done_at ? "done" : m.category as InboxTab);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
  function go(t:InboxTab, id:string|null=null) { setTab(t); setSelected(id); router.replace(`/inbox?tab=${t}${id ? `&id=${id}` : ""}`, { scroll:false }); }
  function pick(id:string|null) { setSelected(id); router.replace(`/inbox?tab=${tab}${id ? `&id=${id}` : ""}`, { scroll:false }); }
  async function perform(key:string, fn:()=>Promise<void>) {
    setBusy(key);setError("");setNotice("");
    try { await fn(); } catch (err) { setError(err instanceof Error ? err.message : "Something went wrong."); }
    finally { setBusy(""); }
  }
  const patch = useCallback(async (id:string, changes:{job_id?:string;needs_review?:boolean;done?:boolean;category?:Category}, done?:string) => {
    const r=await fetch(`/api/emails/${id}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(changes)});
    if (!r.ok) throw new Error((await r.json().catch(()=>({}))).error || "Couldn’t update this email.");
    const d=await refresh();
    if (done) setNotice(done);
    if (d && selected===id && (changes.done!==undefined || changes.category!==undefined)) {
      const updated=d.messages.find((x)=>x.id===id);
      if (!updated || !inTab(updated,tab)) {
        setSelected(null);
        router.replace(`/inbox?tab=${tab}`, { scroll:false });
      }
    }
  },[refresh,router,selected,tab]);
  const check=()=>{
    setError(""); setNotice("");
    triggerGmailSync({ manual: true, force: true, reason: "manual" });
  };
  function review() {
    void perform("review", async () => {
      const response = await fetch("/api/emails/review", { method: "POST" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Couldn’t queue email reviews.");
      await refresh();
      if (!result.queued && !result.processed) { setNotice("No emails waiting for review."); return; }
      if (result.processed) {
        setNotice(`Cloud fallback (Gemini) read ${result.processed} email${result.processed === 1 ? "" : "s"}${result.queued ? ` · ${result.queued} remaining` : ""}.`);
        return;
      }
      setNotice(`${result.queued} email${result.queued === 1 ? "" : "s"} queued for review${result.online ? "." : ` Review will resume when ${owner ? "dot is online" : "your AI sorts them"}.`}`);
    });
  }
  const counts=useMemo(()=>Object.fromEntries(TABS.map((t)=>[t.key,(data?.messages ?? []).filter((m)=>inTab(m,t.key)).length])) as Record<InboxTab,number>,[data]);
  const unread=useMemo(()=>Object.fromEntries(TABS.map((t)=>[t.key,(data?.messages ?? []).filter((m)=>inTab(m,t.key) && m.needs_review).length])) as Record<InboxTab,number>,[data]);
  const shown=useMemo(()=>{
    const q=query.trim().toLowerCase();
    return (data?.messages ?? []).filter((m)=>inTab(m,tab) && (!unlinkedOnly || !m.job_id) &&
      (!q || [m.subject,m.from_name,m.from_addr,m.snippet,m.summary,m.company].some((x)=>x?.toLowerCase().includes(q))));
  },[data,tab,query,unlinkedOnly]);
  const active=jobOptions.filter((j)=>!j.archived);
  const current=data?.messages.find((m)=>m.id===selected) ?? null;
  return <Shell onAdd={()=>setAdding(true)} slackThread={slackThread}>
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Inbox</h1>
          <p className="text-sm text-slate-500" suppressHydrationWarning>All Gmail inbox emails (read-only) · last check {data?.lastSync ? shortTime(data.lastSync) : "not recorded"}
            {data?.pending ? <span className={cx("ml-2 inline-flex items-center gap-1", triageOnline || data?.cloudActive ? "text-indigo-600" : "text-amber-700")} data-testid="inbox-pending">
              {data.reviewing || data.cloudActive ? <Loader2 className="size-3 animate-spin" /> : <Clock className="size-3" />}
              {data.pending} awaiting review{data.reviewing ? " · reviewing now" : triageOnline ? "" : data.cloudActive ? " · cloud fallback (Gemini)" : (owner ? " · dot is offline" : " · ask your AI to sort these")}
            </span> : null}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative hidden sm:block"><Search className="absolute left-2.5 top-2.5 size-4 text-slate-400" />
            <input value={query} onChange={(e)=>setQuery(e.target.value)} placeholder="Search mail" data-testid="inbox-search"
              className="w-64 rounded-lg border border-slate-200 bg-white py-2 pl-8 pr-3 text-sm dark:bg-slate-900" /></label>
          <Button disabled={Boolean(busy)} onClick={review} data-testid="inbox-review"><Sparkles className="size-4" />{busy === "review" ? "Queuing review…" : "Review emails"}{data?.retryable ? ` (${data.retryable} to retry)` : ""}</Button>
          <Button variant="primary" disabled={Boolean(busy) || syncing} onClick={check} data-testid="inbox-check"><RefreshCw className={cx("size-4",syncing && "animate-spin")} />{syncing ? "Checking Gmail…" : "Check Gmail"}</Button>
        </div>
      </div>
      {notice && <p role="status" className="mt-2 text-sm text-emerald-700">{notice}</p>}
      {error && (
        <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-sm text-rose-700">
          <span>{error}</span>
          {!data && <Button size="sm" onClick={loadInitial} data-testid="inbox-retry"><RefreshCw className="size-3.5" />Try again</Button>}
        </div>
      )}

      <div className="mt-4 grid grid-cols-1 gap-3 xl:grid-cols-[10rem_minmax(14rem,18rem)_minmax(0,1fr)]">
        {/* Sections */}
        <nav aria-label="Email sections" className={cx("min-w-0 flex gap-1 overflow-x-auto xl:flex-col xl:overflow-visible", selected && "hidden xl:flex")} role="tablist">
          {TABS.map((t)=><button key={t.key} role="tab" aria-selected={t.key===tab} data-testid={`inbox-tab-${t.key}`} onClick={()=>go(t.key)} title={t.hint}
            className={cx("flex shrink-0 items-center gap-2 rounded-full px-3 py-1.5 text-sm xl:rounded-r-full xl:rounded-l-none xl:py-2",
              tab===t.key ? "bg-indigo-100 font-semibold text-indigo-900 dark:bg-indigo-500/20 dark:text-indigo-200" : "text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800")}>
            <t.icon className={cx("size-4", t.key==="action" && counts.action ? "text-rose-600" : "")} />
            <span className="flex-1 text-left">{t.label}</span>
            <span className={cx("text-xs tabular-nums", t.key==="action" && counts.action ? "font-bold text-rose-600" : "text-slate-500")} data-testid={`inbox-count-${t.key}`}>
              {data ? (t.key==="action" ? counts.action : unread[t.key] || counts[t.key]) : "–"}</span>
          </button>)}
          <label className="mt-2 hidden items-center gap-2 px-3 text-xs text-slate-600 xl:flex"><input type="checkbox" checked={unlinkedOnly} onChange={(e)=>setUnlinkedOnly(e.target.checked)} data-testid="inbox-unlinked" />Only emails not linked to a job</label>
          <p className="mt-2 hidden px-3 text-xs text-slate-500 xl:block">{TABS.find((t)=>t.key===tab)?.hint}</p>
        </nav>

        {/* Message list */}
        <section aria-label="Messages" className={cx("min-w-0 min-h-[60vh] overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900", selected && "hidden xl:block")}>
          <label className="relative block border-b border-slate-100 p-2 sm:hidden dark:border-slate-800"><Search className="absolute left-4 top-4 size-4 text-slate-400" />
            <input value={query} onChange={(e)=>setQuery(e.target.value)} placeholder="Search mail" className="w-full rounded-lg bg-slate-50 py-2 pl-8 pr-3 text-sm dark:bg-slate-800" /></label>
          {!data && loadingList && !error && <p className="flex items-center gap-2 p-6 text-sm text-slate-500"><Loader2 className="size-4 animate-spin" />Loading emails…</p>}
          {data && shown.length===0 && <p className="p-8 text-center text-sm text-slate-500" data-testid="inbox-empty">{tab==="action" ? "Nothing needs your action right now." : "Nothing here."}</p>}
          <ul className="max-h-[75vh] divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
            {shown.map((m)=><li key={m.id}>
              <button data-testid="inbox-mail" data-mail-id={m.id} onClick={()=>pick(m.id)}
                className={cx("flex w-full gap-3 px-3 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60",
                  selected===m.id && "bg-indigo-50 dark:bg-indigo-500/10", m.needs_review && "bg-white dark:bg-slate-900")}>
                <Avatar name={sender(m)} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className={cx("min-w-0 flex-1 truncate text-sm", m.needs_review ? "font-bold text-slate-900 dark:text-white" : "text-slate-700 dark:text-slate-300")}>{sender(m)}</span>
                    <span className={cx("shrink-0 text-xs", m.needs_review ? "font-bold text-slate-900 dark:text-white" : "text-slate-500")}>{shortTime(m.received_at)}</span>
                  </span>
                  <span className={cx("block truncate text-sm", m.needs_review ? "font-semibold text-slate-900 dark:text-white" : "text-slate-700 dark:text-slate-300")}>{m.subject || "(No subject)"}</span>
                  <span className="block truncate text-xs text-slate-500">{m.summary || m.snippet}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-1">
                    {tab==="all" && <span className={cx("rounded px-1.5 py-0.5 text-[10px] font-medium", CAT[m.category].tone)}>{CAT[m.category].label}</span>}
                    {m.due_text && !m.done_at && <span className="inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900 dark:bg-amber-500/15 dark:text-amber-300"><Clock className="size-2.5" />{m.due_text}</span>}
                    {m.company ? <span className="truncate rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-400">{m.company}</span>
                      : m.category!=="noise" && <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700 dark:bg-amber-500/10 dark:text-amber-400">Not linked</span>}
                    {m.triage_state==="pending" && <span className="text-[10px] text-indigo-600">Queued for review</span>}
                    {m.triage_state==="failed" && <span className="text-[10px] text-amber-700">Review manually</span>}
                    {m.attachment_count>0 && <Paperclip className="size-3 text-slate-400" />}
                  </span>
                </span>
              </button>
            </li>)}
          </ul>
        </section>

        {/* Reading pane */}
        <section aria-label="Email" className={cx("min-w-0 min-h-[60vh] overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900", !selected && "hidden xl:block")}>
          {current ? <Reader key={current.id} mail={current} triageOnline={triageOnline} gmailAccount={gmailAccount} jobs={active} busy={busy}
            onBack={()=>pick(null)} onOpenJob={(id)=>{ void loadJobById(id); }}
            onPatch={(changes,msg)=>perform(current.id,()=>patch(current.id,changes,msg))} onAutoRead={()=>patch(current.id,{needs_review:false}).catch(()=>{})} />
            : <div className="grid h-full min-h-[60vh] place-items-center p-8 text-center text-sm text-slate-500"><span><Mail className="mx-auto mb-2 size-8 text-slate-300" />Select an email to read it here.</span></div>}
        </section>
      </div>
    </div>
    {openJob && <Drawer job={openJob} onClose={()=>setOpenJob(null)} onPatch={patchJob} onPatchReferral={patchReferral} reload={reloadOpenJob} />}
    {adding && <AddJobModal onClose={()=>setAdding(false)} onAdded={async (id)=>{ setAdding(false); await loadJobById(id); }} />}
  </Shell>;
}

function Reader({ mail, triageOnline, gmailAccount, jobs, busy, onBack, onOpenJob, onPatch, onAutoRead }: {
  mail:Mail; triageOnline:boolean; gmailAccount?:string; jobs:InboxJobOption[]; busy:string; onBack:()=>void; onOpenJob:(id:string)=>void;
  onPatch:(c:{job_id?:string;needs_review?:boolean;done?:boolean;category?:Category}, msg:string)=>void; onAutoRead:()=>void }) {
  const [full,setFull]=useState<Full|null>(null);
  const [failed,setFailed]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const [details,setDetails]=useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    setFull(null);
    setFailed(false);
    fetchWithRetry(`/api/emails/${mail.id}`,{cache:"no-store", signal: ctrl.signal})
      .then((r)=>r.ok ? r.json() : Promise.reject())
      .then((d)=>{ if (!ctrl.signal.aborted) setFull(d); })
      .catch(()=>{ if (!ctrl.signal.aborted) setFailed(true); });
    return ()=>{ ctrl.abort(); };
  },[mail.id, attempt]);
  // Like Gmail: opening an email marks it read.
  useEffect(() => { if (mail.needs_review) onAutoRead(); // eslint-disable-next-line react-hooks/exhaustive-deps
  },[mail.id]);
  const link=gmailLink(mail.gmail_msgid,gmailAccount);
  const isAction=mail.category==="action";
  return <article data-testid="inbox-reader" className="flex h-full min-w-0 flex-col">
    <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-3 py-2 dark:border-slate-800">
      <button onClick={onBack} className="rounded-full p-1.5 hover:bg-slate-100 xl:hidden dark:hover:bg-slate-800" aria-label="Back to list"><ArrowLeft className="size-4" /></button>
      <span className="flex-1" />
      {isAction && (mail.done_at
        ? <Button size="sm" variant="ghost" disabled={Boolean(busy)} data-testid="reader-undo" onClick={()=>onPatch({done:false},"Moved back to Needs action.")}><Undo2 className="size-3.5" />Not done</Button>
        : <Button size="sm" variant="primary" disabled={Boolean(busy)} data-testid="reader-done" onClick={()=>onPatch({done:true},"Marked done.")}><CheckCircle2 className="size-3.5" />Mark done</Button>)}
      <label className="text-xs text-slate-500">Move to
        <select aria-label="Move to section" data-testid="reader-category" value={mail.category} disabled={Boolean(busy)}
          onChange={(e)=>onPatch({category:e.target.value as Category},`Moved to ${CAT[e.target.value as Category].label}.`)}
          className="ml-1 rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-xs dark:bg-slate-900">
          {(Object.keys(CAT) as Category[]).map((c)=><option key={c} value={c}>{CAT[c].label}</option>)}
        </select></label>
      {link && <a href={link} target="_blank" rel="noreferrer" data-testid="open-in-gmail" className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"><ExternalLink className="size-3.5" />Open in Gmail</a>}
    </div>
    <div className="min-w-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
      <div className="flex flex-wrap items-start gap-2">
        <h2 className="min-w-0 flex-1 break-words text-xl font-normal text-slate-900 dark:text-white" data-testid="reader-subject">{mail.subject || "(No subject)"}</h2>
        <span className={cx("rounded px-2 py-0.5 text-xs font-medium", CAT[mail.category].tone)}>{CAT[mail.category].label}{mail.done_at ? " · done" : ""}</span>
      </div>

      {(mail.summary || mail.due_text || mail.action_link) && <div data-testid="reader-summary"
        className={cx("mt-3 rounded-xl border p-3 text-sm", isAction && !mail.done_at ? "border-rose-200 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10" : "border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/50")}>
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{mail.category==="noise" ? "Why marked not job-related" : isAction ? "What they want from you" : "In short"} · read by dot</p>
        {mail.summary && <p className="mt-1 text-slate-800 dark:text-slate-200">{mail.summary}</p>}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {mail.due_text && <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-500/15 dark:text-amber-300"><Clock className="size-3" />Due: {mail.due_text}</span>}
          {mail.action_link && <a href={mail.action_link} target="_blank" rel="noreferrer" data-testid="reader-action-link" className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-700"><ExternalLink className="size-3" />Open link</a>}
        </div>
      </div>}
      {mail.triage_state==="pending" && <p className="mt-3 text-xs text-indigo-600">{triageOnline ? "Queued for dot to review." : "Dot is offline. Cloud fallback (Gemini) will review this email, and you can read it here now."}</p>}
      {mail.triage_state==="failed" && <p className="mt-3 text-xs text-amber-700">Dot couldn’t classify this email. Review it below or open it in Gmail.</p>}

      <div className="mt-4 flex items-start gap-3">
        <Avatar name={sender(mail)} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-semibold text-slate-900 dark:text-white" data-testid="reader-from-name">{sender(mail)}</span>
            <span className="break-all text-xs text-slate-500" data-testid="reader-from-addr">&lt;{mail.from_addr}&gt;</span>
          </div>
          <p className="text-xs text-slate-500 sm:hidden" suppressHydrationWarning>{fullTime(mail.received_at)}</p>
          <button onClick={()=>setDetails(!details)} className="inline-flex items-center gap-0.5 text-xs text-slate-500 hover:text-slate-700" data-testid="reader-details-toggle">
            to {full?.to_addr ? (/vishal/i.test(full.to_addr) ? "me" : full.to_addr.split(",")[0]) : "me"}<ChevronDown className={cx("size-3 transition", details && "rotate-180")} /></button>
          {details && <dl className="mt-1 grid grid-cols-[4rem_1fr] gap-x-2 gap-y-0.5 rounded-lg border border-slate-200 p-2 text-xs dark:border-slate-700" data-testid="reader-details">
            <dt className="text-slate-500">from:</dt><dd className="break-all">{mail.from_name ? `${mail.from_name} <${mail.from_addr}>` : mail.from_addr}</dd>
            <dt className="text-slate-500">to:</dt><dd className="break-all">{full?.to_addr || "—"}</dd>
            {full?.cc_addr && <><dt className="text-slate-500">cc:</dt><dd className="break-all">{full.cc_addr}</dd></>}
            <dt className="text-slate-500">date:</dt><dd suppressHydrationWarning>{fullTime(mail.received_at)}</dd>
            <dt className="text-slate-500">subject:</dt><dd className="break-words">{mail.subject}</dd>
          </dl>}
        </div>
        <span className="hidden shrink-0 text-right text-xs text-slate-500 sm:block" data-testid="reader-date" suppressHydrationWarning>{fullTime(mail.received_at)}</span>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        {mail.job_id ? <Button size="sm" onClick={()=>onOpenJob(mail.job_id!)}><Link2 className="size-3.5" />{mail.company}{mail.job_title ? ` — ${mail.job_title}` : ""}</Button>
          : <select aria-label="Link this email to a job" value="" disabled={Boolean(busy)} data-testid="reader-link-job"
              onChange={(e)=>{ if (e.target.value) onPatch({job_id:e.target.value},"Email linked to the job. Its stage was not changed."); }}
              className="max-w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs dark:bg-slate-900">
              <option value="">Link to a job…</option>{jobs.map((j)=><option key={j.id} value={j.id}>{j.company} — {j.title}</option>)}
            </select>}
      </div>

      <div className="mt-4" data-testid="reader-body">
        {!full && !failed && <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="size-4 animate-spin" />Loading email…</p>}
        {failed && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-rose-700">
            <span>Couldn’t load this email. Try again, or open it in Gmail.</span>
            <Button size="sm" onClick={() => setAttempt((a) => a + 1)} data-testid="reader-retry"><RefreshCw className="size-3.5" />Try again</Button>
          </div>
        )}
        {full && (full.body_html ? <EmailFrame html={full.body_html} />
          : full.body_text ? <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-slate-800 dark:text-slate-200">{full.body_text}</pre>
          : <div className="text-sm text-slate-700 dark:text-slate-300"><p>{full.snippet}</p><p className="mt-2 text-xs text-slate-500">Only a preview was saved for this older email. Press <b>Check Gmail</b> to load the full text.</p></div>)}
      </div>

      {full && full.attachments?.length > 0 && <div className="mt-5 border-t border-slate-100 pt-3 dark:border-slate-800" data-testid="reader-attachments">
        <p className="mb-2 text-xs font-medium text-slate-500">{full.attachments.length} attachment{full.attachments.length>1?"s":""} · download them from Gmail</p>
        <div className="flex flex-wrap gap-2">{full.attachments.map((a,i)=><span key={i} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs dark:border-slate-700"><Paperclip className="size-3" />{a.name}{a.size ? ` · ${Math.max(1,Math.round(a.size/1024))} KB` : ""}</span>)}</div>
      </div>}
    </div>
  </article>;
}

/** The email's own HTML, like Gmail shows it: no scripts, no forms, links open in a new tab, height follows the content. */
function EmailFrame({ html }:{ html:string }) {
  const ref=useRef<HTMLIFrameElement>(null);
  const [height,setHeight]=useState(400);
  const doc=`<!doctype html><html><head><meta charset="utf-8"><base target="_blank">
<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'">
<style>html,body{margin:0;padding:0;background:#fff}body{font:14px/1.5 Arial,Helvetica,sans-serif;color:#202124;padding:4px;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%!important}pre{white-space:pre-wrap}</style></head><body>${html}</body></html>`;
  const measure=useCallback(()=>{ const b=ref.current?.contentDocument?.documentElement; if (b) setHeight(Math.min(Math.max(b.scrollHeight+8,120),20000)); },[]);
  useEffect(()=>{
    const ids=[300,1000,2500].map((ms)=>setTimeout(measure,ms));
    const el=ref.current;
    let ro: ResizeObserver | null = null;
    if (el && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => measure());
      ro.observe(el);
    }
    return ()=>{ ids.forEach(clearTimeout); ro?.disconnect(); };
  },[measure,html]);
  return <div className="overflow-hidden rounded-lg bg-white ring-1 ring-slate-100 dark:ring-slate-700">
    <iframe ref={ref} title="Email content" srcDoc={doc} onLoad={measure} data-testid="reader-frame"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" className="block w-full border-0" style={{ height }} />
  </div>;
}
