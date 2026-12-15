/** Discovery routes in the Rules v4 scraper configuration. Provider labels describe the configured route. */
export const SOURCE_COVERAGE: Readonly<Record<string, string>> = {
  LinkedIn: "Bright Data",
  Indeed: "Bright Data",
  Naukri: "Bright Data",
  Glassdoor: "Bright Data",
  Foundit: "Bright Data",
  Wellfound: "Bright Data",
  Internshala: "Bright Data",
  Shine: "Bright Data",
  Apna: "Bright Data",
  Hirist: "Treg",
  HiringCafe: "Treg · off by default",
  Reddit: "Treg",
  RemoteOK: "Treg · global remote · off by default",
  "We Work Remotely": "Treg · global remote · off by default",
  "ATS watchlist": "Employer job boards",
  "LinkedIn (Treg)": "New Treg ID",
  "LinkedIn post": "New Treg ID",
  Hirebase: "New Treg ID",
  Google: "New Treg ID",
  Himalayas: "Public job feed",
  "Gmail alert": "Gmail recommendations",
  JobsPipe: "New Treg ID · expansion pass",
};

import { BOARDS, BOARD_LABEL, EXTRA_LABEL, PROVIDER_NAME, boardProvider, type ScraperSettings } from "./scraper-settings";
const SOURCE_KEY: Record<string, keyof ScraperSettings["sources"]> = {
  Hirist: "hirist", HiringCafe: "hiringcafe", Reddit: "reddit", RemoteOK: "global", "We Work Remotely": "global", "ATS watchlist": "ats",
  "LinkedIn post": "linkedin_posts", Hirebase: "hirebase", Google: "google", Himalayas: "himalayas", "Gmail alert": "gmail_alerts", JobsPipe: "jobspipe_v4",
};
/** Coverage labels from the saved Settings -> Job scraping choice (which provider each board uses, which sources are off). */
export function coverageFor(s: ScraperSettings): Record<string, string> {
  const out: Record<string, string> = { ...SOURCE_COVERAGE };
  const acct = s.treg_account === "company" ? "New Treg ID" : "Personal Treg";
  for (const b of BOARDS) {
    const label = BOARD_LABEL[b];
    const p = boardProvider(s, b);
    out[label] = !s.boards[b].enabled ? "Off" : p === "treg" ? acct : PROVIDER_NAME.brightdata;
  }
  out["LinkedIn (Treg)"] = s.boards.linkedin.enabled && boardProvider(s, "linkedin") === "treg" ? acct : "Off (LinkedIn uses Bright Data)";
  for (const [name, key] of Object.entries(SOURCE_KEY)) {
    const on = s.sources[key];
    out[name] = on ? (EXTRA_LABEL[key].via.startsWith("Treg") ? acct + (key === "jobspipe_v4" ? " · expansion pass" : "") : EXTRA_LABEL[key].via.split(" · ")[0]) : "Off";
  }
  return out;
}
