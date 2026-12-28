export type ResumeKind = "tailored" | "original" | "none";

export type ResumeSummary = { label: string; filename?: string | null };

/** Classify a job's active (first) resume into tailored, original, or none. Pure and shared across Home, Board, Table, and Drawer. */
export function resumeKind(resumes: ResumeSummary[] | null | undefined): ResumeKind {
  const r = resumes?.[0];
  if (!r) return "none";
  const label = (r.label ?? "").trim();
  const filename = (r.filename ?? "").trim().toLowerCase();
  if (/\btailor/i.test(label)) return "tailored";
  if (/^(base|original)\b/i.test(label) || /\boriginal\s+kept\b/i.test(label)) return "original";
  if (filename && filename !== "vishal_sharma_resume.pdf" && !/(?:^|[_-])(original|base)(?:[_.-]|$)/.test(filename)) {
    return "tailored";
  }
  return "original";
}

export function isTailoredResume(job: { resumes: ResumeSummary[] }): boolean {
  return resumeKind(job.resumes) === "tailored";
}

export function isOriginalResume(job: { resumes: ResumeSummary[] }): boolean {
  return resumeKind(job.resumes) === "original";
}
