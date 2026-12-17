// Keep filters aligned with the legacy Gmail worker. No mailbox writes.
import { normCompany } from "./stages";
export const PROMO = /% off|savings|sale\b|discount|webinar|welcome session|survey|rate the support|how would you rate|newsletter|verification|verify your|password|receipt|invoice|subscription|issue #\d/i;
const ALERT_FROM = /jobalerts-noreply@linkedin|jobs-listings@linkedin|news@|newsletter|digest|noreply@glassdoor|alert|recommendation|marketing|promo/i;
const ALERT_SUBJECT = /job alert|jobs? (for|matching) you|new jobs|recommended jobs|jobs you may be interested|is hiring|are hiring|top job picks|people viewed|weekly|webinar|newsletter/i;
const AUTO = /no-?reply|do-?not-?reply|news|newsletter|hello@|team@|info@|updates?@|marketing|notifications?@|support@|community|events@|digest/i;
const JOB_SUBJECT = /application|applied|applying|candidate|candidature|position|\brole\b|opening|interview|assessment|offer|shortlist|hiring process|next steps|recruit|your (profile|resume|cv)/i;
const RULES = [
  ["offer", /offer letter|pleased to (extend|offer)|offer of employment|we('re| are) excited to offer/i],
  ["rejection", /unfortunately|regret to inform|not (be )?moving forward|decided not to (move forward|proceed)|not been selected|will not be progressing|position has been filled|other candidates whose/i],
  ["interview", /\binterview\b|schedule (a|your) (call|chat|meeting)|your availability|calendar invite|technical round|hr round/i],
  ["assessment", /assessment|coding (test|challenge|round)|hackerrank|hackerearth|codility|codesignal|mettl|online test|take-home|assignment/i],
  ["applied_ack", /application (was |has been )?(sent|received|submitted)|application to .{1,80}? (successfully )?(sent|received|submitted)|successfully submitted|thank(s| you) for (applying|your application|your interest)|we (have )?received your application|your application to|successfully applied/i],
] as const;
// In the body, an interview needs an explicit invitation; marketing footers ("interview tips") and receipts must not count.
const BODY_INTERVIEW = /(invite|invitation|invited|like) (you )?(to|for) (an? |the |your )?(\w+ )?interview|interview (is )?(scheduled|invitation|invite)|schedule (a|your|an) (call|chat|meeting|interview)|share your availability|calendar invite|technical round|hr round/i;

export function classify(subject: string, body: string) {
  // The subject states what the email is. Only fall back to the body when the subject is neutral,
  // and never let the body upgrade an application receipt to an interview (6 Dec: Wellfound receipt -> Interview).
  const bySubject = RULES.find(([, rx]) => rx.test(subject))?.[0];
  if (bySubject) return bySubject;
  const b = body.slice(0, 3000);
  for (const [kind, rx] of RULES) {
    if (kind === "interview" ? BODY_INTERVIEW.test(b) : rx.test(b)) return kind;
  }
  return "other";
}
export const ORDER = ["saved","verify","tailoring","ready","blocked","applied","screening","interview","offer","rejected","ghosted"];
const TARGET: Record<string,string> = { applied_ack: "applied", assessment: "screening", interview: "interview", rejection: "rejected", offer: "offer" };
type Follow = { id: string; companyId: string; title: string; externalId?: string };
type Company = { id: string; name: string };

/**
 * Best-effort job/company linking for an incoming INBOX email.
 * Never drops an email — dot's AI reads and classifies every INBOX message (17 Dec).
 */
export function matchJob(sender: string, subject: string, body: string, companies: Company[], jobs: Follow[], html = "") {
  const kind = classify(subject, body);
  const hay = " " + normCompany(subject + " " + body.slice(0, 4000)) + " ";
  const domain = sender.split("@").at(-1)?.toLowerCase().replace(/[-.]/g, "") ?? "";
  const candidates = companies.map((c) => {
    const n = normCompany(c.name), key = n.replaceAll(" ", "");
    return { id: c.id, weight: n.length < 3 ? 0 : key.length >= 4 && domain.includes(key) ? 100 + key.length : hay.includes(" " + n + " ") ? n.length : 0 };
  }).filter((x) => x.weight).sort((a, b) => b.weight - a.weight);
  const c = candidates[0] && candidates[0].weight !== candidates[1]?.weight ? candidates[0] : undefined;
  // How strong the company match is: its own sending domain, its name in the subject, or only a mention in the body.
  const local = sender.split("@")[0] ?? "";
  const ownDomain = Boolean(c && c.weight >= 100) && !SHARED_DOMAIN.test(sender.split("@").at(-1) ?? "") && !/no-?reply|do-?not-?reply|mailer-daemon/i.test(local);
  const coName = c ? normCompany(companies.find((x) => x.id === c.id)?.name ?? "") : "";
  const inSubject = Boolean(coName.length >= 3 && (" " + normCompany(subject) + " ").includes(" " + coName + " "));
  const possible = jobs.filter((j) => j.companyId === c?.id);
  const byId = jobs.filter((j) => j.externalId && /^\d{5,}$/.test(j.externalId) &&
    new RegExp(`(?:jobs/view/(?:[a-z0-9-]*-)?|[?&](?:jobId|currentJobId)=)${j.externalId}(?!\\d)`, "i").test(subject + " " + body + " " + html));
  const byTitle = possible.filter((j) => { const t = normCompany(j.title); return t.length >= 8 && hay.includes(" " + t + " "); });
  const exact = byId.length === 1 ? byId[0] : byTitle.length === 1 ? byTitle[0] : undefined;
  return { kind, jobId: (exact ?? (possible.length === 1 ? possible[0] : undefined))?.id ?? null, exact: Boolean(exact), strong: ownDomain || inSubject || byId.length === 1 };
}

/** Mail providers and big platforms whose domain says nothing about which employer an email is from. */
const SHARED_DOMAIN = /(^|\.)(google\.com|googlemail\.com|gmail\.com|microsoft\.com|outlook\.com|office365\.com|apple\.com|amazonses\.com|linkedin\.com|indeed\.com|naukri\.com)$/i;

export function identify(sender: string, subject: string, body: string, companies: Company[], jobs: Follow[], html = "") {
  // An automated sender or a neutral subject can still carry a real assessment or invitation.
  const explicitAction = /\b(interview|assessment|coding (test|challenge)|take[- ]home|hackerrank|hackerearth|codility|codesignal|testgorilla)\b/i.test(subject) ||
    /\b(complete|take|start) (your|the|this|an?) (online |coding )?(assessment|test|assignment|challenge)\b|\b(invited?|invitation) (you )?(to|for) (an? |the |your )?(\w+ )?interview\b/i.test(body.slice(0, 10000));
  if (!explicitAction && (ALERT_FROM.test(sender) || ALERT_SUBJECT.test(subject) || PROMO.test(subject))) return null;
  const m = matchJob(sender, subject, body, companies, jobs, html);
  const hasCompany = Boolean(m.jobId);
  if (!explicitAction && (!JOB_SUBJECT.test(subject) || (m.kind === "other" && (!hasCompany || !sender || AUTO.test(sender))))) return null;
  return m;
}

export function mailStage(current: string, kind: string) {
  const next = TARGET[kind];
  if (!next || current === "offer") return;
  if (next === "rejected" || next === "offer") return next === current ? undefined : next;
  if (current === "rejected") return;
  if (ORDER.indexOf(next) > ORDER.indexOf(current === "ghosted" ? "applied" : current)) return next;
}

// ---- Triage: what needs Vishal's attention (7 Dec). Rules decide only the clear-cut cases; the rest go to dot's AI worker. ----
export type Category = "action" | "update" | "receipt" | "noise";
// Platform nudges and marketing that look job-related but never need him (6–7 Dec: Naukri "recruiters can't see you" was read as an interview).
const NOISE_SUBJECT = /recruiters? can['’]?t see you|profile is (now )?live|complete your profile|update your (profile|resume)|profile (views?|strength|score)|who viewed your profile|reviews? (&|and) salar|salar(y|ies) (insights|of)|companies you applied to|jobs? (for|matching) you|job alert|recommended (jobs|for you)|top job picks|is hiring|are hiring|new jobs|webinar|newsletter|weekly digest|% off|discount|premium|upgrade/i;
const NOISE_FROM = /resumenc@naukri|naukri.*(alert|info|mailer)|ambitionbox|glassdoor\.com|jobalerts-noreply@linkedin|jobs-listings@linkedin|messages-noreply@linkedin|news@|newsletter|digest|marketing|promo/i;
const ATTENTION_SUBJECT = /interview|assessment|\btest\b|assignment|take[- ]home|shortlist|next (step|round)|offer|schedul|availability|invit/i;
// Anything in a receipt's body that asks him to do something sends it to the AI instead of hiding it.
const ACTION_BODY = /(complete|take|attempt|start) (the|your|this|an?) (online )?(assessment|test|assignment|challenge|quiz)|hackerrank|hackerearth|codility|codesignal|mettl|testgorilla|imocha|(schedule|book) (a|your|an) (call|slot|interview|meeting)|share your availability|calendly\.com|interview (is )?(scheduled|invitation)|invite(d)? you (to|for)|take[- ]home|deadline|due (by|on|before)|within \d+ (hours|days)|please (send|share|submit|reply|provide|fill)|questionnaire|fill (out|in) (the|this) form|google form|forms\.gle/i;
const RECEIPT_SUBJECT = /^indeed application:|your application was sent to|application (was |has been )?(sent|received|submitted)|successfully (submitted|applied)|thank(s| you) for (applying|your application|your interest)|we (have )?received your application|application (to .{1,80}? )?(successfully )?submitted|application successful/i;

export function triage(sender: string, subject: string, body: string): { category: Category; certain: boolean } {
  const s = subject ?? "", b = (body ?? "").slice(0, 20000);
  if ((NOISE_SUBJECT.test(s) || NOISE_FROM.test(sender ?? "")) && !ATTENTION_SUBJECT.test(s) && !ACTION_BODY.test(b)) return { category: "noise", certain: true };
  if (RECEIPT_SUBJECT.test(s) && !ACTION_BODY.test(b) && !/rejected|unfortunately|regret|not (be )?moving forward/i.test(b.slice(0, 4000)))
    return { category: "receipt", certain: true };
  // Not clear-cut: a provisional guess that never hides anything (unknown => Needs action) until the AI has read it.
  const kind = classify(s, b);
  return { category: kind === "rejection" ? "update" : "action", certain: false };
}
