/* dot Apply Assistant: service worker. Talks to Company Records with your extension token; the page never sees the token. */
const DEFAULT_URL = "https://company-records-opal.vercel.app";
const cfg = async () => { const c = await chrome.storage.local.get(["baseUrl", "token"]); return { baseUrl: (c.baseUrl || DEFAULT_URL).replace(/\/+$/, ""), token: c.token || "" }; };
async function api(path, init = {}) {
  const { baseUrl, token } = await cfg();
  if (!token) throw new Error("Add your extension token in the dot Apply Assistant options.");
  const r = await fetch(baseUrl + path, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) }, signal: AbortSignal.timeout(init.timeout || 70000) });
  if (r.status === 401) throw new Error("The dashboard rejected the token. Make a new one in Settings and paste it in the options.");
  return r;
}
async function json(path, init) { const r = await api(path, init); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `Dashboard error ${r.status}`); return j; }

// per-tab session: { active, jobId, matches, readyJobs, confident, host, pageContext }
const key = (tabId) => `s:${tabId}`;
async function getS(tabId) { return (await chrome.storage.session.get(key(tabId)))[key(tabId)] || {}; }
async function setS(tabId, patch) { const s = { ...(await getS(tabId)), ...patch }; await chrome.storage.session.set({ [key(tabId)]: s }); return s; }
let profileCache = { at: 0, profile: null, pending: null };
async function profile(fresh = false) {
  const age = Date.now() - profileCache.at;
  if (profileCache.profile && age < (fresh ? 15000 : 120000)) return profileCache.profile;
  if (profileCache.pending) return profileCache.pending;
  profileCache.pending = json("/api/autofill/profile")
    .then((j) => { profileCache = { at: Date.now(), profile: j.profile, pending: null }; return j.profile; })
    .catch((e) => { profileCache.pending = null; throw e; });
  return profileCache.pending;
}
let resumeCache = { key: "", at: 0, data: null, pending: null };
async function fetchResume(jobId) {
  const k = String(jobId || "default");
  if (resumeCache.key === k && resumeCache.data && Date.now() - resumeCache.at < 120000) return resumeCache.data;
  if (resumeCache.key === k && resumeCache.pending) return resumeCache.pending;
  const p = api(`/api/autofill/resume${jobId ? `?job_id=${jobId}` : ""}`)
    .then(async (r) => {
      if (!r.ok) return { ok: false };
      const buf = new Uint8Array(await r.arrayBuffer());
      let bin = "";
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      const data = { ok: true, base64: btoa(bin), filename: decodeURIComponent(r.headers.get("X-Filename") || "vishal_sharma_resume.pdf"), label: decodeURIComponent(r.headers.get("X-Resume-Label") || ""), source: r.headers.get("X-Resume-Source") };
      resumeCache = { key: k, at: Date.now(), data, pending: null };
      return data;
    })
    .catch(() => { if (resumeCache.key === k) resumeCache.pending = null; return { ok: false }; });
  resumeCache = { key: k, at: 0, data: null, pending: p };
  return p;
}
const site = (u) => { try { return new URL(u).hostname.split(".").slice(-2).join("."); } catch { return ""; } };

async function readPageContext(tabId, tab) {
  try {
    const res = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      func: () => (globalThis.DotCore?.extractPageContext ? globalThis.DotCore.extractPageContext() : null),
    });
    if (res?.[0]?.result) return res[0].result;
  } catch { /* fallback to tab url/title */ }
  return { url: tab.url || "", title: tab.title || "", company: "", jobTitle: "", hostCompany: "", reqId: "", jdSnippet: "", platform: "generic" };
}

