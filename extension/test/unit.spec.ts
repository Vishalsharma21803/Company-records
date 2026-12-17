/* eslint-disable @typescript-eslint/no-explicit-any -- test code reads untyped page globals (DotCore, __state, chrome stubs) */
/* Unit tests for the rules engine (plan §6.1): label classifier, option matcher, value formatting. Runs core.js in a blank page. */
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { PROFILE, startExtension } from "./harness";

const core = fs.readFileSync(path.join(__dirname, "../core.js"), "utf8");
type K = string | null;
// [label, widget kind, expected class]. null = not a profile field (goes to the AI or is left for Vishal).
const LABELS: [string, string, K][] = [
  ["First Name", "text", "first_name"], ["First name*", "text", "first_name"], ["Given Name(s)", "text", "first_name"], ["Legal first name", "text", "first_name"],
  ["Last Name", "text", "last_name"], ["Surname", "text", "last_name"], ["Family Name", "text", "last_name"], ["Middle Name", "text", "middle_name"],
  ["Full name ✱", "text", "full_name"], ["Name", "text", "full_name"], ["Your Name", "text", "full_name"], ["Legal Name", "text", "full_name"], ["Candidate Name", "text", "full_name"],
  ["Name as per Aadhaar", "text", "full_name"], ["Preferred name", "text", "preferred_name"], ["What's the name you'd prefer us to use?", "text", "preferred_name"],
  ["Email", "text", "email"], ["Email Address", "text", "email"], ["E-mail ID", "text", "email"], ["Email address", "select", "email"],
  ["Phone", "text", "phone"], ["Phone Number", "text", "phone"], ["Mobile Number", "text", "phone"], ["Mobile phone number", "text", "phone"], ["Contact Number", "text", "phone"],
  ["Cellular Number", "text", "phone"], ["WhatsApp number", "text", "phone"], ["Phone country code", "select", "phone_code"], ["Country Phone Code", "combobox", "phone_code"],
  ["Phone Device Type", "combobox", "phone_type"],
  ["LinkedIn Profile", "text", "linkedin"], ["LinkedIn URL", "text", "linkedin"], ["Linkedin profile link", "text", "linkedin"], ["GitHub URL", "text", "github"], ["Github Profile", "text", "github"],
  ["Portfolio URL", "text", "portfolio"], ["Personal website", "text", "portfolio"], ["Website, Blog, or Portfolio", "text", "portfolio"], ["Twitter URL", "text", "twitter"], ["LeetCode profile", "text", "twitter"],
  ["Resume link", "text", "resume_link"], ["Resume URL", "text", "resume_link"], ["CV link", "text", "resume_link"], ["CV URL", "text", "resume_link"],
  ["Resume / CV Link", "text", "resume_link"], ["Link to your resume", "text", "resume_link"], ["Google Drive link for your resume", "text", "resume_link"],
  ["Resume (Google Drive)", "text", "resume_link"], ["Please share your resume link", "text", "resume_link"], ["Paste your CV link here", "textarea", "resume_link"],
  ["Portfolio / Resume link", "text", "portfolio"], ["LinkedIn / Resume URL", "text", "linkedin"], ["Cover letter link", "text", "cover_letter_file"],
  ["Other URL", "text", "portfolio"], ["Other link", "text", "portfolio"], ["Resume link", "file", "resume"], ["Resume link", "select", null],
  ["Have you attached a link to your resume?", "text", null], ["Why did you include that link in your resume?", "textarea", null],
  ["City", "text", "city"], ["Current City", "text", "city"], ["Current Location", "text", "city"], ["Location (City)", "combobox", "city"], ["Location", "text", "city"], ["Preferred location", "text", "city"],
  ["City, State", "text", "city"], ["Where are you currently based?", "text", "city"], ["State", "text", "state"], ["State/Province", "select", "state"], ["Country", "select", "country"],
  ["Country/Region", "select", "country"], ["Country of Residence", "select", "country"], ["What is your current country of residence?", "combobox", "country"], ["Nationality", "select", "country"],
  ["Postal Code", "text", "pincode"], ["Pincode", "text", "pincode"], ["ZIP", "text", "pincode"], ["Address", "text", "address"], ["Street address", "text", "address"],
  ["Date of Birth", "date", "dob"], ["DOB", "text", "dob"],
  ["College/University", "text", "college"], ["University", "text", "college"], ["Name of Institute", "text", "college"], ["School", "text", "college"],
  ["Degree", "select", "degree"], ["Highest Qualification", "select", "degree"], ["What is the highest level of education you have completed?", "select", "degree"], ["Education level", "select", "degree"],
  ["Major", "text", "major"], ["Field of Study", "text", "major"], ["Specialization", "select", "major"], ["Branch", "text", "major"],
  ["Graduation Year", "select", "grad_year"], ["Year of Passing", "select", "grad_year"], ["Passing year", "text", "grad_year"], ["Batch", "select", "grad_year"],
  ["CGPA", "text", "cgpa"], ["GPA", "text", "cgpa"], ["Percentage / CGPA", "text", "cgpa"],
  ["Notice Period", "select", "notice"], ["Notice period (in days)", "number", "notice"], ["What is your notice period?", "radio", "notice"], ["How soon can you join?", "select", "notice"],
  ["What is the notice period in your current employment?", "combobox", "notice"],
  ["Date Available", "date", "start_date"], ["Earliest start date", "date", "start_date"], ["When can you start?", "text", "start_date"], ["Expected joining date", "date", "start_date"],
  ["Current CTC", "text", "current_ctc"], ["Current CTC (in LPA)", "text", "current_ctc"], ["Current Salary (INR)", "text", "current_ctc"], ["CTC", "text", "current_ctc"], ["Last drawn salary", "text", "current_ctc"],
  ["Mention your current CTC", "text", "current_ctc"], ["Expected CTC", "text", "expected_ctc"], ["Mention your expected ctc", "text", "expected_ctc"], ["Expected CTC (Lacs)", "text", "expected_ctc"],
  ["Expected Salary (INR)", "text", "expected_ctc"], ["Salary expectations", "text", "expected_ctc"], ["Desired Pay", "text", "expected_ctc"], ["Salary Range", "text", "expected_ctc"],
  ["What is your expected salary per annum (INR)?", "text", "expected_ctc"],
  ["Total Experience", "text", "total_exp"], ["Total Years of Experience", "text", "total_exp"], ["Years of experience", "number", "total_exp"], ["Experience", "select", "total_exp"],
  ["How many years of total work experience do you have?", "number", "total_exp"], ["How many years of work experience do you have with React.js?", "text", null],
  ["Current Company", "text", "current_company"], ["Company name", "text", "current_company"], ["Current Employer", "text", "current_company"], ["Company", "text", "current_company"],
  ["Current Designation", "text", "current_title"], ["Job Title", "text", "current_title"], ["Title", "text", "current_title"], ["Headline", "text", "current_title"],
  ["Start date month", "combobox", "exp_date"], ["End date year", "text", "exp_date"], ["From Year", "text", "exp_date"],
  ["Are you willing to relocate?", "select", "relocate"], ["Are you open to relocating to Bengaluru?", "combobox", "relocate"],
  ["Will you be able to reliably commute or relocate to Gurugram, Haryana for this job?", "radio", "relocate"],
  ["Are you comfortable commuting to this job's location?", "radio", "onsite_ok"], ["Are you comfortable working from office 5 days a week?", "select", "onsite_ok"], ["Are you okay with working on-site?", "radio", "onsite_ok"],
  ["Are you legally authorized to work in India?", "select", "work_auth"], ["Are you legally authorized to work in the United States?", "radio", "work_auth"], ["Do you have the right to work in the UK?", "radio", "work_auth"],
  ["Will you now or in the future require sponsorship for a visa to remain in your current location?", "combobox", "sponsorship"], ["Do you require visa sponsorship?", "radio", "sponsorship"],
  ["Gender", "combobox", "gender"], ["Sex", "radio", "gender"], ["Pronouns", "select", "pronouns"], ["Disability Status", "select", "disability"], ["Do you have a disability?", "radio", "disability"],
  ["Veteran Status", "combobox", "veteran"], ["Are you Hispanic/Latino?", "combobox", "race"], ["Race/Ethnicity", "select", "race"],
  ["How did you hear about us?", "select", "hear_about"], ["How Did You Hear About Us?", "combobox", "hear_about"], ["Where did you find this job?", "select", "hear_about"],
  ["Who referred you for this position?", "text", "referred_by"], ["Referred by", "text", "referred_by"], ["Are you currently employed?", "radio", "currently_employed"],
  ["Languages known", "text", "languages"], ["Key Skills", "text", "skills"], ["Technical skills", "text", "skills"],
  ["Resume/CV", "file", "resume"], ["Attach", "file", "resume"], ["Upload resume", "file", "resume"], ["Cover Letter", "file", "cover_letter_file"], ["Photo", "file", "file_other"],
  ["I agree to the privacy policy", "checkbox", "consent"], ["I have read and consent to the terms and conditions", "checkbox", "consent"], ["Current role", "checkbox", null],
  // things that must NOT get a profile value
  ["Are you subject to any employment agreements and/or post-employment restrictions with your current or former employer?", "combobox", null],
  ["Have you previously worked at or consulted for GitLab?", "combobox", null], ["Do you have a relative/ family member working currently in Groww?", "combobox", null],
  ["Do you reside in the United States or Canada?", "combobox", null], ["What is your GitLab username?", "text", null], ["Why do you want to work here?", "textarea", null],
  ["Why should you be hired for this role?", "textarea", null], ["Describe a challenging project you worked on.", "textarea", null], ["Summary", "textarea", null],
  ["SMS", "radio", null], ["Current Career Stage", "combobox", null], ["Current Industry", "combobox", "industries"], ["Do you have a two-wheeler?", "radio", null], ["Are you at least 18 years of age?", "radio", null],
  ["What interests you about working for this company?", "textarea", null], ["Message to the Hiring Team", "textarea", null], ["Do you have a laptop with a working internet connection?", "textarea", null],
  ["Please describe your current company's tech stack", "textarea", null], ["Which phone do you use?", "radio", null], ["Have you worked with a company in our city?", "radio", null],
];

