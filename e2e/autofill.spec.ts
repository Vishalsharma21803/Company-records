/* Apply Assistant extension API (test schema only; see playwright.config.ts + worker/seed.py guard). */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { login } from "./helpers";

async function token(page: Page) {
  await login(page);
  await page.goto("/settings");
  page.once("dialog", (d) => d.accept());   // "Make a new token?" once one exists
  await page.getByTestId("token-btn").click();
  const t = (await page.getByTestId("new-token").textContent())!.trim();
  expect(t).toMatch(/^cr_/);
  return t;
}
const H = (t: string) => ({ authorization: `Bearer ${t}`, cookie: "" });
async function jobs(request: APIRequestContext, page: Page) {
  const r = await page.request.get("/api/jobs"); expect(r.ok()).toBeTruthy();
  const j = await r.json(); return (j.jobs ?? j) as { id: string; stage: string; url: string; company: string; company_name?: string; title: string }[];
}

test("A1 every new extension route rejects requests without the token", async ({ request }) => {
  const none = { cookie: "" };
  expect((await request.get("/api/autofill/match?q=bain", { headers: none })).status()).toBe(401);
  expect((await request.get("/api/autofill/resume", { headers: none })).status()).toBe(401);
  expect((await request.post("/api/autofill/applied", { headers: none, data: { job_id: "11111111-1111-4111-8111-111111111111" } })).status()).toBe(401);
  expect((await request.post("/api/autofill/capture", { headers: none, data: { page_url: "https://x.com/a", fields: [] } })).status()).toBe(401);
  expect((await request.post("/api/autofill/answers", { headers: { ...none, authorization: "Bearer cr_nope" }, data: { questions: [{ id: "q", question: "Why?" }] } })).status()).toBe(401);
});

test("A2 match: page URL finds the job; search finds it by company", async ({ page, request }) => {
  const t = await token(page);
  const all = await jobs(request, page);
  const job = all.find((j) => j.stage === "ready" && j.url)!;
  expect(job, "a ready job with a URL in the fixtures").toBeTruthy();
  const m = await (await request.get(`/api/autofill/match?url=${encodeURIComponent(job.url)}&title=${encodeURIComponent(job.title)}`, { headers: H(t) })).json();
  expect(m.confident).toBe(true);
  expect(m.matches[0].id).toBe(job.id);
  expect(m.matches[0].platform).toBe("LinkedIn");
  const s = await (await request.get(`/api/autofill/match?q=bain`, { headers: H(t) })).json();
  expect(s.matches.length).toBeGreaterThan(0);
  expect(s.matches.every((x: { company: string; title: string }) => /bain/i.test(x.company + x.title))).toBe(true);
  const none = await (await request.get(`/api/autofill/match?url=${encodeURIComponent("https://unrelated.example.org/careers/zz")}`, { headers: H(t) })).json();
  expect(none.confident).toBe(false);
  expect((await request.get(`/api/autofill/match?url=not-a-url`, { headers: H(t) })).status()).toBe(400);
});

test("A3 resume: the job's PDF, else the default resume", async ({ page, request }) => {
  const t = await token(page);
  const job = (await jobs(request, page)).find((j) => j.stage === "ready")!;
  const r = await request.get(`/api/autofill/resume?job_id=${job.id}`, { headers: H(t) });
  expect(r.status()).toBe(200);
  expect(r.headers()["content-type"]).toBe("application/pdf");
  expect(decodeURIComponent(r.headers()["x-filename"])).toMatch(/^vishal_sharma_.*\.pdf$/);
  expect(r.headers()["x-resume-source"]).toBe("job");
  expect((await r.body()).subarray(0, 5).toString()).toBe("%PDF-");
  const d = await request.get(`/api/autofill/resume`, { headers: H(t) });
  expect(d.status()).toBe(200);
  expect(d.headers()["x-resume-source"]).toBe("default");
  const bad = await request.get(`/api/autofill/resume?job_id=not-a-uuid`, { headers: H(t) });
  expect(bad.headers()["x-resume-source"]).toBe("default");
});

test("A4 Mark applied moves a job forward once and never backwards", async ({ page, request }) => {
  const t = await token(page);
  const job = (await jobs(request, page)).find((j) => j.stage === "ready")!;
  const a = await (await request.post("/api/autofill/applied", { headers: H(t), data: { job_id: job.id, page_url: "https://example.com/apply" } })).json();
  expect(a).toEqual({ stage: "applied", changed: true });
  const again = await (await request.post("/api/autofill/applied", { headers: H(t), data: { job_id: job.id } })).json();
  expect(again).toEqual({ stage: "applied", changed: false });
  const j = (await jobs(request, page)).find((x) => x.id === job.id) as unknown as { stage: string; applied_at: string | null };
  expect(j.stage).toBe("applied");
  expect(j.applied_at).toBeTruthy();
  const detail = await (await page.request.get(`/api/jobs/${job.id}`)).json();
  expect(detail.events.filter((e: { actor: string; type: string }) => e.actor === "extension" && e.type === "stage")).toHaveLength(1);
  expect((await request.post("/api/autofill/applied", { headers: H(t), data: { job_id: "nope" } })).status()).toBe(400);
  expect((await request.post("/api/autofill/applied", { headers: H(t), data: { job_id: "11111111-1111-4111-8111-111111111111" } })).status()).toBe(404);
});

