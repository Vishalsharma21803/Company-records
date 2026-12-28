// Do Not Claim (master resume). An answer may mention these only to say he hasn't used them.
const DNC = /\b(java(?!\s*script)|python|php|redux|jest|kubernetes|k8s|redis|microservices?|terraform|github actions|next\.?js|scrum|unit test(?:s|ing)?)\b/gi;
const NEG = /\b(not|haven'?t|have not|no|never|without|learning|eager to learn|pick up|new to)\b/i;

// Stricter clause-level disclaimer check for conversational outreach replies (never lets bare "no" bypass a claim).
const OUTREACH_DNC_TERMS = [
  "java(?!\\s*script)",
  "python",
  "php",
  "redux",
  "jest",
  "kubernetes",
  "k8s",
  "redis",
  "microservices?",
  "terraform",
  "github actions",
  "next\\.?js",
  "scrum",
  "unit test(?:s|ing)?",
];
const OUTREACH_NEG = /\b(haven'?t used|have not used|not used|no production|no hands-on|no direct|no experience(?:\s+with)?|haven'?t worked with|have not worked with|don'?t have (?:production |hands-on )?experience|currently learning|still learning|learning|currently building|building|eager to learn|new to)\b/i;

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildBoundaryRegex(patterns: string[]) {
  // Left blocks word/symbol/dot prefixes; right blocks word/symbol or dotted identifiers (e.g. next.js), while STILL catching sentence-ending periods ("Python.", "Redis.").
  return new RegExp(`(?<![\\w+#.])(?:${patterns.join("|")})(?![\\w+#]|\\.\\w)`, "gi");
}

/** `never`: another user's own never-claim list. Without it, the owner's list applies. */
export function dncViolations(answer: string, question: string, never?: string[]): string[] {
  const out = new Set<string>();
  const list = never ? never.map((w) => w.trim()).filter(Boolean).map(escapeRegex) : null;
  if (list && !list.length) return [];
  const rx = list ? buildBoundaryRegex(list) : DNC;
  for (const m of answer.matchAll(rx)) {
    const term = m[0].toLowerCase();
    const qRx = new RegExp(`(?<![\\w+#.])${escapeRegex(term)}(?![\\w+#]|\\.\\w)`, "i");
    if (qRx.test(question)) {
      const around = answer.slice(Math.max(0, (m.index ?? 0) - 60), (m.index ?? 0) + term.length + 40);
      if (NEG.test(around)) continue;
    }
    out.add(term);
  }
  return [...out];
}

export type OutreachDncOptions = {
  jobTitle?: string | null;
  never?: string[];
  allowPrdockRedis?: boolean;
};

/**
 * Conversational Do-Not-Claim check for outreach reply drafts:
 * - Masks exact `jobTitle` substrings before scanning (never exempts a skill globally).
 * - Checks disclaimers strictly within the same sentence/clause (not bare "no").
 * - Allows `redis` only when explicitly framed around PRDock / currently building AND allowed.
 */
export function outreachDncCheck(draft: string, opts: OutreachDncOptions = {}): string[] {
  const out = new Set<string>();
  const list = opts.never !== undefined ? opts.never.map((w) => w.trim()).filter(Boolean).map(escapeRegex) : null;
  if (list && !list.length) return [];
  const rx = buildBoundaryRegex(list ?? OUTREACH_DNC_TERMS);

  let text = draft;
  const jt = opts.jobTitle?.trim();
  if (jt && jt.length >= 3) {
    text = text.replace(new RegExp(escapeRegex(jt), "gi"), " ".repeat(jt.length));
  }

  // Split only on real sentence/clause delimiters (never split inside "Next.js", "Node.js", or ".NET").
  for (const clause of text.split(/(?:\.(?=\s|$)|[?!\n;]+)/)) {
    for (const m of clause.matchAll(rx)) {
      const term = m[0].toLowerCase();
      if (OUTREACH_NEG.test(clause)) {
        if (term === "redis" && /currently building|prdock/i.test(clause) && opts.allowPrdockRedis) continue;
        if (!/currently building/i.test(clause)) continue;
      }
      if (term === "redis" && opts.allowPrdockRedis && /\b(prdock|currently building)\b/i.test(clause)) continue;
      out.add(term);
    }
  }
  return [...out];
}