const OPTIONS: [string[], string, string, string | null][] = [
  [["Yes", "No"], "Yes", "relocate", "Yes"], [["YES", "NO"], "No", "sponsorship", "NO"], [["true", "false"], "Yes", "work_auth", "true"],
  [["Male", "Female", "Prefer not to say"], "Male", "gender", "Male"], [["Female", "Male", "Non-binary"], "Male", "gender", "Male"], [["Man", "Woman"], "Male", "gender", "Man"],
  [["Male", "Female", "Decline To Self Identify"], "Prefer not to say", "race", "Decline To Self Identify"], [["Yes", "No", "I don't wish to answer"], "Prefer not to say", "race", "I don't wish to answer"],
  [["I am not a protected veteran", "I identify as one or more of the classifications of a protected veteran", "I don't wish to answer"], "No", "veteran", "I am not a protected veteran"],
  [["Yes, I have a disability", "No, I do not have a disability", "I do not want to answer"], "No", "disability", "No, I do not have a disability"],
  [["Immediate", "15 Days or less", "1 Month", "2 Months", "3 Months"], "30 days", "notice", "1 Month"], [["Immediate Joiner", "0-15 days", "15-30 days", "30-60 days", "More than 60 days"], "30 days", "notice", "15-30 days"],
  [["Immediate", "Up to 1 month", "1-2 months", "3 months"], "30 days", "notice", "Up to 1 month"], [["Serving notice", "Less than 15 days", "1 month", "2 months"], "30", "notice", "1 month"],
  [["0-1 years", "1-3 years", "3-5 years", "5+ years"], "1", "total_exp", "0-1 years"], [["Fresher", "1 year", "2 years", "3 years"], "1", "total_exp", "1 year"],
  [["Secondary(10th Pass)", "Higher Secondary(12th Pass)", "Diploma", "Bachelor's", "Master's"], "B.Tech in Computer Science and Engineering", "degree", "Bachelor's"],
  [["12th Pass", "Graduate", "Post Graduate"], "B.Tech in Computer Science and Engineering", "degree", "Graduate"], [["12th", "Graduate", "B.Tech/B.E.", "MCA"], "B.Tech in Computer Science and Engineering", "degree", "B.Tech/B.E."],
  [["Germany (+49)", "India (+91)", "United States (+1)"], "+91", "phone_code", "India (+91)"], [["Afghanistan", "India", "Indonesia"], "India", "country", "India"],
  [["Job Board", "LinkedIn", "Company Website", "Employee Referral"], "LinkedIn", "hear_about", "LinkedIn"], [["Company Website", "Indeed", "Referral", "Other"], "Wellfound", "hear_about", "Other"],
  [["Mobile", "Landline"], "Mobile", "phone_type", "Mobile"], [["Yes, I can make the commute", "Yes, I am planning to relocate", "Yes, but I need relocation assistance", "No"], "Yes", "relocate", "Yes, I am planning to relocate"],
  [["2024", "2025", "2026"], "2026", "grad_year", "2026"], [["Plan, Huesca, Spain", "Planá, Czechia"], "Ludhiana", "city", null], [["Ludhiāna, Ludhiana, Punjab, IND", "Ludhiana, Punjab, IND"], "Ludhiana, Punjab", "city", "Ludhiana, Punjab, IND"],
  [["Naya Gaon (Mohali), NA, Mohali, Punjab, India - 160103", "Kharar, NA, Mohali, Punjab, India - 140301", "Mohali, Dhanora, Gadchiroli, Maharashtra, India - 442606", "Sahauran, Sahauran, Mohali, Punjab, India - 140301"], "Mohali", "city", null],
  [["Naya Gaon (Mohali), NA, Mohali, Punjab, India - 160103", "Mohali, Punjab, India"], "Mohali", "city", "Mohali, Punjab, India"],
  [["Mohali, Ajitgarh, Punjab, IND", "Morinda, Punjab, IND"], "Mohali, Punjab", "city", "Mohali, Ajitgarh, Punjab, IND"],
  [["Yes - I consent to receiving text messages", "No - I do not consent to receiving text messages"], "No", null as never, "No - I do not consent to receiving text messages"],
  [["Option A", "Option B"], "Something unrelated", null as never, null],
];

