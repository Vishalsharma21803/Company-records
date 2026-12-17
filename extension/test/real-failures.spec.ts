/* eslint-disable @typescript-eslint/no-explicit-any -- test code reads browser globals */
import { test, expect } from "@playwright/test";
import path from "node:path";
import { startExtension, questions, rows } from "./harness";

const VISHAL_PROFILE = {
  full_name: "Vishal Sharma",
  email: "vishal2003ggg@gmail.com",
  phone: "+91 79730 17760",
  city: "Mohali, Punjab",
  college: "Lovely Professional University",
  degree: "B.Tech in Computer Science and Engineering",
  graduation_year: "2026",
  cgpa: "8.41/10",
  current_company: "Sifars",
  current_title: "Software Development Engineer I (SDE-1)",
  total_experience: "1.5 years",
  notice_period: "30 days",
  current_ctc: "450000",
  expected_ctc: "800000",
  relocation: "Yes",
  work_authorization: "India only",
  needs_sponsorship: "No",
  gender: "Male",
  disability: "No",
  unlabeled_address: "current",
  current_address: { line1: "", line2: "", city: "Mohali", state: "Punjab", postal_code: "", country: "India" },
  permanent_address: { line1: "Jhajhar", line2: "", city: "Bulandshahr", state: "Uttar Pradesh", postal_code: "203203", country: "India" },
  education_history: [
    {
      institution: "Lovely Professional University",
      qualification: "B.Tech",
      field: "Computer Science and Engineering",
      start_month: "2022-08",
      end_year: "2026",
      start_date: "2022-08-11",
      end_date: "2026-06-14",
      grade: "8.41/10",
    },
  ],
  employment_history: [
    {
      company: "Sifars",
      title: "Software Development Engineer I (SDE-1)",
      current: true,
      start_month: "2026-01",
      end_month: "",
      industry: "IT Services and IT Consulting",
      summary: "Built full-stack web apps and REST APIs with TypeScript, React, Node.js and PostgreSQL.",
    },
    {
      company: "Macbease Connections Pvt. Ltd.",
      title: "Software Development Intern",
      current: false,
      start_month: "2024-11",
      end_month: "2025-03",
      industry: "",
      summary: "Helped migrate a static site to MERN and built event and signup pages.",
    },
  ],
};

