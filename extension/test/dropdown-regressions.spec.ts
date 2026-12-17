/* eslint-disable @typescript-eslint/no-explicit-any -- test code reads untyped page globals */
/* Regressions from Vishal's live Zoho form (17 Dec): City picker rewrote Street to "Nayagaon"/City to "NA",
   and an Education "From Month" dropdown that ignored the first click got skipped. */
import { test, expect } from "@playwright/test";
import path from "node:path";
import { startExtension } from "./harness";

const WIDGETS = `
<script>
  // Custom combobox: clicking opens its own listbox (optionally ignoring the first click); picking an option
  // shows it on the trigger and can rewrite another box, like Zoho's postal-record city picker.
  function combo(id, opts, { ignoreFirst = false, onPick = null } = {}) {
    const t = document.getElementById(id); const lb = document.getElementById(id + "-list");
    let clicks = 0;
    t.addEventListener("click", () => {
      clicks++; if (ignoreFirst && clicks === 1) return;
      lb.innerHTML = opts.map((o) => '<div role="option">' + o + '</div>').join(""); lb.style.display = "block";
      lb.querySelectorAll("[role=option]").forEach((o) => o.addEventListener("click", () => {
        t.textContent = o.textContent; lb.style.display = "none"; if (onPick) onPick(o.textContent);
      }));
    });
  }
</script>`;

test("a city suggestion that rewrites Street is undone, and postal records with NA are never picked", async ({ page }) => {
  await page.route("https://acme.zohorecruit.in/apply", (r) => r.fulfill({ contentType: "text/html", body: `<!doctype html><html><body>${WIDGETS}
    <form>
      <label for="street">Street</label><input id="street" autocomplete="address-line1">
      <label id="city-l">City</label><div id="city" role="combobox" tabindex="0" aria-labelledby="city-l" aria-controls="city-list" style="border:1px solid;min-height:20px">Select</div>
      <div id="city-list" role="listbox" style="display:none"></div>
    </form>
    <script>combo("city", ["Naya Gaon (Ludhiana), NA, Ludhiana, Punjab, India - 160103", "Ludhiana, Punjab, India"],
      { onPick: () => { const s = document.getElementById("street"); s.value = "Nayagaon"; s.dispatchEvent(new Event("input", { bubbles: true })); } });</script>
  </body></html>` }));
  await page.goto("https://acme.zohorecruit.in/apply");
  await startExtension(page, false, { current_address: { line1: "Shahi Majra", city: "Ludhiana", state: "Punjab", country: "India" }, unlabeled_address: "current" });
  await expect(page.locator("#city")).toHaveText("Ludhiana, Punjab, India");
  await expect(page.locator("#street")).toHaveValue("Shahi Majra");
});

test("a month dropdown that ignores the first click is retried and never reads another field's open menu", async ({ page }) => {
  await page.route("https://acme.zohorecruit.in/apply", (r) => r.fulfill({ contentType: "text/html", body: `<!doctype html><html><body>${WIDGETS}
    <form><fieldset><legend>Education</legend>
      <label for="inst">Institute / School</label><input id="inst">
      <label id="fm-l">From Month</label><div id="fm" role="combobox" tabindex="0" aria-labelledby="fm-l" aria-controls="fm-list" style="border:1px solid;min-height:20px">-None-</div>
      <div id="fm-list" role="listbox" style="display:none"></div>
    </fieldset></form>
    <div id="stale" role="listbox"><div role="option">January</div><div role="option">August</div></div>
    <script>combo("fm", ["January","February","March","April","May","June","July","August","September","October","November","December"], { ignoreFirst: true });
      document.querySelectorAll("#stale [role=option]").forEach((o) => o.addEventListener("click", () => { window.__staleClicked = o.textContent; }));</script>
  </body></html>` }));
  await page.goto("https://acme.zohorecruit.in/apply");
  // Drive the core directly: a single combobox fill with want = "August".
  await page.addScriptTag({ path: path.join(__dirname, "../core.js") });
  const result = await page.evaluate(async () => {
    const D = (globalThis as any).DotCore;
    const f = D.scan().find((x: any) => x.el.id === "fm");
    const shown = await D.apply({ field: f, value: "August", kind: "edu_month", status: "fill" });
    return { shown, text: document.getElementById("fm")!.textContent, stale: (window as any).__staleClicked || null };
  });
  expect(result.text).toBe("August");
  expect(result.stale).toBeNull();
});
