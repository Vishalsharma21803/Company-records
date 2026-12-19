/* dot Apply Assistant: content script (every frame). Runs only after you press Start (toolbar icon or panel button). */
(function () {
  if (globalThis.__dotApply) return;
  // never act inside third-party widgets (captchas, payment, video, analytics frames)
  if (window !== window.top && /(^|\.)(recaptcha\.net|hcaptcha\.com|google\.com|googleapis\.com|gstatic\.com|stripe\.com|doubleclick\.net|youtube\.com|vimeo\.com|facebook\.com|twitter\.com|cloudflare\.com|challenges\.cloudflare\.com)$/.test(location.hostname)) return;
  const C = globalThis.DotCore;
  const isTop = window === window.top;
  const S = {
    started: false, items: [], processed: new WeakSet(), touched: new WeakSet(), setBy: new WeakMap(),
    answerCache: new Map(), observer: null, timer: null, profile: null, jobId: null, jobPlatform: "",
    pageContext: null, frameId: null, busy: false, resume: null, fixedOnly: false,
  };
  globalThis.__dotApply = S;

  const send = (msg) => new Promise((resolve) => {
    const finish = (response) => { clearTimeout(timer); resolve(response); };
    const timer = setTimeout(() => finish({ ok: false, error: "No response from the extension. Try again." }), 70_000);
    try {
      chrome.runtime.sendMessage(msg, (response) => {
        const error = chrome.runtime.lastError;
        finish(error ? { ok: false, error: "The extension connection was interrupted. Refresh the page and try again." } : response);
      });
    } catch { finish({ ok: false, error: "The extension connection was interrupted. Refresh the page and try again." }); }
  });
  const COLORS = { filled: "#10b981", corrected: "#3b82f6", ai: "#8b5cf6", check: "#f59e0b", failed: "#ef4444", existing: "#94a3b8" };
  function outline(el, status) {
    if (!el?.style) return;
    if (!el.dataset.dotOutline) el.dataset.dotOutline = el.style.outline || "none";
    el.style.outline = `2px solid ${COLORS[status] || "#94a3b8"}`; el.style.outlineOffset = "2px";
  }
  function clearOutlines() { document.querySelectorAll("[data-dot-outline]").forEach((el) => { el.style.outline = el.dataset.dotOutline === "none" ? "" : el.dataset.dotOutline; delete el.dataset.dotOutline; }); }
  function targetEl(f) { return f.kind === "radio" || f.kind === "checkgroup" ? (f.group[0].closest("fieldset,[role=radiogroup]") || f.group[0].parentElement) : f.el; }

  function fieldState(field) {
    const el = field.el;
    if (field.group) return field.group.map((x) => x.checked ? "1" : "0").join("");
    return el.value ?? el.getAttribute("aria-valuetext") ?? el.textContent;
  }

  function cacheKey(question) {
    return `${S.jobId || location.hostname}|${C.norm(question)}`;
  }

  function report() {
    const rows = S.items.map((it, idx) => ({
      idx,
      label: it.customQuestion || it.field.label || "(question unclear)",
      status: it.ui,
      value: it.shown ?? (it.value != null ? String(it.value) : ""),
      note: it.note || "",
      source: it.source,
      kind: it.kind,
      canAsk: C.canAsk(it),
      needsPrompt: Boolean(C.needsCustomQuestion?.(it) && !it.customQuestion),
      working: !!it.asking,
      draft: it.draft || "",
      optional: !it.field.required && !it.kind && it.ui === "check" && !it.value && !it.draft,
    }));
    send({ cmd: "report", rows, url: location.href, title: document.title, platform: C.platform() });
  }

  // Anything you type, pick or click is yours: dot never writes to it again (not on Start, not on Scan new step).
  const PANEL_ID = "dot-apply-panel-host";
  function noteUserEdit(e) {
    if (!e.isTrusted) return;
    if (e.type === "keydown" && (e.key === "Tab" || e.key === "Shift" || e.key === "Alt" || e.key === "Control" || e.key === "Meta")) return;
    const path = e.composedPath();
    if (path.some((n) => n.id === PANEL_ID || n.id === "dot-ask-marker")) return;
    for (const n of path) { if (n === document.body || n === document.documentElement || n === document) break; if (n.nodeType === 1) S.touched.add(n); }
  }
  const EDIT_EVENTS = ["input", "change", "keydown", "pointerdown"];
  let tracking = false;
  function trackEdits(on) {
    if (on === tracking) return; tracking = on;
    for (const t of EDIT_EVENTS) (on ? document.addEventListener : document.removeEventListener).call(document, t, noteUserEdit, true);
  }
  const isTouched = (f) => (f.group?.length ? f.group : [f.el]).some((el) => S.touched.has(el));

  async function ensureResume() {
    if (S.resume) return S.resume;
    const r = await send({ cmd: "resume", jobId: S.jobId });
    if (!r?.ok) return null;
    const bytes = Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0));
    S.resume = { file: new File([bytes], r.filename || "vishal_sharma_resume.pdf", { type: "application/pdf" }), label: r.label, source: r.source };
    return S.resume;
  }

  async function processNew() {
    if (S.busy) { S.again = true; return; }
    S.busy = true;
    try {
      const visibleFields = C.scan().filter((f) => !isTouched(f));
      const fields = visibleFields.filter((f) => !S.processed.has(f.el));
      if (!fields.length) return;
      fields.forEach((f) => S.processed.add(f.el));
      const pendingElements = new Set(fields.map((f) => f.el));
      const plan = C.plan(visibleFields, S.profile, {
        jobPlatform: S.jobPlatform || "",
        platformName: C.platform() === "generic" ? "Company website" : C.platform()[0].toUpperCase() + C.platform().slice(1),
      }).filter((item) => pendingElements.has(item.field.el));
      if (isTop) Panel.setProgress(`Filling ${plan.filter((i) => i.status === "fill" || i.status === "correct").length || plan.length} fields…`);

      // Kick off pre-warmed resume fetch immediately in parallel with DOM fills.
      const resumeItems = plan.filter((i) => i.kind === "resume");
      const resumePromise = resumeItems.length ? ensureResume() : Promise.resolve(null);

      // Partition fill items into: fast synchronous inputs, comboboxes (need sequential popups), and slow list/chip widgets (run in parallel with AI!).
      const fastItems = [], comboItems = [], listItems = [], filledChecks = [];
      for (const it of plan) {
        S.items.push(it);
        const mine = S.setBy.get(it.field.el);
        if (mine !== undefined && (it.status === "correct" || it.status === "fill") && it.current && String(it.current) !== String(mine)) { it.status = "ok-existing"; it.note = "Kept your edit"; }
        if (it.status === "fill" || it.status === "correct") {
          if (Array.isArray(it.value)) listItems.push(it);
          else if (it.field.kind === "combobox") comboItems.push(it);
          else fastItems.push(it);
        } else if (it.status === "ok-existing") { it.ui = "existing"; it.shown = it.shown ?? String(it.current ?? ""); }
        else if (it.status === "check") it.ui = "check";
        else if (it.status === "resume") it.ui = "check";
        else if (it.status === "ai" || it.status === "pending") { it.ui = C.canAsk(it) ? "pending" : "check"; if (!C.canAsk(it)) it.note = "This field needs your review."; }
        else it.ui = null;
        if (it.ui) outline(targetEl(it.field), it.ui === "pending" ? "check" : it.ui);
      }

      const applyOne = async (it) => {
        const shown = await C.apply(it);
        if (shown) S.setBy.set(it.field.el, it.field.el.value ?? shown);
        if (!shown && C.canFallbackPicklist?.(it)) {
          const opts = it.field.options?.length ? it.field.options : (it.field.kind === "combobox" ? await C.peekOptions(it.field.el) : []);
          if (opts.length >= 2) {
            it.field.options = opts;
            it.status = "ai";
            it.source = "ai";
            it.ui = "pending";
            it.customQuestion = `${it.field.label} (pick the closest option for: ${Array.isArray(it.value) ? it.value.join(", ") : it.value})`;
            it.note = "Matching custom dropdown options…";
          } else {
            it.shown = it.value; it.ui = "failed"; it.note = "Couldn’t set this field; please fill it";
          }
        } else {
          it.shown = shown || it.value; it.ui = shown ? (it.status === "correct" ? "corrected" : "filled") : "failed";
          if (!shown) it.note = "Couldn’t set this field; please fill it";
          if (it.status === "correct" && shown) it.note = `Was “${String(it.current).slice(0, 60)}”`;
          if (shown && it.soft) { it.ui = "check"; it.note = it.soft; }
          if (shown && (it.ui === "filled" || it.ui === "corrected") && /^(text|textarea|number|select)$/.test(it.field.kind) && !Array.isArray(it.value)) {
            filledChecks.push(it);
          }
        }
        if (it.ui) outline(targetEl(it.field), it.ui === "pending" ? "check" : it.ui);
      };

      // Phase 1 (~30ms): instant text / select / radio / checkbox fields
      for (const it of fastItems) await applyOne(it);
      // Phase 2 (~250ms): comboboxes (captures unmatched picklist options on the spot with zero re-opening)
      for (const it of comboItems) await applyOne(it);
      // Clobber guard: picking a dropdown suggestion can make the site rewrite other boxes
      // (Zoho's City picker overwrote Street with "Nayagaon"). Restore any text we set that the page changed.
      if (comboItems.length) {
        for (const it of fastItems) {
          const el = it.field.el; const mine = S.setBy.get(el);
          if (mine === undefined || isTouched(it.field) || !/^(text|textarea|number)$/.test(it.field.kind)) continue;
          if (String(el.value ?? "") !== String(mine)) {
            const prev = el.value;
            await applyOne(it);
            if (it.ui === "filled" || it.ui === "corrected") it.note = `Restored after the site changed it to “${String(prev).slice(0, 40)}”`;
          }
        }
      }

      // Attach pre-warmed resume immediately
      if (resumeItems.length) {
        const r = await resumePromise;
        for (const it of resumeItems) {
          if (!r) { it.ui = "check"; it.note = "No resume PDF found in the dashboard"; continue; }
          const ok = await C.setFile(it.field.el, r.file);
          it.ui = ok ? "filled" : "failed"; it.shown = ok ? `${r.file.name}${r.source === "job" ? "" : " (default resume)"}` : ""; it.note = ok ? r.label : "Upload blocked by the page; attach it yourself";
          outline(targetEl(it.field), it.ui);
        }
      }

      for (const it of S.items) if (!it.ui && C.canAsk(it)) {
        it.ui = "check";
        it.note = C.needsCustomQuestion?.(it)
          ? "Optional box (question unclear) — type a question below or fill directly."
          : "Optional field — click Ask dot if you want a draft.";
      }
      S.items = S.items.filter((i) => i.ui || listItems.includes(i));
      report();

      // Phase 3 (PARALLEL NETWORK, SERIAL DOM FOCUS): overlap Ask dot HTTP request with Skill Set chip entry,
      // while ensuring AI DOM writes wait until Skill Set finishes so focus never collides on Zoho #addSkills!
      const ai = plan.filter((item) => item.status === "ai" && C.canAsk(item) && !C.needsCustomQuestion?.(item));
      if (ai.length && isTop) Panel.setProgress(`Drafting ${ai.length} AI answer${ai.length > 1 ? "s" : ""}…`);

      let releaseDom = () => {};
      S.domGate = listItems.length ? new Promise((r) => { releaseDom = r; }) : Promise.resolve();
      const runListsAndVerify = async () => {
        try {
          for (const it of listItems) await applyOne(it);
        } finally {
          releaseDom();
        }
        if (filledChecks.length) {
          await C.sleep(120);
          for (const it of filledChecks) {
            if (isTouched(it.field)) continue;
            const nowVal = C.visibleValue?.(it.field);
            if (!nowVal) {
              it.ui = "check";
              it.note = "The page cleared this value — please check it";
              outline(targetEl(it.field), "check");
            }
          }
        }
        S.items = S.items.filter((i) => i.ui);
        report();
      };
      const runAi = async () => {
        for (let offset = 0; S.started && offset < ai.length; offset += 8) {
          await askFields(ai.slice(offset, offset + 8).filter((item) => !item.askedManually), false);
        }
      };
      await Promise.all([runListsAndVerify(), runAi()]);
      S.domGate = null;
    } finally {
      if (isTop) Panel.setProgress("");
      S.busy = false;
      if (S.again) { S.again = false; setTimeout(processNew, 300); }
    }
  }

  async function start(opts = {}) {
    const init = await send({ cmd: "session", fresh: true });
    if (!init?.ok) { if (isTop) Panel.error(init?.error || "Open the extension options and add your dashboard token."); return; }
    if (init.answerCache && typeof init.answerCache === "object") {
      for (const [k, v] of Object.entries(init.answerCache)) if (!S.answerCache.has(k)) S.answerCache.set(k, v);
    }
    const profileChanged = S.profile && JSON.stringify(S.profile) !== JSON.stringify(init.profile);
    S.profile = init.profile; S.jobId = init.jobId || null; S.started = true;
    S.pageContext = init.pageContext || (C.extractPageContext ? C.extractPageContext() : null);
    const allKnown = [...(init.matches || []), ...(init.readyJobs || [])];
    S.jobPlatform = allKnown.find((m) => m.id === S.jobId)?.platform || "";
    if (opts.rescan || profileChanged) { S.processed = new WeakSet(); S.items = []; clearOutlines(); }
    trackEdits(true);
    // On first Start, auto-expand empty Education / Experience repeating sections so one click fills everything.
    if (!opts.rescan && C.expandEmptyHistorySections) {
      if (isTop) Panel.setProgress("Checking Education & Experience sections…");
      await C.expandEmptyHistorySections(C.formRoot(), S.profile);
    }
    await processNew();   // one pass over what is on screen now. dot does not keep watching the page.
  }

  function stop() { S.started = false; S.again = false; clearTimeout(S.timer); focused = null; askMarker?.remove(); trackEdits(false); clearOutlines(); Panel.remove(); Panel.frames.clear(); }

  let focused = null;
  let askMarker = null;
  function showAskMarker() {
    if (!focused || !S.started || !C.canAsk(focused) || !C.visible(focused.field.el)) { askMarker?.remove(); return; }
    const box = targetEl(focused.field).getBoundingClientRect();
    if (box.bottom < 0 || box.top >= innerHeight || box.right < 0 || box.left >= innerWidth) { askMarker?.remove(); return; }
    if (!askMarker?.isConnected) {
      askMarker = document.createElement("div");
      askMarker.id = "dot-ask-marker";
      askMarker.style.cssText = "all:initial;position:fixed;z-index:2147483646";
      const root = askMarker.attachShadow({ mode: "open" });
      const button = document.createElement("button");
      button.type = "button";
      button.style.cssText = "font:600 12px system-ui;padding:5px 10px;background:#4f46e5;color:white;border:0;border-radius:7px;box-shadow:0 4px 12px rgba(79,70,229,.35);cursor:pointer";
      button.addEventListener("pointerdown", (event) => event.preventDefault());
      button.addEventListener("click", () => {
        if (!focused) return;
        const idx = S.items.indexOf(focused);
        if (C.needsCustomQuestion?.(focused) && !focused.customQuestion) {
          send({ cmd: "focusPrompt", idx });
          return;
        }
        regen(idx);
      });
      root.appendChild(button); askMarker.button = button;
      document.documentElement.append(askMarker);
    }
    askMarker.button.textContent = focused.asking ? "Asking dot…" : (focused.ui === "ai" ? "Ask dot again" : "Ask dot");
    askMarker.button.disabled = !!focused.asking;
    askMarker.style.left = `${Math.max(8, Math.min(box.right - 88, innerWidth - 104))}px`;
    askMarker.style.top = `${Math.max(8, box.bottom + 4 > innerHeight - 28 ? box.top - 28 : box.bottom + 4)}px`;
  }
  document.addEventListener("focusin", (event) => {
    if (event.target === askMarker) return;
    focused = S.items.find((item) => item.field.el === event.target || item.field.el.contains(event.target));
    showAskMarker();
  });
  window.addEventListener("scroll", showAskMarker, { passive: true, capture: true });
  window.addEventListener("resize", showAskMarker, { passive: true });

  async function askFields(items, manual = false) {
    const jobId = S.jobId;
    const batch = items.filter((it) => !it.asking && C.canAsk(it) && C.visible(it.field.el)).map((it, index) => {
      const before = fieldState(it.field);
      it.asking = true; it.ui = "pending"; it.note = "Asking dot…"; it.draft = "";
      return { it, id: `q${index}`, before };
    });
    if (!batch.length) return;
    report(); showAskMarker();
    try {
      const toSend = [];
      const cachedHits = new Map();
      for (const entry of batch) {
        const { it, id } = entry;
        if (it.field.kind === "combobox" && !it.field.options?.length) it.field.options = await C.peekOptions(it.field.el);
        const qObj = C.questionFor(it, id, it.customQuestion);
        if (!qObj.question || qObj.question.trim().length < 2) continue;
        // Reuse cached answer on automatic passes so identical questions are never asked twice.
        const ck = cacheKey(qObj.question);
        if (!manual && !qObj.options?.length && S.answerCache.has(ck)) {
          cachedHits.set(id, S.answerCache.get(ck));
        } else {
          toSend.push(qObj);
        }
      }
      const page = new URL(location.href); page.search = ""; page.hash = "";
      const reply = toSend.length ? await send({ cmd: "answers", jobId, url: page.href, manual, pageContext: S.pageContext, questions: toSend }) : { answers: [] };
      if (!manual && S.domGate) await S.domGate;
      const newCache = {};
      for (const { it, id, before } of batch) {
        const answer = cachedHits.has(id)
          ? { id, answer: cachedHits.get(id) }
          : reply?.answers?.find((row) => row.id === id);
        if (!answer?.answer) {
          it.ui = "check";
          it.note = answer?.warning || reply?.error || "No usable answer returned. Click Ask dot to try this question on its own.";
        } else {
          const qText = C.questionText(it.field, it.customQuestion);
          if (qText && !it.field.options?.length) {
            const ck = cacheKey(qText);
            S.answerCache.set(ck, answer.answer);
            newCache[ck] = answer.answer;
          }
          if (!S.started || S.jobId !== jobId || !C.visible(it.field.el) || before !== fieldState(it.field) ||
            (manual && before && before !== S.setBy.get(it.field.el))) {
            it.ui = "check"; it.note = "Existing value kept. Review the draft below."; it.draft = answer.answer;
          } else {
            const shown = await C.apply(it, answer.answer);
            if (shown) {
              it.shown = shown; it.value = answer.answer; it.source = "ai";
              S.setBy.set(it.field.el, fieldState(it.field)); it.ui = "ai";
              it.note = reply?.fallback || "AI answer — review before submitting.";
            } else {
              it.ui = "check"; it.note = "Couldn’t place this answer. Copy the draft or try again."; it.draft = answer.answer;
            }
          }
        }
        if (S.started) outline(targetEl(it.field), it.ui);
      }
      if (Object.keys(newCache).length) send({ cmd: "cacheAnswers", entries: newCache });
    } catch {
      for (const { it } of batch) { it.ui = "check"; it.note = "Couldn’t finish this answer. Click Ask dot to retry."; }
    } finally {
      for (const { it } of batch) {
        it.asking = false;
        if (it.ui === "pending") { it.ui = "check"; it.note = "Couldn’t finish this answer. Click Ask dot to retry."; }
      }
      if (S.started) { report(); showAskMarker(); }
    }
  }
  async function regen(idx, customQuestion) {
    const it = S.items[idx];
    if (!S.started || !it || it.asking || !C.canAsk(it)) return;
    if (customQuestion && String(customQuestion).trim().length >= 2) it.customQuestion = String(customQuestion).trim();
    if (C.needsCustomQuestion?.(it) && !it.customQuestion) {
      it.note = "Type what this box is asking above, then click Ask dot.";
      report();
      return;
    }
    it.askedManually = true;
    await askFields([it], true);
  }
  async function askOpenQuestions() {
    if (!S.started) return;
    const open = S.items.filter((it) => !it.asking && C.canAsk(it) && !C.needsCustomQuestion?.(it) && it.ui === "check" && !fieldState(it.field));
    for (let offset = 0; S.started && offset < open.length; offset += 8) {
      await askFields(open.slice(offset, offset + 8), false);
    }
  }
  async function setValue(idx, value) {
    const it = S.items[idx]; if (!it) return;
    const shown = await C.apply(it, value); it.value = value; it.shown = shown || value; it.ui = shown ? (it.source === "ai" ? "ai" : "filled") : "failed";
    it.note = shown ? "Edited in the panel" : "Couldn’t set this field"; outline(targetEl(it.field), it.ui); report();
  }
  function jump(idx) {
    const field = S.items[idx]?.field; if (!field) return;
    const el = targetEl(field); if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" }); el.focus?.({ preventScroll: true });
    const o = el.style.boxShadow; el.style.boxShadow = "0 0 0 6px rgba(99,102,241,.35)"; setTimeout(() => { el.style.boxShadow = o; }, 1400);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    (async () => {
      if (msg.cmd === "open") { if (isTop) await Panel.mount(true); trackEdits(true); reply({ ok: true }); return; }   // panel only: nothing is filled until you press Start
      if (msg.cmd === "quickStart" && isTop) {
        if (!Panel.host?.isConnected) { reply({ handled: false }); return; }
        const btn = Panel.root.querySelector(".startbtn:not([hidden])") || Panel.root.querySelector(".rescan:not([hidden])");
        btn?.click();
        reply({ handled: true });
        return;
      }
      if (msg.cmd === "start") { if (isTop) await Panel.mount(); await start(msg); reply({ ok: true }); return; }
      if (msg.cmd === "job") { S.jobId = msg.jobId; S.resume = null; S.answerCache.clear(); reply({ ok: true }); return; }
      if (msg.cmd === "rescan") { await start({ rescan: true }); reply({ ok: true }); return; }
      if (msg.cmd === "askOpen") { await askOpenQuestions(); reply({ ok: true }); return; }
      if (msg.cmd === "stop") { stop(); reply({ ok: true }); return; }
      if (msg.cmd === "jump") { jump(msg.idx); reply({ ok: true }); return; }
      if (msg.cmd === "regen") { await regen(msg.idx, msg.customQuestion); reply({ ok: true }); return; }
      if (msg.cmd === "set") { await setValue(msg.idx, msg.value); reply({ ok: true }); return; }
      if (msg.cmd === "capture") { reply({ fields: C.capture(C.scan()), url: location.href }); return; }
      if (msg.cmd === "rows" && isTop) { Panel.update(msg); reply({ ok: true }); return; }
      if (msg.cmd === "focusPrompt" && isTop) { Panel.focusPrompt(msg.frameId, msg.idx); reply({ ok: true }); return; }
      reply({ ok: false });
    })();
    return true;
  });

  // ---------------- the panel (top frame only, in a shadow root so the page's CSS can't break it) ----------------
  const Panel = {
    host: null, root: null, frames: new Map(), session: null, filter: "all",
    async mount(refreshSession = false) {
      if (this.host?.isConnected) {
        if (refreshSession) { this.session = await send({ cmd: "session" }); this.renderJob(); }
        return;
      }
      this.host = document.createElement("div"); this.host.id = "dot-apply-panel-host";
      this.host.style.cssText = "all:initial;position:fixed;top:12px;right:12px;z-index:2147483647;";
      this.root = this.host.attachShadow({ mode: "open" });
      this.root.innerHTML = `<style>${CSS_TEXT}</style><div class="p">
        <header><b>dot</b> Apply Assistant <span class="plat"></span>
          <button class="helpbtn" title="What every button does">?</button>
          <button class="x" title="Close panel and clear highlights">✕</button>
        </header>
        <div class="guide" hidden>
          <b>What each button does</b>
          <ul>
            <li><b>Start / Scan new step</b> — Fills visible profile fields, attaches this job’s resume PDF, and drafts required open-ended answers once. On multi-step forms, press <b>Scan new step</b> on each new page.</li>
            <li><b>Ask dot about this job</b> — Type any question in the box below the job selector to get a direct, job-specific answer you can copy anywhere.</li>
            <li><b>Ask dot</b> (on any field or <b>Ask dot · open</b>) — Asks dot to draft or rewrite an answer for a specific question (including optional boxes).</li>
            <li><b>Mark applied</b> — Moves this job to <i>Applied</i> in Company Records after you submit yourself.</li>
            <li><b>Report layout</b> — Saves only this form’s blank field structure (never your answers) so dot can fix autofill bugs on this site.</li>
          </ul>
        </div>
        <div class="job"></div>
        <div class="direct-ask">
          <div class="askrow">
            <input class="askinput" placeholder="Ask dot any question about this job…" aria-label="Ask dot a question about this job">
            <button class="askgo primary" type="button" title="Ask dot directly using this job's details and your profile">Ask dot</button>
          </div>
          <div class="askans" hidden></div>
        </div>
        <div class="sum"><span class="y">Not started. Confirm the job above, then press Start.</span></div>
        <div class="tabs" hidden>
          <button class="tab active" data-f="all">All</button>
          <button class="tab" data-f="review">For you</button>
          <button class="tab" data-f="ai">AI drafts</button>
          <button class="tab" data-f="filled">Filled</button>
        </div>
        <div class="err"></div>
        <div class="list"></div>
        <footer>
          <button class="startbtn primary" title="Fill visible fields once using your profile and this job's resume">Start</button>
          <button class="rescan primary" hidden title="Scan and fill newly revealed fields on the next step (keeps your edits)">Scan new step</button>
          <button class="askopen" hidden title="Ask dot to draft answers for all remaining unanswered questions on this step">Ask dot (open)</button>
          <button class="applied" title="Mark this job as Applied in Company Records after you submit">Mark applied</button>
        </footer>
        <div class="util">
          <button class="capture linkbtn" title="Save only this form's blank field structure (no answers) so dot can fix autofill bugs on this site">Report broken form layout</button>
          <span>Never submits · Keeps your edits</span>
        </div>
      </div>`;
      document.documentElement.appendChild(this.host);
      const $ = (s) => this.root.querySelector(s);
      $(".x").onclick = () => send({ cmd: "broadcast", payload: { cmd: "stop" } });
      $(".helpbtn").onclick = () => { const g = $(".guide"); g.hidden = !g.hidden; };
      $(".startbtn").onclick = () => { $(".startbtn").hidden = true; $(".rescan").hidden = false; send({ cmd: "broadcast", payload: { cmd: "start" } }); };
      $(".rescan").onclick = () => send({ cmd: "broadcast", payload: { cmd: "rescan" } });
      $(".askopen").onclick = () => send({ cmd: "broadcast", payload: { cmd: "askOpen" } });
      $(".capture").onclick = async () => {
        const btn = $(".capture");
        if (btn.disabled) return;
        btn.disabled = true;
        btn.textContent = "Saving layout…";
        try {
          const r = await send({ cmd: "capture" });
          this.toast(r?.ok ? `Saved form layout (${r.count} blank fields, no answers) so dot can debug this site.` : r?.error || "Layout report failed");
          btn.textContent = r?.ok ? "Layout saved ✓" : "Report broken form layout";
          if (r?.ok) setTimeout(() => { if (btn.isConnected) { btn.textContent = "Report broken form layout"; btn.disabled = false; } }, 3000);
          else btn.disabled = false;
        } catch {
          btn.textContent = "Report broken form layout";
          btn.disabled = false;
        }
      };
      $(".applied").onclick = async () => {
        if (!this.session?.jobId) { this.toast("Pick the job first"); return; }
        if (!confirm("Mark this job as Applied in Company Records? Only do this after you have submitted the application.")) return;
        const r = await send({ cmd: "applied", jobId: this.session.jobId, url: location.href });
        this.toast(r?.ok ? (r.changed ? "Marked Applied in the dashboard" : `Already ${r.stage}`) : r?.error || "Couldn’t update the dashboard");
      };
      const askInput = $(".askinput");
      const askGo = $(".askgo");
      const askAns = $(".askans");
      const runDirectAsk = async () => {
        const q = askInput.value.trim();
        if (!q || askGo.disabled) return;
        if (q.length < 2) { this.toast("Type at least 2 characters to ask dot."); return; }
        askGo.disabled = true;
        askInput.disabled = true;
        askGo.textContent = "Asking…";
        askAns.hidden = false;
        askAns.innerHTML = `<div class="askmeta"><span>⏳ Asking dot…</span></div>`;
        try {
          const page = new URL(location.href); page.search = ""; page.hash = "";
          const jobId = this.session?.jobId || S.jobId || null;
          const pageContext = this.session?.pageContext || S.pageContext || (C.extractPageContext ? C.extractPageContext() : null);
          const reply = await send({
            cmd: "answers",
            jobId,
            url: page.href,
            manual: true,
            pageContext,
            questions: [{ id: "direct", question: q, kind: "textarea" }],
          });
          const row = reply?.answers?.find((a) => a.id === "direct");
          if (row?.answer) {
            const ansText = String(row.answer);
            askAns.innerHTML = `<div class="askmeta"><span class="askq" title="${esc(q)}">${esc(q)}</span><div class="askacts"><button class="askcopy" type="button">Copy</button><button class="askclr" type="button" title="Close answer">✕</button></div></div><div class="askbody">${esc(ansText)}</div>${reply?.fallback ? `<div class="note">${esc(reply.fallback)}</div>` : ""}`;
            askAns.querySelector(".askcopy").onclick = async (e) => {
              const b = e.currentTarget;
              try {
                await navigator.clipboard.writeText(ansText);
                b.textContent = "Copied ✓";
                setTimeout(() => { if (b.isConnected) b.textContent = "Copy"; }, 2000);
              } catch { /* clipboard denied */ }
            };
            askAns.querySelector(".askclr").onclick = () => { askAns.hidden = true; askAns.innerHTML = ""; };
          } else {
            const err = row?.warning || reply?.error || "No answer returned. Try rephrasing your question.";
            askAns.innerHTML = `<div class="askmeta"><span class="askerr">${esc(err)}</span><button class="askclr" type="button" title="Close">✕</button></div>`;
            askAns.querySelector(".askclr").onclick = () => { askAns.hidden = true; askAns.innerHTML = ""; };
          }
        } catch {
          askAns.innerHTML = `<div class="askmeta"><span class="askerr">Couldn’t reach dot. Try again.</span><button class="askclr" type="button" title="Close">✕</button></div>`;
          askAns.querySelector(".askclr").onclick = () => { askAns.hidden = true; askAns.innerHTML = ""; };
        } finally {
          askGo.disabled = false;
          askInput.disabled = false;
          askGo.textContent = "Ask dot";
          askInput.focus();
        }
      };
      askGo.onclick = runDirectAsk;
      askInput.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); runDirectAsk(); } };
      this.root.querySelectorAll(".tab").forEach((btn) => {
        btn.onclick = () => {
          this.filter = btn.dataset.f;
          this.root.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b === btn));
          this.renderRows();
        };
      });
      this.session = await send({ cmd: "session" });
      this.renderJob();
    },
    remove() { this.host?.remove(); this.host = null; },
    error(t) { this.mount().then(() => { this.root.querySelector(".err").textContent = t; }); },
    toast(t) { const e = this.root.querySelector(".err"); e.textContent = t; e.classList.add("ok"); setTimeout(() => { e.textContent = ""; e.classList.remove("ok"); }, 4500); },
    setProgress(t) {
      if (!this.root) return;
      const s = this.root.querySelector(".sum");
      if (t) { s.innerHTML = `<span class="v">⏳ ${esc(t)}</span>`; }
      else if (this.frames.size) { this.renderRows(); }
    },
    focusPrompt(frameId, idx) {
      if (!this.root) return;
      const findInp = () => (frameId != null ? this.root.querySelector(`.row[data-f="${frameId}"][data-i="${idx}"] input.customq`) : null)
        || this.root.querySelector(`.row[data-i="${idx}"] input.customq`);
      let inp = findInp();
      if (!inp && this.filter !== "all") {
        this.filter = "all";
        this.root.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.f === "all"));
        this.renderRows();
        inp = findInp();
      }
      if (inp) { inp.scrollIntoView({ behavior: "smooth", block: "center" }); inp.focus(); }
    },
    renderJob() {
      const s = this.session || {}; const box = this.root.querySelector(".job");
      const matches = s.matches || [];
      const ready = (s.readyJobs || []).filter((r) => !matches.some((m) => m.id === r.id));
      const opt = (m) => `<option value="${m.id}" ${m.id === s.jobId ? "selected" : ""}>${esc(m.company)} — ${esc(m.title)}</option>`;
      const matchOpts = matches.map(opt).join("");
      const readyOpts = ready.length ? `<optgroup label="Ready to apply">${ready.map(opt).join("")}</optgroup>` : "";
      const detected = s.pageContext?.company || s.pageContext?.jobTitle
        ? `Page: ${esc([s.pageContext.company, s.pageContext.jobTitle].filter(Boolean).join(" · "))}` : "";
      const badge = s.jobId
        ? (s.confident ? `<span class="jok">Matched automatically</span>` : `<span class="jok">Job selected</span>`)
        : `<span class="jwarn">No job linked yet — pick one below for tailored answers &amp; resume</span>`;
      box.innerHTML = `<div class="jhead">${badge}</div>
        <label>Job <select class="jobsel"><option value="">${s.jobId ? "— General (no linked job) —" : "Pick the job for this form…"}</option>${matchOpts}${readyOpts}</select></label>
        <div class="srch"><input class="q" placeholder="Search your jobs (company or title)"><button class="go">Find</button></div>
        ${detected ? `<small class="det">${detected}</small>` : ""}`;
      const sel = box.querySelector(".jobsel");
      sel.onchange = async () => {
        await send({ cmd: "setJob", jobId: sel.value || null });
        this.session = await send({ cmd: "session" });
        this.renderJob();
        this.toast("Job set. Press Scan new step (or Start) to use this job’s resume & answers.");
      };
      box.querySelector(".go").onclick = async () => {
        const q = box.querySelector(".q").value.trim(); if (!q) return;
        const r = await send({ cmd: "search", q }); this.session.matches = r?.matches || []; this.renderJob();
        if (!r?.matches?.length) this.toast("No matching job in the dashboard");
      };
      box.querySelector(".q").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); box.querySelector(".go").click(); } };
      this.root.querySelector(".plat").textContent = C.platform();
    },
    update({ frameId, rows }) {
      if (!this.root) return;
      this.frames.set(frameId, rows);
      this.root.querySelector(".startbtn").hidden = true;
      this.root.querySelector(".rescan").hidden = false;
      this.renderRows();
    },
    renderRows() {
      if (!this.root) return;
      const all = [...this.frames.entries()].flatMap(([fid, rs]) => rs.map((r) => ({ ...r, frameId: fid })));
      const cnt = (s) => all.filter((r) => r.status === s).length;
      const filledCount = cnt("filled") + cnt("existing") + cnt("corrected");
      const aiCount = cnt("ai");
      const reviewCount = cnt("check") + cnt("pending") + cnt("failed");
      const openAskable = all.filter((r) => r.canAsk && !r.needsPrompt && r.status === "check" && !r.value && !r.draft).length;
      const reviewItems = all.filter((r) => r.status === "failed" || r.status === "check" || r.status === "ai");
      const jumpPill = reviewItems.length ? `<button class="jumpnext" type="button" title="Scroll straight to the next item that needs your review">Next to review ↓</button>` : "";
      this.root.querySelector(".sum").innerHTML = `<span class="g">${cnt("filled") + cnt("existing")} filled</span><span class="b">${cnt("corrected")} corrected</span><span class="v">${aiCount} AI drafts</span><span class="y">${cnt("check") + cnt("pending")} for you</span><span class="r">${cnt("failed")} failed</span>${jumpPill}`;
      const jumpBtn = this.root.querySelector(".jumpnext");
      if (jumpBtn) {
        jumpBtn.onclick = () => {
          this.reviewCursor = ((this.reviewCursor ?? -1) + 1) % reviewItems.length;
          const target = reviewItems[this.reviewCursor];
          send({ cmd: "toFrame", frameId: target.frameId, payload: { cmd: "jump", idx: target.idx } });
        };
      }
      const tabs = this.root.querySelector(".tabs");
      tabs.hidden = all.length === 0;
      tabs.querySelector('[data-f="all"]').textContent = `All (${all.length})`;
      tabs.querySelector('[data-f="review"]').textContent = `For you (${reviewCount})`;
      tabs.querySelector('[data-f="ai"]').textContent = `AI drafts (${aiCount})`;
      tabs.querySelector('[data-f="filled"]').textContent = `Filled (${filledCount})`;
      const askOpenBtn = this.root.querySelector(".askopen");
      askOpenBtn.hidden = openAskable === 0;
      askOpenBtn.textContent = `Ask dot (${openAskable} open)`;

      const filtered = all.filter((r) => {
        if (this.filter === "review") return r.status === "check" || r.status === "pending" || r.status === "failed";
        if (this.filter === "ai") return r.status === "ai";
        if (this.filter === "filled") return r.status === "filled" || r.status === "existing" || r.status === "corrected";
        return true;
      });
      const order = { failed: 0, check: 1, pending: 2, ai: 3, corrected: 4, filled: 5, existing: 6 };
      const list = this.root.querySelector(".list");
      const activeInp = this.root.activeElement?.matches?.("input.customq") ? this.root.activeElement : null;
      const focusedKey = activeInp?.dataset.k || null;
      const selStart = activeInp?.selectionStart ?? null;
      const selEnd = activeInp?.selectionEnd ?? null;
      const keepOpen = new Set([...list.querySelectorAll("details[open]")].map((d) => d.dataset.k));
      const keepPrompts = new Map([...list.querySelectorAll("input.customq")].map((inp) => [inp.dataset.k, inp.value]));
      list.innerHTML = filtered.sort((a, b) => order[a.status] - order[b.status]).map((r) => {
        const k = `${r.frameId}:${r.idx}`;
        const edit = (r.status === "ai" || r.status === "check" || r.status === "failed") ? `<details data-k="${k}" ${keepOpen.has(k) ? "open" : ""}><summary>Edit / paste</summary><textarea>${esc(r.draft || r.value)}</textarea><button data-a="set">Use this</button></details>` : "";
        const copyBtn = r.draft ? `<button class="ask" data-a="copy" data-txt="${esc(r.draft)}">Copy draft</button>` : "";
        const customPrompt = r.canAsk && r.needsPrompt
          ? `<div class="cprow"><input class="customq" data-k="${k}" value="${esc(keepPrompts.get(k) || "")}" placeholder="Type what this box asks &amp; press Enter…"><button class="ask" data-a="regen" ${r.working ? "disabled" : ""}>${r.working ? "Asking dot…" : "Ask dot"}</button></div>`
          : (r.canAsk ? `<button class="ask" data-a="regen" ${r.working ? "disabled" : ""}>${r.working ? "Asking dot…" : (r.status === "ai" ? "Ask dot again" : "Ask dot")}</button>` : "");
        return `<div class="row ${r.status}" data-f="${r.frameId}" data-i="${r.idx}"><div class="lab" title="Click to highlight on page">${esc(r.label)}</div>
          <div class="val">${esc(r.draft || r.value) || "<i>empty</i>"}</div>${r.note ? `<div class="note" aria-live="polite">${esc(r.note)}</div>` : ""}${customPrompt}${copyBtn}${edit}</div>`;
      }).join("") || (all.length ? "<p class='none'>Nothing in this filter.</p>" : "<p class='none'>No form fields found here yet. Open the application form, then press Start (or Scan new step on the next page).</p>");
      if (focusedKey) {
        const nextInp = list.querySelector(`input.customq[data-k="${CSS.escape(focusedKey)}"]`);
        if (nextInp) {
          nextInp.focus({ preventScroll: true });
          if (selStart != null && selEnd != null) nextInp.setSelectionRange(selStart, selEnd);
        }
      }
      list.querySelectorAll(".row").forEach((row) => {
        const frameId = Number(row.dataset.f), idx = Number(row.dataset.i);
        row.querySelector(".lab").onclick = () => send({ cmd: "toFrame", frameId, payload: { cmd: "jump", idx } });
        row.querySelector("[data-a=set]")?.addEventListener("click", () => send({ cmd: "toFrame", frameId, payload: { cmd: "set", idx, value: row.querySelector("textarea").value } }));
        const triggerRegen = () => {
          const customQuestion = row.querySelector("input.customq")?.value?.trim() || "";
          send({ cmd: "toFrame", frameId, payload: { cmd: "regen", idx, customQuestion } });
        };
        row.querySelector("[data-a=regen]")?.addEventListener("click", triggerRegen);
        row.querySelector("input.customq")?.addEventListener("keydown", (e) => {
          if (e.key === "Enter") { e.preventDefault(); triggerRegen(); }
        });
        row.querySelector("[data-a=copy]")?.addEventListener("click", async (e) => {
          const btn = e.currentTarget;
          try {
            await navigator.clipboard.writeText(btn.dataset.txt || "");
            btn.textContent = "Copied ✓";
            setTimeout(() => { if (btn.isConnected) btn.textContent = "Copy draft"; }, 2000);
          } catch { /* clipboard denied */ }
        });
      });
    },
  };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const CSS_TEXT = `
  .p{font:13px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a;width:396px;max-height:calc(100vh - 24px);display:flex;flex-direction:column;background:#fff;border:1px solid #e2e8f0;border-radius:14px;box-shadow:0 12px 40px rgba(15,23,42,.22);overflow:hidden}
  header{display:flex;align-items:center;gap:6px;padding:10px 12px;background:#4f46e5;color:#fff;font-size:14px}
  header .plat{font-size:11px;background:rgba(255,255,255,.2);border-radius:6px;padding:1px 6px}
  header .helpbtn{margin-left:auto;background:rgba(255,255,255,.18);border:0;color:#fff;width:22px;height:22px;border-radius:999px;font-weight:700;padding:0;cursor:pointer;margin-right:2px}
  header .x{background:transparent;border:0;color:#fff;font-size:15px;cursor:pointer;padding:2px 4px;margin:0}
  .guide{padding:8px 12px;background:#eef2ff;border-bottom:1px solid #c7d2fe;font-size:11.5px;color:#1e1b4b}
  .guide ul{margin:4px 0 0 16px;padding:0}.guide li{margin:3px 0}
  .job{padding:8px 12px;border-bottom:1px solid #f1f5f9;display:flex;flex-direction:column;gap:4px}.job select,.job input{width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:8px;padding:5px 6px;font:inherit}
  .job label{display:flex;flex-direction:column;gap:2px;font-weight:600}.job small.det{color:#64748b;font-size:11px}.srch{display:flex;gap:4px}.srch input{flex:1}
  .jhead{font-size:11px}.jok{color:#047857;font-weight:600}.jwarn{color:#b45309;font-weight:600}
  .direct-ask{padding:8px 12px;border-bottom:1px solid #f1f5f9;background:#faf5ff;display:flex;flex-direction:column;gap:6px}
  .askrow{display:flex;gap:4px}.askinput{flex:1;min-width:0;box-sizing:border-box;border:1px solid #c4b5fd;background:#fff;border-radius:8px;padding:5px 8px;font:inherit}
  .askinput:focus{outline:2px solid #8b5cf6;border-color:#8b5cf6}.askgo{margin:0;white-space:nowrap;font-size:12px;font-weight:600;padding:5px 10px}
  .askans{background:#fff;border:1px solid #ddd6fe;border-left:4px solid #8b5cf6;border-radius:8px;padding:6px 8px;display:flex;flex-direction:column;gap:4px}.askans[hidden]{display:none}
  .askmeta{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11px;color:#6d28d9}.askq{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .askacts{display:flex;align-items:center;gap:4px;flex-shrink:0}.askcopy{font-size:11px;padding:2px 7px;margin:0;color:#4338ca;border-color:#c7d2fe;background:#eef2ff}
  .askclr{border:0;background:transparent;padding:0 3px;margin:0;color:#64748b;font-size:12px;cursor:pointer}.askerr{color:#b91c1c;font-weight:600}
  .askbody{color:#1e293b;white-space:pre-wrap;word-break:break-word;max-height:150px;overflow:auto;font-size:12.5px;user-select:text}
  .sum{display:flex;flex-wrap:wrap;gap:4px;padding:6px 12px}.sum span{border-radius:999px;padding:1px 8px;font-size:11px}
  .tabs{display:flex;gap:4px;padding:0 12px 6px;border-bottom:1px solid #f1f5f9}.tab{flex:1;font-size:11px;padding:3px 6px;border-radius:6px;background:#f8fafc;border:1px solid #e2e8f0;color:#475569;margin:0}.tab.active{background:#4f46e5;color:#fff;border-color:#4f46e5}
  .g{background:#ecfdf5;color:#047857}.b{background:#eff6ff;color:#1d4ed8}.v{background:#f5f3ff;color:#6d28d9}.y{background:#fffbeb;color:#b45309}.r{background:#fef2f2;color:#b91c1c}
  .err{padding:0 12px;color:#b91c1c;min-height:0}.err.ok{color:#047857}.err:not(:empty){padding:6px 12px}
  .list{overflow:auto;padding:4px 8px 8px;flex:1}.none{color:#64748b;padding:8px}
  .row{border-left:4px solid #94a3b8;background:#f8fafc;border-radius:8px;padding:6px 8px;margin:6px 0}
  .row.filled{border-color:#10b981}.row.corrected{border-color:#3b82f6}.row.ai{border-color:#8b5cf6;background:#faf5ff}.row.check,.row.pending{border-color:#f59e0b;background:#fffbeb}.row.failed{border-color:#ef4444;background:#fef2f2}
  .lab{font-weight:600;cursor:pointer}.lab:hover{text-decoration:underline}.val{color:#334155;white-space:pre-wrap;word-break:break-word;max-height:120px;overflow:auto}.note{color:#64748b;font-size:11px;margin-top:2px}
  .cprow{display:flex;gap:4px;margin-top:5px}.cprow input{flex:1;border:1px solid #cbd5e1;border-radius:6px;padding:4px 6px;font:12px system-ui}
  details summary{cursor:pointer;color:#4f46e5;font-size:12px;margin-top:3px}details textarea{width:100%;box-sizing:border-box;min-height:80px;margin:4px 0;font:inherit;border:1px solid #cbd5e1;border-radius:6px;padding:4px}
  button.ask{color:#4338ca;margin:5px 0 2px;font-size:12px}button.ask:disabled{opacity:.6}
  button{font:inherit;border:1px solid #cbd5e1;background:#fff;border-radius:8px;padding:5px 8px;cursor:pointer;margin-right:4px}button.primary{background:#4f46e5;color:#fff;border-color:#4f46e5}
  footer{display:flex;gap:5px;padding:8px 12px;border-top:1px solid #f1f5f9}footer button{flex:1;margin:0;font-size:12px;font-weight:600}
  .util{display:flex;align-items:center;justify-content:space-between;padding:4px 12px 8px;color:#64748b;font-size:11px}
  .linkbtn{border:0;background:transparent;padding:0;margin:0;color:#4f46e5;text-decoration:underline;font-size:11px;cursor:pointer}
  .jumpnext{margin-left:auto;border:1px solid #c7d2fe;background:#eef2ff;color:#4338ca;border-radius:999px;padding:1px 8px;font-size:11px;font-weight:600;cursor:pointer}`;
})();