test("A5 Capture for dot stores form structure only", async ({ page, request }) => {
  const t = await token(page);
  const fields = [{ label: "Notice period", type: "select", kind: "notice", name: "np", required: true, options: ["Immediate", "1 Month"], html: "<select name=\"np\"></select>" }];
  const r = await request.post("/api/autofill/capture", { headers: H(t), data: { page_url: "https://www.naukri.com/job-listings-x?src=abc&token=secret", job_id: null, fields } });
  expect(r.status(), await r.text()).toBe(200);
  expect((await r.json()).id).toMatch(/^[0-9a-f-]{36}$/);
  const tooBig = await request.post("/api/autofill/capture", { headers: H(t), data: { page_url: "https://x.com", fields: [{ label: "x".repeat(600), type: "text" }] } });
  expect(tooBig.status()).toBe(400);
});

test("A6 answers endpoint validates input before any AI call", async ({ page, request }) => {
  const t = await token(page);
  expect((await request.post("/api/autofill/answers", { headers: H(t), data: { questions: [] } })).status()).toBe(400);
  expect((await request.post("/api/autofill/answers", { headers: H(t), data: { questions: [{ id: "q", question: "x" }] } })).status()).toBe(400);
});

test("A7 original resume link saves in Settings and is served by /api/autofill/profile", async ({ page, request }) => {
  const t = await token(page);
  const link = "https://drive.google.com/file/d/19zu3k-g46CLwuyBZKdQYxfNEHVFUsuTs/view?usp=sharing";
  await page.getByTestId("p-resume_link").fill(link);
  await page.getByTestId("profile-save").click();
  await expect(page.getByText("Details saved")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("p-resume_link")).toHaveValue(link);
  const prof = await (await request.get("/api/autofill/profile", { headers: H(t) })).json();
  expect(prof.profile.resume_link).toBe(link);
});

test("manual Ask dot returns an answer for the company-interest prompt", async ({ page }) => {
  test.skip(!process.env.GEMINI_API_KEY && process.env.DOT_LIVE_TEST !== "1", "needs the dot worker (DOT_LIVE_TEST=1) or GEMINI_API_KEY");
  test.setTimeout(90_000);
  await login(page);
  const jobs = await (await page.request.get("/api/jobs")).json();
  const job = jobs.find((item: { company?: string; company_name?: string }) => /bain/i.test(item.company || item.company_name || "")) || jobs[0];
  const response = await page.request.post("/api/autofill/answers", { data: {
    manual: true, job_id: job.id, questions: [
      { id: "interest", question: "What interests you about working for this company?", max_length: 320 },
    ],
  } });
  expect(response.ok(), await response.text()).toBeTruthy();
  const body = await response.json();
  expect(body.answers).toHaveLength(1);
  expect(body.answers[0].answer.length).toBeGreaterThan(40);
  expect(body.answers[0].answer.length).toBeLessThanOrEqual(320);
  expect(body.answers[0].warning).toBeUndefined();
});

test("A8 match: external ATS page matches via company/title/host_company, returns ready_jobs, and uses recent Apply click", async ({ page, request }) => {
  const t = await token(page);
  const all = await jobs(request, page);
  const bain = all.find((j) => /bain/i.test(j.company || j.company_name || ""))!;
  expect(bain).toBeTruthy();

  // External ATS URL (not the saved LinkedIn URL) still matches confidently via page company + title
  const extMatch = await (await request.get(
    `/api/autofill/match?url=${encodeURIComponent("https://bain.wd5.myworkdayjobs.com/en-US/Careers/job/Gurugram/Apply")}&company=${encodeURIComponent("Bain & Company")}&job_title=${encodeURIComponent(bain.title)}&host_company=bain`,
    { headers: H(t) },
  )).json();
  expect(extMatch.confident).toBe(true);
  expect(extMatch.matches[0].id).toBe(bain.id);
  expect(Array.isArray(extMatch.ready_jobs)).toBe(true);

  // Clicking Apply on the dashboard records last_apply_click and surfaces the job on opaque external forms
  const clickRes = await page.request.post(`/api/jobs/${bain.id}/apply-click`);
  expect(clickRes.ok()).toBeTruthy();
  const opaque = await (await request.get(
    `/api/autofill/match?url=${encodeURIComponent("https://smartapply.indeed.com/beta/indeedapply/form/questions-module/questions/3")}&title=${encodeURIComponent("Indeed Apply")}`,
    { headers: H(t) },
  )).json();
  expect(opaque.matches[0]?.id).toBe(bain.id);
});

test("A9 answers guard: blocks opaque field IDs, CAPTCHAs, and sensitive personal facts without calling AI", async ({ page, request }) => {
  const t = await token(page);
  const r = await request.post("/api/autofill/answers", {
    headers: H(t),
    data: {
      page_url: "https://5dvdc.zohorecruit.in/jobs/Careers/43360000004846702/Jr-Frontend-Engineer",
      questions: [
        { id: "q0", question: "rec form 43360000001500311" },
        { id: "q1", question: "Date of Birth Year" },
        { id: "q2", question: "Marital Status" },
        { id: "q3", question: "PAN ID (Format: AAAAA####A)" },
        { id: "q4", question: "Solve the math problem shown in the image to continue." },
      ],
    },
  });
  expect(r.status(), await r.text()).toBe(200);
  const body = await r.json();
  expect(body.answers).toHaveLength(5);
  for (const a of body.answers) {
    expect(a.answer).toBe("");
    expect(a.warning).toBeTruthy();
  }
});
