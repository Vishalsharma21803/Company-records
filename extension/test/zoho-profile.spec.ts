import { test, expect } from "@playwright/test";
import path from "node:path";
import { startExtension } from "./harness";

const profile = {
  full_name: "Test Candidate", city: "Current City, Current State",
  college: "Example University", degree: "B.Tech", current_company: "Current Employer", current_title: "Engineer I",
  education_history: [
    { institution: "Example University", qualification: "B.Tech", field: "Computer Science", end_year: "2026" },
    { institution: "Example School", qualification: "Class XII (CBSE)", field: "Science", end_year: "2021" },
    { institution: "Example School", qualification: "Class X (CBSE)", end_year: "2019" },
  ],
  employment_history: [
    { company: "Current Employer", title: "Engineer I", current: true, summary: "Built web applications.", industry: "Software Services" },
    { company: "Previous Employer", title: "Engineering Intern", current: false, summary: "Built documentation." },
  ],
  current_address: { city: "Current City", state: "Current State", country: "India" },
  permanent_address: { line1: "Home Locality", city: "Home City", state: "Home State", postal_code: "123456", country: "India" },
  skills: ["React", "TypeScript", "HTML5", "Node.js", "SQL"],
  specializations: ["Web & Application Development"],
};

test.beforeEach(async ({ page }) => {
  await page.route("https://fixture.zohorecruit.com/apply", (r) => r.fulfill({ contentType: "text/html", body: "<body></body>" }));
  await page.goto("https://fixture.zohorecruit.com/apply");
  await page.addScriptTag({ path: path.join(__dirname, "../core.js") });
});

test("Zoho indexed rows use each record once and preserve a matching prefill on re-scan", async ({ page }) => {
  const snapshot = await page.evaluate(async (p) => {
    const C = (globalThis as unknown as { DotCore: { scan: () => unknown[]; plan: (f: unknown[], p: unknown) => Array<{ status: string }>; apply: (i: unknown) => Promise<unknown> } }).DotCore;
    document.body.innerHTML = `<form>${[0, 1, 2].map((i) =>
      `<div><label>Institute / School<input name="460790000000204149_${i}"></label>
      <label>Major / Department<input name="460790000000204151_${i}"></label>
      <label>Degree<input name="460790000000204153_${i}"></label></div>
      <div><label>Company<input name="460790000000204225_${i}" ${i === 1 ? 'value="Current Employer"' : ''}></label>
      <label>Occupation / Title<input name="460790000000204223_${i}"></label>
      <label>Summary<textarea name="460790000000204227_${i}"></textarea></label>
      <label>I currently work here<input type="checkbox" name="460790000000204231_${i}"></label></div>`).join("")}
      <fieldset><legend>Current address</legend><label>Street<input id="current-line"></label><label>City<input id="current-city"></label><label>Postal Code<input id="current-zip"></label></fieldset>
      <fieldset><legend>Permanent address</legend><label>Street<input id="home-line"></label><label>City<input id="home-city"></label><label>Postal Code<input id="home-zip"></label></fieldset>
      <label>Type below image text<input id="captcha" required></label></form>`;
    for (let round = 0; round < 2; round++) {
      for (const item of C.plan(C.scan(), p)) if (item.status === "fill" || item.status === "correct") await C.apply(item);
    }
    const fields = (s: string) => [...document.querySelectorAll<HTMLInputElement>(s)].map((x) => x.value);
    return {
      schools: fields('[name^="460790000000204149_"]'), degrees: fields('[name^="460790000000204153_"]'), jobs: fields('[name^="460790000000204225_"]'),
      titles: fields('[name^="460790000000204223_"]'),
      current: [...document.querySelectorAll<HTMLInputElement>('[name^="460790000000204231_"]')].map((e) => e.checked),
      addresses: fields('[id^="current-"],[id^="home-"]'), captcha: fields("#captcha"),
    };
  }, profile);
  expect(snapshot).toEqual({
    schools: ["Example University", "Example School", "Example School"], degrees: ["B.Tech", "Class XII (CBSE)", "Class X (CBSE)"],
    jobs: ["Previous Employer", "Current Employer", ""], titles: ["Engineering Intern", "Engineer I", ""], current: [false, true, false],
    addresses: ["", "Current City", "", "Home Locality", "Home City", "123456"], captcha: [""],
  });
});