test("Zoho Recruit (any tenant): extracts real labels, never sends rec-form IDs, fills LPU-only education, Sifars + Macbease work + summaries, and keeps Mohali separate from Bulandshahr", async ({ page }) => {
  await page.route("https://5dvdc.zohorecruit.in/jobs/Careers/43360000004846702/Jr-Frontend-Engineer", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><head><title>Jr Frontend Engineer - 5D VDC Services</title></head><body>
      <h1 class="cw-job-title">Jr Frontend Engineer</h1>
      <form>
        <div class="rec-form-field">
          <span class="crc-label">Why do you want to join 5D VDC?</span>
          <div class="input-wrap"><textarea name="rec-form_43360000001500311" required></textarea></div>
        </div>
        <div class="rec-form-field">
          <div class="input-wrap"><textarea id="mystery" name="rec-form_43360000009999999" required></textarea></div>
        </div>
        <fieldset><legend>Address</legend>
          <label>City<input id="cur-city" autocomplete="address-level2"></label>
          <label>State<input id="cur-state" autocomplete="address-level1"></label>
        </fieldset>
        <fieldset><legend>Permanent Address</legend>
          <label>Street<input id="perm-street" autocomplete="address-line1"></label>
          <label>City<input id="perm-city" autocomplete="address-level2"></label>
          <label>Postal Code<input id="perm-zip" autocomplete="postal-code"></label>
        </fieldset>
        ${[0, 1].map((i) => `<div>
          <label>Institute / School<input name="4336000000204149_${i}"></label>
          <label>Major / Department<input name="4336000000204151_${i}"></label>
          <label>Degree<input name="4336000000204153_${i}"></label>
        </div>`).join("")}
        ${[0, 1, 2].map((i) => `<div>
          <label>Company<input name="4336000000204225_${i}"></label>
          <label>Occupation / Title<input name="4336000000204223_${i}"></label>
          <label>Summary<textarea name="4336000000204227_${i}"></textarea></label>
          <label>I currently work here<input type="checkbox" name="4336000000204231_${i}"></label>
        </div>`).join("")}
      </form></body></html>`,
    }),
  );
  await page.goto("https://5dvdc.zohorecruit.in/jobs/Careers/43360000004846702/Jr-Frontend-Engineer");
  await page.addScriptTag({ path: path.join(__dirname, "../core.js") });

  const ctx = await page.evaluate(() => (globalThis as any).DotCore.extractPageContext());
  expect(ctx.hostCompany).toBe("5dvdc");
  expect(ctx.jobTitle).toBe("Jr Frontend Engineer");
  expect(ctx.reqId).toBe("43360000004846702");

  const result = await page.evaluate(async (p) => {
    const C = (globalThis as any).DotCore;
    const plan = C.plan(C.scan(), p, {});
    for (const item of plan) if (item.status === "fill" || item.status === "correct") await C.apply(item);
    const vals = (sel: string) => [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(sel)].map((x) => x.value);
    const aiQs = C.questionsFor(plan).map((q: any) => q.question);
    return {
      aiQs,
      curCity: (document.getElementById("cur-city") as HTMLInputElement).value,
      curState: (document.getElementById("cur-state") as HTMLInputElement).value,
      permStreet: (document.getElementById("perm-street") as HTMLInputElement).value,
      permCity: (document.getElementById("perm-city") as HTMLInputElement).value,
      permZip: (document.getElementById("perm-zip") as HTMLInputElement).value,
      schools: vals('[name^="4336000000204149_"]'),
      majors: vals('[name^="4336000000204151_"]'),
      degrees: vals('[name^="4336000000204153_"]'),
      companies: vals('[name^="4336000000204225_"]'),
      titles: vals('[name^="4336000000204223_"]'),
      summaries: vals('[name^="4336000000204227_"]'),
      currentFlags: [...document.querySelectorAll<HTMLInputElement>('[name^="4336000000204231_"]')].map((x) => x.checked),
    };
  }, VISHAL_PROFILE);

  // Only the real labeled question goes to AI — NEVER rec-form IDs and NEVER employment Summary textareas!
  expect(result.aiQs).toEqual(["Why do you want to join 5D VDC?"]);
  // Address separation: Mohali for unlabeled/current, Bulandshahr ONLY for permanent
  expect(result.curCity).toBe("Mohali");
  expect(result.curState).toBe("Punjab");
  expect(result.permStreet).toBe("Jhajhar");
  expect(result.permCity).toBe("Bulandshahr");
  expect(result.permZip).toBe("203203");
  // Education: LPU only, second row stays blank
  expect(result.schools).toEqual(["Lovely Professional University", ""]);
  expect(result.majors).toEqual(["Computer Science and Engineering", ""]);
  expect(result.degrees).toEqual(["B.Tech", ""]);
  // Employment: Sifars + Macbease with exact profile summaries, third row stays blank
  expect(result.companies).toEqual(["Sifars", "Macbease Connections Pvt. Ltd.", ""]);
  expect(result.titles).toEqual(["Software Development Engineer I (SDE-1)", "Software Development Intern", ""]);
  expect(result.summaries[0]).toContain("TypeScript, React, Node.js");
  expect(result.summaries[1]).toContain("MERN");
  expect(result.summaries[2]).toBe("");
  expect(result.currentFlags).toEqual([true, false, false]);
});

test("Oracle Cloud, SAPSF, iCIMS, TechExtensor, Google Careers: blocks sensitive facts, CAPTCHAs, banners, alternate contacts, and icon noise", async ({ page }) => {
  await page.route("https://hcbt.fa.em2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/26001", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><head><title>Apply - Example Corp</title></head><body>
      <header><input aria-label="Search" placeholder="Search jobs"></header>
      <div class="hero"><h1>Apply: AI Engineering Fresher TechExtensor · Fields marked * are required.</h1></div>
      <form>
        <label for="email">Primary Email</label><input id="email" name="contactEmail" type="email">
        <label for="alt-email">Alternate Email</label><input id="alt-email" name="AlternateEmail" type="email">
        <label for="phone">Primary Phone</label><input id="phone" name="cellPhone" type="tel">
        <label for="alt-phone">Alternate Phone</label><input id="alt-phone" name="homePhone" type="tel">
        <label for="dob-y">Date of Birth Year</label><input id="dob-y" required>
        <label for="dob-m">Date of Birth Month</label><input id="dob-m" required>
        <label for="marital">Marital Status</label><select id="marital" required><option value="">Select</option><option>Single</option><option>Married</option></select>
        <label for="pan">PAN ID (Format: AAAAA####A)</label><input id="pan" required>
        <label for="father">Father's name</label><input id="father" required>
        <label for="math">Solve the math problem shown in the image to continue.</label><input id="math" required>
        <label for="tw">Please provide your Twitter profile URL</label><input id="tw">
        <label for="suffix">Suffix</label><input id="suffix">
        <label for="month-pick">Month March</label><select id="month-pick"><option value="">Select</option><option>March</option></select>
        <label for="skills-q">What skills do you have? <span class="material-icons" aria-hidden="true">work_outline</span></label><textarea id="skills-q"></textarea>
        <label><input type="checkbox" id="disc" name="Disclaimer"> I, hereby confirm to the best of my knowledge that all information is true.</label>
      </form></body></html>`,
    }),
  );
  await page.goto("https://hcbt.fa.em2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/26001");
  await startExtension(page);

  await expect(page.locator("#email")).toHaveValue("vishal.sharma@sifars.com");
  await expect(page.locator("#alt-email")).toHaveValue("");
  await expect(page.locator("#phone")).toHaveValue("+91 9876543210");
  await expect(page.locator("#alt-phone")).toHaveValue("");
  await expect(page.locator("#dob-y")).toHaveValue("");
  await expect(page.locator("#dob-m")).toHaveValue("");
  await expect(page.locator("#marital")).toHaveValue("");
  await expect(page.locator("#pan")).toHaveValue("");
  await expect(page.locator("#father")).toHaveValue("");
  await expect(page.locator("#math")).toHaveValue("");
  await expect(page.locator("#tw")).toHaveValue("");
  await expect(page.locator("#suffix")).toHaveValue("");
  await expect(page.locator("#disc")).not.toBeChecked();

  const asked = (await questions(page)).map((q) => q.question);
  // ONLY the genuine skills question should go to AI, with the icon text stripped cleanly!
  expect(asked).toEqual(["What skills do you have?"]);
});

