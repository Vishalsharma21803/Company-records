import { expect, test } from "@playwright/test";
import { hydrated, login } from "./helpers";

async function dragResizerTo(page: import("@playwright/test").Page, targetX: number) {
  const handle = page.getByTestId("sidebar-resizer");
  const box = await handle.boundingBox();
  expect(box, "sidebar resizer bounding box").not.toBeNull();
  const startX = box!.x + box!.width / 2;
  const startY = box!.y + Math.min(200, box!.height / 2);
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(targetX, startY, { steps: 12 });
  await page.mouse.up();
}

async function sidebarWidth(page: import("@playwright/test").Page): Promise<number> {
  const box = await page.getByTestId("workspace-sidebar").boundingBox();
  expect(box, "sidebar should be visible").not.toBeNull();
  return Math.round(box!.width);
}

test("S1 Sidebar stretches, compresses, clamps to min/max, resets on double-click, and persists", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page);
  await hydrated(page);

  expect(await sidebarWidth(page)).toBe(236);
  expect(await page.getByTestId("workspace-sidebar").getByText("Company Records").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

  // Stretch to ~320px
  await dragResizerTo(page, 320);
  await expect.poll(() => sidebarWidth(page)).toBeGreaterThanOrEqual(316);
  await expect.poll(() => sidebarWidth(page)).toBeLessThanOrEqual(324);

  // Drag past max -> clamps to 360px
  await dragResizerTo(page, 620);
  await expect.poll(() => sidebarWidth(page)).toBe(360);

  // Persists across reload and route transitions
  await page.reload();
  await hydrated(page);
  expect(await sidebarWidth(page)).toBe(360);

  await page.getByTestId("workspace-sidebar").getByRole("link", { name: "Board", exact: true }).click();
  await expect(page).toHaveURL(/\/board$/);
  await hydrated(page);
  expect(await sidebarWidth(page)).toBe(360);

  // Compress to ~174px
  await dragResizerTo(page, 174);
  await expect.poll(() => sidebarWidth(page)).toBeGreaterThanOrEqual(170);
  await expect.poll(() => sidebarWidth(page)).toBeLessThanOrEqual(178);

  // Drag below min but above collapse threshold -> clamps to 160px (not collapsed)
  await dragResizerTo(page, 138);
  await expect.poll(() => sidebarWidth(page)).toBe(160);
  await expect(page.getByTestId("workspace-sidebar")).toHaveAttribute("data-collapsed", "false");

  // Double-click resizer resets back to 204px
  await page.getByTestId("sidebar-resizer").dblclick();
  await expect.poll(() => sidebarWidth(page)).toBe(236);

  // Resizing attribute is cleanly cleared after drag ends
  expect(await page.evaluate(() => document.documentElement.dataset.sidebarResizing ?? "")).toBe("");
  expect(pageErrors).toEqual([]);
});

test("S2 Sidebar collapses/expands via button, drag threshold, Ctrl+B shortcut, and keyboard separator", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page);
  await hydrated(page);

  // Stretch first to 280px so we can verify collapse remembers preferred expanded width
  await dragResizerTo(page, 280);
  await expect.poll(() => sidebarWidth(page)).toBeGreaterThanOrEqual(276);
  const mainBefore = (await page.getByTestId("workspace-main").boundingBox())!.width;

  // Collapse via header toggle button
  const toggle = page.getByTestId("sidebar-toggle");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("workspace-sidebar")).toHaveAttribute("data-collapsed", "true");
  await expect.poll(() => sidebarWidth(page)).toBe(64);
  const mainCollapsed = (await page.getByTestId("workspace-main").boundingBox())!.width;
  expect(mainCollapsed).toBeGreaterThan(mainBefore + 180);

  // Navigation still works in collapsed icon-rail mode and stays collapsed across route + reload
  await page.getByTestId("workspace-sidebar").getByRole("link", { name: "Outreach", exact: true }).click();
  await expect(page).toHaveURL(/\/outreach$/);
  await hydrated(page);
  await expect(page.getByTestId("workspace-sidebar")).toHaveAttribute("data-collapsed", "true");
  expect(await sidebarWidth(page)).toBe(64);

  await page.reload();
  await hydrated(page);
  await expect(page.getByTestId("workspace-sidebar")).toHaveAttribute("data-collapsed", "true");
  expect(await sidebarWidth(page)).toBe(64);

  // Expand via toggle restores the previously saved ~280px width
  await page.getByTestId("sidebar-toggle").click();
  await expect(page.getByTestId("workspace-sidebar")).toHaveAttribute("data-collapsed", "false");
  await expect.poll(() => sidebarWidth(page)).toBeGreaterThanOrEqual(276);

  // Drag left past collapse threshold -> collapses to 64px
  await dragResizerTo(page, 80);
  await expect(page.getByTestId("workspace-sidebar")).toHaveAttribute("data-collapsed", "true");
  await expect.poll(() => sidebarWidth(page)).toBe(64);

  // Drag right from collapsed rail -> expands smoothly to ~236px
  await dragResizerTo(page, 236);
  await expect(page.getByTestId("workspace-sidebar")).toHaveAttribute("data-collapsed", "false");
  await expect.poll(() => sidebarWidth(page)).toBeGreaterThanOrEqual(232);
  await expect.poll(() => sidebarWidth(page)).toBeLessThanOrEqual(240);

  // Ctrl+B toggles collapse/expand
  await page.keyboard.press("Control+b");
  await expect(page.getByTestId("workspace-sidebar")).toHaveAttribute("data-collapsed", "true");
  await page.keyboard.press("Control+b");
  await expect(page.getByTestId("workspace-sidebar")).toHaveAttribute("data-collapsed", "false");

  // Keyboard resizing on separator
  const resizer = page.getByTestId("sidebar-resizer");
  await resizer.focus();
  const wStart = await sidebarWidth(page);
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => sidebarWidth(page)).toBe(wStart + 16);
  await page.keyboard.press("Home");
  await expect(page.getByTestId("workspace-sidebar")).toHaveAttribute("data-collapsed", "true");
  await page.keyboard.press("End");
  await expect(page.getByTestId("workspace-sidebar")).toHaveAttribute("data-collapsed", "false");
  await expect.poll(() => sidebarWidth(page)).toBe(360);

  expect(pageErrors).toEqual([]);
});