test("Zoho chips add multiple verified skills, preserve existing tags and skip aliases and unsupported skills", async ({ page }) => {
  const values = await page.evaluate(async (p) => {
    const C = (globalThis as unknown as { DotCore: { scan: () => unknown[]; plan: (f: unknown[], p: unknown) => Array<{ status: string }>; apply: (i: unknown) => Promise<unknown> } }).DotCore;
    document.body.innerHTML = `<form><div>Skills set</div><lyte-dropdown lt-prop-type="multiple" data-max-selections="4">
    <div role="combobox" aria-controls="Skills_set" tabindex="0"><span data-selected-tag="HTML">HTML</span><input aria-label="Skill search"></div>
    </lyte-dropdown><lyte-drop-box role="listbox" id="Skills_set" hidden>${["HTML5", "React.js", "TypeScript", "NodeJS", "SQL", "C", "Azure"].map((t) =>
      `<lyte-drop-item role="option" style="display:block" ${t === "C" ? 'aria-selected="true"' : ""}>${t}</lyte-drop-item>`).join("")}</lyte-drop-box></form>`;
    const combo = document.querySelector("[role=combobox]")!;
    const menu = document.getElementById("Skills_set")!;
    combo.addEventListener("click", () => { menu.hidden = false; });
    menu.addEventListener("click", (e) => {
      const tag = (e.target as HTMLElement).textContent!;
      if (combo.querySelectorAll("[data-selected-tag]").length >= 4) return;
      const chip = document.createElement("span");
      chip.dataset.selectedTag = tag; chip.textContent = tag; combo.appendChild(chip);
      (e.target as HTMLElement).hidden = true;
      menu.hidden = true;
    });
    for (let round = 0; round < 2; round++) {
      for (const item of C.plan(C.scan(), p)) if (item.status === "fill" || item.status === "correct") await C.apply(item);
    }
    return [...combo.querySelectorAll("[data-selected-tag]")].map((chip) => chip.textContent);
  }, profile);
  expect(values).toEqual(["HTML", "React.js", "TypeScript", "NodeJS"]);
});

test("ambiguous existing title reserves its employer and leaves unidentified dates for review", async ({ page }) => {
  await page.evaluate(() => {
    document.body.innerHTML = '<form><label>Company<input name="460790000000204225_0" value="Current Employer"></label><label>Occupation / Title<input name="460790000000204223_0" value="Abbreviated title"></label><label>Company<input name="460790000000204225_1"></label><label>Company<input name="460790000000204225_2"></label><label>To<select required><option value="">Select</option><option>2026</option></select></label></form>';
  });
  const decisions = await page.evaluate((p) => {
    const C = (globalThis as unknown as { DotCore: { scan: () => unknown[]; plan: (f: unknown[], p: unknown) => Array<{ status: string; value?: string }> } }).DotCore;
    return C.plan(C.scan(), p).map((item) => [item.status, item.value ?? null]);
  }, profile);
  expect(decisions).toEqual([
    ["ok-existing", null], ["ok-existing", null], ["fill", "Previous Employer"], ["check", null], ["check", null],
  ]);
});

test("fills verified aliases from the entire skill catalogue, including after old cutoffs", async ({ page }) => {
  const selected = await page.evaluate(async () => {
    const C = (globalThis as unknown as { DotCore: { scan: () => unknown[]; plan: (f: unknown[], p: unknown) => Array<{ status: string }>; apply: (i: unknown) => Promise<unknown> } }).DotCore;
    const skills = Array.from({ length: 30 }, (_, i) => `Verified Skill ${i}`);
    document.body.innerHTML = `<form><div>Skills set</div><lyte-dropdown lt-prop-type="multisearch">
    <div role="combobox" aria-controls="Skills_set" tabindex="0" style="min-height:20px"></div></lyte-dropdown>
    <lyte-drop-box role="listbox" id="Skills_set" hidden>${skills.slice(12).map((s) => `<lyte-drop-item role="option" style="display:block">${s}</lyte-drop-item>`).join("")}
    <lyte-drop-item role="option" style="display:block">React JS</lyte-drop-item><lyte-drop-item role="option" style="display:block">Mongo DB</lyte-drop-item></lyte-drop-box></form>`;
    const combo = document.querySelector("[role=combobox]")!;
    const menu = document.getElementById("Skills_set")!;
    combo.addEventListener("click", () => { menu.hidden = false; });
    menu.addEventListener("click", (e) => {
      const option = e.target as HTMLElement;
      const chip = document.createElement("span");
      chip.dataset.selectedTag = option.textContent!; chip.textContent = option.textContent;
      combo.appendChild(chip); option.hidden = true;
    });
    for (let round = 0; round < 2; round++) {
      for (const item of C.plan(C.scan(), { skills: [...skills, "React", "MongoDB"], skill_aliases: ["MongoDB | Mongo DB"] })) {
        if (item.status === "fill") await C.apply(item);
      }
    }
    return [...combo.querySelectorAll("[data-selected-tag]")].map((chip) => chip.textContent);
  });
  expect(selected).toHaveLength(20);
  expect(selected).toContain("Verified Skill 29");
  expect(selected).toContain("Mongo DB");
  expect(new Set(selected).size).toBe(selected.length);
});

