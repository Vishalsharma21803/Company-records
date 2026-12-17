# dot Apply Assistant (Chrome extension)

Fills job applications from your Company Records profile when **you** press Start. It never presses Next, Save or Submit, and it does not watch the page.

## Install (once)
1. Chrome → `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → pick this `extension/` folder.
2. Dashboard → **Settings → Chrome extension → Create token**, copy it.
3. Extension options (right-click the dot icon → Options): dashboard URL `https://company-records-opal.vercel.app`, paste the token, **Save and test**. It should say "Connected. Filling as <your name>".

To update from a ZIP, extract it, then replace the files in the **same folder Chrome already loads**. Keep the same folder path so Chrome keeps your token. Open `chrome://extensions`, click the reload ↻ icon on dot Apply Assistant, then refresh any application tab. If you load a different folder instead, disable the old copy and connect the new one in Options.

## What updates from the dashboard

The extension rereads the saved profile at Start. Edit names, addresses, education and employment entries, verified skills, literal skill aliases and the unlabeled-address preference in Settings. These are data changes and do not require a ZIP or a reload. Changes to how the extension detects or fills browser widgets still require a browser release. The extension does not download or execute scripts from the dashboard.

## Editable application profile

Company Records → **Settings → Your details → Application autofill profile** has education and employment history, separate current and permanent addresses, skills, industries and IT specializations. Press **Save details** after editing. The extension uses the verified entries rather than asking AI to guess facts. It fills each repeatable history record once, preserves existing values, and adds supported skills only when it can verify the site's selection. Unclear fields stay available for manual review.

## Use
1. Open the application form (Easy Apply modal, Naukri chatbot, Workday, Zoho Recruit, Oracle Cloud, Greenhouse, Lever…).
2. Click the dot icon or press **Alt+Shift+F**. This opens the panel and detects the job from the page (JSON-LD, ATS headings, company subdomain, or your recent Apply click in Company Records). **Nothing is filled yet.**
3. Confirm the job in the panel (or pick one from the built-in Ready list), then press **Start**. dot fills visible profile fields, attaches the job's resume PDF, and drafts required open-ended questions **once**.
4. Use the filter tabs (**For you**, **AI drafts**, **Filled**, **All**) to review only what needs your attention.
   - Click any label to jump to that field on the page.
   - Click **Ask dot** on any field (including optional fields) or press **Ask dot (N open)** to draft all remaining open questions in one click.
   - If a field's label couldn't be read cleanly, dot leaves it blank (never guesses) and lets you type the question right in the panel and press **Ask dot**.
5. **Your edits are yours.** Anything you type, choose or click is never overwritten — not by Start and not by **Scan new step**.
6. On multi-step forms, click **Scan new step** on the next page. Only newly shown fields are filled, and previously answered questions reuse the session cache.
7. Submit yourself, then press **Mark applied** (sets the stage and applied date in Company Records).
8. Press **?** in the header anytime for a quick button guide, or **✕** to close and clear outlines.

**Report broken form layout** saves only the form's blank field structure (labels, types, options — never your entered answers) so dot can debug and add a regression test for a misbehaving site.

## Files
- `core.js`: form engine without chrome APIs (scan, classify, match options, set values for React/Angular/Vue, custom dropdowns, typeaheads, shadow DOM).
- `content.js`: runs in every frame after Start; the review panel (shadow DOM, top frame).
- `background.js`: service worker; the only place the token is used (`/api/autofill/*`).

## Tests
```
npx playwright test -c extension/test/playwright.config.ts           # rules + 15 platform replicas + 6 saved real forms
LIVE=1 npx playwright test -c extension/test/playwright.config.ts    # also opens 5 real public forms (fills only, never submits)
E2E_DB_SCHEMA=test_ext npx playwright test e2e/autofill.spec.ts e2e/extension.spec.ts   # API + the real unpacked extension (test schema only)
```
`extension/test/dump.mjs <file.html> [host]` prints how the engine reads a form; `make-baseline.mjs` refreshes `fixtures/live/expected.json` after a reviewed rule change.
Replica forms in `fixtures/synthetic/` reproduce sign-in-only sites (LinkedIn, Naukri, Indeed, Workday, iCIMS, Taleo, SuccessFactors, SmartRecruiters, BambooHR, Internshala, Wellfound, Foundit, Shine, Apna, Hirist) including their widget behaviour (`widgets.js`).
