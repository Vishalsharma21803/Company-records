// The résumé as facts with ids. A tailored version may only reorder, drop or reword these facts: checkTailored() refuses anything else,
// whatever AI wrote it. Pure functions, no database.
import { z } from "zod";
import type { SearchRules } from "./rules-schema";

const t = (max: number) => z.string().trim().max(max);
const Line = z.union([t(600).min(1), z.object({ id: t(20).optional(), text: t(600).min(1) })]).transform((l) => (typeof l === "string" ? { text: l } : l));
const Entry = z.object({ id: t(20).optional(), title: t(160).min(1), org: t(160).default(""), location: t(120).default(""), start: t(30).default(""), end: t(30).default(""), link: t(300).default(""), points: z.array(Line).max(20).default([]) });
export const ResumeInput = z.object({
  name: t(120).min(1), headline: t(160).default(""), email: t(160).default(""), phone: t(40).default(""), city: t(120).default(""),
  links: z.array(z.object({ label: t(40).min(1), url: z.string().trim().url().max(300) })).max(8).default([]),
  summary: t(1200).default(""),
  experience: z.array(Entry).max(20).default([]), projects: z.array(Entry).max(20).default([]), education: z.array(Entry).max(10).default([]),
  skills: z.array(z.object({ group: t(60).default(""), items: z.array(t(60).min(1)).max(40) })).max(12).default([]),
  certifications: z.array(t(200).min(1)).max(20).default([]),
});
type Point = { id: string; text: string };
export type ResumeEntry = Omit<z.output<typeof Entry>, "id" | "points"> & { id: string; points: Point[] };
export type Resume = Omit<z.output<typeof ResumeInput>, "experience" | "projects" | "education"> & { experience: ResumeEntry[]; projects: ResumeEntry[]; education: ResumeEntry[] };

/** Gives every entry and line a stable id: e1, e1.2, p1, d1 … */
export function withIds(r: z.output<typeof ResumeInput>): Resume {
  const num = (xs: z.output<typeof Entry>[], k: string): ResumeEntry[] => xs.map((e, i) => ({ ...e, id: `${k}${i + 1}`, points: e.points.map((p, j) => ({ id: `${k}${i + 1}.${j + 1}`, text: p.text })) }));
  return { ...r, experience: num(r.experience, "e"), projects: num(r.projects, "p"), education: num(r.education, "d") };
}

const Tailored = z.object({ id: t(20), points: z.array(z.object({ from: z.array(t(20)).min(1).max(4), text: t(400).min(1) })).max(12) });
export const TailoredInput = z.object({
  summary: t(700).default(""),
  experience: z.array(Tailored).max(20), projects: z.array(Tailored).max(20).default([]),
  skills: z.array(z.object({ group: t(60).default(""), items: z.array(t(60).min(1)).max(40) })).max(12),
});
export type Tailored = z.output<typeof TailoredInput>;

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** "Java" must not match "JavaScript"; "C" must not match "C++" or "C#"; plurals and hyphens are fine. */
export const mentions = (text: string, term: string) => new RegExp(`(?<![\\w+#.])${esc(term.trim()).replace(/[\s-]+/g, "[\\s-]+")}(?![\\w+#])`, "i").test(text);
const WORD_NUMBERS: Record<string, string> = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", twelve: "12", dozen: "12", hundred: "100", thousand: "1000", million: "1000000", double: "2", doubled: "2", triple: "3", tripled: "3", half: "50" };
/** Every amount in a text: 1,200 → 1200, 3.5k → 3500, "three" → 3. */
export function numbers(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/(?<![\w.])(\d[\d,]*(?:\.\d+)?)\s*(k|m|lakhs?|crores?)?(?![\w])|(?<![\w.])(\d[\d,]*(?:\.\d+)?)(?=[a-z%+])/gi)) {
    const n = Number((m[1] ?? m[3]).replace(/,/g, "")), u = (m[2] ?? "").toLowerCase();
    out.push(String(n * (u === "k" ? 1e3 : u === "m" ? 1e6 : u.startsWith("lakh") ? 1e5 : u.startsWith("crore") ? 1e7 : 1)));
  }
  for (const w of text.toLowerCase().match(/[a-z]+/g) ?? []) if (WORD_NUMBERS[w]) out.push(WORD_NUMBERS[w]);
  return out;
}
const flat = (e: ResumeEntry) => [e.title, e.org, ...e.points.map((p) => p.text)].join("\n");

