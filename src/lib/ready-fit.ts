/** Ready-queue ranking only. Nothing here changes a job's stage or eligibility. */
type FitEvidence = {
  title: string;
  experience: string | null;
  match_pct: number | null;
  why_fit: string | null;
  gaps: string | null;
  jd_text?: string | null;
  experience_status?: string | null;   // Rules v4: scraper's quoted experience check wins over text parsing
};

const YEAR_SPAN = /\b(\d{1,2}(?:\.\d+)?)\s*(?:(?:\+\s*)|(?:[-–—]|\bto\b)\s*\d{1,2}(?:\.\d+)?\s*\+?\s*)?(?:years?\b|yrs?\b|yoe\b)/gi;

export function candidateYears(profileExperience: string): number | null {
  // Use the stated total, not years or dates in the subsequent work history.
  const match = [...profileExperience.split("(")[0].matchAll(YEAR_SPAN)][0];
  return match ? Number(match[1]) : null;
}

function listedMinimum(text: string): number | null {
  const years = [...text.matchAll(YEAR_SPAN)].map((m) => Number(m[1])).filter((n) => n <= 20);
  return years.length ? Math.max(...years) : null;
}

function descriptionMinimum(text: string): number | null {
  const lines = text.split(/[\n;•]|(?<=[.!?])\s+(?=[A-Z])/);
  const minimums = lines
    .filter((line) => /\b(experience|yoe)\b/i.test(line) &&
      !/\b(preferred|desirable|nice.to.have|bonus|a plus|ideally|founded|company history|in business|track record of)\b/i.test(line))
    .map((line) => listedMinimum(line))
    .filter((n): n is number => n !== null);
  return minimums.length ? Math.max(...minimums) : null;
}

const targetRole = /\b(full[-\s]?stack|frontend|front[-\s]end|web (developer|engineer)|mern|pern|react(?:\.js)?|node(?:\.js)?|javascript|typescript)\b/i;
const relatedRole = /\b(software (engineer|developer|development engineer)|sde|back[-\s]?end|application (developer|engineer)|ui (developer|engineer))\b/i;
const specialist = /\b(three\.js|react native|android|ios|mobile|devops|sre|quality assurance|qa|test automation|data engineer|machine learning|ai[-\s]?(engineer|focus)|angular|\.net|salesforce)\b/i;
const senior = /\b(senior|sr\.?|lead|staff|principal|architect|manager|sde[-\s]*(?:2|3|ii|iii))\b/i;
const stackEvidence = /\b(react(?:\.js)?|node(?:\.js)?|mern|pern|javascript|typescript|next\.js)\b/i;

/** Every word of one of the roles is in the title, in any order ("Executive - Digital Marketing" is a digital marketing executive). */
export function titleMatches(title: string, roles: string[]): boolean {
  const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}+#]+/gu) ?? [];
  const have = new Set(words(title));
  return roles.some((r) => { const w = words(r); return w.length > 0 && w.every((x) => have.has(x)); });
}

/** Higher tiers always win, even if a lower tier is newer or marked priority 1. */
/** `own`: another user's roles and limits. Without it, the owner's (web development) apply. */
export function readyFitTier(j: FitEvidence, years: number | null, own?: { roles: string[]; seniorOk: boolean }): number {
  const stated = [listedMinimum(j.experience ?? ""), listedMinimum(j.title), descriptionMinimum(j.jd_text ?? "")]
    .filter((n): n is number => n !== null);
  const explicitlyEntry = /\b(fresher|entry[-\s]level|new grad|graduate trainee|no (prior )?experience)\b/i.test(`${j.experience ?? ""} ${j.title}`);
  const minimum = stated.length ? Math.max(...stated) : explicitlyEntry ? 0 : null;
  const internshipsExcluded = /(?:excluding|excludes?|does not count|not counting|do not count)\s+(?:any\s+)?internships?|internships?\s+(?:do not|will not|don['’]t)\s+count/i
    .test(`${j.experience ?? ""}\n${j.jd_text ?? ""}`);
  const v4 = j.experience_status;
  const experienceMet = v4 ? v4 === "met" : years !== null && minimum !== null && minimum <= years && !(internshipsExcluded && minimum > 0);
  const experienceUnknown = v4 ? v4 === "unknown" : minimum === null || (internshipsExcluded && !experienceMet);
  const experienceGap = v4 ? v4 === "gap" : years !== null && minimum !== null && minimum > years;
  const adjacent = !own && specialist.test(j.title);
  const aligned = own ? titleMatches(j.title, own.roles) : !adjacent && (targetRole.test(j.title) ||
    (relatedRole.test(j.title) && stackEvidence.test(`${j.why_fit ?? ""}\n${j.jd_text ?? ""}`)));
  const gapText = j.gaps?.trim() ?? "";
  const hasGap = (gapText !== "" && !/^(?:none|no (?:known )?gaps?|n\/?a|[-–—])\.?$/i.test(gapText)) ||
    /\bdo-not-claim gaps?:\s*\S/i.test(j.why_fit ?? "");
  const solidSkills = !hasGap && (j.match_pct ?? 0) >= 90;
  const suitableSkills = !hasGap && (j.match_pct ?? 0) >= 70;

  if ((!own?.seniorOk && senior.test(j.title)) || /\[(?:Stretch|Verify)[^\]]*\]/i.test(j.title)) return 0;
  if (experienceGap) return 1;
  if (/\[(?:Internship|Part-time|Freelance)\]|\b(?:internship|intern)\b/i.test(j.title)) return 2;
  if (experienceMet && aligned && solidSkills) return 6;
  if (experienceMet && aligned && suitableSkills) return 5;
  if (experienceMet && aligned) return 4;
  if (experienceUnknown && aligned && solidSkills) return 3;
  return 2;
}