test("UX: optional fields get Ask dot + batch Ask dot (open), unclear box lets user type question, rescan uses cache, and guide/report buttons work clearly", async ({ page }) => {
  await page.route("https://careers.ux-test.example/apply", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><head><title>Full Stack Engineer at Acme</title></head><body>
      <form>
        <label for="why">Why do you want to join Acme?</label><textarea id="why"></textarea>
        <label for="opt">Optional note</label><input id="opt" type="text">
        <div class="mystery-wrap"><textarea id="mystery" name="rec-form_43360000007777777" required></textarea></div>
      </form></body></html>`,
    }),
  );
  await page.goto("https://careers.ux-test.example/apply");
  await startExtension(page);

  const panel = page.locator("#dot-apply-panel-host");
  // Automatic pass asks ONLY the clear required/textarea question, NOT the opaque box and NOT the short optional input
  expect((await questions(page)).map((q) => q.question)).toEqual(["Why do you want to join Acme?"]);
  await expect(page.locator("#why")).toHaveValue(/Test answer: Why do you want to join Acme/);
  await expect(page.locator("#opt")).toHaveValue("");
  await expect(page.locator("#mystery")).toHaveValue("");

  // Inline Ask dot appears when focusing the optional short input
  await page.locator("#opt").focus();
  await expect(page.locator("#dot-ask-marker").getByRole("button", { name: "Ask dot" })).toBeVisible();

  // Batch "Ask dot (1 open)" button drafts the remaining optional open question
  const askOpen = panel.locator("button.askopen");
  await expect(askOpen).toBeVisible();
  await expect(askOpen).toContainText("Ask dot (1 open)");
  await askOpen.click();
  await expect(page.locator("#opt")).toHaveValue(/Test answer: Optional note/);

  // Unclear-label box shows custom question input; typing a question and clicking Ask dot fills it cleanly
  const mysteryRow = panel.locator(".row").filter({ hasText: "(question unclear)" });
  await expect(mysteryRow).toBeVisible();
  await mysteryRow.locator("input.customq").fill("What is your proudest full-stack project?");
  await mysteryRow.getByRole("button", { name: "Ask dot" }).click();
  await expect(page.locator("#mystery")).toHaveValue(/Test answer: What is your proudest full-stack project/);

  // Help guide (?) explains every button clearly
  await panel.locator("button.helpbtn").click();
  await expect(panel.locator(".guide")).toBeVisible();
  await expect(panel.locator(".guide")).toContainText("Report layout");

  // Report broken form layout button shows clear toast
  await panel.locator("button.capture").click();
  await expect(panel.locator(".err")).toContainText("Saved form layout");

  // Filter tabs narrow rows cleanly
  await panel.locator('.tab[data-f="ai"]').click();
  const visibleAiRows = await panel.locator(".row").count();
  expect(visibleAiRows).toBe(3);

  // Re-scanning does NOT duplicate AI calls for already-cached questions
  const countBefore = (await questions(page)).length;
  await page.evaluate(() => new Promise((res) => (window as any).__listeners[0]({ cmd: "rescan" }, {}, res)));
  await page.waitForTimeout(400);
  expect((await questions(page)).length).toBe(countBefore);
  expect((await rows(page)).some((r) => r.status === "pending")).toBe(false);
});

test("Page context extraction detects Indeed SmartApply, Workday, iCIMS, and JSON-LD JobPosting", async ({ page }) => {
  await page.route("https://smartapply.indeed.com/beta/indeedapply/form/questions-module/questions/3", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><head><title>Indeed Apply</title></head><body>
      <div class="ia-JobHeader"><div data-testid="jobTitle">Full Stack Engineer</div><div data-testid="companyName">Razorpay</div></div></body></html>`,
    }),
  );
  await page.goto("https://smartapply.indeed.com/beta/indeedapply/form/questions-module/questions/3");
  await page.addScriptTag({ path: path.join(__dirname, "../core.js") });
  const indeedCtx = await page.evaluate(() => (globalThis as any).DotCore.extractPageContext());
  expect(indeedCtx.company).toBe("Razorpay");
  expect(indeedCtx.jobTitle).toBe("Full Stack Engineer");

  await page.route("https://q2ebanking.wd5.myworkdayjobs.com/en-US/Q2/job/Bangalore/Software-Engineer_R123456", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><head><title>Software Engineer</title>
      <script type="application/ld+json">{"@type":"JobPosting","title":"Software Engineer I","hiringOrganization":{"name":"Q2 eBanking"},"identifier":{"value":"7654321"}}</script>
      </head><body><h1>Software Engineer I</h1></body></html>`,
    }),
  );
  await page.goto("https://q2ebanking.wd5.myworkdayjobs.com/en-US/Q2/job/Bangalore/Software-Engineer_R123456");
  await page.addScriptTag({ path: path.join(__dirname, "../core.js") });
  const wdCtx = await page.evaluate(() => (globalThis as any).DotCore.extractPageContext());
  expect(wdCtx.company).toBe("Q2 eBanking");
  expect(wdCtx.hostCompany).toBe("q2ebanking");
  expect(wdCtx.jobTitle).toBe("Software Engineer I");
  expect(wdCtx.reqId).toBe("7654321");

  await page.route("https://jobs.lever.co/hevodata/6cbbe304-e065-4711-bf3e-756795d2bc2a/apply", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><head><title>Hevo Data - SDE I</title></head><body><form><input name="name"></form></body></html>`,
    }),
  );
  await page.goto("https://jobs.lever.co/hevodata/6cbbe304-e065-4711-bf3e-756795d2bc2a/apply");
  await page.addScriptTag({ path: path.join(__dirname, "../core.js") });
  const leverCtx = await page.evaluate(() => (globalThis as any).DotCore.extractPageContext());
  expect(leverCtx.company).toBe("Hevo Data");
  expect(leverCtx.jobTitle).toBe("SDE I");
});

