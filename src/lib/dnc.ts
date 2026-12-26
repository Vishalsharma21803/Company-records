// Do Not Claim (master resume). An answer may mention these only to say he hasn't used them.
const DNC = /\b(java(?!\s*script)|python|php|redux|jest|kubernetes|k8s|redis|microservices?|terraform|github actions|next\.?js|scrum|unit test(?:s|ing)?)\b/gi;
const NEG = /\b(not|haven'?t|have not|no|never|without|learning|eager to learn|pick up|new to)\b/i;
/** `never`: another user's own never-claim list. Without it, the owner's list applies. */
export function dncViolations(answer: string, question: string, never?: string[]): string[] {
  const out = new Set<string>();
  const list = never ? never.map((w) => w.trim()).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) : null;
  if (list && !list.length) return [];
  for (const m of answer.matchAll(list ? new RegExp(`(?<![\\w+#.])(?:${list.join("|")})(?![\\w+#])`, "gi") : DNC)) {
    const term = m[0].toLowerCase();
    if (new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(question)) {
      const around = answer.slice(Math.max(0, (m.index ?? 0) - 60), (m.index ?? 0) + term.length + 40);
      if (NEG.test(around)) continue;
    }
    out.add(term);
  }
  return [...out];
}