test.beforeEach(async ({ page }) => { await page.setContent("<!doctype html><body></body>"); await page.addScriptTag({ content: core }); });

test(`classifier: ${LABELS.length} real labels`, async ({ page }) => {
  const got = await page.evaluate((labels) => labels.map(([label, kind]) => (globalThis as any).DotCore.classify({ label, kind, name: "", autocomplete: "", automation: "" })), LABELS);
  const wrong = LABELS.map(([l, k, want], i) => [l, k, want, got[i]]).filter(([, , want, g]) => want !== g);
  expect(wrong, wrong.map((w) => `${w[0]} [${w[1]}] want ${w[2]} got ${w[3]}`).join("\n")).toEqual([]);
});

test(`option matcher: ${OPTIONS.length} cases`, async ({ page }) => {
  const got = await page.evaluate((cases) => cases.map(([opts, want, kind]) => { const i = (globalThis as any).DotCore.matchOption(opts, want, kind); return i < 0 ? null : opts[i]; }), OPTIONS);
  const wrong = OPTIONS.map((c, i) => [c[1], c[2], c[3], got[i]]).filter(([, , w, g]) => w !== g);
  expect(wrong, wrong.map((w) => `${w[0]} (${w[1]}) want ${w[2]} got ${w[3]}`).join("\n")).toEqual([]);
});