test("Zoho Recruit deep crux-* / crc-form-row / crc-form-tabularrow DOM resolves every label and fills cleanly", async ({ page }) => {
  await page.route("https://pitchcatalyst.zohorecruit.in/jobs/Careers/98597000000317007/Node-JS-Developer", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><head><title>Pitch Catalyst - Node.JS Developer</title></head><body>
      <form class="crc-form-container">
        <div class="crc-form-sec">
          <div class="crc-form-row crc-rec-form_98597000000003165">
            <label class="crm-from-label">First Name</label>
            <div class="crc-form-field">
              <crux-text-component cx-prop-label="First Name">
                <div class="cxElementValue"><lyte-input><div class="lyteField"><input type="text" name="rec-form_98597000000003165"></div></lyte-input></div>
              </crux-text-component>
            </div>
          </div>
          <div class="crc-form-row crc-rec-form_98597000000003167">
            <label class="crm-from-label">Last Name</label>
            <div class="crc-form-field">
              <crux-text-component cx-prop-label="Last Name">
                <div class="cxElementValue"><lyte-input><div class="lyteField"><input type="text" name="rec-form_98597000000003167"></div></lyte-input></div>
              </crux-text-component>
            </div>
          </div>
          <div class="crc-form-row crc-rec-form_98597000000003169">
            <label class="crm-from-label">Email</label>
            <div class="crc-form-field">
              <crux-email-component cx-prop-label="Email">
                <div class="cxElementValue"><lyte-input><div class="lyteField"><input type="text" name="rec-form_98597000000003169"></div></lyte-input></div>
              </crux-email-component>
            </div>
          </div>
          <div class="crc-form-row crc-rec-form_98597000000003171">
            <label class="crm-from-label">Mobile</label>
            <div class="crc-form-field">
              <crux-phone-component cx-prop-label="Mobile">
                <div class="cxElementValue">
                  <lyte-dropdown><lyte-drop-button role="combobox" aria-controls="cc-list">(+91)</lyte-drop-button></lyte-dropdown>
                  <lyte-input><div class="lyteField"><input type="text" name="rec-form_98597000000003171"></div></lyte-input>
                </div>
              </crux-phone-component>
            </div>
          </div>
          <div class="crc-form-row crc-rec-form_98597000000003177">
            <label class="crm-from-label">City</label>
            <div class="crc-form-field crc-form-autocomplete">
              <crux-text-component cx-prop-label="City">
                <div class="cxElementValue"><div role="combobox"><input id="inputId" type="text"></div></div>
              </crux-text-component>
            </div>
          </div>
          <div class="crc-form-row crc-rec-form_98597000000003191">
            <label class="crm-from-label">Expected Salary</label>
            <div class="crc-form-field">
              <crux-number-component cx-prop-label="Expected Salary">
                <div class="cxElementValue"><lyte-input><div class="lyteField"><input type="text" maxlength="16" name="rec-form_98597000000003191"></div></lyte-input></div>
              </crux-number-component>
            </div>
          </div>
          <div class="crc-form-row crc-rec-form_98597000000003193">
            <label class="crm-from-label">Current Salary</label>
            <div class="crc-form-field">
              <crux-number-component cx-prop-label="Current Salary">
                <div class="cxElementValue"><lyte-input><div class="lyteField"><input type="text" maxlength="16" name="rec-form_98597000000003193"></div></lyte-input></div>
              </crux-number-component>
            </div>
          </div>
          <div class="crc-form-row crc-rec-form_98597000000316001">
            <label class="crm-from-label">When can you join?</label>
            <div class="crc-form-field">
              <crux-textarea-component cx-prop-label="When can you join?">
                <div class="cxElementValue"><lyte-input><div class="lyteField"><textarea name="rec-form_98597000000316001"></textarea></div></lyte-input></div>
              </crux-textarea-component>
            </div>
          </div>
          <div class="crc-form-row crc-rec-form_98597000000316002">
            <label class="crm-from-label">This is an onsite job in New Delhi are you ok with that ?</label>
            <div class="crc-form-field">
              <crux-text-component cx-prop-label="This is an onsite job in New Delhi are you ok with that ?">
                <div class="cxElementValue"><lyte-input><div class="lyteField"><input type="text" name="rec-form_98597000000316002" required></div></lyte-input></div>
              </crux-text-component>
            </div>
          </div>
        </div>
        <div class="crc-form-sec Educational_Details">
          <div class="crc-form-tabularrow">
            <label class="crm-from-label">Institute / School</label>
            <crux-text-component cx-prop-label="Institute / School"><div class="cxElementValue"><lyte-input><div class="lyteField"><input type="text" name="98597000000269524_1"></div></lyte-input></div></crux-text-component>
          </div>
          <div class="crc-form-tabularrow">
            <label class="crm-from-label">Major / Department</label>
            <crux-text-component cx-prop-label="Major / Department"><div class="cxElementValue"><lyte-input><div class="lyteField"><input type="text" name="98597000000269525_1"></div></lyte-input></div></crux-text-component>
          </div>
          <div class="crc-form-tabularrow">
            <label class="crm-from-label">Degree</label>
            <crux-text-component cx-prop-label="Degree"><div class="cxElementValue"><lyte-input><div class="lyteField"><input type="text" name="98597000000269526_1"></div></lyte-input></div></crux-text-component>
          </div>
        </div>
        <div class="crc-form-sec Experience_Details">
          <div class="crc-form-tabularrow">
            <label class="crm-from-label">Occupation / Title</label>
            <crux-text-component cx-prop-label="Occupation / Title"><div class="cxElementValue"><lyte-input><div class="lyteField"><input type="text" name="98597000000269534_1"></div></lyte-input></div></crux-text-component>
          </div>
          <div class="crc-form-tabularrow">
            <label class="crm-from-label">Company</label>
            <crux-text-component cx-prop-label="Company"><div class="cxElementValue"><lyte-input><div class="lyteField"><input type="text" name="98597000000269535_1"></div></lyte-input></div></crux-text-component>
          </div>
          <div class="crc-form-tabularrow">
            <label class="crm-from-label">Summary</label>
            <crux-textarea-component cx-prop-label="Summary"><div class="cxElementValue"><lyte-input><div class="lyteField"><textarea name="98597000000269536_1"></textarea></div></lyte-input></div></crux-textarea-component>
          </div>
        </div>
      </form></body></html>`,
    }),
  );
  await page.goto("https://pitchcatalyst.zohorecruit.in/jobs/Careers/98597000000317007/Node-JS-Developer");
  await startExtension(page);

  await expect(page.locator('input[name="rec-form_98597000000003165"]')).toHaveValue("Vishal");
  await expect(page.locator('input[name="rec-form_98597000000003167"]')).toHaveValue("Sharma");
  await expect(page.locator('input[name="rec-form_98597000000003169"]')).toHaveValue("vishal.sharma@sifars.com");
  await expect(page.locator('input[name="rec-form_98597000000003171"]')).toHaveValue("9876543210");
  await expect(page.locator("#inputId")).toHaveValue("Ludhiana");
  // Bare numeric digits for maxlength="16" Zoho number inputs (never truncated currency strings)
  await expect(page.locator('input[name="rec-form_98597000000003191"]')).toHaveValue("600000");
  await expect(page.locator('input[name="rec-form_98597000000003193"]')).toHaveValue("0");
  await expect(page.locator('textarea[name="rec-form_98597000000316001"]')).toHaveValue("Within 30 days of offer");
  await expect(page.locator('input[name="rec-form_98597000000316002"]')).toHaveValue(/Test answer: This is an onsite job in New Delhi/);
  // Repeating Education & Experience subforms
  await expect(page.locator('input[name="98597000000269524_1"]')).toHaveValue("Lovely Professional University");
  await expect(page.locator('input[name="98597000000269526_1"]')).toHaveValue("B.Tech in Computer Science and Engineering");
  await expect(page.locator('input[name="98597000000269534_1"]')).toHaveValue("Software Engineer Intern");
  await expect(page.locator('input[name="98597000000269535_1"]')).toHaveValue("Sifars");
  // Zero "(question unclear)" rows
  await expect(page.locator("#dot-apply-panel-host .row").filter({ hasText: "(question unclear)" })).toHaveCount(0);
});

test("v2.1: Google Forms ARIA radios/listbox, one-click auto-expand history rows, smart picklist AI fallback, and Enter-to-ask", async ({ page }) => {
  await page.route("https://docs.google.com/forms/d/e/1FAIpQLSTest/viewform", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><head><title>Application Form - Acme Tech</title></head><body>
      <form>
        <div role="listitem">
          <div role="heading" aria-level="3">Full Name</div>
          <input type="text" aria-label="Full Name" required>
        </div>
        <div role="listitem">
          <div role="heading" aria-level="3">Are you willing to relocate?</div>
          <div role="radiogroup" aria-label="Are you willing to relocate?">
            <div role="radio" aria-label="Yes" aria-checked="false" onclick="this.parentElement.querySelectorAll('[role=radio]').forEach(x=>x.setAttribute('aria-checked','false'));this.setAttribute('aria-checked','true')">Yes</div>
            <div role="radio" aria-label="No" aria-checked="false" onclick="this.parentElement.querySelectorAll('[role=radio]').forEach(x=>x.setAttribute('aria-checked','false'));this.setAttribute('aria-checked','true')">No</div>
          </div>
        </div>
        <div role="listitem">
          <label for="cjt">Current Job Title</label>
          <select id="cjt" name="current_job_title">
            <option value="">-None-</option>
            <option value="Fresher">Fresher</option>
            <option value="Junior Full Stack Developer">Junior Full Stack Developer</option>
            <option value="Project-Manager">Project-Manager</option>
          </select>
        </div>
        <div class="Educational_Details">
          <button type="button" class="tabular-group-add" onclick="if(!this.parentElement.querySelector('input')){const d=document.createElement('div');d.className='crc-form-tabularrow';d.innerHTML='<label>Institute / School</label><input type=text name=98597000000269524_1>';this.parentElement.appendChild(d);}">Add</button>
        </div>
        <div class="mystery-wrap"><textarea id="mystery2" name="rec-form_43360000008888888" required></textarea></div>
      </form></body></html>`,
    }),
  );
  await page.goto("https://docs.google.com/forms/d/e/1FAIpQLSTest/viewform");
  await startExtension(page);

  await expect(page.locator('input[aria-label="Full Name"]')).toHaveValue("Vishal Sharma");
  // ARIA radiogroup Yes selected cleanly
  await expect(page.locator('[role="radio"][aria-label="Yes"]')).toHaveAttribute("aria-checked", "true");
  // Custom employer Current Job Title fell back to AI instead of failing red
  await expect(page.locator("#cjt")).not.toHaveValue("");
  // Enter inside custom-question input triggers Ask dot immediately
  const mysteryRow = page.locator("#dot-apply-panel-host .row").filter({ hasText: "(question unclear)" });
  const customInput = mysteryRow.locator("input.customq");
  await customInput.fill("Why Acme Tech?");
  await customInput.press("Enter");
  await expect(page.locator("#mystery2")).toHaveValue(/Test answer: Why Acme Tech/);
});

