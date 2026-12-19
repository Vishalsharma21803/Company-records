/* eslint-disable @typescript-eslint/no-explicit-any -- test code reads untyped page globals (DotCore, __state, chrome stubs) */
/* The real unpacked extension in Chromium, against the Playwright-managed dashboard (test schema):
   options page -> token -> Start (service worker) -> fill from the test profile -> resume from the DB -> pick job in the panel -> Mark applied. */
import { expect, test, chromium, type BrowserContext } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { login } from "./helpers";

const EXT = path.join(__dirname, "../extension");
const FIX = path.join(EXT, "test/fixtures/synthetic");
const PORT = 8766;
let server: ChildProcess; let ctx: BrowserContext;

test.beforeAll(async () => {
  server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", FIX], { stdio: "ignore" });
  for (let i = 0; i < 40; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/widgets.js`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 150)); }
});
test.afterAll(async () => { await ctx?.close(); server?.kill(); });

test("X1 unpacked extension: connect, Start, fill, resume, pick job, Mark applied", async ({ page, baseURL }) => {
  test.setTimeout(150_000);
  await login(page);
  await page.goto("/settings");
  page.once("dialog", (d) => d.accept());
  await page.getByTestId("token-btn").click();
  const token = (await page.getByTestId("new-token").textContent())!.trim();

  ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "dot-ext-")), {
    channel: "chromium", headless: true, args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`] });
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker");
  const id = new URL(sw.url()).host;

  // options page: save dashboard URL + token, it tests the connection
  const opt = await ctx.newPage();
  await opt.goto(`chrome-extension://${id}/options.html`);
  await opt.locator("#u").fill(baseURL!);
  await opt.locator("#t").fill(token);
  await opt.locator("#save").click();
  await expect(opt.locator("#s")).toHaveText(/Connected\. Filling as Test Candidate/);

  // a form page; Start the way the toolbar button does
  const form = await ctx.newPage();
  await form.goto(`http://127.0.0.1:${PORT}/bamboohr_apply.html`);
  await form.bringToFront();
  await sw.evaluate(async (port) => { const c = (globalThis as any).chrome; const [tab] = await c.tabs.query({ url: `http://127.0.0.1:${port}/*` }); await (globalThis as any).start(tab); }, PORT);
  const panel = form.locator("#dot-apply-panel-host");
  // the icon only opens the panel: nothing is filled until Start is pressed
  await expect(panel.locator(".startbtn")).toBeVisible({ timeout: 15_000 });
  await form.waitForTimeout(1500);
  await expect(form.locator("#firstName")).toHaveValue("");
  await panel.locator(".startbtn").click();
  await expect(panel.locator(".sum")).toContainText("filled", { timeout: 30_000 });
  await expect(form.locator("#firstName")).toHaveValue("Test");
  await expect(form.locator("#lastName")).toHaveValue("Candidate");
  await expect(form.locator("#email")).toHaveValue("test@example.com");
  await expect(form.locator("#city")).toHaveValue("Mohali");
  await expect.poll(() => form.locator("#resumeFileId").evaluate((e: HTMLInputElement) => e.files?.[0]?.name ?? ""), { timeout: 20_000 }).toBe("vishal_sharma_resume.pdf");
  expect(await form.locator("#resumeFileId").evaluate((e: HTMLInputElement) => e.files![0].size)).toBeGreaterThan(10_000);
  await expect(panel.locator(".row.filled").first()).toBeVisible();
  expect(await form.evaluate(() => (window as any).__clicked)).toEqual([]);

  // pick the job in the panel (no automatic match for this page), then Mark applied
  await panel.locator("input.q").fill("Bain");
  await panel.locator("button.go").click();
  const sel = panel.locator("select.jobsel");
  await expect(sel.locator("option")).not.toHaveCount(1);
  const jobId = await sel.locator("option").nth(1).getAttribute("value");
  await sel.selectOption(jobId!);
  await expect(panel.locator(".err")).toContainText("Job set");

  // direct "Ask dot about this job" input box: sends linked job_id + question, shows answer + Copy + Clear
  let directReq: any = null;
  await ctx.route("**/api/autofill/answers", async (route) => {
    directReq = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ answers: [{ id: "direct", answer: "I built full-stack React and Node.js systems at Sifars that match this role." }] }),
    });
  });
  await panel.locator("input.askinput").fill("Why am I a good fit for this role?");
  await panel.locator("input.askinput").press("Enter");
  await expect(panel.locator(".askbody")).toContainText("I built full-stack React and Node.js systems at Sifars", { timeout: 15_000 });
  expect(directReq?.job_id).toBe(jobId);
  expect(directReq?.manual).toBe(true);
  expect(directReq?.questions?.[0]?.question).toBe("Why am I a good fit for this role?");
  await expect(panel.locator(".askcopy")).toBeVisible();
  await panel.locator(".askclr").click();
  await expect(panel.locator(".askans")).toBeHidden();
  await ctx.unroute("**/api/autofill/answers");

  form.once("dialog", (d) => d.accept());
  await panel.locator("button.applied").click();
  await expect(panel.locator(".err")).toContainText(/Marked Applied|Already applied/);
  const jobs = await (await page.request.get("/api/jobs")).json();
  expect((jobs.jobs ?? jobs).find((j: { id: string }) => j.id === jobId).stage).toBe("applied");

  // close: panel removed, outlines cleared
  await panel.locator("button.x").click();
  await expect(panel).toHaveCount(0);
});