test("value formatting: phone, CTC in rupees vs lakhs, notice days, experience, dates", async ({ page }) => {
  const v = await page.evaluate((p) => {
    const C = (globalThis as any).DotCore; const f = (label: string, kind = "text", extra = {}) => ({ label, kind, el: { type: kind }, ...extra });
    return {
      phoneWithCode: C.valueFor("phone", p, f("Phone"), { hasPhoneCode: true }), phoneAlone: C.valueFor("phone", p, f("Phone")), phone10: C.valueFor("phone", p, f("Mobile (10 digit)")),
      phoneMax10: C.valueFor("phone", p, f("Mobile", "text", { maxLength: 10 })),
      ctcLpa: C.valueFor("current_ctc", p, f("Current CTC (in LPA)")), ectcLpa: C.valueFor("expected_ctc", p, f("Expected CTC (LPA)")), ectcLacs: C.valueFor("expected_ctc", p, f("Expected CTC (Lacs)")),
      ectcInr: C.valueFor("expected_ctc", p, f("Expected salary (INR)")), ectcNum: C.valueFor("expected_ctc", p, f("Expected", "number")), ectcText: C.valueFor("expected_ctc", p, f("Salary expectations")),
      noticeDays: C.valueFor("notice", p, f("Notice period (in days)")), noticeText: C.valueFor("notice", p, f("Notice period")),
      expYears: C.valueFor("total_exp", p, f("Total experience (years)")), expMonths: C.valueFor("total_exp", p, f("Total experience in months", "number")), expText: C.valueFor("total_exp", p, f("Experience")),
      cityLoc: C.valueFor("city", p, f("Current location")), city: C.valueFor("city", p, f("City")), state: C.valueFor("state", p, f("State")),
      gradDate: C.valueFor("grad_year", p, f("Graduation date", "date")), startDate: C.valueFor("start_date", p, f("Date available", "date")),
      cgpa: C.valueFor("cgpa", p, f("CGPA")), pct: C.valueFor("cgpa", p, f("Percentage")), sponsor: C.valueFor("sponsorship", p, f("Sponsorship")),
      authIndia: C.valueFor("work_auth", p, f("Authorized to work in India?")), authUS: C.valueFor("work_auth", p, f("Authorized to work in the US?")),
      portfolioOther: C.valueFor("portfolio", p, f("Other website")), portfolio: C.valueFor("portfolio", p, f("Portfolio URL")), hear: C.valueFor("hear_about", p, f("How did you hear"), { jobPlatform: "Naukri" }),
    };
  }, PROFILE);
  const in30 = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  expect(v).toEqual({ phoneWithCode: "9876543210", phoneAlone: "+91 9876543210", phone10: "9876543210", phoneMax10: "9876543210", ctcLpa: "0", ectcLpa: "6", ectcLacs: "6",
    ectcInr: "600000", ectcNum: "600000", ectcText: "₹6,00,000 per annum (6 LPA)", noticeDays: "30", noticeText: "30 days", expYears: "1", expMonths: "12", expText: "1 years",
    cityLoc: "Ludhiana, Punjab", city: "Ludhiana", state: "Punjab", gradDate: undefined, startDate: in30, cgpa: "7.8", pct: undefined, sponsor: "No", authIndia: "Yes", authUS: "No",
    portfolioOther: undefined, portfolio: "https://github.com/Vishalsharma21803", hear: "Naukri" });
});

