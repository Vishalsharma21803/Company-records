import { expect, test } from "@playwright/test";
import { hydrated, login } from "./helpers";

test("D1 LinkedIn Outreach side drawer opens on person click, shows profile & drafts, and updates status live", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await login(page);
  await page.goto("/outreach");
  await hydrated(page);

  await page.getByRole("button", { name: "LinkedIn", exact: true }).click();
  const refOneCard = page.getByTestId("linkedin-contact").filter({ hasText: "Ref One" });
  await expect(refOneCard).toBeVisible();

  // Clicking an inline button on the card does not open the drawer
  await refOneCard.getByRole("button", { name: "Copy connection note" }).click();
  await expect(page.getByTestId("linkedin-contact-drawer")).toHaveCount(0);

  // Clicking the person card opens the side profile drawer (just like Board's Drawer)
  await refOneCard.getByRole("button", { name: "Ref One" }).click();
  const drawer = page.getByTestId("linkedin-contact-drawer");
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("heading", { name: "Ref One" })).toBeVisible();
  await expect(drawer).toContainText("Software Engineer");
  await expect(drawer).toContainText("Vaiticka");
  await expect(drawer).toContainText("Personalised on: LPU alumni");
  await expect(drawer.getByRole("link", { name: "Open LinkedIn" })).toHaveAttribute("href", /linkedin\.com\/in\/ref-one\/$/);
  await expect(drawer.getByTestId("linkedin-drawer-note")).toContainText("Hi Ref One!");
  await expect(drawer.getByTestId("linkedin-drawer-message")).toContainText("fellow LPU grad here");

  // Status dropdown inside the drawer starts at "new" ("To connect")
  const statusSelect = drawer.getByTestId("linkedin-drawer-status");
  await expect(statusSelect).toHaveValue("new");
  await expect(statusSelect.locator("option", { hasText: /^Connected$/ })).toHaveCount(0);
  await expect(drawer).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  expect(await drawer.evaluate((el) => el.contains(document.activeElement))).toBe(true);

  await page.route("**/api/outreach/linkedin", (route) =>
    route.fulfill({ status: 404, json: { error: "LinkedIn contact not found." } }));
  await statusSelect.selectOption("invited");
  await expect(drawer.getByRole("alert")).toHaveText("LinkedIn contact not found.");
  await expect(statusSelect).toHaveValue("new");
  await expect(statusSelect).toBeEnabled();
  await page.unroute("**/api/outreach/linkedin");

  // The server accepts the next update, but its HTTP response never reaches the browser.
  await page.route("**/api/outreach/linkedin", async (route) => {
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    await route.abort("connectionreset");
  }, { times: 1 });
  let refreshStarted = false;
  await page.route("**/api/outreach", () => { refreshStarted = true; }, { times: 1 });
  await statusSelect.selectOption("invited");
  await expect(statusSelect).toHaveValue("invited");
  await expect(drawer.getByRole("alert")).toHaveCount(0);
  await expect.poll(() => refreshStarted).toBe(true);
  await expect(statusSelect).toBeEnabled();
  await expect(drawer.getByTestId("linkedin-drawer-quick-actions")).toContainText("Connected & message sent");
  await expect(drawer.getByRole("button", { name: "Mark connected" })).toHaveCount(0);

  // Change status via quick action button inside drawer -> "asked" ("Message sent (waiting)")
  await drawer.getByTestId("linkedin-drawer-quick-actions").getByRole("button", { name: "Connected & message sent" }).click();
  await expect(statusSelect).toHaveValue("asked");

  // Change status to "referred" via dropdown
  await statusSelect.selectOption("referred");
  await expect(statusSelect).toHaveValue("referred");

  // Close with Escape and verify contact is now under "Referred / closed" tab
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await page.getByRole("tab", { name: /Referred \/ closed/ }).click();
  await expect(page.getByTestId("linkedin-contact").filter({ hasText: "Ref One" })).toBeVisible();

  // Reopen drawer from Referred / closed tab, reset back to "new" so fixture state stays clean
  await page.getByTestId("linkedin-contact").filter({ hasText: "Ref One" }).click();
  await expect(drawer).toBeVisible();
  await drawer.getByTestId("linkedin-drawer-status").selectOption("new");
  await expect(drawer.getByTestId("linkedin-drawer-status")).toHaveValue("new");
  await drawer.getByTestId("linkedin-drawer-close").click();
  await expect(drawer).toHaveCount(0);

  expect(pageErrors).toEqual([]);
});

test("D2 Email Outreach side drawer opens on person click, shows draft & profile, and updates status", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await login(page);
  await page.goto("/outreach");
  await hydrated(page);

  const benCard = page.getByTestId("outreach-item").filter({ hasText: "Ben Verified" });
  await expect(benCard).toBeVisible();
  await benCard.getByRole("button", { name: "Ben Verified" }).click();

  const drawer = page.getByTestId("email-contact-drawer");
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("heading", { name: "Ben Verified" })).toBeVisible();
  await expect(drawer).toContainText("ben@vaiticka.example");
  await expect(drawer).toContainText("vishal_sharma_vaiticka.pdf");

  const statusSelect = drawer.getByTestId("email-drawer-status");
  await expect(statusSelect).toHaveValue("to_contact");
  // A dropped connection shows an error and leaves the saved status alone
  await page.route("**/api/outreach/status", (r) => r.abort("connectionreset"));
  await statusSelect.selectOption("replied");
  await expect(page.getByText("Couldn't update")).toBeVisible();
  await expect(statusSelect).toBeEnabled();
  await expect(statusSelect).toHaveValue("to_contact");
  await page.unroute("**/api/outreach/status");

  await statusSelect.selectOption("replied");
  await expect(statusSelect).toHaveValue("replied");

  // Reset back to to_contact and close via backdrop click
  await statusSelect.selectOption("to_contact");
  await expect(statusSelect).toHaveValue("to_contact");
  await page.getByTestId("email-drawer-backdrop").click({ position: { x: 20, y: 20 } });
  await expect(drawer).toHaveCount(0);

  expect(pageErrors).toEqual([]);
});

test("D3 LinkedIn panel fits a phone screen without sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await login(page);
  await page.goto("/outreach");
  await hydrated(page);
  await page.getByRole("button", { name: "LinkedIn", exact: true }).click();
  await page.getByTestId("linkedin-contact").filter({ hasText: "Ref One" }).getByRole("button", { name: "Ref One" }).click();
  const drawer = page.getByTestId("linkedin-contact-drawer");
  await expect(drawer).toBeVisible();
  await expect.poll(async () => Math.round((await drawer.boundingBox())!.x)).toBe(0);
  expect((await drawer.boundingBox())!.width).toBeLessThanOrEqual(375);
  expect(await drawer.evaluate((el) => [el, ...el.querySelectorAll("*")].filter((n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX === "auto").length)).toBe(0);
  await drawer.getByTestId("linkedin-drawer-close").click();
  await expect(drawer).toHaveCount(0);
});
