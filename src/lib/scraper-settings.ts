// Job scraping providers (Settings -> Job scraping). The dot scraper reads app_settings key "scraper" at the start of every run.
// Treg is the default for every board. A board set to Bright Data never switches to Treg on its own: if Bright Data is down it is skipped and reported.
export const SCRAPE_PROVIDERS = ["treg", "brightdata"] as const;
export type ScrapeProvider = (typeof SCRAPE_PROVIDERS)[number];
export const PROVIDER_NAME: Record<ScrapeProvider, string> = { treg: "Treg", brightdata: "Bright Data" };

export const BOARDS = ["linkedin", "indeed", "naukri", "glassdoor", "foundit", "wellfound", "internshala", "shine", "apna"] as const;
export type Board = (typeof BOARDS)[number];
export const BOARD_LABEL: Record<Board, string> = {
  linkedin: "LinkedIn", indeed: "Indeed", naukri: "Naukri", glassdoor: "Glassdoor", foundit: "Foundit",
  wellfound: "Wellfound", internshala: "Internshala", shine: "Shine", apna: "Apna",
};

export const EXTRA_SOURCES = ["hirist", "ats", "linkedin_posts", "hirebase", "google", "himalayas", "gmail_alerts", "jobspipe_v4", "reddit", "hiringcafe", "global"] as const;
export type ExtraSource = (typeof EXTRA_SOURCES)[number];
/** Sources the plugin can search. The others need the owner's own setup. */
export const PLUGIN_SOURCES: readonly ExtraSource[] = ["ats", "himalayas", "global", "hirist", "google", "hirebase"];
export const EXTRA_LABEL: Record<ExtraSource, { name: string; via: string }> = {
  hirist: { name: "Hirist", via: "Treg" },
  ats: { name: "Company job boards (ATS watchlist)", via: "Free public feeds" },
  linkedin_posts: { name: "LinkedIn hiring posts", via: "Treg" },
  hirebase: { name: "Hirebase (company career pages)", via: "Treg" },
  google: { name: "Google search for careers pages", via: "Treg" },
  himalayas: { name: "Himalayas remote jobs", via: "Free public feed" },
  gmail_alerts: { name: "Gmail job alerts (Naukri, LinkedIn, Glassdoor, Wellfound)", via: "Your Gmail, read-only" },
  jobspipe_v4: { name: "JobsPipe backfill (expansion pass)", via: "Treg" },
  reddit: { name: "r/developersIndia hiring thread", via: "Treg" },
  hiringcafe: { name: "HiringCafe", via: "Treg · returned 0 jobs for days" },
  global: { name: "RemoteOK + We Work Remotely", via: "Treg · 0 fits on 12 Dec" },
};

export type BoardChoice = { provider: "default" | ScrapeProvider; enabled: boolean };
export type ScraperSettings = {
  default_provider: ScrapeProvider;
  treg_account: "company" | "personal";
  boards: Record<Board, BoardChoice>;
  sources: Record<ExtraSource, boolean>;
};
export type ScraperHealth = {
  checked_at?: string;
  brightdata?: { status?: string };
  treg?: Partial<Record<"company" | "personal", { balance_usd?: number; error?: string }>>;
};

export const DEFAULT_SCRAPER: ScraperSettings = {
  default_provider: "treg",
  treg_account: "company",
  boards: Object.fromEntries(BOARDS.map((b) => [b, { provider: "default", enabled: true }])) as Record<Board, BoardChoice>,
  sources: Object.fromEntries(EXTRA_SOURCES.map((s) => [s, s !== "hiringcafe" && s !== "global"])) as Record<ExtraSource, boolean>,
};

/** A new person starts with the free sources and the job boards; the ones that cost more per good job are off. */
export const DEFAULT_PLUGIN_SOURCES: readonly ExtraSource[] = ["ats", "himalayas", "global", "google"];

/** Same rules as the scraper's providers.merge: unknown or invalid values fall back to the defaults (Treg). */
export function mergeScraper(saved: unknown, owner = true): ScraperSettings {
  const out: ScraperSettings = JSON.parse(JSON.stringify(DEFAULT_SCRAPER));
  if (!owner) for (const x of EXTRA_SOURCES) out.sources[x] = DEFAULT_PLUGIN_SOURCES.includes(x);
  if (!saved || typeof saved !== "object") return out;
  const s = saved as Partial<ScraperSettings>;
  if (s.default_provider === "treg" || s.default_provider === "brightdata") out.default_provider = s.default_provider;
  if (s.treg_account === "company" || s.treg_account === "personal") out.treg_account = s.treg_account;
  for (const b of BOARDS) {
    const v = (s.boards as Record<string, Partial<BoardChoice>> | undefined)?.[b];
    if (!v || typeof v !== "object") continue;
    if (v.provider === "default" || v.provider === "treg" || v.provider === "brightdata") out.boards[b].provider = v.provider;
    if (typeof v.enabled === "boolean") out.boards[b].enabled = v.enabled;
  }
  for (const x of EXTRA_SOURCES) {
    const v = (s.sources as Record<string, unknown> | undefined)?.[x];
    if (typeof v === "boolean") out.sources[x] = v && (owner || PLUGIN_SOURCES.includes(x));
  }
  return out;
}

export const boardProvider = (s: ScraperSettings, b: Board): ScrapeProvider => (s.boards[b].provider === "default" ? s.default_provider : s.boards[b].provider);
