import { test, expect } from "@playwright/test";
import postgres from "postgres";
import { login, row } from "./helpers";

const schema = process.env.E2E_DB_SCHEMA || "test";
const db = () => postgres(process.env.DATABASE_URL!, { max: 1, prepare: false, connection: { search_path: `${schema},pg_catalog` } });

test("O1 Outreach shows a ready LinkedIn message, connection note and email for a hiring contact", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await login(page);
  await row(page, "Postman").click();
  await page.getByRole("tab", { name: /Outreach/ }).click();
  const card = page.getByTestId("contact-card");
  await expect(card.getByTestId("contact-hook")).toContainText("Talent Acquisition at Postman India");
  await expect(card.getByTestId("linkedin-message")).toContainText("Hi Riya, I just applied");
  await expect(card.getByTestId("connect-note")).toContainText("would love to connect");
  await expect(card).toContainText(/\d+\/300 characters/);
  await expect(card.getByTestId("contact-message")).toContainText("Resume attached");
  await card.getByTestId("copy-linkedin").click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^Hi Riya, I just applied/);
  await card.getByTestId("copy-note").click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/would love to connect\.$/);
  // Why no referral: the search result is shown instead of a generic empty state.
  await expect(page.getByTestId("referral-note")).toHaveText("No current engineers found on LinkedIn");
  await expect(page.getByTestId("outreach-checked")).toBeVisible();
});

test("O2 Older contacts without an email show their message as the LinkedIn message", async ({ page }) => {
  await login(page);
  await row(page, "Bain").click();
  await page.getByRole("tab", { name: /Outreach/ }).click();
  const card = page.getByTestId("referral-card").filter({ hasText: "Test Person" });
  await expect(card.getByTestId("linkedin-message")).toContainText("PEG tech team");
  await expect(card.getByTestId("copy-linkedin-open")).toHaveText(/Copy & open LinkedIn/);
  await expect(card.getByTestId("contact-message")).toHaveCount(0);
});

test("O3 Edit messages saves the LinkedIn message and blocks notes over 300 characters", async ({ page }) => {
  await login(page);
  await row(page, "Postman").click();
  await page.getByRole("tab", { name: /Outreach/ }).click();
  const card = page.getByTestId("contact-card");
  await card.getByTestId("edit-messages").click();
  await card.getByLabel("Connection note").fill("x".repeat(301));
  await expect(card.getByTestId("save-messages")).toBeDisabled();
  await card.getByLabel("Connection note").fill("Hi Riya, short note.");
  await card.getByLabel("LinkedIn message").fill("Hi Riya, edited LinkedIn message.");
  await card.getByTestId("save-messages").click();
  await expect(page.getByRole("status").filter({ hasText: "Messages saved" })).toBeVisible();
  await expect(card.getByTestId("linkedin-message")).toHaveText("Hi Riya, edited LinkedIn message.");
  const sql = db();
  try {
    const [r] = await sql`select linkedin_message, connect_note, message from referrals where name = 'Riya Recruiter'`;
    expect(r.linkedin_message).toBe("Hi Riya, edited LinkedIn message.");
    expect(r.connect_note).toBe("Hi Riya, short note.");
    expect(r.message).toContain("Resume attached");
    const [{ id }] = await sql`select id from referrals where name = 'Riya Recruiter'`;
    const bad = await page.request.patch(`/api/referrals/${id}`, { data: { connect_note: "y".repeat(301) } });
    expect(bad.status()).toBe(400);
  } finally { await sql.end(); }
});