test("uses Mr, scopes address consistently and fills native select and separate checkbox names", async ({ page }) => {
  const result = await page.evaluate(async (p) => {
    const C = (globalThis as unknown as { DotCore: { scan: () => unknown[]; plan: (f: unknown[], p: unknown) => Array<{ status: string }>; apply: (i: unknown) => Promise<unknown> } }).DotCore;
    document.body.innerHTML = `<form>
        <label>Salutation<select id="salute"><option value="">Select</option><option>Mr</option><option>Ms</option></select></label>
        <fieldset><legend>Address information</legend><label>Street<input id="street" autocomplete="address-line1"></label><label>City<input id="city" autocomplete="address-level2"></label><label>Postal code<input id="postal" autocomplete="postal-code"></label></fieldset>
        <fieldset><legend>Current address</legend><label>City<input id="current" autocomplete="address-level2"></label></fieldset>
        <label>Technical skills<select multiple id="tech"><option>ReactJS</option><option>NodeJS</option><option>Unverified</option></select></label>
        <fieldset><legend>Key skills</legend><label><input id="ts" name="skill_typescript" type="checkbox">TypeScript</label><label><input id="html" name="skill_html" type="checkbox">HTML</label><label><input id="not" name="skill_unknown" type="checkbox">Unverified</label></fieldset>
      </form>`;
    for (const item of C.plan(C.scan(), { ...p, honorific: "Mr.", unlabeled_address: "permanent" })) if (item.status === "fill" || item.status === "correct") await C.apply(item);
    return {
      salutation: (document.getElementById("salute") as HTMLSelectElement).value,
      address: ["street","city","postal","current"].map((id) => (document.getElementById(id) as HTMLInputElement).value),
      nativeSkills: Array.from((document.getElementById("tech") as HTMLSelectElement).selectedOptions).map((o) => o.text),
      checks: ["ts","html","not"].map((id) => (document.getElementById(id) as HTMLInputElement).checked),
    };
  }, profile);
  expect(result).toEqual({ salutation: "Mr", address: ["Home Locality", "Home City", "123456", "Current City"], nativeSkills: ["ReactJS", "NodeJS"], checks: [true, true, false] });
});

test("class X is added after class XII and an existing NPTEL import is flagged", async ({ page }) => {
  const result = await page.evaluate(async (p) => {
    const C = (globalThis as unknown as { DotCore: { scan: () => unknown[]; plan: (f: unknown[], p: unknown) => Array<{ status: string; note?: string }>; apply: (i: unknown) => Promise<unknown> } }).DotCore;
    document.body.innerHTML = `<form>
      ${[["Example University","B.Tech"],["Example School","Class XII"],["NPTEL","Cloud Computing"],["",""]].map(([school, degree], i) => `
        <div><label>Institute / School<input name="460790000000204149_${i}" value="${school}"></label><label>Degree<input name="460790000000204153_${i}" value="${degree}"></label></div>`).join("")}
      </form>`;
    const plan = C.plan(C.scan(), p);
    for (const item of plan) if (item.status === "fill") await C.apply(item);
    return { degrees: Array.from(document.querySelectorAll<HTMLInputElement>('input[name^="460790000000204153"]')).map((el) => el.value), flagged: plan.some((i) => i.status === "check" && i.note?.includes("NPTEL")) };
  }, profile);
  expect(result).toEqual({ degrees: ["B.Tech", "Class XII", "Cloud Computing", "Class X (CBSE)"], flagged: true });
});