async function start(tab) {
  const { token } = await cfg();
  if (!token) { chrome.runtime.openOptionsPage(); return; }
  if (!/^https?:/.test(tab.url || "")) return;
  // Inject scripts AND warm profile cache in parallel so clicking Start has 0ms network wait.
  const [, ] = await Promise.all([
    chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ["core.js", "content.js"] }).catch(() => {}),
    profile(false).catch(() => null),
  ]);
  const pageContext = await readPageContext(tab.id, tab);
  let s = await getS(tab.id);
  const urlChanged = s.lastUrl && s.lastUrl !== tab.url;
  if (!s.jobId || urlChanged) {
    try {
      const qs = new URLSearchParams({
        url: tab.url || "",
        title: pageContext.title || tab.title || "",
        company: pageContext.company || "",
        job_title: pageContext.jobTitle || "",
        host_company: pageContext.hostCompany || "",
        req_id: pageContext.reqId || "",
      });
      const m = await json(`/api/autofill/match?${qs.toString()}`);
      s = await setS(tab.id, {
        matches: m.matches || [],
        readyJobs: m.ready_jobs || [],
        confident: Boolean(m.confident),
        jobId: m.confident && m.matches?.[0] ? m.matches[0].id : (urlChanged ? null : (s.jobId || null)),
        pageContext,
        lastUrl: tab.url,
      });
    } catch {
      await setS(tab.id, { pageContext, lastUrl: tab.url });
    }
  } else {
    await setS(tab.id, { pageContext, lastUrl: tab.url });
  }
  await setS(tab.id, { active: false, host: site(tab.url) });
  // Pre-fetch resume PDF in background while the user glances at the panel.
  fetchResume(s.jobId || null).catch(() => {});
  // Only opens the panel. Nothing is filled until you press Start in it.
  await chrome.tabs.sendMessage(tab.id, { cmd: "open" }).catch(() => {});
}
globalThis.start = start;
chrome.action.onClicked.addListener(start);
chrome.commands.onCommand.addListener(async (c) => {
  if (c !== "start-fill") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  // If panel is already open on this tab, trigger Start/Scan new step immediately; otherwise open panel.
  const ping = await chrome.tabs.sendMessage(tab.id, { cmd: "quickStart" }, { frameId: 0 }).catch(() => null);
  if (!ping?.handled) start(tab);
});
// dot does not follow you to the next page by itself. Open the panel and press Start (or Scan new step) when you want it to fill again.
chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove(key(tabId)));

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const tabId = sender.tab?.id;
  (async () => {
    try {
      switch (msg.cmd) {
        case "session": {
          const [s, prof, ac] = await Promise.all([getS(tabId), profile(msg.fresh === true), chrome.storage.session.get("ansCache")]);
          return reply({
            ok: true,
            profile: prof,
            jobId: s.jobId || null,
            matches: s.matches || [],
            readyJobs: s.readyJobs || [],
            confident: Boolean(s.confident),
            pageContext: s.pageContext || null,
            answerCache: ac.ansCache || {},
          });
        }
        case "setJob": {
          await setS(tabId, { jobId: msg.jobId, confident: false });
          fetchResume(msg.jobId || null).catch(() => {});
          await chrome.tabs.sendMessage(tabId, { cmd: "job", jobId: msg.jobId }).catch(() => {});
          return reply({ ok: true });
        }
        case "search": {
          const m = await json(`/api/autofill/match?q=${encodeURIComponent(msg.q)}`);
          const s = await getS(tabId);
          const allKnown = [...(s.matches || []), ...(s.readyJobs || [])];
          const keep = allKnown.filter((x) => x.id === s.jobId).slice(0, 1);
          const merged = [...keep, ...(m.matches || []).filter((x) => x.id !== s.jobId)];
          await setS(tabId, { matches: merged });
          return reply({ ok: true, matches: merged });
        }
        case "answers": {
          const s = await getS(tabId);
          const pc = msg.pageContext || s.pageContext;
          const page_context = pc ? {
            company: String(pc.company || "").slice(0, 160) || undefined,
            job_title: String(pc.jobTitle || "").slice(0, 200) || undefined,
            jd_snippet: String(pc.jdSnippet || "").slice(0, 2500) || undefined,
          } : undefined;
          const j = await json("/api/autofill/answers", {
            method: "POST",
            body: JSON.stringify({
              job_id: msg.jobId || null,
              page_url: msg.url,
              manual: msg.manual === true,
              page_context,
              questions: msg.questions,
            }),
          });
          return reply(j);
        }
        case "cacheAnswers": {
          if (msg.entries && typeof msg.entries === "object") {
            const cur = (await chrome.storage.session.get("ansCache")).ansCache || {};
            const merged = { ...cur, ...msg.entries };
            const keys = Object.keys(merged);
            if (keys.length > 120) for (const k of keys.slice(0, keys.length - 120)) delete merged[k];
            await chrome.storage.session.set({ ansCache: merged });
          }
          return reply({ ok: true });
        }
        case "resume": {
          return reply(await fetchResume(msg.jobId || null));
        }
        case "report": await chrome.tabs.sendMessage(tabId, { cmd: "rows", frameId: sender.frameId, rows: msg.rows }, { frameId: 0 }).catch(() => {}); return reply({ ok: true });
        case "focusPrompt": await chrome.tabs.sendMessage(tabId, { cmd: "focusPrompt", frameId: sender.frameId, idx: msg.idx }, { frameId: 0 }).catch(() => {}); return reply({ ok: true });
        case "broadcast":
          await setS(tabId, { active: msg.payload.cmd !== "stop" });
          if (msg.payload.cmd === "start" || msg.payload.cmd === "rescan") {
            await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ["core.js", "content.js"] }).catch(() => {});
          }
          await chrome.tabs.sendMessage(tabId, msg.payload).catch(() => {}); return reply({ ok: true });
        case "toFrame": await chrome.tabs.sendMessage(tabId, msg.payload, { frameId: msg.frameId }).catch(() => {}); return reply({ ok: true });
        case "capture": {
          const res = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => (globalThis.DotCore ? globalThis.DotCore.capture(globalThis.DotCore.scan()) : []) });
          const fields = res.flatMap((r) => r.result || []).slice(0, 400);
          const s = await getS(tabId);
          await json("/api/autofill/capture", { method: "POST", body: JSON.stringify({ page_url: sender.tab.url, job_id: s.jobId || null, fields }) });
          return reply({ ok: true, count: fields.length });
        }
        case "applied": { const j = await json("/api/autofill/applied", { method: "POST", body: JSON.stringify({ job_id: msg.jobId, page_url: msg.url }) }); return reply({ ok: true, ...j }); }
        case "ping": return reply({ ok: true, ...(await json("/api/autofill/profile").then(() => ({ connected: true }))) });
        default: return reply({ ok: false, error: "unknown command" });
      }
    } catch (e) { reply({ ok: false, error: e.message || String(e) }); }
  })();
  return true;
});