/** Problems that stop a tailored résumé from being saved. Empty = every claim is backed by the person's own facts. */
export function checkTailored(facts: Resume, d: Tailored, rules: Pick<SearchRules, "skills_know" | "skills_learning" | "skills_never">): string[] {
  const out: string[] = [];
  const everything = [facts.headline, facts.summary, ...facts.experience.map(flat), ...facts.projects.map(flat), ...facts.education.map(flat), ...facts.certifications, ...facts.skills.flatMap((s) => s.items)].join("\n");
  const allText = [d.summary, ...[...d.experience, ...d.projects].flatMap((e) => e.points.map((p) => p.text)), ...d.skills.flatMap((s) => s.items)].join("\n");
  for (const s of rules.skills_never) if (mentions(allText, s)) out.push(`Mentions "${s}", which is on the never-claim list.`);

  // Every real skill name we know of, so a skill can't slip into a line whose facts don't mention it.
  const vocab = [...rules.skills_know.map((s) => [s.name, ...s.aliases]), ...[...rules.skills_learning, ...facts.skills.flatMap((s) => s.items)].map((s) => [s])];
  const unbacked = (text: string, source: string) => vocab.filter((names) => names.some((n) => mentions(text, n)) && !names.some((n) => mentions(source, n))).map((n) => n[0]);
  const lineCheck = (label: string, text: string, source: string) => {
    const have = new Set(numbers(source)), extra = [...new Set(numbers(text))].filter((n) => !have.has(n));
    if (extra.length) out.push(`${label}: the number ${extra.join(", ")} isn’t in the facts it’s based on.`);
    const skills = [...new Set(unbacked(text, source))];
    if (skills.length) out.push(`${label}: ${skills.join(", ")} isn’t in the facts it’s based on.`);
  };
  const section = (name: "experience" | "projects", kind: string) => {
    const seen = new Set<string>();
    for (const e of d[name]) {
      const real = facts[name].find((f) => f.id === e.id);
      if (!real) { out.push(`${kind} "${e.id}" doesn’t exist.`); continue; }
      if (seen.has(e.id)) out.push(`${kind} "${e.id}" is listed twice.`);
      seen.add(e.id);
      e.points.forEach((p, i) => {
        const src = p.from.map((id) => real.points.find((x) => x.id === id));
        if (src.some((x) => !x)) { out.push(`${e.id} line ${i + 1}: uses a fact that isn’t part of ${real.org || real.title}.`); return; }
        lineCheck(`${e.id} line ${i + 1}`, p.text, [real.title, real.org, ...src.map((x) => x!.text)].join("\n"));
      });
    }
  };
  section("experience", "Job"); section("projects", "Project");
  const dropped = facts.experience.filter((e) => !d.experience.some((x) => x.id === e.id));
  if (dropped.length) out.push(`Every job has to stay, so the dates have no hidden gap. Missing: ${dropped.map((e) => e.id).join(", ")}.`);
  if (d.summary) lineCheck("Summary", d.summary, everything);
  const known = new Set([...facts.skills.flatMap((s) => s.items), ...rules.skills_know.flatMap((s) => [s.name, ...s.aliases])].map((s) => s.toLowerCase()));
  const added = d.skills.flatMap((s) => s.items).filter((s) => !known.has(s.toLowerCase()));
  if (added.length) out.push(`Skills that aren’t in the résumé: ${added.join(", ")}.`);
  return [...new Set(out)];
}

/** Titles, employers and dates always come from the facts, never from the draft. */
export function applyTailored(facts: Resume, d: Tailored): Resume {
  const pick = (name: "experience" | "projects") => (name === "experience" ? facts.experience.map((f) => d.experience.find((x) => x.id === f.id)!) : d.projects)
    .map((e) => ({ ...facts[name].find((f) => f.id === e.id)!, points: e.points.map((p) => ({ id: p.from.join("+"), text: p.text })) }));
  return { ...facts, summary: d.summary, experience: pick("experience"), projects: pick("projects"), skills: d.skills };
}
export function resumeText(r: Resume): string {
  const entry = (e: ResumeEntry) => [`${e.title}${e.org ? `, ${e.org}` : ""}${e.start || e.end ? ` (${[e.start, e.end].filter(Boolean).join(" – ")})` : ""}`, ...e.points.map((p) => `- ${p.text}`)].join("\n");
  const part = (h: string, xs: string[]) => (xs.length ? `${h}\n${xs.join("\n")}` : "");
  return [r.name, r.headline, r.summary, part("EXPERIENCE", r.experience.map(entry)), part("PROJECTS", r.projects.map(entry)), part("EDUCATION", r.education.map(entry)),
    part("SKILLS", r.skills.map((s) => `${s.group ? `${s.group}: ` : ""}${s.items.join(", ")}`)), part("CERTIFICATIONS", r.certifications)].filter(Boolean).join("\n\n");
}