test("a new education row does not reuse a school already filled in the same form", async ({ page }) => {
  await page.evaluate(() => {
    document.body.innerHTML = '<form><div data-education-row><label>Institute / School<input id="existing"></label><label>Degree<input></label></div></form>';
  });
  await startExtension(page);
  await expect(page.locator("#existing")).not.toHaveValue("");
  await page.evaluate(() => {
    const row = document.createElement("div");
    row.dataset.educationRow = "new";
    row.innerHTML = '<label>Institute / School<input id="added"></label><label>Degree<input></label>';
    document.querySelector("form")!.appendChild(row);
  });
  await page.evaluate(() => new Promise((res) => (window as unknown as { __listeners: Array<(m: unknown, s: unknown, cb: (r: unknown) => void) => void> }).__listeners[0]({ cmd: "rescan" }, {}, res)));   // you press "Fill new fields"
  await expect.poll(async () => page.evaluate(() => {
    const state = (window as unknown as { __dotApply: { processed: WeakSet<Element> } }).__dotApply;
    return state.processed.has(document.querySelector("#added")!);
  })).toBe(true);
  await expect(page.locator("#added")).toHaveValue("");
});

test("fills exact labeled month and year selectors for the current role", async ({ page }) => {
  const result = await page.evaluate(async (p) => {
    const C = (globalThis as unknown as { DotCore: { scan: () => unknown[]; plan: (f: unknown[], p: unknown) => Array<{ status: string }>; apply: (i: unknown) => Promise<unknown> } }).DotCore;
    document.body.innerHTML = '<form><fieldset data-employment-row><legend>Work history</legend><label>Company<input id="employer"></label><label>Occupation / Title<input id="role"></label><label>From Month<select id="month"><option value="">Select</option><option>Jan</option><option>Feb</option></select></label><label>From Year<select id="year"><option value="">Select</option><option>2025</option><option>2026</option></select></label><label>To Year<select id="to"><option value="">Select</option><option>2026</option></select></label><label>I currently work here<input type="checkbox" id="current"></label></fieldset></form>';
    const current = { ...p.employment_history[0], start_month: "2026-01" };
    for (const item of C.plan(C.scan(), { ...p, employment_history: [current] })) if (item.status === "fill") await C.apply(item);
    return [document.querySelector<HTMLInputElement>("#employer")?.value, document.querySelector<HTMLInputElement>("#role")?.value,
      document.querySelector<HTMLSelectElement>("#month")?.value, document.querySelector<HTMLSelectElement>("#year")?.value,
      document.querySelector<HTMLSelectElement>("#to")?.value, document.querySelector<HTMLInputElement>("#current")?.checked];
  }, profile);
  expect(result).toEqual(["Current Employer","Engineer I","Jan","2026","",true]);
});

test("education fills exact saved dates and aliases keep C separate from C++", async ({ page }) => {
  const result = await page.evaluate(async (p) => {
    const C = (globalThis as unknown as { DotCore: { scan: () => unknown[]; plan: (f: unknown[], p: unknown) => Array<{ status: string }>; apply: (i: unknown) => Promise<unknown> } }).DotCore;
    document.body.innerHTML = '<form><fieldset data-education-row><legend>University education</legend><label>University<input></label><label>Start Date<input type="date" id="date-start"></label><label>Graduation Date<input type="date" id="date-end"></label></fieldset><label>Technical skills<select id="skills" multiple><option>C</option><option>CPP</option><option>C++</option><option>HTML</option><option>HTML5</option><option>C#</option></select></label></form>';
    const education = { ...p.education_history[0], start_date: "2022-08-11", end_date: "2026-06-14" };
    for (const item of C.plan(C.scan(), { ...p, education_history: [education], skills: ["C", "C++", "HTML5"] })) if (item.status === "fill") await C.apply(item);
    return {
      start: document.querySelector<HTMLInputElement>("#date-start")?.value,
      end: document.querySelector<HTMLInputElement>("#date-end")?.value,
      skills: [...document.querySelector<HTMLSelectElement>("#skills")!.selectedOptions].map((o) => o.text),
    };
  }, profile);
  expect(result).toEqual({ start: "2022-08-11", end: "2026-06-14", skills: ["C", "CPP", "HTML"] });
});
