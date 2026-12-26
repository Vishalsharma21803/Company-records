"""Pure functions for Gmail sync: classification, company matching, stage transitions (unit-tested)."""
import re
from db import norm

ALERT_SENDERS = re.compile(r"jobalerts-noreply@linkedin|jobs-listings@linkedin|news@|newsletter|digest|noreply@glassdoor|alert|recommendation|marketing|promo", re.I)
ALERT_SUBJECT = re.compile(r"job alert|jobs? (for|matching) you|new jobs|recommended jobs|jobs you may be interested|is hiring|are hiring|top job picks|people viewed|weekly|webinar|newsletter", re.I)

RULES = [
    ("offer", re.compile(r"offer letter|pleased to (extend|offer)|offer of employment|we('re| are) excited to offer", re.I)),
    ("rejection", re.compile(r"unfortunately|regret to inform|not (be )?moving forward|decided not to (move forward|proceed)|not been selected|will not be progressing|position has been filled|other candidates whose", re.I)),
    ("interview", re.compile(r"\binterview\b|schedule (a|your) (call|chat|meeting)|your availability|calendar invite|technical round|hr round", re.I)),
    ("assessment", re.compile(r"assessment|coding (test|challenge|round)|hackerrank|hackerearth|codility|codesignal|mettl|online test|take-home|assignment", re.I)),
    ("applied_ack", re.compile(r"application (was |has been )?(sent|received|submitted)|application to .{1,80}? (successfully )?(sent|received|submitted)|successfully submitted|thank(s| you) for (applying|your application|your interest)|we (have )?received your application|your application to|successfully applied", re.I)),
]

def is_alert(sender: str, subject: str) -> bool:
    return bool(ALERT_SENDERS.search(sender or "") or ALERT_SUBJECT.search(subject or ""))

BODY_INTERVIEW = re.compile(r"(invite|invitation|invited|like) (you )?(to|for) (an? |the |your )?(\w+ )?interview|interview (is )?(scheduled|invitation|invite)|schedule (a|your|an) (call|chat|meeting|interview)|share your availability|calendar invite|technical round|hr round", re.I)

def classify(subject: str, body: str) -> str:
    """Subject first; the body can't turn a receipt into an interview (kept in step with src/lib/gmail-rules.ts)."""
    for kind, rx in RULES:
        if rx.search(subject or ""):
            return kind
    b = (body or "")[:3000]
    for kind, rx in RULES:
        if (BODY_INTERVIEW if kind == "interview" else rx).search(b):
            return kind
    return "other"

def match_company(companies: list[tuple[str, str]], sender: str, subject: str, body: str):
    """companies: [(company_id, name)]. Returns company_id or None. Prefers sender-domain match, then longest name in subject/body."""
    dom = (sender or "").lower().split("@")[-1]
    hay = norm(f"{subject} {body[:4000]}")
    best, best_len = None, 0
    for cid, name in companies:
        n = norm(name)
        if len(n) < 3:
            continue
        key = n.replace(" ", "")
        if len(key) >= 4 and key in dom.replace("-", "").replace(".", ""):
            return cid
        if re.search(rf"\b{re.escape(n)}\b", hay) and len(n) > best_len:
            best, best_len = cid, len(n)
    return best

ORDER = ["saved", "verify", "tailoring", "ready", "blocked", "applied", "screening", "interview", "offer", "rejected", "ghosted"]
TARGET = {"applied_ack": "applied", "assessment": "screening", "interview": "interview", "rejection": "rejected", "offer": "offer"}

def next_stage(current: str, kind: str):
    """Only move forward. Rejection/offer always win unless already terminal-offer."""
    t = TARGET.get(kind)
    if not t:
        return None
    if t in ("rejected", "offer"):
        return t if current not in ("offer", t) else None
    if current in ("offer", "rejected"):
        return None
    return t if ORDER.index(t) > ORDER.index(current if current != "ghosted" else "applied") else None

BOT_SENDER = re.compile(r"no-?reply|do-?not-?reply|news|newsletter|hello@|team@|info@|updates?@|marketing|notifications?@|support@|community|events@|digest", re.I)

def is_person_sender(sender: str) -> bool:
    """True when the sender looks like a human/recruiter rather than an automated or marketing address."""
    return bool(sender) and not BOT_SENDER.search(sender)

JOB_SUBJECT = re.compile(r"application|applied|applying|candidate|candidature|position|\brole\b|opening|interview|assessment|offer|shortlist|hiring process|next steps|recruit|your (profile|resume|cv)", re.I)
PROMO = re.compile(r"% off|savings|sale\b|discount|webinar|welcome session|survey|rate the support|how would you rate|newsletter|verification|verify your|password|receipt|invoice|subscription|issue #\d", re.I)

def keep_unmatched(subject: str, kind: str) -> bool:
    """Emails not matched to a tracked company are kept only if the subject itself is clearly about a job application."""
    return kind != "other" and bool(JOB_SUBJECT.search(subject or "")) and not PROMO.search(subject or "")
