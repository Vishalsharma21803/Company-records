/* dot Apply Assistant: core form logic (no chrome.* APIs, so it can be tested in a plain page).
   Exposes globalThis.DotCore. Loaded before content.js in every frame. */
(function () {
  if (globalThis.DotCore) return;

  // ---------------- text helpers ----------------
  const norm = (s) => String(s ?? "").toLowerCase().replace(/[‘’]/g, "'").replace(/[^a-z0-9+#.'% ]+/g, " ").replace(/\s+/g, " ").trim();
  const clean = (s) => String(s ?? "").replace(/\s+/g, " ").replace(/\s*[*✱]+\s*$/, "").replace(/\(required\)|\brequired\b$/i, "").trim();
  function dedupe(s) {             // LinkedIn legends repeat the text in a visually-hidden span: "Q? Q?" -> "Q?"
    s = clean(s); const h = s.length / 2;
    if (s.length > 6 && s.length % 2 === 0 && s.slice(0, h) === s.slice(h)) return s.slice(0, h).trim();   // "Q?Q?" (spans joined without a space)
    if (s.length > 8 && s.length % 2 === 1 && s.slice(0, Math.floor(h)).trim() === s.slice(Math.ceil(h)).trim()) return s.slice(0, Math.floor(h)).trim();
    const words = s.split(" "); const n = words.length;
    if (n >= 2 && n % 2 === 0 && words.slice(0, n / 2).join(" ") === words.slice(n / 2).join(" ")) return words.slice(0, n / 2).join(" ");
    return s;
  }
  const ICON_NOISE_SEL = "[aria-hidden='true'],.material-icons,.material-symbols-outlined,.material-symbols-rounded,.google-symbols,svg,script,style";
  function visibleText(el, stripControls = false) {
    if (!el) return "";
    let out = "";
    const walk = (node) => {
      if (node.nodeType === 3) { out += node.nodeValue || ""; return; }
      if (node.nodeType !== 1) return;
      if (node.matches?.(ICON_NOISE_SEL)) return;
      if (stripControls && node.matches?.("input,select,textarea,button")) return;
      try {
        const cs = getComputedStyle(node);
        if (cs.display === "none" || cs.visibility === "hidden") return;
      } catch { /* detached */ }
      for (const child of node.childNodes) walk(child);
      if (node.matches?.("div,p,li,br,tr,td,th,h1,h2,h3,h4,h5,h6,label,legend")) out += " ";
    };
    walk(el);
    return dedupe(out.replace(/\s+/g, " "));
  }
  const textOf = (el) => {
    if (!el) return "";
    if (el.querySelector && el.querySelector(ICON_NOISE_SEL)) return visibleText(el, false);
    return dedupe((el.innerText ?? el.textContent ?? "").replace(/\s+/g, " "));
  };
  // Strip nested form controls, hidden elements, and UI icon ligatures when reading a container's label text.
  function labelTextOf(el) {
    if (!el) return "";
    if (el.querySelector && el.querySelector(`input,select,textarea,button,${ICON_NOISE_SEL}`)) return clean(visibleText(el, true));
    return clean(textOf(el));
  }
  const OPAQUE_RX = /^(?:(?:rec[\s_-]?form|field|input|control|question|item|text(?:area)?|select|box|col|row|el|elem|id|uid|ctrl|answer|q|f)[\s_#-]*\d+(?:[\s_-]+\d+)*|[0-9a-f]{8}[\s_-][0-9a-f]{4}[\s_-][0-9a-f]{4}[\s_-][0-9a-f]{4}[\s_-][0-9a-f]{12}|\d{4,}(?:\s+\d+)?|[a-z]{1,4}[\s_-]?\d{6,}|input\s*id|field\s*id|untitled|insert|search|login|log in|sign in|username|user id|suffix|name suffix|select|choose|select an option|no selection|none|n\/a|other)$/i;
  const BANNER_RX = /fields marked\s*\*?\s*are required|required fields are marked|find your dream job|^\s*apply:\s+.{15,}|^\s*apply now\b/i;
  const GENERIC_PH_RX = /^(select|choose|please select|no selection|select an option|--|enter\b|type here|write here|type your|enter your|start typing|input\b|search\b|insert\b|mm\/dd\/yyyy|dd\/mm\/yyyy|yyyy-mm-dd|e\.?g\.?)/i;
  const isOpaqueLabel = (s) => {
    const t = clean(s);
    if (!t || t.length < 2) return true;
    return OPAQUE_RX.test(t) || /\brec[\s_-]?form[\s_-]?\d{5,}/i.test(t);
  };
  const isBannerText = (s) => {
    const t = clean(s);
    return Boolean(t) && BANNER_RX.test(t);
  };
  const stripTrailingWidgetNoise = (s) => clean(String(s ?? "")
    .replace(/\s*(?:select an option|make a selection|search|work_outline|arrow_drop_down|expand_more|keyboard_arrow_down)\s*$/i, ""));
  // Rendered = takes up space and no ancestor hides it. Steps of a multi-page form that aren't shown yet fail this.
  const shown = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none"; };
  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    if (el.closest("[hidden],[inert]")) return false;
    if (el.type === "file" || el.type === "radio" || el.type === "checkbox") {
      // custom widgets hide the real input; judge by its label/wrapper, so inputs on a hidden step stay untouched
      const holder = (el.id && el.ownerDocument.querySelector(`label[for="${CSS.escape(el.id)}"]`)) || el.closest("label") || el.parentElement;
      return shown(el) || Boolean(holder && shown(holder));
    }
    const cs = getComputedStyle(el);
    return shown(el) && cs.opacity !== "0";
  };

  // ---------------- platform detection ----------------
  function platform(loc = location) {
    const h = loc.hostname, p = loc.pathname;
    if (/linkedin\.com$/.test(h)) return "linkedin";
    if (/naukri\.com$/.test(h)) return "naukri";
    if (/indeed\.com$/.test(h)) return "indeed";
    if (/myworkdayjobs\.com|workday\.com$/.test(h)) return "workday";
    if (/greenhouse\.io$/.test(h)) return "greenhouse";
    if (/lever\.co$/.test(h)) return "lever";
    if (/ashbyhq\.com$/.test(h)) return "ashby";
    if (/smartrecruiters\.com$/.test(h)) return "smartrecruiters";
    if (/workable\.com$/.test(h)) return "workable";
    if (/wellfound\.com$/.test(h)) return "wellfound";
    if (/internshala\.com$/.test(h)) return "internshala";
    if (/foundit\.in$|monsterindia\.com$/.test(h)) return "foundit";
    if (/shine\.com$/.test(h)) return "shine";
    if (/apna\.co$/.test(h)) return "apna";
    if (/hirist\.(tech|com)$/.test(h)) return "hirist";
    if (/(^|\.)zohorecruit\.(com|eu|in|com\.au|ca|jp)$/.test(h) || /\/jobs\/careers\/\d{8,}\//i.test(p)) return "zoho";
    if (/oraclecloud\.com$/.test(h)) return "oracle";
    if (/docs\.google\.com$/.test(h) && /\/forms\//.test(p)) return "google_forms";
    if (/glassdoor\./.test(h)) return "glassdoor";
    if (/icims\.com$/.test(h)) return "icims";
    if (/taleo\.net$/.test(h)) return "taleo";
    if (/successfactors\.|sapsf\./.test(h)) return "successfactors";
    if (/hiring\.cafe$/.test(h) || /\/apply/.test(p)) return "generic";
    return "generic";
  }
  // Where the application form lives (multi-step modals first), so we don't fill search bars or chat boxes elsewhere.
  function formRoot(doc = document) {
    const sel = [".jobs-easy-apply-modal", "[data-test-modal][aria-labelledby*='easy-apply']", ".artdeco-modal.jobs-easy-apply-modal",
      ".chatbot_DrawerContentWrapper", "[class*='chatbot_Drawer']", "#application_form", "#application-form", "form#application", "[data-automation-id='applyFlowPage']",
      ".application-form", "form.application", "#ia-container", "[data-testid='application-form']"];
    for (const s of sel) { const el = doc.querySelector(s); if (el && visible(el)) return el; }
    return doc.body;
  }

  // ---------------- label resolution ----------------
  function byIds(ids, doc) { return ids.split(/\s+/).map((id) => doc.getElementById(id)).filter(Boolean).map(labelTextOf).join(" "); }
  function chatQuestion(el) {      // Naukri chatbot: the question is the newest recruiter message, not text near the input
    const drawer = el.closest?.("[class*='chatbot_Drawer']"); if (!drawer) return "";
    const msgs = [...drawer.querySelectorAll(".botMsg, [class*='botItem'] [class*='msg']")]; return msgs.length ? textOf(msgs[msgs.length - 1]) : "";
  }
  const FIELD_CONTROL_SEL = "input:not([type=hidden]):not([type=radio]):not([type=checkbox]):not([type=submit]):not([type=button]), select, textarea, [contenteditable='true']";
  const ROW_CONTAINER_SEL = ".crc-form-row:not(.crc-form-sec),.crc-form-tabularrow,[class*='rec-form-field'],[class*='rec-form-row'],[class*='cw-field'],[class*='cw-row'],[class*='form-field'],[class*='form-group'],[class*='field-wrapper'],[class*='input-group'],[class*='question-row'],[role='listitem'],oj-input-text,oj-text-area,oj-select-one,oj-select-single";
  const STOP_BOUNDARY = "form,section,main,article,body,fieldset,.wbf-doublewrapper,.tabular-main-div,.crc-form-sec";
  const ROW_LABEL_SEL = ":scope > label,:scope > .crm-from-label,:scope > [class*='label']:not(input):not(select):not(textarea),label.crm-from-label,label,[data-field-label],lyte-label,oj-label,[role='heading'],[class*='label']:not(input):not(select):not(textarea),[class*='question'],[class*='field-title'],[class*='title']:not(h1)";
  function usableLabel(raw) {
    const t = stripTrailingWidgetNoise(raw);
    if (!t || t.length < 2) return "";
    if (/^(select|choose|please select|no selection|select an option|--|skill search)$/i.test(t)) return "";
    if (isBannerText(t)) return "";
    return t.slice(0, 400);
  }
  function geometryLabel(el) {
    try {
      const box = el.getBoundingClientRect();
      if (!box || box.width === 0 || box.height === 0) return "";
      let parent = el.parentElement;
      if (parent && parent.children.length <= 1 && parent.parentElement && !parent.parentElement.matches(STOP_BOUNDARY)) parent = parent.parentElement;
      if (!parent || parent.matches("body,main")) return "";
      let best = null;
      const candidates = parent.querySelectorAll("label,span,div,p,dt,th,strong,b,h3,h4,h5,lyte-label,oj-label,[role='heading']");
      for (const c of candidates) {
        if (c === el || c.contains(el) || el.contains(c)) continue;
        if (c.matches?.("label[for]") && c.getAttribute("for") && c.getAttribute("for") !== el.id) continue;
        if (c.querySelector("input,select,textarea,button")) continue;
        const t = usableLabel(labelTextOf(c));
        if (!t || t.length > 220 || isOpaqueLabel(t)) continue;
        const r = c.getBoundingClientRect();
        if (!r || r.width === 0 || r.height === 0) continue;
        // Directly above (within 64px) with horizontal overlap
        const above = r.bottom <= box.top + 6 && box.top - r.bottom <= 64 && r.right > box.left - 12 && r.left < box.right + 12;
        // Directly to the left (within 240px) with vertical alignment
        const left = r.right <= box.left + 8 && box.left - r.right <= 240 && Math.abs((r.top + r.bottom) / 2 - (box.top + box.bottom) / 2) <= 22;
        if (!above && !left) continue;
        const dist = above ? (box.top - r.bottom) : (box.left - r.right) + 10;
        if (!best || dist < best.dist) best = { t, dist };
      }
      return best ? best.t : "";
    } catch { return ""; }
  }
  function isLabelForOther(cand, el, doc) {
    if (!cand?.matches?.("label[for]")) return false;
    const f = cand.getAttribute("for");
    if (!f || f === el.id) return false;
    const target = doc.getElementById?.(f);
    return Boolean(target && target !== el && !target.contains(el) && !el.contains(target));
  }
  function labelInfo(el, doc = document, individualChoice = false) {
    const chat = chatQuestion(el);
    if (chat) return { label: clean(chat).slice(0, 400), source: "chat" };
    // Zoho Recruit subform duration dropdowns expose exact role in aria-controls: cxdby-<id>_<row>_from_month
    const zohoDur = String(el.getAttribute?.("aria-controls") || "").match(/^cxdby-\d+_\d+_(from|to)_(month|year)$/i);
    if (zohoDur) {
      const cap = (w) => w[0].toUpperCase() + w.slice(1).toLowerCase();
      return { label: `${cap(zohoDur[1])} ${cap(zohoDur[2])}`, source: "explicit" };
    }
    const rn = el.getRootNode?.(); if (rn && rn !== doc && rn.getElementById) doc = rn;   // inputs inside open shadow roots
    const tries = [];
    const lb = el.getAttribute("aria-labelledby"); if (lb) tries.push(byIds(lb, doc));
    if (el.id) { try { const l = doc.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) tries.push(labelTextOf(l)); } catch { /* bad id */ } }
    const wrap = el.closest("label"); if (wrap) tries.push(labelTextOf(wrap));
    if (el.getAttribute("aria-label")) tries.push(el.getAttribute("aria-label"));
    // Zoho Recruit (crux-*, rec-*-component) stores the exact field label in cx-prop-label; Oracle JET / Lyte use lt-prop-label / label-hint
    const zohoHost = el.closest("[cx-prop-label]");
    if (zohoHost) tries.push(zohoHost.getAttribute("cx-prop-label"));
    const customHost = el.closest("lyte-input,lyte-textarea,lyte-dropdown,oj-input-text,oj-text-area,oj-select-one,oj-select-single");
    for (const a of ["lt-prop-label", "label-hint", "data-label", "data-field-label"]) {
      const v = el.getAttribute(a) || customHost?.getAttribute(a);
      if (v) tries.push(v);
    }
    const fs = el.closest("fieldset"); if (!individualChoice && fs && (el.type === "radio" || el.type === "checkbox")) { const lg = fs.querySelector("legend"); if (lg) tries.unshift(labelTextOf(lg)); }
    const explicit = tries.map(usableLabel).find(Boolean);
    if (explicit) return { label: explicit, source: "explicit" };

    // Table cell label (left sibling th/td in same tr)
    const td = el.closest("td");
    const tr = td?.closest("tr");
    if (tr && td) {
      let prevCell = td.previousElementSibling;
      while (prevCell) {
        if (!prevCell.querySelector("input,select,textarea")) {
          const t = usableLabel(labelTextOf(prevCell));
          if (t && !isOpaqueLabel(t)) return { label: t, source: "table" };
        }
        prevCell = prevCell.previousElementSibling;
      }
    }

    // Climb up through nested web components (up to 8 levels, e.g. input -> lyteField -> lyte-input -> cxElementValue -> crux-* -> crc-form-field -> crc-form-row)
    // checking container-owned labels and preceding siblings at each level while respecting multi-field boundaries.
    let n = el, hops = 0;
    while (n && hops < 8) {
      const parent = n.parentElement;
      if (!parent || parent.matches("body,main")) break;
      const isZohoRow = parent.matches(".crc-form-row:not(.crc-form-sec),.crc-form-tabularrow");
      const isRowContainer = isZohoRow || parent.matches(ROW_CONTAINER_SEL);
      if (isRowContainer) {
        const nonChoiceCount = parent.querySelectorAll(FIELD_CONTROL_SEL).length;
        const choiceGroups = new Set([...parent.querySelectorAll("input[type=radio],input[type=checkbox]")].map((x) => `${x.type}:${x.name || x.id}`));
        const totalFields = nonChoiceCount + choiceGroups.size;
        if (isZohoRow || totalFields <= 1) {
          const owned = [...parent.querySelectorAll(ROW_LABEL_SEL)]
            .find((cand) => !cand.contains(el) && !el.contains(cand) && !cand.querySelector("input,select,textarea") && !isLabelForOther(cand, el, doc));
          if (owned) {
            const t = usableLabel(labelTextOf(owned));
            if (t && !isOpaqueLabel(t)) return { label: t, source: "container" };
          }
        }
      }
      const multiFieldParent = !isZohoRow && (parent.matches(STOP_BOUNDARY) || parent.querySelectorAll(FIELD_CONTROL_SEL).length > 1);
      let sib = n.previousElementSibling, k = 0;
      while (sib && k < 4) {
        if (sib.tagName === "TEMPLATE" || sib.tagName === "SCRIPT" || sib.tagName === "STYLE") { sib = sib.previousElementSibling; continue; }
        if (sib.matches?.("input,select,textarea,[role=combobox]") || sib.querySelector?.("input,select,textarea,[role=combobox]")) break;   // never reach past another field
        if (!isLabelForOther(sib, el, doc) && !sib.matches?.("h1")) {
          const t = usableLabel(labelTextOf(sib));
          if (t && t.length < 320 && !isOpaqueLabel(t)) return { label: t, source: "sibling" };
        }
        sib = sib.previousElementSibling; k++;
      }
      if (multiFieldParent || isZohoRow) break;
      n = parent; hops++;
    }

    // Visual geometry proximity within immediate layout container
    const geo = geometryLabel(el);
    if (geo) return { label: geo, source: "geometry" };

    // Meaningful placeholder (skip generic "Enter...", "Select...", "Insert")
    const ph = clean(el.placeholder || "");
    if (ph && ph.length >= 2 && !GENERIC_PH_RX.test(ph) && !isOpaqueLabel(ph) && !isBannerText(ph)) {
      return { label: ph.slice(0, 400), source: "placeholder" };
    }

    // Readable attribute fallback ONLY (never return opaque IDs like "rec form 43360000001500311")
    const auto = el.getAttribute("data-automation-id") || el.closest("[data-automation-id]")?.getAttribute("data-automation-id");
    const attrText = clean((auto || el.name || el.id || "").replace(/[_\-\[\]]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2"));
    if (attrText && !isOpaqueLabel(attrText) && !isBannerText(attrText)) {
      return { label: attrText.slice(0, 400), source: "attr" };
    }
    return { label: "", source: "none" };
  }
  function labelFor(el, doc = document, individualChoice = false) {
    return labelInfo(el, doc, individualChoice).label;
  }

  // ---------------- field discovery ----------------
  const PH_RX = /^(select|choose|please select|no selection|[—–-]*\s*make a selection|--|-$|none selected|-?\s*none\s*-?)/i;   // placeholder options
  const SKIP_TYPES = /^(hidden|submit|button|reset|image|search|password)$/i;
  function collectControls(root, out = []) {
    out.push(...root.querySelectorAll("input, textarea, select, [contenteditable='true'], [role='combobox'], button[aria-haspopup='listbox'], [role='button'][aria-haspopup='listbox'], [role='radiogroup'], [role='listbox'][tabindex], .MuiSelect-select, .ant-select-selector"));
    root.querySelectorAll("*").forEach((h) => { if (h.shadowRoot) collectControls(h.shadowRoot, out); });
    return out;
  }
  function isChoiceChecked(el) {
    return Boolean(el?.checked || el?.getAttribute?.("aria-checked") === "true" || el?.getAttribute?.("aria-pressed") === "true");
  }
  function scan(root = formRoot()) {
    const doc = root.ownerDocument || document;
    const out = []; const radios = new Map(); const seen = new Set();
    const all = collectControls(root, []);
    const controlledIds = new Set(all.flatMap((e) => (e.getAttribute("aria-controls") || e.getAttribute("aria-owns") || "").split(/\s+/)).filter(Boolean));
    const rootIsBody = root === doc.body;
    for (const el of all) {
      if (seen.has(el) || el.closest("#dot-apply-panel-host")) continue; seen.add(el);
      const tag = el.tagName.toLowerCase(); const type = (el.getAttribute("type") || "").toLowerCase();
      const role = (el.getAttribute("role") || "").toLowerCase();
      if (tag === "input" && SKIP_TYPES.test(type)) continue;
      if (role === "searchbox") continue;
      if (el.closest("lyte-search, lyte-drop-box, .lyteSearchInput, lyte-popover, .skl-sugg-pop-over")) continue;
      if (el.name === "skillTags" && el.closest("rec-skills-component, skills-tag, .skl-sugg-pop-over")) continue;
      if (rootIsBody && el.closest("header, nav, [role='banner'], [role='navigation'], [role='search']")) continue;
      if (el.disabled || el.getAttribute("aria-disabled") === "true" || (el.readOnly && type !== "file" && role !== "combobox" && role !== "listbox" && !el.getAttribute("aria-haspopup"))) continue;
      if (/search|captcha|g-recaptcha|newsletter|coupon/i.test(`${el.name} ${el.id} ${el.className}`) && !/location|skill/i.test(`${el.name} ${el.id} ${el.getAttribute("aria-label") || ""}`)) continue;
      if (!visible(el)) continue;
      // Skip popup listboxes owned by another combobox (e.g., Zoho/React-Select popups) — only keep standalone listbox triggers (Google Forms).
      if (role === "listbox" && ((el.id && controlledIds.has(el.id)) || el.closest("[role=combobox],lyte-dropdown,.select__menu,.MuiPopover-root,.ant-select-dropdown"))) continue;
      // ARIA radiogroup (Google Forms, Ashby, Radix, Keka, Wellfound): non-<input> [role="radio"] or [aria-pressed] buttons.
      if (role === "radiogroup") {
        if (el.querySelector("input[type=radio]")) continue;   // native radio inputs are handled by the input loop below
        const ariaRadios = [...el.querySelectorAll("[role=radio],button[aria-pressed]")].filter((g) => visible(g) && g.getAttribute("aria-disabled") !== "true");
        if (ariaRadios.length >= 2) {
          const info = labelInfo(el, doc);
          const q = info.label;
          const options = ariaRadios.map((g) => clean(g.getAttribute("aria-label") || g.getAttribute("data-value") || labelTextOf(g)));
          if (q && options.some(Boolean)) {
            out.push({ el: ariaRadios[0], group: ariaRadios, kind: "radio", label: q, labelSource: info.source, name: el.id || "", required: el.getAttribute("aria-required") === "true", options });
          }
        }
        continue;
      }
      const groupContainer = type === "checkbox" ? el.closest("fieldset,[role=group]") : null;
      const groupName = groupContainer ? clean(byIds(groupContainer.getAttribute("aria-labelledby") || "", doc) ||
        groupContainer.getAttribute("aria-label") || textOf(groupContainer.querySelector(":scope > legend"))) : "";
      const explicitSkillCheckboxes = /^(?:(?:key|technical|primary|core|professional|relevant|additional) )?skills?(?:[ -]?sets?)?$|^tech(?:nology)? stack$/i.test(groupName);
      if (explicitSkillCheckboxes) {
        if (!radios.has(groupContainer)) {
          const group = [...groupContainer.querySelectorAll('input[type=checkbox]')].filter((g) => !g.disabled && visible(g));
          const f = { el: group[0], group, kind: "checkgroup", label: groupName, labelSource: "explicit", name: "", required: group.some((g) => g.required),
            options: group.map((g) => labelFor(g, doc, true) || g.value) };
          radios.set(groupContainer, f); out.push(f);
        }
        continue;
      }
      if (type === "radio" || type === "checkbox" && el.name && root.querySelectorAll(`input[type=checkbox][name="${CSS.escape(el.name)}"]`).length > 1) {
        const key = (el.name || labelFor(el, doc)) + "|" + type;
        if (!radios.has(key)) {
          const group = el.name ? [...root.querySelectorAll(`input[type=${type}][name="${CSS.escape(el.name)}"]`)] : [el];
          const fs = el.closest("fieldset,[role=radiogroup],[role=group]");
          let q = fs ? clean((fs.getAttribute("aria-labelledby") ? byIds(fs.getAttribute("aria-labelledby"), doc) : "") || labelTextOf(fs.querySelector("legend,[class*=legend],[class*=label],label:not(:has(input))")) || fs.getAttribute("aria-label") || "") : "";
          let qSource = q ? "explicit" : "none";
          if (!q) { const holder = group[0].closest("div,li"); const info = labelInfo(holder?.parentElement?.querySelector("input") === el ? holder : el, doc); q = info.label; qSource = info.source; }
          if (chatQuestion(el)) { q = chatQuestion(el); qSource = "chat"; }
          const options = group.map((g) => { const r = g.getRootNode?.(); const d = r?.querySelector ? r : doc; const l = (g.id && d.querySelector?.(`label[for="${CSS.escape(g.id)}"]`)) || g.closest("label"); return clean(l ? labelTextOf(l) : g.value) || g.value; });
          q = dedupe(q); for (const o of options) if (o && q.endsWith(" " + o)) q = q.slice(0, -o.length - 1).trim();
          const f = { el: group[0], group, kind: type === "radio" ? "radio" : "checkgroup", label: q, labelSource: qSource, name: el.name, required: group.some((g) => g.required), options };
          radios.set(key, f); out.push(f);
        }
        continue;
      }
      if (el.matches(".ant-select-selector") && el.querySelector("input[role=combobox]")) continue;
      let kind = tag === "select" ? "select" : tag === "textarea" ? "textarea" : el.isContentEditable && tag !== "input" ? "contenteditable"
        : type === "file" ? "file" : type === "checkbox" ? "checkbox" : type === "date" ? "date" : type === "number" ? "number"
        : (role === "combobox" || role === "listbox" || el.getAttribute("aria-haspopup") === "listbox" || el.getAttribute("aria-autocomplete") === "list" || tag === "button" || el.matches(".MuiSelect-select,.ant-select-selector")) ? "combobox" : "text";
      const hint = clean(byIds(el.getAttribute("aria-describedby") || "", doc));
      const info = labelInfo(el, doc);
      const f = { el, kind, hint, label: info.label, labelSource: info.source, name: el.name || el.id || "", required: el.required || el.getAttribute("aria-required") === "true",
        placeholder: el.placeholder || "", maxLength: el.maxLength >= 0 ? el.maxLength : null,
        autocomplete: el.getAttribute("autocomplete") || "", automation: el.getAttribute("data-automation-id") || "" };
      if (kind === "select") f.options = [...el.options].filter((o) => o.value !== "" || o.text.trim()).map((o) => clean(o.text)).filter((t) => !PH_RX.test(t));
      if (kind === "file") f.accept = el.accept || "";
      if (tag === "select" && el.multiple) f.kind = "multiselect";
      // Some tag/dropdown widgets expose both an input and its combobox wrapper. Treat them as one control.
      const combo = el.closest("[role=combobox]");
      if (combo && combo !== el && out.some((x) => x.el === combo && /^(skill|current it speciali|industry)/i.test(x.label))) continue;
      const lyteDrop = tag === "input" && (el.id === "inputId" || !el.name) ? el.closest("lyte-dropdown,.crc-form-row") : null;
      if (lyteDrop && out.some((x) => x.kind === "combobox" && lyteDrop.contains(x.el) && x.label && x.label === f.label)) continue;
      out.push(f);
    }
    return out;
  }

  // ---------------- classification ----------------
  // Order matters: specific before generic. Tested against label + name + autocomplete + workday automation id.
  const RULES = [
    ["consent", /\b(i,?\s*(?:hereby\s*)?(?:agree|consent|confirm|certify|declare|acknowledge)|i agree|i consent|consent to|privacy (policy|notice)|terms (and|&) conditions|acknowledge|certify that|i confirm that|gdpr|data processing|disclaimer)\b/],
    ["resume", /\b(resume|cv|curriculum vitae)\b(?!.*(link|url))/],
    ["cover_letter_file", /cover ?letter/],
    ["exp_date", /\b(start|end|from|to) ?(date)? ?(month|year)\b|\b(month|year) (started|ended|of (joining|leaving))|^(month|year|day)(\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)?$/],
    ["honorific", /^(salutation|honorific|name prefix|title prefix|courtesy title)$/],
    ["preferred_name", /preferred (first |full )?name|nick ?name|name you('d| would)? (prefer|like)|prefer(red)? to be (called|addressed)/],
    ["first_name", /\b(first|given|fore) ?name\b|\bfname\b|legalname.*first|first_name|firstname/],
    ["last_name", /\b(last|family|sur) ?name\b|\blname\b|surname|legalname.*last|last_name|lastname/],
    ["middle_name", /middle ?name/],
    ["alt_contact", /\b(alternate|alternative|secondary|emergency|home)\s+(phone|mobile|contact|number|e[- ]?mail)\b|^homephone$|^alternateemail$/],
    ["email", /e[- ]?mail/],
    ["twitter", /twitter|\bx\.com\b|\bx (url|profile|handle)\b|instagram|facebook|dribbble|behance|stack ?overflow|leetcode|kaggle/],
    ["linkedin", /linked ?in/],
    ["github", /git ?hub/],
    ["phone_type", /(phone )?device type|phone type|type of phone/],
    ["phone_code", /(country|dialing|phone) ?code|\bisd\b|country phone/],
    ["phone", /phone|mobile|contact (number|no)|cell|whatsapp/],
    ["portfolio", /portfolio|personal (website|site)|website|blog|other (link|url)|\burls?\b/],
    // yes/no eligibility questions before geography: "require sponsorship to remain in your current location?"
    ["sponsorship", /sponsor/],
    ["work_auth", /authori[sz]ed to work|legally (authori[sz]ed|eligible|allowed)|right to work|work permit|eligible to work/],
    ["relocate", /relocat|willing to (move|shift)|open to (moving|relocation)/],
    ["onsite_ok", /(comfortable|willing|okay|ok|able|happy)( to| with)? (work(ing)? )?(from |at )?(the )?(office|on[- ]?site|hybrid|in person)|work(ing)? from (the )?office|commut/],
    ["expected_ctc", /^(desired |expected )?salary( range| expectations?)?$|desired pay|expected (ctc|salary|compensation|package|pay)|salary expectation|desired (salary|pay|compensation)|compensation expectation|expectation.*(ctc|salary)/],
    ["current_ctc", /current (ctc|salary|compensation|annual|package|pay)|present (ctc|salary)|\bctc\b|last drawn/],
    ["dob", /date of birth|\bdob\b|birth ?date|year of birth|birth (year|month|day)|^\s*age\s*$/],
    ["personal_sensitive", /marital status|father'?s? name|mother'?s? name|spouse'?s? name|\bpan\b.*(id|no|num|card)|aadhaa?r|passport (no|num)|social security|\bssn\b|national id|gov(ernment)? id|employee id|registration (no|num|number)|roll (no|num|number)|blood group|emergency contact|bank account|\bifsc\b/],
    ["verify_cc", /captcha|math problem|solve .*image|type (?:the )?(?:below )?image text|characters? (?:shown|in the image)|verification (image|code)|security code|\botp\b|one time password|human verification/],
    ["auth_skip", /^(login|log in|sign in|username|user id|suffix|name suffix)$/],
    ["specializations", /^(?:(?:current )?(?:it|tech(?:nical)?) |current )speciali[sz]ations?$/],
    ["industries", /^(?:(?:current|previous|preferred|target) )?industr(?:y|ies)(?: (?:type|sector|experience|segment|worked in))?$/],
    ["skills", /^(?:(?:key|technical|primary|core|professional|relevant|additional) )?skills?(?:[ -]?sets?)?$|^tech(?:nology)? stack$/],
    ["pincode", /pin ?code|postal|zip|post ?code/],
    ["country", /\bcountry\b|nationality/],
    ["state", /\bstate\b|province|region/],
    ["city", /\bcity\b|current location|location \(city\)|where are you (currently )?(based|located)|where (do|will) you (plan (on|to) )?(be )?work(ing)? from|^location$|preferred location|\blocation\b/],
    ["address", /address|street/],
    ["college", /college|university|school|institute|institution/],
    ["degree", /\bdegree\b|qualification|education level|highest education|level of education|highest (level of )?qualification/],
    ["major", /major|discipline|field of study|speciali[sz]ation|branch|stream/],
    ["grad_year", /(graduation|passing|pass out|completion) ?(year|date)|year of (graduation|passing|passed out)|year passed out|\bbatch\b/],
    ["cgpa", /cgpa|\bgpa\b|percentage|\bgrade\b|\bmarks\b/],
    ["notice", /notice ?period|^notice$|how soon can you join|joining time|available to join in/],
    ["start_date", /date available|availability date|available (start )?date|start date|earliest (start|join)|date (of|you can) join|available from|joining date|when can you (start|join)/],
    ["total_exp", /(total|overall|relevant)? ?(years? of )?(work |professional )?experience( in years)?$|how many years of (total |overall |relevant )?(work |professional )?experience( do you have)?\??$|^experience$|years of experience$|total exp/],
    ["current_company", /current (company|employer|organi[sz]ation)|present (company|employer)|company name|employer name|^company$|most recent employer/],
    ["current_title", /^occupation(?: title)?$|current (job )?(title|designation|role|position)|present designation|^job title$|^title$|designation|^headline$/],
    ["gender", /\bgender\b|\bsex\b/],
    ["pronouns", /pronoun/],
    ["disability", /disab/],
    ["veteran", /veteran|armed forces|military/],
    ["race", /\brace\b|ethnic|hispanic|latino|caste|religion/],
    ["hear_about", /how did you (hear|find|come)|source of (application|hire)|where did you (hear|find|see)|referral source/],
    ["referred_by", /refer(red|ral) (by|name)|employee referral|who referred|referred .*by/],
    ["currently_employed", /currently (employed|working)|are you employed/],
    ["languages", /languages? (known|you speak)|which languages/],
  ];
  // Kinds that make sense for a list of choices (radio, select, custom dropdown). Anything else on a choice widget goes to the AI.
  const CHOICE_KINDS = new Set(["email", "phone_code", "country", "state", "city", "college", "degree", "major", "grad_year", "cgpa", "notice", "start_date", "current_ctc", "expected_ctc",
    "total_exp", "phone_type", "relocate", "work_auth", "sponsorship", "onsite_ok", "gender", "pronouns", "disability", "veteran", "race", "hear_about", "currently_employed", "languages", "exp_date", "consent", "skills", "specializations", "industries", "current_title", "current_company", "pincode", "address", "honorific", "dob", "personal_sensitive", "auth_skip"]);
  // Long questions ("Are you subject to agreements with your current employer?") must not get a bare profile value like a company name.
  const NOT_FOR_QUESTIONS = new Set(["first_name", "last_name", "middle_name", "current_company", "current_title", "address", "pincode", "dob", "state", "college", "degree", "major", "city", "country", "phone", "phone_code"]);
  const PROTECTED_KINDS = new Set(["verify_cc", "consent", "dob", "personal_sensitive", "auth_skip", "resume", "cover_letter_file", "file_other"]);
  const RESUME_TERM_RX = /\b(resume|cv|curriculum vitae)\b/;
  const RESUME_LINK_HINT_RX = /\b(link|url|urls|gdrive|google drive|drive link|drive url|shareable link|share link|dropbox|onedrive|one drive)\b/;
  const RESUME_LINK_EXCLUDE_RX = /\b(portfolio|website|personal site|blog|github|git hub|linkedin|linked in|cover ?letter|twitter|behance|dribbble|stack ?overflow|leetcode|project|work sample|video|loom|demo|other link|other url|additional link|additional url|summary|headline|resume text|paste your resume text)\b/;
  const RESUME_LINK_BAD_Q_RX = /^(why|how|describe|explain|tell|have|has|had|did|are|is|were|was)\b/;
  function isResumeLinkText(s) {
    return Boolean(s) && RESUME_TERM_RX.test(s) && RESUME_LINK_HINT_RX.test(s) && !RESUME_LINK_EXCLUDE_RX.test(s) && !RESUME_LINK_BAD_Q_RX.test(s);
  }
  function isResumeLinkField(f, lab, extra) {
    if (f.kind !== "text" && f.kind !== "textarea") return false;
    if (RESUME_LINK_EXCLUDE_RX.test(lab) || RESUME_LINK_BAD_Q_RX.test(lab)) return false;
    if (isResumeLinkText(lab)) return true;
    const hintText = norm(`${f.placeholder || ""} ${f.hint || ""}`);
    if (RESUME_TERM_RX.test(lab) && (f.el?.type === "url" || RESUME_LINK_HINT_RX.test(hintText) || /\bhttps?\b|drive\.google/.test(hintText))) return true;
    if (!lab || /^(url|link|https?|paste|enter|share|provide|add|attach|insert)\b/.test(lab)) {
      if (isResumeLinkText(extra)) return true;
    }
    return false;
  }
  const CHOICE = (k) => k === "radio" || k === "select" || k === "combobox" || k === "checkgroup" || k === "multiselect";
  function classify(f) {
    const lab = norm(f.label); const extra = norm(`${String(f.name || "").replace(/[_\-.]+/g, " ")} ${f.automation || ""}`);
    const ac = f.autocomplete || "";
    if (f.el?.ownerDocument?.location && platform(f.el.ownerDocument.location) === "zoho") {
      const attrs = `${f.name || ""} ${f.el.getAttribute("aria-controls") || ""}`;
      if (/^salutation$/i.test(attrs.trim())) return "honorific";
      if (/063502\b/.test(attrs)) return "city";
      if (/063504\b/.test(attrs)) return "state";
      if (/063506\b|^\s*Country\s*$/i.test(attrs)) return "country";
      if (/169001\b/.test(attrs)) return "pincode";
      // Zoho puts a country-code combobox immediately beside the Mobile/Phone input inside the same .crc-form-row
      if (f.kind === "combobox" && /phone|mobile/i.test(lab) && f.el.closest(".crc-form-row")?.querySelector("input[type=text],input[type=tel]")) return "phone_code";
    }
    if (ac === "honorific-prefix") return "honorific";
    if (/\b(?:address-line[12]|street-address)\b/.test(ac)) return "address";
    if (/\bpostal-code\b/.test(ac)) return "pincode";
    if (/\baddress-level1\b/.test(ac)) return "state";
    if (/\baddress-level2\b/.test(ac)) return "city";
    if (/\bcountry(?:-name)?\b/.test(ac)) return "country";
    if (/given-name/.test(ac)) return "first_name";
    if (/family-name/.test(ac)) return "last_name";
    if (/^email$/.test(ac) || f.el?.type === "email") return /\b(alternate|alternative|secondary|home)\b/.test(lab + " " + extra) ? "alt_contact" : "email";
    if (/^tel/.test(ac) || f.el?.type === "tel") return /\b(alternate|alternative|secondary|home|emergency)\b/.test(lab + " " + extra) ? "alt_contact" : /country/.test(lab + " " + extra) ? "phone_code" : "phone";
    if (f.kind === "file") {
      // Never upload into "Autofill Application from Resume" / Zoho EasyResume / Workday resume-parser boxes:
      // they trigger server-side resume parsing seconds later and overwrite Address, Education, Experience, and Skills!
      if (f.el?.closest?.("[class*='autofill-input'],[class*='autofill-pane'],[class*='easyresume' i],[class*='easy-resume' i],[class*='resume-parse' i],[class*='parse-resume' i],[class*='autofill-resume' i],[data-automation-id*='autofill' i]")) return "file_other";
      const fileSig = `${lab} ${extra} ${f.name || ""} ${f.el?.id || ""}`;
      if (/\b(?:autofill|auto[- ]?fill|easy\s*resume|easyresume|parse\s*resume|resume\s*parser|pre[- ]?fill|quick\s*apply)\b/i.test(fileSig)) return "file_other";
      const h = `${lab} ${extra}`;
      return /cover/.test(h) ? "cover_letter_file" : /resume|cv|attach|upload|document/.test(h) || !h.trim() ? "resume" : "file_other";
    }
    if (isResumeLinkField(f, lab, extra)) return "resume_link";
    // full name only when the label is just "name"/"full name"
    if (/^(your )?(full |legal |candidate )?name( as per .*)?$/.test(lab) || /^(full_?name|name|candidate_?name)$/i.test(f.name || "")) return "full_name";
    const question = /^(are|do|does|have|has|will|would|is|can|did|were|was|should|could|please|mention|tell|describe|explain|why)\b/.test(lab) || lab.split(" ").length >= 9;
    let k = null;
    for (const [kk, rx] of RULES) if (rx.test(lab)) { k = kk; break; }
    if (!k && !question) for (const [kk, rx] of RULES) if (rx.test(extra)) { k = kk; break; }
    if (!k) return null;
    if (k === "resume" && f.kind !== "file") return null;
    if (k === "state" && /\bcity\b/.test(lab)) k = "city";   // "City, State"
    if (f.kind === "checkbox") return k === "consent" ? k : null;
    if (k === "consent" && f.kind !== "checkbox") return null;
    if (CHOICE(f.kind) && !CHOICE_KINDS.has(k)) return null;
    const blocked = CHOICE(f.kind) ? ["city", "state", "country", "college", "phone_code", "current_company", "current_title", "industries", "skills", "specializations"].includes(k) : NOT_FOR_QUESTIONS.has(k);
    if (question && blocked && !(k === "city" && /where .*(based|located|live|work(ing)? from)|current (city|location)/.test(lab)) && !(k === "country" && /country of residence|which country/.test(lab))) return null;
    return k;
  }
  const motivation = /^(?:why\b|what (?:interests|motivates|excites|attracts)\b)|\b(?:motivation|interest in (?:this|the|our)|cover letter|message to (?:the )?hiring (?:team|manager)|anything else|cover note|note to)\b/i;
  const isQuestionLike = (f) => f.kind === "textarea" || f.kind === "contenteditable" || /\?$/.test(f.label) || f.label.split(" ").length >= 6 || motivation.test(f.label || "");
  // Keep private facts and protected controls deterministic; allow Ask dot on every eligible open/optional text or choice box.
  function canAsk(item) {
    const f = item.field;
    if (["file", "password", "date", "checkbox", "multiselect"].includes(f.kind) || f.el?.type === "password") return false;
    if (PROTECTED_KINDS.has(item.kind)) return false;
    if (/\b(captcha|verification|otp|password|one time|consent|agree|acknowledge|privacy policy|date of birth|marital status|aadhaar|passport)\b/i.test(`${f.label} ${f.name}`)) return false;
    if (item.source === "profile" || item.source === "resume") return false;
    if (item.kind && item.source !== "ai" && !["check", "failed"].includes(item.status)) return false;
    // Allow Ask dot on ANY text/textarea/contenteditable/select/radio/checkgroup/combobox (including optional fields and unclear-label boxes)
    return ["text", "textarea", "contenteditable", "select", "radio", "checkgroup", "combobox"].includes(f.kind);
  }
  function needsCustomQuestion(item) {
    const f = item.field;
    return !f.label || f.labelSource === "none" || f.labelSource === "attr" || isOpaqueLabel(f.label) || isBannerText(f.label);
  }

  // ---------------- profile values ----------------
  function num(s) { const m = String(s ?? "").replace(/,/g, "").match(/\d+(\.\d+)?/); return m ? Number(m[0]) : null; }
  function phoneParts(p) {
    const d = String(p ?? "").replace(/[^\d+]/g, "");
    if (d.startsWith("+91")) return { cc: "+91", national: d.slice(3) };
    if (d.length === 12 && d.startsWith("91")) return { cc: "+91", national: d.slice(2) };
    return { cc: "+91", national: d.replace(/^\+/, "").slice(-10) };
  }
  function inr(v) { const n = num(v); return n == null ? "" : n; }
  function lpa(v) { const n = num(v); return n == null ? "" : (n >= 1000 ? +(n / 100000).toFixed(2) : n); }
  function addDays(days) { const d = new Date(Date.now() + days * 864e5); return d.toISOString().slice(0, 10); }
  function noticeDays(p) { const n = num(p.notice_period); return n == null ? 30 : /month/i.test(p.notice_period) ? n * 30 : n; }
  function expYears(p) { return num(p.total_experience) ?? 1; }

  /** The value for a known field kind, or undefined. `f` lets us format for the field (numbers, LPA vs rupees, days vs text). */
  function valueFor(kind, p, f, ctx = {}) {
    const [first, ...rest] = String(p.full_name || "").trim().split(/\s+/);
    const label = norm(f?.label || "");
    const numericField = f && (f.kind === "number" || /\b(in )?(years|yrs|days|lpa|lakhs?|lacs?|inr|rs|numbers? only|numeric)\b/.test(label) || f.el?.inputMode === "numeric" || Boolean(f.el?.closest?.("crux-number-component")) || (["current_ctc", "expected_ctc"].includes(kind) && Number.isInteger(f.maxLength) && f.maxLength > 0 && f.maxLength <= 20));
    switch (kind) {
      case "honorific": return p.honorific;
      case "first_name": return first;
      case "last_name": return rest.join(" ") || "";
      case "middle_name": return "";
      case "preferred_name": return first;
      case "full_name": return p.full_name;
      case "email": return p.email;
      case "phone_code": return "+91";
      case "phone": { const { national } = phoneParts(p.phone); return ctx.hasPhoneCode || (f?.maxLength && f.maxLength <= 10) || /10 ?digit|without (country )?code/.test(label) ? national : `+91 ${national}`; }
      case "linkedin": return p.linkedin;
      case "github": return p.github;
      case "portfolio": return p.portfolio || (/portfolio|personal (website|site)/.test(label) ? p.github : undefined);
      case "resume_link": return p.resume_link || undefined;
      case "twitter": return undefined;
      case "city": return (/location|state/.test(label) && f?.kind !== "combobox") ? p.city : p.city.split(",")[0];
      case "phone_type": return "Mobile";
      case "state": return (p.city.split(",")[1] || "").trim() || undefined;
      case "country": return "India";
      case "college": return p.college;
      case "degree": return p.degree;
      case "major": return /computer science/i.test(p.degree) ? "Computer Science and Engineering" : undefined;
      case "grad_year": return f?.kind === "date" ? p.education_history?.find((r) => r.end_year === p.graduation_year && orgMatches(r.institution, p.college))?.end_date : p.graduation_year;
      case "cgpa": return /percent/.test(label) ? undefined : (String(p.cgpa).split("/")[0] || undefined);
      case "notice": return numericField ? String(noticeDays(p)) : p.notice_period;
      case "start_date": return f?.kind === "date" ? addDays(noticeDays(p)) : p.earliest_joining;
      case "current_ctc": return /lpa|lakh|\blacs?\b/.test(label) ? String(lpa(p.current_ctc)) : numericField ? String(inr(p.current_ctc)) : `₹${Number(inr(p.current_ctc)).toLocaleString("en-IN")} per annum (${lpa(p.current_ctc)} LPA)`;
      case "expected_ctc": return /lpa|lakh|\blacs?\b/.test(label) ? String(lpa(p.expected_ctc)) : numericField ? String(inr(p.expected_ctc)) : `₹${Number(inr(p.expected_ctc)).toLocaleString("en-IN")} per annum (${lpa(p.expected_ctc)} LPA)`;
      case "total_exp": { const y = expYears(p); return numericField || f?.kind === "number" ? String(/month/.test(label) ? Math.round(y * 12) : y) : `${y} years`; }
      case "current_company": return p.current_company;
      case "current_title": return p.current_title;
      case "relocate": return /^y/i.test(p.relocation) ? "Yes" : "No";
      case "work_auth": return /india/.test(label) || !/(us|usa|united states|uk|canada|europe|eu)\b/.test(label) ? (/authori[sz]ed|citizen|yes/i.test(p.work_authorization) ? "Yes" : "No") : "No";
      case "sponsorship": return /^y/i.test(p.needs_sponsorship) ? "Yes" : "No";
      case "gender": return p.gender;
      case "pronouns": return /^m/i.test(p.gender) ? "He/Him" : undefined;
      case "disability": return /^n/i.test(p.disability) ? "No" : p.disability;
      case "veteran": return "No";
      case "race": return "Prefer not to say";
      case "onsite_ok": return "Yes";
      case "currently_employed": return p.current_company ? "Yes" : "No";
      case "hear_about": return ctx.jobPlatform || ctx.platformName || "LinkedIn";
      case "languages": return "English, Hindi";
      case "skills": return p.skills?.join(", ") || undefined;
      case "industries": return p.industries?.join(", ") || undefined;
      case "specializations": return p.specializations?.join(", ") || undefined;
      default: return undefined;
    }
  }

  // ---------------- option matching ----------------
  const SYN = {
    yes: ["yes", "y", "true", "i am", "i do", "i will", "willing", "agree", "authorized", "authorised"],
    no: ["no", "n", "false", "i am not", "i do not", "i don't", "not required", "not applicable"],
    male: ["male", "man", "m"], female: ["female", "woman", "f"],
    "prefer not to say": ["prefer not", "decline", "don't wish", "do not wish", "not to disclose", "rather not"],
    india: ["india", "in", "ind", "+91", "india (+91)"],
  };
  function matchOption(options, want, kind) {
    if (!options?.length || want == null || want === "") return -1;
    const w = norm(want); const opts = options.map(norm);
    let i = opts.indexOf(w); if (i >= 0) return i;
    if (kind === "exp_date") {
      const months = ["january","february","march","april","may","june","july","august","september","october","november","december"];
      const index = months.indexOf(w);
      if (index >= 0) return opts.findIndex((o) => o === w.slice(0, 3) || o === w.slice(0, 3) + ".");
      if (/^\d{1,2}$/.test(w)) return opts.findIndex((o) => /^\d{1,2}$/.test(o) && Number(o) === Number(w));
      return -1;
    }
    if (kind === "honorific") return opts.findIndex((o) => o.replace(/\./g, "") === w.replace(/\./g, ""));
    if (kind === "relocate" && w === "yes") { i = opts.findIndex((o) => /^yes/.test(o) && /relocat/.test(o) && !/assist/.test(o)); if (i >= 0) return i; }
    const syn = Object.entries(SYN).find(([k, v]) => k === w || v.includes(w));
    if (syn) {
      const keys = [syn[0], ...syn[1]];
      i = opts.findIndex((o) => keys.includes(o)); if (i >= 0) return i;
      if (syn[0] === "yes" || syn[0] === "no") {
        const DECL = /prefer|decline|wish to answer|want to answer|not (to )?(say|disclose)|rather not/;
        i = opts.findIndex((o) => new RegExp(`^${syn[0]}\\b`).test(o) && !DECL.test(o)); if (i >= 0) return i;
      }
      i = opts.findIndex((o) => keys.some((k) => k.length > 2 && (o.startsWith(k + " ") || o.startsWith(k + ",") || o === k)));
      if (i >= 0) return i;
      const DECLINE = /prefer|decline|wish to answer|want to answer|not (to )?(say|disclose)|rather not/;
      if (syn[0] === "no") { i = opts.findIndex((o) => /^(no|not)\b/.test(o) && !DECLINE.test(o)); if (i < 0) i = opts.findIndex((o) => /^i (do|am) not|^i don't/.test(o) && !DECLINE.test(o)); if (i >= 0) return i; }
      if (syn[0] === "yes") { i = opts.findIndex((o) => /^yes\b/.test(o) && !DECLINE.test(o)); if (i < 0) i = opts.findIndex((o) => /^i (am|do|will|have)\b(?! not)/.test(o) && !DECLINE.test(o)); if (i >= 0) return i; }
      if (syn[0] === "prefer not to say") { i = opts.findIndex((o) => /prefer|decline|not (to )?(say|disclose|answer)|wish to answer|want to answer|rather not|not declared/.test(o)); if (i >= 0) return i; }
    }
    // numbers: ranges like "1-2 years", "0 - 3 LPA", "30 days", "15-30 days", "1 month"
    const n = num(want);
    if (n != null) {
      const asDays = kind === "notice" ? n : null;
      const scored = opts.map((o, k) => {
        const nums = (o.match(/\d+(\.\d+)?/g) || []).map(Number);
        let lo = nums[0], hi = nums[1] ?? nums[0];
        if (lo == null) { if (kind === "notice" && /immediate|serving/.test(o)) return { k, s: asDays === 0 ? 10 : -1 }; return { k, s: -1 }; }
        if (kind === "notice" && /month/.test(o)) { lo *= 30; hi *= 30; }
        if (kind === "notice" && /week/.test(o)) { lo *= 7; hi *= 7; }
        if (/\+|above|more than|or more/.test(o) && nums.length === 1) hi = Infinity;
        if (/less than|below|under|upto|up to/.test(o) && nums.length === 1) { hi = lo; lo = 0; }
        const v = asDays ?? n;
        return { k, s: v >= lo && v <= hi ? 10 - Math.min(9, (hi - lo) / Math.max(1, v)) : -Math.abs(v - lo) };
      }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
      if (scored.length) return scored[0].k;
    }
    if (kind === "city" || kind === "state") {
      // Never pick sub-locality postal/PIN records like "Naya Gaon (Mohali), NA, Mohali, Punjab, India - 160103"
      // or "Mohali, Dhanora, Gadchiroli, Maharashtra, India - 442606".
      const cleanGeo = (o) => Boolean(o) && !/\bna\b/.test(o) && !/\b\d{5,6}\b/.test(o);
      const parts = String(want).split(",").map(norm).filter((x) => x.length >= 2);
      const primary = parts[0] || w;
      const secondary = parts[1] || "";
      i = opts.findIndex((o) => cleanGeo(o) && (o === w || o.startsWith(w + " ")));
      if (i >= 0) return i;
      if (primary && secondary) {
        i = opts.findIndex((o) => cleanGeo(o) && (o === primary || o.startsWith(primary + " ")) && o.includes(secondary));
        if (i >= 0) return i;
        i = opts.findIndex((o) => cleanGeo(o) && o.includes(primary) && o.includes(secondary));
        if (i >= 0) return i;
      }
      if (primary && primary.length >= 3) {
        i = opts.findIndex((o) => cleanGeo(o) && (o === primary || o.startsWith(primary + " ")));
        if (i >= 0) return i;
      }
      // Fuzzy fallback (e.g. Lever "Mohali, Ajitgarh, Punjab, IND"), never postal/NA records.
      i = opts.findIndex((o) => cleanGeo(o) && primary.length >= 3 && o.includes(primary));
      return i;
    }
    i = opts.findIndex((o) => o && (o.includes(w) || (w.includes(o) && o.length >= 4))); if (i >= 0) return i;
    // degree aliases
    if (kind === "degree") { i = opts.findIndex((o) => /b\.? ?tech|b\.? ?e\b|bachelor/.test(o)); if (i >= 0) return i;
      i = opts.findIndex((o) => /^(graduate|graduation|undergraduate|under graduate|ug)\b/.test(o)); if (i >= 0) return i; }
    if (kind === "major") { i = opts.findIndex((o) => /computer|cse|information tech/.test(o)); if (i >= 0) return i; }
    if (kind === "hear_about") for (const rx of [/job (board|portal|site)/, /online|internet|social/, /^other/, /website|career (site|page)/]) { i = opts.findIndex((o) => rx.test(o)); if (i >= 0) return i; }
    // token overlap
    // token overlap: most of the wanted words must be in the option ("Plan" alone must not match "Where do you plan…" answers)
    const STOP = new Set(["the", "and", "for", "with", "you", "your", "are", "have", "per", "not"]);
    const wt = new Set(w.split(" ").filter((t) => t.length > 2 && !STOP.has(t)));
    let best = -1, bs = 0; opts.forEach((o, k) => { const s = new Set(o.split(" ")); const hit = [...wt].filter((t) => s.has(t)).length; if (hit > bs) { bs = hit; best = k; } });
    return wt.size && bs / wt.size >= 0.6 ? best : -1;
  }

  // ---------------- setting values (React/Angular/Vue safe) ----------------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function nativeSet(el, value) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    const own = Object.getOwnPropertyDescriptor(el, "value")?.set;
    if (setter && own !== setter) setter.call(el, value); else el.value = value;
  }
  /** The event sequence of a real mouse click. react-select (Greenhouse), Ashby and Workday open only on pointer/mouse down + focus, not on el.click(). */
  function realClick(el) {
    const o = { bubbles: true, cancelable: true, composed: true, button: 0, view: el.ownerDocument.defaultView };
    const P = el.ownerDocument.defaultView.PointerEvent || MouseEvent;
    el.dispatchEvent(new P("pointerdown", o)); el.dispatchEvent(new MouseEvent("mousedown", o)); el.focus?.();
    el.dispatchEvent(new P("pointerup", o)); el.dispatchEvent(new MouseEvent("mouseup", o)); el.dispatchEvent(new MouseEvent("click", o));
  }
  function fire(el, ...types) { for (const t of types) el.dispatchEvent(new Event(t, { bubbles: true })); }
  async function setText(el, value) {
    el.focus?.();
    nativeSet(el, ""); fire(el, "input");
    nativeSet(el, value);
    el.dispatchEvent(new InputEvent("input", { bubbles: true, data: value, inputType: "insertText" }));
    fire(el, "change"); el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "End" }));
    el.blur?.(); fire(el, "blur", "focusout");
    if (el.value === value || norm(el.value) === norm(value)) return true;
    await sleep(10);
    return el.value === value || norm(el.value) === norm(value);
  }
  async function setEditable(el, value) {
    el.focus(); const doc = el.ownerDocument;
    const sel = doc.getSelection(); const range = doc.createRange(); range.selectNodeContents(el); sel.removeAllRanges(); sel.addRange(range);
    if (!doc.execCommand?.("insertText", false, value)) el.textContent = value;
    fire(el, "input", "change"); el.blur();
    return norm(el.textContent) === norm(value);
  }
  async function setSelect(el, options, want, kind) {
    const real = [...el.options].filter((o) => o.value !== "" || o.text.trim()).filter((o) => !PH_RX.test(o.text.trim()));
    const i = matchOption(real.map((o) => o.text), want, kind); if (i < 0) return false;
    nativeSet(el, real[i].value); fire(el, "input", "change"); el.blur?.();
    return el.value === real[i].value ? real[i].text.trim() : false;
  }
  async function clickChoice(group, options, want, kind) {
    const i = matchOption(options, want, kind); if (i < 0) return false;
    const target = group[i];
    if (isChoiceChecked(target)) return options[i];
    if (target.tagName !== "INPUT") {
      target.scrollIntoView?.({ block: "nearest" });
      realClick(target);
      await sleep(60);
      const hasAria = target.hasAttribute("aria-checked") || target.hasAttribute("aria-pressed");
      return (!hasAria || isChoiceChecked(target)) ? options[i] : false;
    }
    const lab = target.id ? target.ownerDocument.querySelector(`label[for="${CSS.escape(target.id)}"]`) : target.closest("label");
    (lab && visible(lab) ? lab : target).click();
    await sleep(30);
    if (!target.checked) { target.checked = true; fire(target, "input", "change", "click"); }
    return target.checked ? options[i] : false;
  }
  async function setCheckbox(el, on) { if (el.checked !== on) { (el.closest("label") || el).click(); await sleep(20); if (el.checked !== on) { el.checked = on; fire(el, "change"); } } return el.checked === on; }
  const POPUP_SEL = "[role=listbox],lyte-drop-box,.select__menu,.MuiPopover-root,.ant-select-dropdown:not(.ant-select-dropdown-hidden),.select2-results__options,.ng-dropdown-panel,.p-dropdown-panel,.p-autocomplete-panel,[data-radix-popper-content-wrapper],[role=menu]";
  const OPT_SEL = "[role=option],lyte-drop-item,.MuiMenuItem-root,.ant-select-item-option,.select2-results__option,.ng-option,.p-dropdown-item,.p-autocomplete-item,[data-radix-collection-item],[role=menuitem],[role=menuitemradio],[id*=react-select][id*=option]";
  function visiblePopups(doc) { return [...doc.querySelectorAll(POPUP_SEL)].filter(visible); }
  function comboOptions(el, beforeOpen = null) {
    const doc = el.ownerDocument;
    const lbId = el.getAttribute("aria-controls") || el.getAttribute("aria-owns");
    const controlled = lbId ? doc.getElementById(lbId) : null;
    if (controlled && visible(controlled)) {
      const inside = [...controlled.querySelectorAll(OPT_SEL)].filter(visible);
      if (inside.length) return inside;
    }
    // The trigger names its own list and that list exists but is still closed: the click didn't open it yet.
    // Never borrow another dropdown's menu in that case (that's how Education "From Month" got skipped).
    if (controlled && !visible(controlled) && beforeOpen) return [];
    if (el.getAttribute("role") === "listbox") {
      const inside = [...el.querySelectorAll(OPT_SEL)].filter(visible);
      if (inside.length) return inside;
    }
    const popups = visiblePopups(doc);
    // Prefer a popup that opened AFTER clicking this trigger so we never read a previous dropdown's fading menu.
    const fresh = beforeOpen ? popups.filter((p) => !beforeOpen.has(p)) : [];
    // With a before-open snapshot, only a menu that opened after our click counts; stale menus belong to other fields.
    const lb = beforeOpen ? fresh.pop() : popups.pop();
    if (lb) {
      const inside = [...lb.querySelectorAll(OPT_SEL)].filter(visible);
      if (inside.length) return inside;
    }
    if (beforeOpen) {
      const owned = comboContainer(el);
      const local = owned && owned !== el ? [...owned.querySelectorAll(OPT_SEL)].filter(visible) : [];
      return local;
    }
    return [...doc.querySelectorAll(`.select__menu [class*=option], ${OPT_SEL}`)].filter(visible);
  }
  function findPopupSearchInput(el, beforeOpen = null) {
    const doc = el.ownerDocument;
    const popups = visiblePopups(doc);
    const fresh = beforeOpen ? popups.filter((p) => !beforeOpen.has(p)) : [];
    const containers = [...fresh, ...popups, el.closest("lyte-dropdown,.select,.ant-select,ng-select,.select2-container")].filter(Boolean);
    for (const c of containers) {
      const inp = [...c.querySelectorAll("input[type=text],input[type=search],input:not([type])")].find((i) => i !== el && visible(i) && !i.disabled && !i.readOnly);
      if (inp) return inp;
    }
    return null;
  }
  async function pickFrom(el, want, kind, rounds, beforeOpen = null) {
    let seenOpts = 0;
    const maxPolls = Math.max(rounds, 16);
    for (let t = 0; t < maxPolls; t++) {
      await sleep(t === 0 ? 20 : 25);
      const opts = comboOptions(el, beforeOpen);
      if (opts.length) {
        seenOpts++;
        const texts = opts.map((o) => textOf(o));
        const i = matchOption(texts, want, kind);
        if (i >= 0) {
          const hit = opts[i];
          hit.scrollIntoView?.({ block: "nearest" });
          realClick(hit);
          await sleep(40);
          // Fallback to native .click() if synthetic pointer/mouse events didn't close/commit the dropdown.
          if (hit.isConnected && visible(hit)) { hit.click(); await sleep(40); }
          // Wait briefly for the popup to close so the next dropdown never reads a fading menu.
          for (let w = 0; w < 5 && hit.isConnected && visible(hit); w++) await sleep(20);
          return texts[i];
        }
        if (seenOpts >= 3) {
          el._dotPeekedOptions = [...new Set(texts.map(clean).filter((x) => x && !COMBO_PH.test(x) && !PH_RX.test(x)))].slice(0, 60);
          return null;      // options are showing, none fits — cached for zero-reopen fallback
        }
      }
    }
    return null;
  }
  const aliases = [
    ["c++", "cpp", "c plus plus", "c plusplus", "c++ (dsa)", "c++ problem solving", "c++ for dsa"],
    ["c", "c programming", "c programming language", "ansi c", "c language", "c (fundamentals)"],
    ["react", "reactjs", "react.js", "react js"],
    ["node", "nodejs", "node.js", "node js"],
    ["express", "expressjs", "express.js", "express js"],
    ["typescript", "type script"], ["javascript", "java script"],
    ["postgresql", "postgres", "postgre sql"],
    ["html", "html5", "html 5"], ["css", "css3", "css 3"],
    ["tailwind", "tailwindcss", "tailwind css"], ["git hub", "github"],
    ["full stack developer", "full stack development", "full-stack development"],
    ["web & application development", "web and application development"],
    ["rest api", "rest apis", "restful api", "restful apis"],
    ["aws ec2", "amazon ec2", "ec2"], ["ci cd", "ci/cd"],
  ];
  const tagToken = (s) => norm(String(s ?? "").replace(/\s*[×✕✖]\s*$/, "")).replace(/[.]/g, "").replace(/ & /g, " and ");
  function tagMatcher(config) {
    const byAlias = new Map();
    // All entries are plain literal names. No remotely supplied scripts, regexes or selectors.
    for (const group of aliases) {
      const key = tagToken(group[0]);
      group.forEach((a) => byAlias.set(tagToken(a), key));
    }
    for (const line of Array.isArray(config) ? config.slice(0, 100) : []) {
      if (typeof line !== "string" || line.length > 240) continue;
      const tokens = line.split("|").map(tagToken).filter(Boolean);
      if (tokens.length < 2) continue;
      const key = byAlias.get(tokens[0]) || tokens[0];
      for (const token of tokens) if (!byAlias.has(token)) byAlias.set(token, key);
    }
    return (s) => { const key = tagToken(s); return byAlias.get(key) || key; };
  }
  function comboContainer(el) {
    return el.closest("lyte-dropdown,lyte-multiselect,lyte-tag,[data-multiselect],[aria-multiselectable=true],.select__control") || el.closest("[role=combobox]") || el;
  }
  function comboScope(el) {
    const widget = comboContainer(el);
    const ids = [el, widget, ...widget.querySelectorAll("[aria-controls],[aria-owns]")].flatMap((e) =>
      (e.getAttribute("aria-controls") || e.getAttribute("aria-owns") || "").split(/\s+/)).filter(Boolean);
    const roots = [widget, ...ids.map((id) => el.ownerDocument.getElementById(id)).filter(Boolean)];
    const open = [...el.ownerDocument.querySelectorAll("lyte-drop-box,lyte-dropdown-box,[role=listbox]")].filter(visible);
    // Zoho may render its dropdown in a portal. Only consider an unassociated list when exactly one is open.
    if (open.length === 1) roots.push(open[0]);
    return { widget, roots };
  }
  function tagOptions(el) {
    const { roots } = comboScope(el);
    return [...new Set(roots.flatMap((r) => [...r.querySelectorAll("lyte-drop-item,[role=option],.select__option")]))].filter(visible);
  }
  function selectedTags(el, keyOf) {
    const { widget } = comboScope(el);
    const chips = widget.querySelectorAll("lyte-drop-button ul.lyteMultipleSelect > li:not(.lyteMultiselectInput),lyte-drop-button .lyteDropdownLabel,lyte-tag-item,.lyteDropdownSelected,.lyteMultiSelectLabel,.lyteTagLabel,[data-selected-tag],.select__multi-value__label");
    const values = [...chips].map((c) => clean(c.getAttribute("data-selected-tag") || textOf(c)).replace(/\s*[×✕✖]$/, "").trim()).filter(Boolean);
    // Lyte can mark a highlighted menu option aria-selected without committing a chip.
    for (const option of widget.matches("lyte-dropdown,lyte-multiselect,lyte-tag") ? [] : tagOptions(el)) {
      if (option.getAttribute("aria-selected") === "true" || option.classList.contains("lyteDropdownSelection")) values.push(textOf(option));
    }
    return [...new Map(values.map((text) => [keyOf(text), text])).values()];
  }
  async function addListValues(f, desired, kind, configuredAliases) {
    const keyOf = tagMatcher(kind === "skills" ? configuredAliases : []);
    const cleanList = [...new Map(desired.map((text) => [keyOf(text), text])).values()].filter(Boolean);
    const opts = f.kind === "select" || f.kind === "multiselect" ? [...f.el.options].map((o) => ({ el: o, text: o.text, selected: o.selected }))
      : f.kind === "radio" || f.kind === "checkgroup" ? f.group.map((el, i) => ({ el, text: f.options[i], selected: el.checked })) : null;
    if (opts) {
      const multi = f.kind === "multiselect" || f.kind === "checkgroup";
      if (!multi && opts.some((o) => o.selected && !PH_RX.test(o.text) && o.el.value !== "")) return opts.find((o) => o.selected).text;
      const selectedKeys = new Set(opts.filter((o) => o.selected && !PH_RX.test(o.text) && o.el.value !== "").map((o) => keyOf(o.text)));
      const maxAttr = f.el.getAttribute("data-max-selections");
      const max = maxAttr && /^\d+$/.test(maxAttr) ? Number(maxAttr) : Infinity;
      for (const want of cleanList) {
        const key = keyOf(want);
        if (selectedKeys.size >= max) break;
        if (selectedKeys.has(key)) continue;
        const hit = opts.find((o) => keyOf(o.text) === key && !o.el.disabled);
        if (!hit) continue;
        if (f.kind === "radio" || f.kind === "checkgroup") {
          if (!await setCheckbox(hit.el, true)) break;
        } else {
          hit.el.selected = true; fire(f.el, "input", "change");
          if (!hit.el.selected) break;
        }
        selectedKeys.add(key);
        if (!multi) break;
      }
      return opts.filter((o) => (o.el.selected ?? o.el.checked) && !PH_RX.test(o.text)).map((o) => o.text).join(", ") || false;
    }
    const hasLimitNotice = (doc, scope) => {
      const rx = /(?:only|max(?:imum)?|up to|more than|exceed(?:ed)?)\s*\d+\s*skills?|skill(?:s)?\s*limit\s*(?:reached|exceeded)|cannot add more\s*skills?/i;
      const nodes = [...(scope?.querySelectorAll?.("[role=alert],[class*=error],[class*=toast],[class*=alert],[class*=warn],[class*=limit],[class*=msg]") || []),
        ...doc.querySelectorAll("[role=alert],[class*=toast],[class*=notify],[class*=snackbar],[class*=banner],.lyteMessage,.cxAlert,.zrc-alert,.rec-alert")];
      return nodes.some((n) => visible(n) && rx.test(textOf(n)));
    };
    if (f.kind !== "combobox") {
      // Zoho Recruit <rec-skills-component> / <skills-tag> (#addSkills) and similar type-and-click skill tag inputs.
      // Zoho renders suggestions in a document-level portal (ul.skl-suggested-skill li), outside rec-skills-component!
      if (f.el?.closest?.("rec-skills-component,skills-tag") || f.el?.classList?.contains("skillset-input")) {
        const el = f.el;
        const doc = el.ownerDocument;
        const host = el.closest("rec-skills-component,skills-tag,.crc-form-field") || el.parentElement;
        const readChips = () => {
          const zohoChips = [...(host?.querySelectorAll?.("ul.skl-selected-skill li.skl-selected-skill-li span") || [])]
            .map((n) => clean(textOf(n))).filter(Boolean);
          if (zohoChips.length) return zohoChips;
          return [...(host?.querySelectorAll?.("lyte-tag-item,.skill-chip,.tag,[data-selected-tag],.skills-chip,span.skill-name") || [])]
            .filter((n) => !n.contains(el))
            .map((n) => clean(textOf(n)).replace(/\s*[×✕✖]$/, "").trim())
            .filter((t) => t && t.length <= 40);
        };
        const maxAttr = host?.getAttribute?.("data-max-selections") || host?.getAttribute?.("lt-prop-max-count") || el.getAttribute("data-max-selections");
        const maxChips = maxAttr && /^\d+$/.test(maxAttr) ? Math.min(50, Number(maxAttr)) : 50;
        const existingChips = readChips();
        const existingKeys = new Set(existingChips.map(keyOf));
        const added = [...existingChips];
        const SKILL_SUGG_SEL = "ul.skl-suggested-skill li, [role=option], .MuiAutocomplete-option, .ant-select-item-option, .ng-option, .select2-results__option, .sugg-item, .skill-suggestion";
        el.scrollIntoView?.({ block: "nearest" });
        let consecutiveFails = 0;
        for (const skill of cleanList.slice(0, 12)) {
          if (readChips().length >= maxChips || hasLimitNotice(doc, host)) break;
          const wantKey = keyOf(skill);
          if (existingKeys.has(wantKey)) continue;
          const beforeCount = readChips().length;
          const qPrefix = norm(skill).slice(0, Math.min(4, norm(skill).length));
          el.focus?.();
          nativeSet(el, "");
          fire(el, "input");
          nativeSet(el, skill);
          el.dispatchEvent(new InputEvent("input", { bubbles: true, data: skill, inputType: "insertText" }));
          el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: skill.at(-1) || "a" }));
          // Wait for async portal suggestions for THIS skill (ignore stale items left over from the previous skill!).
          let hit = null;
          let freshSeen = 0;
          for (let p = 0; p < 28; p++) {
            await sleep(35);
            const items = [...doc.querySelectorAll(SKILL_SUGG_SEL)].filter((n) => visible(n) && !n.closest("ul.skl-selected-skill"));
            if (!items.length) continue;
            const exact = items.find((o) => keyOf(textOf(o)) === wantKey);
            if (exact) { hit = exact; break; }
            if (qPrefix && items.some((o) => norm(textOf(o)).includes(qPrefix))) {
              freshSeen++;
              if (freshSeen >= 4) break;   // fresh results for this query loaded, none is an exact/alias match
            }
          }
          if (hit) {
            hit.scrollIntoView?.({ block: "nearest" });
            realClick(hit);
            await sleep(35);
            if (readChips().length <= beforeCount && hit.isConnected && visible(hit)) { hit.click(); await sleep(35); }
          } else {
            el.focus?.();
            el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", keyCode: 13, which: 13 }));
            el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "Enter", keyCode: 13, which: 13 }));
          }
          let confirmed = false;
          for (let p = 0; p < 8; p++) {
            await sleep(25);
            const nowChips = readChips();
            if (nowChips.length > beforeCount || nowChips.some((c) => keyOf(c) === wantKey)) { confirmed = true; break; }
            if (!el.value && !hit && !hasLimitNotice(doc, host)) { confirmed = true; break; }
          }
          if (confirmed) {
            added.push(skill);
            existingKeys.add(wantKey);
            consecutiveFails = 0;
          } else {
            if (el.value) { nativeSet(el, ""); fire(el, "input"); }
            consecutiveFails++;
            if (hasLimitNotice(doc, host) || consecutiveFails >= 2) break;
          }
        }
        if (el.value) { nativeSet(el, ""); fire(el, "input"); }
        el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
        el.blur?.();
        const finalChips = readChips();
        const out = finalChips.length ? finalChips : [...new Set(added)];
        return out.length ? out.join(", ") : false;
      }
      return false;
    }
    const el = f.el;
    const { widget } = comboScope(el);
    const openButton = widget.querySelector("lyte-drop-button") || widget.querySelector("[role=combobox][aria-controls],[aria-haspopup=listbox]") || el;
    const input = el.tagName === "INPUT" ? el : [...widget.querySelectorAll("input:not([type=hidden])")].find(visible);
    const old = selectedTags(el, keyOf);
    const choices = new Map(old.map((text) => [keyOf(text), text]));
    const declaredMulti = widget.matches("lyte-multiselect,lyte-tag,[aria-multiselectable=true],[data-multiselect],[lt-prop-type=multiple],[lt-prop-type=multisearch]") ||
      /multiple|multiselect/.test(String(widget.className).toLowerCase()) ||
      widget.querySelector("[aria-multiselectable=true]") || old.length > 0;
    if (!declaredMulti && old.length) return old.join(", ");
    const maxAttr = widget.getAttribute("data-max-selections") || widget.getAttribute("lt-prop-max-count");
    const max = maxAttr && /^\d+$/.test(maxAttr) ? Math.min(50, Number(maxAttr)) : (kind === "skills" ? 50 : Infinity);
    const wanted = new Map(cleanList.map((text) => [keyOf(text), text]));
    const search = (value) => { nativeSet(input, value); fire(input, "input"); input.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: value.at(-1) || "Backspace" })); };
    const open = async () => { if (!tagOptions(el).length) { realClick(openButton); await sleep(110); } };
    await open();
    // Zoho's multisearch widget renders its catalogue in the open menu. Scan it once for all exact equivalents.
    const initialOptions = tagOptions(el);
    const fullMenu = widget.matches("lyte-dropdown[lt-prop-type=multisearch]") && initialOptions.length >= 20;
    const offered = new Set(initialOptions.map((option) => keyOf(textOf(option))));
    for (const [key, want] of wanted) {
      if (choices.size >= max || !visible(el) || hasLimitNotice(el.ownerDocument, widget)) break;
      if (choices.has(key) || (fullMenu && !offered.has(key))) continue;
      await open();
      let hit = tagOptions(el).find((o) => keyOf(textOf(o)) === key && o.getAttribute("aria-disabled") !== "true");
      let typed = "";
      if (!hit && !fullMenu && input && visible(input) && !input.disabled && !input.readOnly) {
        if (input.value) break; // never overwrite a person's search
        typed = want;
        search(typed); await sleep(200);
        hit = tagOptions(el).find((o) => keyOf(textOf(o)) === key && o.getAttribute("aria-disabled") !== "true");
      }
      if (!hit) {
        if (typed && input.value === typed) { search(""); await sleep(65); }
        continue;
      }
      realClick(hit); await sleep(110);
      const selected = selectedTags(el, keyOf);
      if (typed && input.value === typed) search("");
      if (!declaredMulti) {
        const val = selected.find((value) => keyOf(value) === key) ||
          (keyOf(input?.value || "") === key && (!typed || input?.value !== typed) ? input.value : "");
        return val || false;
      }
      // A rejected addition may be the site's cap. Do not report or retry selections that don't become chips.
      if (!selected.some((x) => keyOf(x) === key)) break;
      selected.forEach((text) => choices.set(keyOf(text), text));
    }
    (input || el).dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    return [...choices.values()].join(", ") || false;
  }
  /** Custom dropdowns: Greenhouse react-select, Workday button listboxes, Zoho Lyte, Select2, ng-select, MUI/Ant/Radix, LinkedIn/Lever typeaheads, Ashby comboboxes.
      Open it and pick from the newly opened list first; if nothing fits and a search input exists (either the control itself or inside the popup), type to filter and click the match. */
  async function setCombo(el, want, kind) {
    const doc = el.ownerDocument;
    const isInput = el.tagName === "INPUT" || el.tagName === "TEXTAREA";
    const before = isInput ? el.value : "";
    delete el._dotPeekedOptions;
    const lyteButton = el.closest("lyte-dropdown")?.querySelector("lyte-drop-button");
    const zohoAutoInput = el.tagName !== "INPUT" ? el.closest("crux-text-component,.crc-form-autocomplete")?.querySelector("input[type=text]:not([disabled]):not([readonly])") : null;
    if (zohoAutoInput && visible(zohoAutoInput)) {
      // Zoho's City/State .crc-form-autocomplete popup lists 5-part rural postal records that overwrite Street, City, State, and Zip.
      // Type the clean value directly, dismiss the postal popup with Escape, and verify the input keeps it.
      const cleanVal = String(want).split(",")[0].trim();
      const ok = await setText(zohoAutoInput, cleanVal);
      zohoAutoInput.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
      await sleep(25);
      if (norm(zohoAutoInput.value) !== norm(cleanVal)) { nativeSet(zohoAutoInput, cleanVal); fire(zohoAutoInput, "input", "change"); }
      if (ok || (zohoAutoInput.value && norm(zohoAutoInput.value) === norm(cleanVal))) return cleanVal;
    }
    const beforeOpen = new Set(visiblePopups(doc));
    const trigger = lyteButton || el;
    trigger.scrollIntoView?.({ block: "nearest" });
    realClick(trigger);
    let got = await pickFrom(el, want, kind, 16, beforeOpen);
    for (let retry = 0; retry < 2 && got == null && !comboOptions(el, beforeOpen).length && !el._dotPeekedOptions?.length; retry++) {
      // The first click is often swallowed while an earlier menu closes (Zoho Lyte, MUI): wait, then click again.
      await sleep(60 + retry * 80);
      if (comboOptions(el, beforeOpen).length) { got = await pickFrom(el, want, kind, 16, beforeOpen); break; }
      realClick(trigger);
      got = await pickFrom(el, want, kind, 16, beforeOpen);
    }
    if (got != null && !isInput && !visibleValue({ el, kind: "combobox" })) {
      // The click fired while the popup was still animating and did not commit on the trigger — retry once cleanly.
      await sleep(50);
      realClick(trigger);
      const retried = await pickFrom(el, want, kind, 16, beforeOpen);
      if (retried != null) got = retried;
    }
    if (got == null) {
      const typed = /^(yes|no)$/i.test(String(want)) || kind === "race" || kind === "veteran" || kind === "disability" ? "" : String(want).split(",")[0].trim();
      const searchEl = isInput ? el : findPopupSearchInput(el, beforeOpen);
      if (typed && searchEl) {
        searchEl.focus?.();
        nativeSet(searchEl, "");
        fire(searchEl, "input");
        nativeSet(searchEl, typed);
        searchEl.dispatchEvent(new InputEvent("input", { bubbles: true, data: typed, inputType: "insertText" }));
        searchEl.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: typed.at(-1) || "a" }));
        searchEl.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }));
        got = await pickFrom(el, want, kind, 28, beforeOpen);
        if (got == null && searchEl !== el && searchEl.value) {
          nativeSet(searchEl, "");
          fire(searchEl, "input");
        }
      }
    }
    if (got != null) return got;
    el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    if (lyteButton) {
      await sleep(25);
      if (comboOptions(el, beforeOpen).length) { realClick(lyteButton); await sleep(25); }
      doc.body?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      doc.body?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      for (let w = 0; w < 4 && comboOptions(el, beforeOpen).length; w++) await sleep(20);
    }
    if (isInput && el.value !== before) { nativeSet(el, before || ""); el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" })); }   // don't leave our search text behind
    el.blur?.();
    return false;
  }
  /** Type like a person, one key at a time: some typeaheads (Lever location) only search on per-key keyup events. */
  async function typeKeys(el, text) {
    el.focus?.(); nativeSet(el, ""); fire(el, "input");
    let v = "";
    for (const ch of String(text)) {
      const code = ch.toUpperCase().charCodeAt(0); const o = { bubbles: true, cancelable: true, key: ch, keyCode: code, which: code };
      el.dispatchEvent(new KeyboardEvent("keydown", o)); el.dispatchEvent(new KeyboardEvent("keypress", o));
      v += ch; nativeSet(el, v); el.dispatchEvent(new InputEvent("input", { bubbles: true, data: ch, inputType: "insertText" }));
      el.dispatchEvent(new KeyboardEvent("keyup", o)); await sleep(25);
    }
  }
  const SUGGEST = "[role=option], .dropdown-location, [class*=dropdown] [class*=result] > *, [class*=suggest] li, [class*=suggestion], [class*=autocomplete] li, .pac-item";
  /** Free-text field with a suggestion list (Lever location, Google Places): type, then pick the matching suggestion near the field. */
  async function typeahead(el, want, kind) {
    await typeKeys(el, String(want).split(",")[0].trim());
    let scope = el.parentElement; for (let i = 0; i < 4 && scope?.parentElement; i++) scope = scope.parentElement;
    for (let t = 0; t < 25; t++) {
      await sleep(150);
      const near = [...(scope || el.ownerDocument).querySelectorAll(SUGGEST)].filter(visible);
      const opts = near.length ? near : comboOptions(el);
      if (opts.length) {
        const texts = opts.map(textOf); const i = matchOption(texts, want, kind);
        if (i >= 0) { realClick(opts[i]); await sleep(150); fire(el, "change"); return el.value || texts[i]; }
        if (t > 12) break;
      }
    }
    return false;
  }
  /** Read a custom dropdown's choices without choosing (so the AI can pick one): reuse cached options if already peeked, else open, read, close. */
  async function peekOptions(el) {
    if (el._dotPeekedOptions?.length) return el._dotPeekedOptions.slice(0, 60);
    const doc = el.ownerDocument;
    const beforeOpen = new Set(visiblePopups(doc));
    const lyteButton = el.closest?.("lyte-dropdown")?.querySelector("lyte-drop-button");
    const trigger = lyteButton || el;
    trigger.scrollIntoView?.({ block: "nearest" });
    realClick(trigger);
    let texts = [];
    for (let t = 0; t < 16 && !texts.length; t++) {
      await sleep(t === 0 ? 20 : 25);
      if (t === 6 && lyteButton && !comboOptions(el, beforeOpen).length) realClick(lyteButton);
      const opts = comboOptions(el, beforeOpen);
      if (opts.length) texts = opts.map(textOf).map(clean).filter((x) => x && !COMBO_PH.test(x) && !PH_RX.test(x));
    }
    el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    await sleep(25);
    if (lyteButton) {
      if (comboOptions(el, beforeOpen).length) { realClick(lyteButton); await sleep(25); }
      doc.body?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      doc.body?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    } else {
      const lbId = el.getAttribute("aria-controls"); const still = lbId && doc.getElementById(lbId);
      if (still && visible(still) && (el.tagName === "BUTTON" || el.getAttribute("role") === "listbox")) realClick(el);
    }
    el.blur?.();
    const unique = [...new Set(texts)].slice(0, 60);
    if (unique.length) el._dotPeekedOptions = unique;
    return unique;
  }
  async function setFile(el, file) {
    const dt = new DataTransfer(); dt.items.add(file);
    el.files = dt.files; fire(el, "input", "change");
    await sleep(50);
    return el.files?.length === 1 && el.files[0].name === file.name;
  }

  // ---------------- planning a fill ----------------
  const PLACEHOLDER = /^(select|choose|please select|no selection|make a selection|— make|-+|—+|none selected|\s*)$/i;
  function selectedText(el) { const o = el.options[el.selectedIndex]; if (!o || o.value === "" || PLACEHOLDER.test(o.text.trim()) || /^(select|choose|please select|— make)/i.test(o.text.trim())) return ""; return o.text.trim(); }
  const EDUC_FIELDS = new Set(["college", "degree", "major", "grad_year", "cgpa", "exp_date"]);
  const WORK_FIELDS = new Set(["current_company", "current_title", "industries", "exp_date", "city", "state"]);
  const ADDR_FIELDS = new Set(["address", "city", "state", "country", "pincode"]);
  const LIST_FIELDS = new Set(["skills", "specializations", "industries"]);
  function inferredLevel(text) {
    const t = norm(text);
    if (/\b(class|grade|standard) (xii|12|12th)\b|higher secondary|senior secondary|intermediate|\bhsc\b|\b12th\b/.test(t)) return "higher-secondary";
    if (/\b(class|grade|standard) (x|10|10th)\b|\b10th\b|matriculation|\bssc\b|\bsecondary school\b/.test(t)) return "secondary";
    if (/b[. ]?tech|bachelor|undergraduate|\bdegree program\b|university|college/.test(t)) return "university";
    return "";
  }
  const COMBO_PH = /^(select|choose|please select|no selection|make a selection|— make|-+|—+|none selected|-?\s*none\s*-?|month|year|day|\s*)$/i;
  function visibleValue(f) {
    if (f.kind === "select") return selectedText(f.el);
    if (f.kind === "checkbox") return isChoiceChecked(f.el);
    if (f.kind === "radio" || f.kind === "checkgroup") return f.group.some(isChoiceChecked);
    if (f.kind === "contenteditable") return textOf(f.el);
    if (f.kind === "combobox") {
      if (f.el.value) return f.el.value;
      const inner = f.el.tagName !== "INPUT" ? f.el.querySelector("input:not([type=hidden]),textarea") : null;
      if (inner?.value) return inner.value;
      if (f.el.tagName !== "INPUT" && !f.el.closest("lyte-multiselect,lyte-tag,[aria-multiselectable=true]")) {
        const t = clean(textOf(f.el));
        if (t && !COMBO_PH.test(t) && !/^(select|choose|please select|— make)/i.test(t) && t.length <= 80) return t;
      }
      return "";
    }
    return f.el.value;
  }
  function inferRowSection(f, kind) {
    const label = norm(f.kind === "checkbox" && f.el ? labelFor(f.el, f.el.ownerDocument, true) : f.label);
    if (["college", "degree", "major", "grad_year", "cgpa"].includes(kind) || /currently pursuing|institute|university|degree|major|department/.test(label)) return "education";
    if (["current_company", "current_title"].includes(kind) || /i currently work here|current position|occupation|^summary$|(?:role|job) (description|responsibilities)|company|employer/.test(label)) return "employment";
    return "";
  }
  function rowIdentity(f, kind) {
    // Works across ALL Zoho Recruit tenants (not just one numeric prefix) and any indexed subform fields like <digits>_0, <digits>_1.
    const ac = String(f.el?.getAttribute?.("aria-controls") || "");
    const durMatch = ac.match(/^cxdby-(\d+)_(\d+)_(from|to)_(month|year)$/i);
    if (durMatch) {
      const secEl = f.el?.closest(".Educational_Details,.Experience_Details,.crc-form-sec");
      const secText = norm(`${secEl?.className || ""} ${textOf(secEl?.querySelector("h2,h3,.cw-section-title"))}`);
      const section = /education/.test(secText) ? "education" : /experience|employment/.test(secText) ? "employment" : "";
      if (section) return { section, key: `zoho:${section}:${durMatch[2]}` };
    }
    const match = String(f.name || "").match(/^(\d{10,})_(\d+)$/);
    if (match) {
      const byPrefix = /^(?:4607900000002041(?:49|51|53|57))$/.test(match[1]) ? "education"
        : /^(?:4607900000002042(?:23|25|27|31))$/.test(match[1]) ? "employment" : "";
      const secEl = f.el?.closest(".Educational_Details,.Experience_Details,.crc-form-sec");
      const secText = norm(`${secEl?.className || ""} ${textOf(secEl?.querySelector("h2,h3,.cw-section-title"))}`);
      const bySection = /education/.test(secText) ? "education" : /experience|employment/.test(secText) ? "employment" : "";
      const section = byPrefix || bySection || inferRowSection(f, kind);
      if (section) return { section, key: `zoho:${section}:${match[2]}` };
    }
    const el = f.el?.closest("[data-education-row],[data-employment-row],[data-work-history-row],[data-repeatable-section],[data-automation-id*='workExperience'],[data-automation-id*='education'],[class*='education-row'],[class*='experience-row'],[class*='employment-row'],[class*='subform-row'],fieldset");
    if (!el) return null;
    const auto = el.getAttribute("data-automation-id") || "";
    const heading = textOf(el.querySelector(":scope > legend, :scope > h2, :scope > h3, :scope > h4"));
    const desc = norm(`${el.getAttribute("aria-label") || ""} ${el.getAttribute("data-repeatable-section") || ""} ${auto} ${el.className || ""} ${heading}`);
    const section = el.matches("[data-education-row],[data-automation-id*='education'],[class*='education-row']") || /\beducation\b|school|university|academic/.test(desc) ? "education"
      : el.matches("[data-employment-row],[data-work-history-row],[data-automation-id*='workExperience'],[class*='experience-row'],[class*='employment-row']") || /work history|work experience|employment|previous employer|\bexperience\b/.test(desc) ? "employment" : "";
    return section ? { section, key: el, desc } : null;
  }
  function historyKey(f, kind, section) {
    const label = norm(f.kind === "checkbox" && f.el ? labelFor(f.el, f.el.ownerDocument, true) : f.label);
    if (section === "education") {
      if (/currently pursuing/.test(label)) return "current";
      if (/start (?:month|year)|from (?:month|year)|^from$|^start date$/.test(label)) return "start_month";
      if (/end (?:month|year)|to (?:month|year)|end date|^to$/.test(label)) return "end_year";
      return EDUC_FIELDS.has(kind) ? ({ college: "institution", degree: "qualification", major: "field", grad_year: "end_year", cgpa: "grade" })[kind] : undefined;
    }
    if (/^summary$|(?:role|job) (description|responsibilities)/.test(label)) return "summary";
    if (/i currently work here|current position/.test(label)) return "current";
    if (/start (?:month|year)|from (?:month|year)|^from$|^start date$/.test(label)) return "start_month";
    if (/end (?:month|year)|to (?:month|year)|^to$|^end date$/.test(label)) return "end_month";
    return WORK_FIELDS.has(kind) ? ({ current_company: "company", current_title: "title", industries: "industry", city: "location" })[kind] : undefined;
  }
  const orgNorm = (value) => norm(value).replace(/\./g, "").replace(/\b(private|pvt|limited|ltd|inc|llc)\b/g, "").replace(/\s+/g, " ").trim();
  const orgMatches = (a, b) => {
    const aa = orgNorm(a), bb = orgNorm(b);
    return Boolean(aa && bb && (aa === bb || (aa.length >= 5 && bb.startsWith(aa + " ")) || (bb.length >= 5 && aa.startsWith(bb + " "))));
  };
  function historyAssignments(fields, kinds, profile) {
    const rows = new Map();
    const result = new Map();
    for (const f of fields) {
      const id = rowIdentity(f, kinds.get(f));
      if (!id) continue;
      if (!rows.has(id.key)) rows.set(id.key, { ...id, fields: [] });
      rows.get(id.key).fields.push(f);
    }
    for (const section of ["education", "employment"]) {
      const education = section === "education";
      const org = education ? "institution" : "company";
      const title = education ? "qualification" : "title";
      const rowsOfType = [...rows.values()].filter((r) => r.section === section && r.fields.some((f) => historyKey(f, kinds.get(f), section) === org));
      const source = education ? profile.education_history : profile.employment_history;
      const fallback = education ? { institution: profile.college, qualification: profile.degree, end_year: profile.graduation_year, grade: profile.cgpa }
        : { company: profile.current_company, title: profile.current_title, current: true };
      const seen = new Set();
      const records = (source?.length ? source : [fallback]).filter((r) => {
        const key = `${orgNorm(r[org])}|${norm(r[title])}|${r.start_month || ""}|${r.end_year || r.end_month || ""}`;
        if (education && /\bnptel\b/i.test(`${r.institution || ""} ${r.qualification || ""}`)) return false;
        if (!r[org] || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      const used = new Set();
      const deferred = [];
      for (const row of rowsOfType) {
        row.prefill = {};
        for (const f of row.fields) {
          const key = historyKey(f, kinds.get(f), section), val = visibleValue(f);
          if (key && val) row.prefill[key] = val;
        }
        const anchor = row.prefill[org], role = row.prefill[title];
        row.level = education ? inferredLevel(`${row.desc || ""} ${role || ""}`) : "";
        if (!anchor && !role && !row.prefill.current && !row.prefill.end_year) continue;
        if (education && /\bnptel\b/i.test(`${anchor || ""} ${role || ""}`)) {
          row.blocked = true; row.certification = true; continue;
        }
        const candidates = records.filter((r) =>
          (!anchor || orgMatches(anchor, r[org])) &&
          (!row.prefill.current || (!education && r.current)) &&
          (!education || !/^\d{4}$/.test(String(row.prefill.end_year || "")) || String(row.prefill.end_year) === r.end_year) &&
          (!role || norm(role) === norm(r[title]) || (education && row.level && inferredLevel(r[title]) === row.level)));
        deferred.push({ row, candidates, anchor });
      }
      // Reserve the rows with explicit degree, year or employer evidence before ambiguous matches.
      for (const { row, candidates } of deferred.filter(({ candidates }) => candidates.length === 1)) {
        if (!used.has(candidates[0])) { row.record = candidates[0]; used.add(row.record); }
        else row.blocked = true;
      }
      for (const { row, candidates, anchor } of deferred.filter(({ candidates }) => candidates.length !== 1)) {
        const remaining = candidates.filter((record) => !used.has(record));
        if (remaining.length === 1) { row.record = remaining[0]; used.add(row.record); }
        else {
          row.blocked = true;
          const reserved = candidates.length ? candidates : anchor ? records.filter((r) => orgMatches(anchor, r[org])) : [];
          reserved.forEach((r) => used.add(r));
        }
      }
      for (const row of rowsOfType) {
        if (!row.record && !row.blocked) {
          const remaining = records.filter((r) => !used.has(r) && (!row.level || inferredLevel(r[title]) === row.level));
          // Repeated rows in one list are filled most-recent-first. Labelled levels still constrain the choice.
          row.record = remaining[0];
          if (row.record) used.add(row.record);
        }
        for (const f of row.fields) {
          const kind = kinds.get(f), key = historyKey(f, kind, section);
          let value = key && row.record?.[key];
          const dateLabel = norm(f.label);
          if (education && f.kind === "date" && key === "start_month") value = row.record?.start_date;
          if (education && f.kind === "date" && key === "end_year") value = row.record?.end_date;
          const datePart = /\bmonth\b/.test(dateLabel) ? "month" : /\byear\b/.test(dateLabel) ? "year" : "";
          if (education && key === "end_year" && datePart === "month" && /^\d{4}-\d{2}/.test(row.record?.end_date || "")) {
            value = row.record.end_date.slice(0, 7);
          }
          if (typeof value === "string" && (/^(start|end)_month$/.test(key) || (education && key === "end_year")) && /^\d{4}-\d{2}$/.test(value)) {
            if (datePart === "year") value = value.slice(0, 4);
            if (datePart === "month") {
              const month = Number(value.slice(5, 7));
              const monthName = new Date(Date.UTC(2000, month - 1, 1)).toLocaleString("en", { month: "long", timeZone: "UTC" });
              value = f.options?.some((o) => /^\d{1,2}$/.test(o)) ? String(month) : monthName;
            }
          }
          // Generic "To" combo boxes still require review because they may take a month, year or full date.
          const usable = value !== undefined && value !== "" && (typeof value !== "boolean" || value) &&
            (!/month|year/.test(key) || !CHOICE(f.kind) || Boolean(datePart) || kind === "grad_year") &&
            !(f.kind === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(String(value)));
          result.set(f, { usable, value, date: /month|year/.test(key), note: row.certification ? "Check: NPTEL is a certification. If the site imported it here, remove that row or add an education row." : row.blocked ? "Check this history row. The prefilled details are ambiguous or duplicated." : row.record ? "No verified value for this field" : "No unused profile entry for this row" });
        }
      }
    }
    return result;
  }
  function addressScope(f) {
    const scope = f.el?.closest("[data-address-type],fieldset,[role=group],section,[class*='address-section']");
    const role = f.el?.closest("lyte-dropdown");
    const heading = scope ? textOf(scope.querySelector(":scope > legend, :scope > h2, :scope > h3, :scope > h4, :scope > [class*='section-title']")) : "";
    const desc = norm([f.label, f.name, role?.getAttribute("data-address-type"), scope?.getAttribute("data-address-type"), scope?.getAttribute("aria-label"), heading].join(" "));
    if (/permanent|home address|homeaddress/.test(desc)) return "permanent_address";
    if (/current|present|mailing|residential|correspondence/.test(desc)) return "current_address";
    return "";
  }
  function addressValue(f, kind, profile) {
    const scope = addressScope(f);
    const addrAttrs = `${f.name || ""} ${f.autocomplete || ""} ${f.el?.getAttribute("aria-controls") || ""}`;
    const addressGroup = f.el?.closest("[data-address-type],fieldset,[role=group]");
    const groupName = norm(`${addressGroup?.getAttribute("aria-label") || ""} ${textOf(addressGroup?.querySelector(":scope > legend"))}`);
    const genericAddress = /\baddress\b/.test(groupName) || kind === "address" || kind === "pincode" || /06350[246]\b|169001\b|address-level|street-address|postal-code/.test(addrAttrs)
      || Boolean(f.el?.closest("[data-address-type],fieldset,[role=group]")?.querySelector('input[autocomplete^="address-"],input[autocomplete="postal-code"]'));
    const selected = scope || (genericAddress && profile.unlabeled_address === "permanent" ? "permanent_address" : "current_address");
    const place = profile[selected] || {};
    const label = norm(`${f.label} ${f.autocomplete || ""}`);
    if (kind === "address") {
      if (/line ?2|address2|address line2/.test(label)) return place.line2;
      if (/street address/.test(label) && f.kind === "textarea") return [place.line1, place.line2].filter(Boolean).join("\n");
      return place.line1;
    }
    if (kind === "pincode") return place.postal_code;
    if (scope || place[kind]) {
      if (place[kind]) return place[kind];
      // Never cross-fill permanent with current city or current with permanent address.
      if (selected === "permanent_address") return undefined;
    }
    return valueFor(kind, profile, f);
  }
  function listValues(kind, f, profile) {
    if (kind === "industries" && /^current\b/i.test(f.label)) {
      const role = profile.employment_history?.find((r) => r.current);
      return role?.industry ? [role.industry] : [];
    }
    return profile[kind] || [];
  }
  /** Decide what each field gets. Returns [{field, kind, value, source, status}] without touching the page. */
  function plan(fields, profile, ctx = {}) {
    const hasPhoneCode = fields.some((f) => classify(f) === "phone_code");
    const items = [];
    const kinds = new Map(fields.map((f) => [f, classify(f)]));
    const history = historyAssignments(fields, kinds, profile);
    const genericSlots = new Set();
    for (const f of fields) {
      const kind = kinds.get(f);
      const it = { field: f, kind, value: undefined, source: null, status: "skip" };
      const current = f.kind === "file" ? f.el.files?.length > 0 : visibleValue(f);
      it.current = current;
      if (kind === "verify_cc" || /captcha|verification code|one time password|math problem|shown in the image/.test(norm(`${f.label} ${f.name}`))) {
        it.status = "check"; it.note = "Verification is left for you"; items.push(it); continue;
      }
      if (kind === "alt_contact" || kind === "auth_skip") {
        it.status = current ? "ok-existing" : "skip"; items.push(it); continue;
      }
      if (history.has(f)) {
        const decision = history.get(f);
        if (current) { it.status = decision.note.startsWith("Check: NPTEL") ? "check" : "ok-existing"; it.note = decision.note.startsWith("Check") ? decision.note : "Kept the existing history value"; }
        else if (decision.usable) { it.status = "fill"; it.source = "profile"; it.value = decision.value; if (decision.date) it.kind = "exp_date"; }
        else { it.status = "check"; it.note = decision.note; }
        items.push(it); continue;
      }
      if (LIST_FIELDS.has(kind) && f.kind !== "textarea" && (CHOICE(f.kind) || f.kind === "multiselect" || f.el?.closest?.("rec-skills-component,skills-tag") || f.el?.classList?.contains("skillset-input"))) {
        const want = listValues(kind, f, profile);
        if (want.length) { it.status = "fill"; it.source = "profile"; it.value = want; it.aliases = profile.skill_aliases; }
        else { it.status = "check"; it.note = "No verified entries in Settings"; }
        items.push(it); continue;
      }
      if (kind === "college" && /school|institute|institution/.test(norm(f.label)) && !/college|university/.test(norm(f.label))) {
        const level = inferredLevel(f.label);
        const school = level && profile.education_history?.find((r) => inferredLevel(r.qualification) === level);
        if (school && !current) { it.status = "fill"; it.source = "profile"; it.value = school.institution; }
        else { it.status = current ? "ok-existing" : "check"; it.note = current ? "Kept the existing school" : "Which education entry belongs here?"; }
        items.push(it); continue;
      }
      if (["college", "degree", "current_company", "current_title"].includes(kind) && !/\b(current|most recent|present|highest)\b/.test(norm(f.label))) {
        if (genericSlots.has(kind)) { it.status = current ? "ok-existing" : "check"; it.note = "Repeated field without a clear history row"; items.push(it); continue; }
        genericSlots.add(kind);
      }
      if (/^(from|to|start date|end date)$/.test(norm(f.label)) && CHOICE(f.kind) && f.el?.ownerDocument?.location && platform(f.el.ownerDocument.location) === "zoho") {
        it.status = current ? "ok-existing" : "check"; it.note = "Verify which history row this date belongs to"; items.push(it); continue;
      }
      if (kind === "consent") { it.status = "check"; it.note = "Tick this yourself after reading it"; items.push(it); continue; }
      if (kind === "resume") { it.source = "resume"; it.status = "pending"; items.push(it); continue; }
      if (kind === "cover_letter_file" || kind === "file_other") { it.status = "check"; it.note = "Optional upload left for you"; items.push(it); continue; }
      if (kind === "exp_date") { it.status = "check"; it.note = "Work-history date: fill from your resume"; items.push(it); continue; }
      if (kind === "twitter") { it.status = "skip"; items.push(it); continue; }
      if (kind === "dob" || kind === "personal_sensitive") { it.status = current ? "ok-existing" : "check"; it.note = "Personal/ID fact left for you"; items.push(it); continue; }
      if (kind === "referred_by" || (kind === "honorific" && !profile.honorific)) { it.status = "check"; it.note = "Not in your profile"; items.push(it); continue; }
      if (kind === "resume_link" && !profile.resume_link) { it.status = current ? "ok-existing" : "check"; it.note = "Add your original resume link in Settings"; items.push(it); continue; }
      if (kind === "expected_ctc" && profile.expected_ctc_only_when_asked === false) { /* still fill when a field explicitly asks */ }
      const v = ADDR_FIELDS.has(kind) ? addressValue(f, kind, profile)
        : kind ? valueFor(kind, profile, f, { ...ctx, hasPhoneCode }) : undefined;
      if (ADDR_FIELDS.has(kind) && !v && (kind === "pincode" || kind === "address" || addressScope(f))) {
        it.status = "check"; it.note = current ? "Existing address kept. No verified value in Settings to compare." : "No verified value for this address in Settings"; items.push(it); continue;
      }
      if (v !== undefined && v !== null && v !== "") {
        it.value = v; it.source = "profile";
        if (current && (f.kind === "radio" || f.kind === "checkgroup")) {
          // a choice is already made (by you or the site): never flip it; flag it if it disagrees with your profile
          const chosen = f.group.findIndex(isChoiceChecked);
          const same = matchOption(f.options, v, kind) === chosen;
          it.status = same ? "ok-existing" : "check"; it.shown = f.options[chosen];
          if (!same) it.note = `Already chosen: “${f.options[chosen]}”. Your profile says “${v}”`;
          items.push(it); continue;
        }
        if (current && f.kind !== "radio" && f.kind !== "checkgroup") {
          const same = kind === "phone" ? phoneParts(current).national === phoneParts(v).national
            : /linkedin|github|portfolio|resume_link/.test(kind) ? norm(String(current).replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")) === norm(String(v).replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""))
            : f.kind === "select" ? matchOption(f.options, v, kind) === f.options.findIndex((o) => norm(o) === norm(current)) || norm(current) === norm(v)
            : norm(current) === norm(v) || norm(current).includes(norm(v));
          it.status = same ? "ok-existing" : "correct";
        } else it.status = "fill";
        items.push(it); continue;
      }
      // unknown or questions -> AI (ONLY if it has a real human-readable question label, never opaque IDs or banners)
      if (f.kind === "file" || f.kind === "checkbox") { it.status = f.required ? "check" : "skip"; items.push(it); continue; }
      if (current) { it.status = "ok-existing"; if (f.kind === "radio" || f.kind === "checkgroup") it.shown = f.options[f.group.findIndex(isChoiceChecked)]; items.push(it); continue; }
      if (needsCustomQuestion(it)) {
        if (f.required || f.kind === "textarea" || f.kind === "contenteditable" || CHOICE(f.kind)) {
          it.status = "check";
          it.note = "Couldn’t read the question on this box. Fill it directly, or type the question below and click Ask dot.";
        }
        items.push(it); continue;
      }
      if (isQuestionLike(f) || f.required || f.kind === "select" || f.kind === "radio" || f.kind === "combobox") {
        if (!f.label || f.label.length < 3) { it.status = "check"; it.note = "No label found"; items.push(it); continue; }
        it.status = "ai"; it.source = "ai"; items.push(it); continue;
      }
      items.push(it);
    }
    return items;
  }

  /** Apply one planned value to the page. Returns the shown value or false. */
  async function apply(it, value = it.value) {
    const f = it.field; const k = it.kind;
    try {
      if (Array.isArray(value) && LIST_FIELDS.has(k)) return await addListValues(f, value, k, it.aliases);
      if (f.kind === "select") return await setSelect(f.el, f.options, value, k);
      if (f.kind === "radio") return await clickChoice(f.group, f.options, value, k);
      if (f.kind === "checkgroup") { const ok = await clickChoice(f.group, f.options, value, k); return ok; }
      if (f.kind === "checkbox") return await setCheckbox(f.el, /^(yes|true|1|on)$/i.test(String(value))) ? String(value) : false;
      if (f.kind === "combobox") {
        const r = await setCombo(f.el, value, k); if (r) return r;
        // free-text typeaheads (Lever location, LinkedIn city) accept typed text when no suggestion fits; keep it only if the page keeps it
        if (f.el.tagName === "INPUT" && /^(city|state|college|current_company|current_title|major)$/.test(k || "")) {
          const t = await typeahead(f.el, value, k); if (t) return t;
          await setText(f.el, String(value)); await sleep(150);
          if (norm(f.el.value) === norm(value)) { it.soft = "Typed in; pick a suggestion from the list if the site asks"; return String(value); }
          nativeSet(f.el, ""); fire(f.el, "input");
        }
        return false;
      }
      if (f.kind === "contenteditable") return (await setEditable(f.el, String(value))) ? String(value) : false;
      if (f.kind === "date") { const v = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : String(value); return (await setText(f.el, v)) ? v : false; }
      // text-like: typeahead inputs (LinkedIn city) behave like comboboxes
      let v = String(value);
      if ((f.kind === "number" || f.el.type === "number") && !/^-?\d+(\.\d+)?$/.test(v)) { const n = num(v); if (n == null) return false; v = String(n); }
      if (Number.isInteger(f.maxLength) && v.length > f.maxLength) v = v.slice(0, f.maxLength);
      if (await setText(f.el, v)) return v;
      // the page wiped free text it didn't like: a location/college field that wants a suggestion picked
      if (!f.el.value && /^(city|state|college|current_company|major)$/.test(k || "")) { const t = await typeahead(f.el, v, k); if (t) return t; }
      // the page reformatted what we typed (intl phone widgets: "98765 43210"; number masks: "600,000"): same digits = success
      const digits = (x) => String(x ?? "").replace(/\D/g, "");
      const got = digits(f.el.value);
      const numericLike = /^[\d\s+().,\-]+$/.test(v);
      if (got && ((numericLike && got === digits(v)) || (k === "phone" && got.length >= 10 && digits(v).endsWith(got)))) return f.el.value;
      // number-only field but we sent words ("₹6,00,000 per annum"): retry with the bare number
      if (/ctc|total_exp|notice/.test(k || "") && num(v) != null) { const n = String(num(v)); await setText(f.el, n); if (digits(f.el.value) === digits(n)) return f.el.value; }
      return false;
    } catch { return false; }
  }
  function questionText(field, customQuestion) {
    if (customQuestion && String(customQuestion).trim().length >= 2) return String(customQuestion).trim().slice(0, 2000);
    const hint = field.hint || "";
    return hint && /char(?:acter)?s?\b/i.test(hint) && !field.label.includes(hint)
      ? `${field.label} (${hint})`.slice(0, 2000) : field.label;
  }

  /** Questions for the AI. Don't split an option string into an ambiguous truncated choice. */
  function questionFor(item, id, customQuestion) {
    const f = item.field;
    return { id, question: questionText(f, customQuestion).slice(0, 2000),
      max_length: Number.isInteger(f.maxLength) ? Math.min(f.maxLength, 20000) : null,
      options: f.options?.length ? [...new Set(f.options.filter((o) => typeof o === "string" && o.length <= 300))].slice(0, 60) : null };
  }
  function questionsFor(items) {
    return items.filter((i) => i.status === "ai" && canAsk(i)).map((i, n) => ({ ...questionFor(i, `q${n}`), _item: i }));
  }

  // ---------------- page job-context extraction (JSON-LD, meta, ATS DOM, host slug) ----------------
  function extractHostCompany(loc) {
    const h = (loc.hostname || "").toLowerCase();
    const p = (loc.pathname || "");
    // Workday: company.wd1.myworkdayjobs.com or wd1.myworkdaysite.com/en-US/recruiting/company/...
    const wdSub = h.match(/^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/);
    if (wdSub && !/^(www|jobs|careers)$/.test(wdSub[1])) return wdSub[1];
    const wdSite = p.match(/\/recruiting\/([a-z0-9-]+)\//i);
    if (/myworkdaysite\.com$/.test(h) && wdSite) return wdSite[1];
    // Zoho Recruit: company.zohorecruit.in / .com
    const zohoSub = h.match(/^([a-z0-9-]+)\.zohorecruit\./);
    if (zohoSub && !/^(www|jobs|careers|recruit)$/.test(zohoSub[1])) return zohoSub[1];
    // iCIMS: india-careers-aon.icims.com or careers3-powerschool.icims.com
    const icimsSub = h.match(/^(?:[a-z]+-)*careers\d*-([a-z0-9-]+)\.icims\.com$/);
    if (icimsSub) return icimsSub[1];
    // Greenhouse / Lever / Ashby / SmartRecruiters / PyjamaHR: path first segment
    if (/(greenhouse\.io|lever\.co|ashbyhq\.com|smartrecruiters\.com|pyjamahr\.com|careerspage\.io)$/.test(h)) {
      const seg = p.split("/").filter(Boolean)[0];
      if (seg && !/^(embed|jobs|apply|v2)$/i.test(seg)) return seg;
    }
    // Custom company career subdomains: career.memighty.com, careers.ibm.com, jobs.company.com
    const genericSub = h.match(/^(?:www\.|careers?\.|jobs\.|apply\.|portal\.)?([a-z0-9-]+)\.[a-z]{2,}(?:\.[a-z]{2})?$/);
    if (genericSub && !/^(linkedin|indeed|smartapply|naukri|wellfound|glassdoor|google|docs|foundit|shine|apna|hirist|internshala|workable|taleo|successfactors|sapsf|oraclecloud|zohorecruit|myworkdayjobs|myworkdaysite|icims|bamboohr|hiring)$/.test(genericSub[1])) {
      return genericSub[1];
    }
    return "";
  }
  function extractPageContext(doc = document, loc = location) {
    const plat = platform(loc);
    let company = "";
    let jobTitle = "";
    let reqId = "";
    let jdSnippet = "";
    // 1) JSON-LD JobPosting
    try {
      for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
        const parsed = JSON.parse(s.textContent || "");
        const queue = Array.isArray(parsed) ? [...parsed] : [parsed];
        while (queue.length) {
          const item = queue.shift();
          if (!item || typeof item !== "object") continue;
          if (Array.isArray(item["@graph"])) queue.push(...item["@graph"]);
          const t = item["@type"];
          if (t === "JobPosting" || (Array.isArray(t) && t.includes("JobPosting"))) {
            if (!jobTitle && typeof item.title === "string") jobTitle = clean(item.title);
            const org = item.hiringOrganization;
            if (!company && org && typeof org.name === "string") company = clean(org.name);
            if (!reqId && item.identifier) reqId = String(typeof item.identifier === "object" ? item.identifier.value || "" : item.identifier).trim();
            if (!jdSnippet && typeof item.description === "string") jdSnippet = clean(item.description.replace(/<[^>]+>/g, " ")).slice(0, 1800);
          }
        }
      }
    } catch { /* ignore malformed JSON-LD */ }
    // 2) ATS-specific DOM selectors
    const pick = (sels) => {
      for (const sel of sels) {
        const el = doc.querySelector(sel);
        if (el) { const t = clean(textOf(el)); if (t && t.length >= 2 && t.length <= 160) return t; }
      }
      return "";
    };
    if (plat === "indeed") {
      jobTitle ||= pick(["[data-testid='jobTitle']", ".ia-JobHeader-title", ".jobsearch-JobInfoHeader-title", "h1"]);
      company ||= pick(["[data-testid='companyName']", "[data-testid='inlineHeader-companyName']", ".ia-JobHeader-companyName", ".ia-BasePage-heading + div"]);
    } else if (plat === "workday") {
      jobTitle ||= pick(["[data-automation-id='jobPostingHeader']", "h1[data-automation-id]", "h2[data-automation-id='jobTitle']", "h1"]);
    } else if (plat === "greenhouse") {
      jobTitle ||= pick(["h1.app-title", ".job__title h1", "h1"]);
      company ||= pick([".company-name"]).replace(/^at\s+/i, "");
    } else if (plat === "lever") {
      jobTitle ||= pick([".posting-headline h2", "h1"]);
    } else if (plat === "zoho") {
      jobTitle ||= pick([".cw-job-title", ".rec-job-title", "h1", "h2"]);
      company ||= pick([".cw-company-name", ".rec-company-name", "header img[alt]"]);
    } else if (plat === "oracle") {
      jobTitle ||= pick([".job-details__title", "[data-bind*='jobTitle']", "h1"]);
    } else if (plat === "google_forms") {
      jobTitle ||= pick(["[role='heading'][aria-level='1']", ".freebirdFormviewerViewHeaderTitle", "h1"]);
    } else if (plat === "linkedin") {
      jobTitle ||= pick([".jobs-unified-top-card__job-title", ".job-details-jobs-unified-top-card__job-title", ".jobs-easy-apply-modal h2", "h1"]);
      company ||= pick([".jobs-unified-top-card__company-name", ".job-details-jobs-unified-top-card__company-name"]);
    } else if (plat === "wellfound") {
      jobTitle ||= pick(["h1"]);
      company ||= pick(["a[href*='/company/'] h2", "a[href*='/company/'] span", "[data-test='StartupResult'] a"]);
    }
    // 3) Meta tags & generic headings
    const meta = (sel) => clean(doc.querySelector(sel)?.getAttribute("content") || "");
    const ogSite = meta('meta[property="og:site_name"]') || meta('meta[name="application-name"]');
    const ogTitle = meta('meta[property="og:title"]') || meta('meta[name="twitter:title"]');
    if (!company && ogSite && !/^(linkedin|indeed|greenhouse|lever|workday|ashby|zoho recruit|oracle|google forms|wellfound|naukri)$/i.test(ogSite)) company = ogSite;
    if (!jobTitle) {
      const h1 = pick(["h1", "[role='heading'][aria-level='1']"]);
      if (h1 && !isBannerText(h1)) jobTitle = h1;
    }
    // Try splitting "Job Title at Company" / "Company - Job Title" / "Job Title - Company" from og:title or document.title
    const hostCompany = extractHostCompany(loc);
    const titleStr = ogTitle || clean(doc.title || "");
    if ((!company || !jobTitle) && titleStr) {
      const atMatch = titleStr.match(/^(.+?)\s+(?:at|@)\s+([^|\-–—]+?)(?:\s*[|\-–—].*)?$/i);
      if (atMatch) {
        if (!jobTitle) jobTitle = clean(atMatch[1]);
        if (!company) company = clean(atMatch[2]);
      } else {
        const parts = titleStr.split(/\s*[|–—]\s*|\s+-\s+/).map(clean).filter(Boolean);
        if (parts.length >= 2) {
          const slug = (s) => norm(s).replace(/[^a-z0-9]/g, "");
          const hostSlug = slug(hostCompany);
          const firstIsCompany = (hostSlug.length >= 3 && (slug(parts[0]) === hostSlug || slug(parts[0]).includes(hostSlug) || hostSlug.includes(slug(parts[0])))) || plat === "lever" || plat === "zoho";
          const candJob = firstIsCompany ? parts[1] : parts[0];
          const candCo = (firstIsCompany ? parts[0] : parts[parts.length - 1]).replace(/\b(careers?|jobs?|hiring|portal|recruiting|apply)\b/gi, "").trim();
          if (!jobTitle && candJob && candJob.length <= 100 && !/^(apply|careers?|jobs?)$/i.test(candJob)) jobTitle = candJob;
          if (!company && candCo.length >= 2 && !/^(linkedin|indeed|greenhouse|lever|workday|ashby|zoho|oracle|google forms|wellfound|naukri|icims|taleo)$/i.test(candCo)) company = candCo;
        }
      }
    }
    if (!company && hostCompany) company = hostCompany;
    if (!reqId) {
      const m = `${loc.pathname} ${loc.search}`.match(/\b(\d{6,})\b/);
      if (m) reqId = m[1];
    }
    if (!jdSnippet) {
      const jdEl = doc.querySelector("[class*='job-description'],[class*='jobDescription'],[data-automation-id='jobPostingDescription'],#job-description,.posting-page .section-wrapper");
      if (jdEl) jdSnippet = clean(textOf(jdEl)).slice(0, 1800);
    }
    return {
      url: loc.href,
      title: clean(doc.title || "").slice(0, 200),
      company: company.slice(0, 120),
      jobTitle: jobTitle.slice(0, 160),
      hostCompany: hostCompany.slice(0, 80),
      reqId: reqId.slice(0, 40),
      jdSnippet,
      platform: plat,
    };
  }

  /** Form structure for "Report form layout": labels, types, options, our classification. Never values. */
  function capture(fields) {
    return fields.map((f) => ({ label: f.label.slice(0, 500), type: f.kind, kind: classify(f) || "unknown", name: String(f.name).slice(0, 200), required: Boolean(f.required),
      options: (f.options || []).slice(0, 200).map((o) => String(o).slice(0, 200)), html: shape(f.el) }));
  }
  /** The field's own tag and attributes only: no children (textarea text, options, selections) and no value/checked/selected. */
  function shape(el) {
    try {
      const c = el.cloneNode(false);
      for (const a of ["value", "checked", "selected", "data-initial-value", "placeholder-value"]) c.removeAttribute?.(a);
      if (c.isContentEditable || el.getAttribute?.("contenteditable") != null) c.textContent = "";
      return (c.outerHTML || "").replace(/\svalue="[^"]*"/gi, "").slice(0, 1500);
    } catch { return ""; }
  }

  /** Non-sensitive profile picklists that can fall back to Ask dot when the employer uses custom option labels (e.g., "Junior Full Stack Developer"). */
  const PICKLIST_AI_FALLBACK = new Set(["current_title", "industries", "hear_about", "degree", "major", "notice", "total_exp", "relocate", "onsite_ok", "work_auth", "sponsorship", "languages"]);
  function canFallbackPicklist(item) {
    return Boolean(item && CHOICE(item.field?.kind) && item.kind && PICKLIST_AI_FALLBACK.has(item.kind) && !needsCustomQuestion(item));
  }

  /** Safely click "+ Add" inside empty Education / Experience sections so one-click Start fills repeating history rows automatically. */
  async function expandEmptyHistorySections(root = formRoot(), profile = {}) {
    let addedEdu = 0, addedExp = 0;
    const DANGER = /submit|save|next|continue|apply|delete|remove|cancel|login|sign/i;
    const eduCount = Math.min(3, (profile?.education_history || []).filter((r) => r?.institution && !/\bnptel\b/i.test(`${r.institution} ${r.qualification || ""}`)).length);
    const empCount = Math.min(3, (profile?.employment_history || []).filter((r) => r?.company).length);
    const tryExpand = async (containerSels, addTextRx, count) => {
      if (!count) return 0;
      const secs = [...root.querySelectorAll(containerSels)].filter(visible);
      for (const sec of secs) {
        const existingInputs = [...sec.querySelectorAll("input:not([type=hidden]),textarea,select")].filter(visible);
        if (existingInputs.length > 0) continue;   // rows already exist — never add duplicates
        const btn = sec.querySelector("button.tabular-group-add")
          || [...sec.querySelectorAll("button,a,lyte-button")].find((b) => {
            if (!visible(b) || b.disabled) return false;
            const t = clean(textOf(b) || b.getAttribute("aria-label") || "");
            return t && t.length <= 40 && addTextRx.test(t) && !DANGER.test(t);
          });
        if (!btn) continue;
        let clicked = 0;
        for (let i = 0; i < count; i++) {
          if (!btn.isConnected || btn.disabled) break;
          const beforeCount = sec.querySelectorAll("input:not([type=hidden]),textarea,select").length;
          btn.click();
          clicked++;
          for (let p = 0; p < 12; p++) {
            await sleep(20);
            if (sec.querySelectorAll("input:not([type=hidden]),textarea,select").length > beforeCount) break;
          }
        }
        if (clicked) { await sleep(30); return clicked; }
      }
      return 0;
    };
    addedEdu = await tryExpand(".Educational_Details,[data-automation-id*='education' i],[data-section='education']", /^\+?\s*add(\s+(educational|education|school|degree|another))?(\s+details)?$/i, eduCount);
    addedExp = await tryExpand(".Experience_Details,[data-automation-id*='workExperience' i],[data-section='experience']", /^\+?\s*add(\s+(work|employment|experience|another))?(\s+details)?$/i, empCount);
    return { addedEdu, addedExp };
  }

  globalThis.DotCore = { norm, clean, dedupe, platform, formRoot, labelFor, labelInfo, isOpaqueLabel, isBannerText, needsCustomQuestion, scan, classify, valueFor, matchOption, phoneParts, plan, apply, questionsFor, questionFor, canAsk, questionText, canFallbackPicklist, expandEmptyHistorySections, extractPageContext, capture, setFile, peekOptions, sleep, visible, visibleValue, textOf };
})();