test("label helpers: duplicated LinkedIn legends, required markers", async ({ page }) => {
  const r = await page.evaluate(() => { const C = (globalThis as any).DotCore; return [C.dedupe("Are you comfortable? Are you comfortable?"), C.dedupe("Phone country codePhone country code"), C.clean("Full name ✱"), C.clean("Email *"), C.dedupe("Yes")]; });
  expect(r).toEqual(["Are you comfortable?", "Phone country code", "Full name", "Email", "Yes"]);
});

test("capture sends structure only, never typed values", async ({ page }) => {
  await page.setContent(`<form><label for=a>Email</label><input id=a name=email value="secret@x.com"><label for=b>Why us?</label><textarea id=b>my private answer</textarea>
    <label for=c>Notice</label><select id=c><option>Immediate</option><option selected>1 Month</option></select></form>`);
  await page.addScriptTag({ content: core });
  const cap = await page.evaluate(() => { const C = (globalThis as any).DotCore; return JSON.stringify(C.capture(C.scan(document.body))); });
  expect(cap).not.toContain("secret@x.com"); expect(cap).not.toContain("my private answer");
  expect(JSON.parse(cap).map((f: any) => [f.label, f.kind])).toEqual([["Email", "email"], ["Why us?", "unknown"], ["Notice", "notice"]]);
});

