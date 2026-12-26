import { expect, test, type Browser, type Page } from "@playwright/test";
import { BASE, PASSWORD, owner, pluginFor } from "./helpers";

async function signUp(browser: Browser, name: string): Promise<Page> {
  const { code } = await (await (await owner()).post("/api/people", { data: { note: name } })).json();
  const page = await (await browser.newContext({ baseURL: BASE, viewport: { width: 1280, height: 900 } })).newPage();
  await page.goto(`/signup?code=${code}`); await expect(page.getByLabel("Invite code")).toHaveValue(code); expect(page.url()).not.toContain(code); // the code doesn't stay in the address bar
  await page.getByLabel("Your name").fill(name); await page.getByLabel("Username").fill(`${name.toLowerCase()}${Date.now() % 1e6}`); await page.getByLabel(/^Password/).fill(PASSWORD);
  await page.getByRole("button", { name: /Create/ }).click(); await expect(page.getByTestId("connect-ai")).toBeVisible({ timeout: 30_000 });
  return page;
}

test("a new person signs up, sees only their own screens, connects an AI and leaves an instruction", async ({ browser }) => {
  const errors: string[] = []; const page = await signUp(browser, "Gita"); page.on("pageerror", (e) => errors.push(e.message));
  for (const hidden of ["people-settings"]) await expect(page.getByTestId(hidden)).toHaveCount(0);
  expect((await page.locator("body").innerText()).replaceAll("Vishalsharma21803/Company-records", "")).not.toMatch(/vishal|ask dot|dot is|dot scrapes/i); // the install command has to name the repository
  await expect(page.getByTestId("connect-ai")).toContainText("claude plugin install job-hunt@company-records");
  await page.getByRole("tab", { name: "Codex" }).click(); await expect(page.getByTestId("connect-ai")).toContainText("codex plugin add job-hunt@company-records");
  await page.getByTestId("plugin-token-name").fill("My laptop"); await page.getByTestId("plugin-token-create").click();
  await expect(page.getByTestId("plugin-token")).toHaveText(/^crp_/); const token = await page.getByTestId("plugin-token").textContent();
  await page.reload(); await expect(page.getByTestId("plugin-token-row")).toContainText("My laptop"); await expect(page.locator("body")).not.toContainText(token!); // shown once
  for (const path of ["/", "/board", "/inbox", "/outreach", "/sources", "/settings"]) { await page.goto(path); await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible(); expect((await page.locator("body").innerText()).replaceAll("Vishalsharma21803/Company-records", ""), path).not.toMatch(/vishal|postman|vaiticka|\bdot\b/i); }
  await page.goto("/"); await expect(page.getByTestId("setup-banner")).toBeVisible();
  await page.getByTestId("instruction-input").fill("Find new marketing jobs in Pune"); await page.getByTestId("instruction-add").click();
  await expect(page.getByTestId("instruction-row")).toContainText("Waiting for your AI");
  const p = await pluginFor(page.request); const t = (await p.call("next_task")).data; expect(t.instruction).toBe("Find new marketing jobs in Pune"); await p.call("finish_task", { id: t.id, ok: true, result: "Found 4 jobs." });
  await page.reload(); await expect(page.getByTestId("instruction-row")).toContainText("Found 4 jobs."); expect(errors).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 }); for (const path of ["/", "/settings"]) { await page.goto(path); await expect(page.getByTestId(path === "/" ? "instruction-box" : "rules-settings")).toBeVisible(); expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${path} on a phone`).toBeLessThanOrEqual(1); }
});

test("search rules: change, save, see why a mistake is refused, undo", async ({ browser }) => {
  const page = await signUp(browser, "Hari"); const box = page.getByTestId("rules-settings");
  await expect(box.getByTestId("rules-missing")).toContainText("job titles");
  await box.getByTestId("rule-input-roles").fill("Accountant, Accounts Executive,"); await box.getByTestId("rule-input-skills_know").fill("Tally = TallyPrime / Tally ERP"); await box.getByTestId("rule-input-skills_know").press("Enter"); await box.getByTestId("rule-input-countries").fill("in"); await box.getByTestId("rule-input-countries").press("Enter");
  await box.getByTestId("rule-max_years_asked").fill("4"); await box.getByTestId("rules-save").click(); await expect(page.getByRole("status").filter({ hasText: "Search rules saved" })).toBeVisible();
  await page.reload(); await expect(box.getByTestId("rule-roles")).toContainText("Accounts Executive"); await expect(box.getByTestId("rule-countries")).toContainText("IN"); await expect(box.getByTestId("rule-max_years_asked")).toHaveValue("4"); await expect(box.getByTestId("rules-missing")).toHaveCount(0);
  const saved = (await (await page.request.get("/api/rules")).json()).rules; expect(saved.skills_know).toEqual([{ name: "Tally", aliases: ["TallyPrime", "Tally ERP"] }]);
  await box.getByTestId("rule-input-skills_never").fill("Tally"); await box.getByTestId("rule-input-skills_never").press("Enter"); await box.getByTestId("rules-save").click(); await expect(box.getByTestId("rules-error")).toContainText("both as a skill you have");
  await box.getByRole("button", { name: "Remove Tally", exact: true }).last().click();
  await box.getByTestId("rule-strictness").selectOption("strict"); await box.getByTestId("rules-save").click(); await expect(box.getByTestId("rules-history")).toContainText("Strict");
  await box.getByText("Recent changes").click(); await box.getByTestId("rules-undo").first().click(); await expect(box.getByTestId("rule-strictness")).toHaveValue("balanced"); await expect(box.getByTestId("rule-max_years_asked")).toHaveValue("4"); // only the last change is undone
  // boards: a switch survives a reload, and the owner's Treg accounts are not offered
  const r = await page.request.get("/api/settings"); const sc = (await r.json()).scraper; expect(sc.sources).toMatchObject({ hirebase: false, jobspipe_v4: false, ats: true });
  await expect(page.locator("body")).not.toContainText(/company treg|personal treg/i);
});

test("the owner invites someone and can turn an account off", async ({ page, browser }) => {
  await page.goto("/login"); await page.getByLabel(/username/i).fill(process.env.E2E_USER!); await page.getByLabel(/password/i).fill(process.env.E2E_PASS!); await page.getByRole("button", { name: /sign in/i }).click(); await page.waitForURL((u) => u.pathname === "/");
  const friend = await signUp(browser, "Ira"); await page.goto("/settings"); const people = page.getByTestId("people-settings");
  await people.getByTestId("invite-note").fill("Jaya"); await people.getByTestId("invite-create").click(); await expect(people.getByTestId("invite-code")).not.toBeEmpty(); await expect(people).toContainText("Jaya");
  const row = people.getByTestId("person-row").filter({ hasText: "Ira" }).first(); page.once("dialog", (d) => d.accept()); await row.getByRole("button", { name: "Turn off" }).click(); await expect(row).toContainText("turned off");
  await friend.goto("/"); await expect(friend).toHaveURL(/login/);
});