test("v2.3: Zoho portal Skill Set clicks document-level ul.skl-suggested-skill items and searchable dropdowns type into popup search input", async ({ page }) => {
  await page.route("https://skills-drop.zohorecruit.in/jobs/Careers/98597000000317099/Test-Role", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><head><title>Test Co - Node.JS Developer</title></head><body>
      <form>
        <div class="crc-form-row">
          <label class="crm-from-label">Country</label>
          <div class="select2-container">
            <button type="button" role="combobox" id="country-combo" aria-haspopup="listbox">Select country</button>
          </div>
        </div>
        <div class="crc-form-row">
          <label class="crm-from-label">Skill Set</label>
          <rec-skills-component cx-prop-label="Skill Set">
            <skills-tag>
              <ul class="skl-selected-skill">
                <li><input type="text" id="addSkills" class="skillset-input" name="-add-skills" placeholder="Search and add skills"></li>
              </ul>
            </skills-tag>
          </rec-skills-component>
        </div>
      </form>
      <div id="country-portal" class="select2-results__options" style="display:none">
        <input type="text" class="select2-search__field" id="country-search">
        <ul id="country-list"></ul>
      </div>
      <div id="skill-portal" style="display:none"><ul class="skl-suggested-skill"></ul></div>
      <script>
        const countries = ["Australia","Brazil","Canada","France","Germany","India","Japan","United Kingdom","United States"];
        const cBtn = document.getElementById("country-combo");
        const cPortal = document.getElementById("country-portal");
        const cSearch = document.getElementById("country-search");
        const cList = document.getElementById("country-list");
        function renderCountries(q) {
          cList.innerHTML = "";
          const shown = q ? countries.filter(x => x.toLowerCase().includes(q.toLowerCase())) : countries.slice(0, 3);
          for (const c of shown) {
            const li = document.createElement("li");
            li.className = "select2-results__option";
            li.textContent = c;
            li.onclick = () => { cBtn.textContent = c; cPortal.style.display = "none"; };
            cList.appendChild(li);
          }
        }
        cBtn.onclick = () => { cPortal.style.display = "block"; renderCountries(""); };
        cSearch.addEventListener("input", () => renderCountries(cSearch.value));

        const masterSkills = ["React","TypeScript","JavaScript","Node.js","PostgreSQL","MongoDB"];
        const sInp = document.getElementById("addSkills");
        const sPortal = document.getElementById("skill-portal");
        const sUl = sPortal.querySelector("ul");
        const selectedUl = document.querySelector("ul.skl-selected-skill");
        sInp.addEventListener("input", () => {
          const q = sInp.value.trim().toLowerCase();
          sUl.innerHTML = "";
          if (!q) { sPortal.style.display = "none"; return; }
          const hits = masterSkills.filter(x => x.toLowerCase().includes(q));
          if (!hits.length) { sPortal.style.display = "none"; return; }
          sPortal.style.display = "block";
          for (const h of hits) {
            const li = document.createElement("li");
            li.setAttribute("role", "button");
            li.textContent = h;
            li.onclick = () => {
              const chip = document.createElement("li");
              chip.className = "skl-selected-skill-li skl-master";
              chip.innerHTML = "<span>" + h + "</span>";
              selectedUl.insertBefore(chip, selectedUl.lastElementChild);
              sInp.value = "";
              sPortal.style.display = "none";
            };
            sUl.appendChild(li);
          }
        });
      </script></body></html>`,
    }),
  );
  await page.goto("https://skills-drop.zohorecruit.in/jobs/Careers/98597000000317099/Test-Role");
  await page.addScriptTag({ path: path.join(__dirname, "../core.js") });

  const out = await page.evaluate(async () => {
    const core = (globalThis as any).DotCore;
    const fields = core.scan();
    const prof = {
      country: "India",
      current_address: { city: "Mohali", state: "Punjab", country: "India" },
      skills: ["React", "TypeScript", "JavaScript", "Node.js", "PostgreSQL", "MongoDB"],
    };
    const items = core.plan(fields, prof, {});
    for (const it of items) {
      if (it.status === "fill") await core.apply(it);
    }
    return {
      country: document.getElementById("country-combo")?.textContent?.trim(),
      chips: [...document.querySelectorAll("ul.skl-selected-skill li.skl-selected-skill-li span")].map((s) => s.textContent?.trim()),
    };
  });
  expect(out.country).toBe("India");
  expect(out.chips).toEqual(["React", "TypeScript", "JavaScript", "Node.js", "PostgreSQL", "MongoDB"]);
});