test("resume_link: fills only explicit resume/CV link fields, never portfolio/website/file/mixed, and preserves edits", async ({ page }) => {
  const link = PROFILE.resume_link;
  expect(link).toContain("drive.google.com");

  // 1) Classify edge cases with real DOM attributes (type=url, placeholder, name fallback)
  await page.setContent(`<!doctype html><body><form>
    <label for="r1">Resume Link *</label><input id="r1" type="text" name="resume_link">
    <label for="r2">Link to your CV (Google Drive)</label><input id="r2" type="url" name="cv_url">
    <label for="r3">Resume</label><input id="r3" type="url" name="res_u">
    <label for="r4">Resume / CV</label><input id="r4" type="text" placeholder="Paste Google Drive link">
    <input id="r5" type="text" name="resume_url" placeholder="https://...">
    <label for="p1">Portfolio URL</label><input id="p1" type="url" name="portfolio">
    <label for="p2">Personal website</label><input id="p2" type="url" name="website">
    <label for="p3">Other link</label><input id="p3" type="url" name="other_url">
    <label for="p4">Portfolio / Resume link</label><input id="p4" type="url" name="mixed_url">
    <label for="p5">Cover letter link</label><input id="p5" type="url" name="cl_url">
    <label for="p6">Resume</label><input id="p6" type="text" name="plain_resume_text">
    <label for="f1">Resume link</label><input id="f1" type="file" name="resume_file">
  </form></body>`);
  await page.addScriptTag({ content: core });
  const planned = await page.evaluate((p) => {
    const C = (globalThis as any).DotCore;
    return C.plan(C.scan(), p, {}).map((it: any) => [it.field.el.id, it.kind, it.status, it.value ?? null]);
  }, PROFILE);
  const byId = Object.fromEntries(planned.map(([id, kind, status, value]: any) => [id, { kind, status, value }]));
  for (const id of ["r1", "r2", "r3", "r4", "r5"]) {
    expect(byId[id], id).toEqual({ kind: "resume_link", status: "fill", value: link });
  }
  expect(byId.p1.value).toBe(PROFILE.github);
  expect(byId.p2.value).toBe(PROFILE.github);
  expect(byId.p3.value).toBeNull();
  expect(byId.p4.kind).toBe("portfolio");
  expect(byId.p4.value).not.toBe(link);
  expect(byId.p5.kind).toBe("cover_letter_file");
  expect(byId.p5.value).toBeNull();
  expect(byId.p6.kind).not.toBe("resume_link");
  expect(byId.p6.value).toBeNull();
  expect(byId.f1.kind).toBe("resume");
  expect(byId.f1.status).toBe("pending");

  // 2) Blank resume_link in profile must mark for review (never ask AI)
  const blankPlan = await page.evaluate((p) => {
    const C = (globalThis as any).DotCore;
    return C.plan(C.scan(), { ...p, resume_link: "" }, {}).find((it: any) => it.field.el.id === "r1");
  }, PROFILE);
  expect(blankPlan.status).toBe("check");
  expect(blankPlan.source).toBeNull();

  // 3) Real extension Start fills resume links, leaves other link fields alone, and preserves manual edits on re-Start
  await page.route("https://forms.example.test/apply", (r) => r.fulfill({
    contentType: "text/html",
    body: `<!doctype html><body><form>
      <label for="r1">Google Drive link to your Resume</label><input id="r1" type="url" name="resume_link">
      <label for="other">Other website or link</label><input id="other" type="url" name="other_link">
      <label for="gh">GitHub URL</label><input id="gh" type="url" name="github">
    </form></body>`,
  }));
  await page.goto("https://forms.example.test/apply");
  await startExtension(page);
  await expect(page.locator("#r1")).toHaveValue(link);
  await expect(page.locator("#other")).toHaveValue("");
  await expect(page.locator("#gh")).toHaveValue(PROFILE.github);

  // User overrides with a tailored CV Drive link; re-Start must preserve it
  const tailored = "https://drive.google.com/file/d/custom-tailored-id/view?usp=sharing";
  await page.locator("#r1").fill(tailored);
  await page.evaluate(() => new Promise((res) => (window as any).__listeners[0]({ cmd: "start", rescan: true }, {}, res)));
  await expect(page.locator("#r1")).toHaveValue(tailored);
});
