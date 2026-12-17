export const STAGES = [
  { key: "ready", label: "Ready to apply", color: "bg-emerald-50 text-emerald-800 ring-emerald-200", dot: "bg-emerald-500" },
  { key: "applied", label: "Applied", color: "bg-sky-50 text-sky-800 ring-sky-200", dot: "bg-sky-500" },
  { key: "blocked", label: "Couldn’t apply", color: "bg-orange-50 text-orange-800 ring-orange-200", dot: "bg-orange-500" },
  { key: "tailoring", label: "Tailoring", color: "bg-amber-50 text-amber-800 ring-amber-200", dot: "bg-amber-500" },
  { key: "verify", label: "To verify", color: "bg-fuchsia-50 text-fuchsia-800 ring-fuchsia-300", dot: "bg-fuchsia-500" },
  { key: "saved", label: "Saved", color: "bg-slate-100 text-slate-700 ring-slate-200", dot: "bg-slate-400" },
  { key: "screening", label: "Screening", color: "bg-violet-50 text-violet-800 ring-violet-200", dot: "bg-violet-500" },
  { key: "interview", label: "Interview", color: "bg-indigo-50 text-indigo-800 ring-indigo-200", dot: "bg-indigo-500" },
  { key: "offer", label: "Offer", color: "bg-green-100 text-green-900 ring-green-300", dot: "bg-green-600" },
  { key: "rejected", label: "Rejected", color: "bg-rose-50 text-rose-700 ring-rose-200", dot: "bg-rose-500" },
  { key: "ghosted", label: "Ghosted", color: "bg-zinc-100 text-zinc-500 ring-zinc-200", dot: "bg-zinc-400" },
] as const;
export type StageKey = (typeof STAGES)[number]["key"];
export const STAGE_KEYS = STAGES.map((s) => s.key) as StageKey[];
export const stageMeta = (k: string) => STAGES.find((s) => s.key === k) ?? STAGES.find((s) => s.key === "saved") ?? STAGES[0];
export const ACTIVE_STAGES: StageKey[] = ["applied", "screening", "interview"];
export const TERMINAL_STAGES: StageKey[] = ["offer", "rejected", "ghosted"];

/** Rules v4: structured reasons from the scraper win; older rows fall back to the [Verify …] title tags. */
export function verifyReasons(title: string, stage?: string, structured?: string[] | null): string[] {
  if (structured && structured.length) return [...new Set(structured)];
  const out: string[] = [];
  const matches = title.matchAll(/\[verify(?:\s*:\s*|\s+)([^\]]+)\]/gi);
  for (const m of matches) {
    const raw = m[1].trim().toLowerCase();
    const label =
      raw === "open" ? "Check if still open" :
      raw === "no stack" ? "Check tech stack" :
      raw === "thin jd" ? "Check full JD" :
      `Check ${m[1].trim()}`;
    if (!out.includes(label)) out.push(label);
  }
  if (!out.length && stage === "verify") out.push("Manual check");
  return out;
}

export function detectPlatform(url: string): string {
  try {
    const h = new URL(url).hostname.replace(/^www\./, "");
    if (h.includes("linkedin.")) return "LinkedIn";
    if (h.includes("naukri.")) return "Naukri";
    if (h.includes("indeed.")) return "Indeed";
    if (h.includes("glassdoor.")) return "Glassdoor";
    if (h.includes("wellfound.") || h.includes("angel.co")) return "Wellfound";
    if (h.includes("instahyre.")) return "Instahyre";
    if (h.includes("foundit.") || h.includes("monster")) return "Foundit";
    if (h.includes("internshala.")) return "Internshala";
    if (h.includes("cutshort.")) return "Cutshort";
    if (h.includes("hirist.")) return "Hirist";
    if (h.includes("lever.co") || h.includes("greenhouse.io") || h.includes("workday") || h.includes("ashbyhq")) return "Career site";
    return "Career site";
  } catch {
    return "Other";
  }
}

export function normalizeUrl(raw: string): string {
  const u = new URL(raw.trim());
  [...u.searchParams.keys()].forEach((k) => {
    if (/^(utm_|trk|refId|trackingId|lipi|ref|src|source)/i.test(k)) u.searchParams.delete(k);
  });
  u.hash = "";
  let s = u.toString();
  if (s.endsWith("/") && u.pathname !== "/") s = s.slice(0, -1);
  return s;
}

// Any stage reached only after he applied (a rejection or ghosting still means he applied).
export const APPLIED_STAGES = new Set(["applied", "screening", "interview", "offer", "rejected", "ghosted"]);
export function isAppliedStage(stage: string | null | undefined): boolean {
  return Boolean(stage && APPLIED_STAGES.has(stage));
}

export function normCompany(s: string): string {
  return (s || "")
    .toLowerCase()
    .replace(/\b(pvt|private|ltd|limited|inc|llc|llp|lp|corp|corporation|technologies|technology|solutions|software|india|co)\b\.?/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