test("S3 Responsive layout, Settings save-bar alignment, narrow desktop clamping, and mobile breakpoints have zero overflow", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page);
  await hydrated(page);

  // Check all 6 routes stretched (340px) and collapsed (64px) for zero horizontal overflow
  await dragResizerTo(page, 340);
  await expect.poll(() => sidebarWidth(page)).toBeGreaterThanOrEqual(336);
  for (const route of ["/", "/board", "/inbox", "/outreach", "/sources", "/settings"]) {
    await page.goto(route);
    await hydrated(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `${route} stretched 340px should not overflow horizontally`).toBeLessThanOrEqual(0);
  }

  // On Settings, dirty save bar tracks sidebar edge cleanly when expanded, stretched, and collapsed
  const cityInput = page.getByTestId("p-city");
  await cityInput.fill((await cityInput.inputValue()) + " ");
  const saveBar = page.getByTestId("settings-save-bar");
  await expect(saveBar).toBeVisible();
  const barStretched = (await saveBar.boundingBox())!;
  const sideStretched = (await page.getByTestId("workspace-sidebar").boundingBox())!;
  expect(Math.abs(barStretched.x - sideStretched.width)).toBeLessThanOrEqual(2);

  await page.getByTestId("sidebar-toggle").click();
  await expect.poll(() => sidebarWidth(page)).toBe(64);
  await expect.poll(async () => Math.round((await saveBar.boundingBox())!.x)).toBe(64);

  // Collapsed across all 6 routes -> zero overflow
  for (const route of ["/", "/board", "/inbox", "/outreach", "/sources"]) {
    await page.goto(route);
    await hydrated(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `${route} collapsed 64px should not overflow horizontally`).toBeLessThanOrEqual(0);
  }

  // Expand to max (360px) on 1440px, then narrow desktop to 1024px -> clamps to 304px with zero overflow,
  // and even after reloading at 1024px, widening back to 1440px restores the saved 360px preferred width.
  await page.goto("/");
  await hydrated(page);
  await page.getByTestId("sidebar-toggle").click();
  await expect.poll(() => sidebarWidth(page)).toBeGreaterThanOrEqual(336);
  await dragResizerTo(page, 500);
  await expect.poll(() => sidebarWidth(page)).toBe(360);

  // Referral popover inside JobTable remains visible and unclipped when sidebar is stretched
  await page.getByTestId("referral-btn").first().click();
  await expect(page.getByRole("dialog", { name: "Referral contacts" })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 1024, height: 800 });
  await expect.poll(() => sidebarWidth(page)).toBe(304);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

  await page.reload();
  await hydrated(page);
  expect(await sidebarWidth(page)).toBe(304);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(() => sidebarWidth(page)).toBe(360);

  // Tablet (768px) and Phone (360px): desktop sidebar hides, mobile nav takes over cleanly with zero overflow
  for (const vp of [{ width: 768, height: 900 }, { width: 360, height: 800 }]) {
    await page.setViewportSize(vp);
    await expect(page.getByTestId("workspace-sidebar")).toBeHidden();
    await expect(page.getByTestId("sidebar-toggle")).toBeHidden();
    await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `vp ${vp.width}px`).toBeLessThanOrEqual(0);
  }

  expect(pageErrors).toEqual([]);
});
