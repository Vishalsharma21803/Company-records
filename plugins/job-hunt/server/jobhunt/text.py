"""Reading job text: experience asked for, posting age, company and title names."""
import datetime as dt, html, re

def today(): return dt.datetime.now(dt.timezone.utc).date()
def now_iso(): return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")

def html_to_text(s):
    if not s: return ""
    s = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", str(s))
    s = re.sub(r"(?i)<li[^>]*>", "\n• ", re.sub(r"(?i)<br\s*/?>|</p>|</li>|</h\d>|</div>|</tr>", "\n", s))
    s = html.unescape(re.sub(r"<[^>]+>", " ", s)).replace("\xa0", " ")
    return re.sub(r" *\n\s*", "\n", re.sub(r"[ \t]+", " ", s)).strip()

# ---------- years of experience ----------
N, YRS = r"(\d{1,2}(?:\.\d)?)", r"\s*\+?\s*(?:years?|yrs?|yoe)\b"
_RANGE = re.compile(N + r"\s*(?:-|–|—|to)\s*" + N + YRS, re.I)
_MINS = [re.compile(x, re.I) for x in (
    N + r"\s*\+\s*(?:years?|yrs?|yoe)\b", r"(?:minimum|min\.?|at\s?least|over|more than)\s*(?:of\s*)?" + N + YRS,
    r"(?:years? of )?(?:experience|yoe)(?: required)?\s*:\s*" + N + YRS,
    N + r"\s*(?:years?|yrs?)['’]?\s*(?:of\s+)?(?:[a-z&/-]+\s+){0,4}(?:experience|exp\b)")]
_FRESH = re.compile(r"\bfreshers?\b|\b0\s*(?:years?|yrs?)\b|no (?:prior )?experience (?:is )?(?:required|needed)|recent graduates?|new grads?", re.I)
_HISTORY = re.compile(r"founded|in business|established|since \d|history|legacy|track record|serving|clients? (?:for|over)|decades?|anniversary|\byears? old\b|-year-old|guarantee|in existence|over the (?:last|past)", re.I)
_PREF_HEAD = re.compile(r"^(?:preferred|desired|nice[- ]to[- ]have|good[- ]to[- ]have|bonus)(?:\s+(?:skills?|qualifications?|experience|requirements?))?\s*:?$", re.I)
_REQ_HEAD = re.compile(r"^(?:required|requirements?|minimum|basic|must[- ]have|key|responsibilit\w+|qualifications?|about|what you|who you|skills|experience)\b.{0,50}$", re.I)
_PREF = re.compile(r"preferred|nice[- ]to[- ]have|good[- ]to[- ]have|\bbonus\b|\ba plus\b|desirable|added advantage|ideally|advantageous", re.I)

def required_text(desc):
    """The description without its "nice to have" parts."""
    out, pref = [], False
    for line in (desc or "").splitlines():
        t = line.strip(" #*-•\t")
        if _PREF_HEAD.match(t): pref = True
        elif _REQ_HEAD.match(t): pref = False
        if not pref and not _PREF.search(line): out.append(line)
    return "\n".join(out)

def years_asked(title, text):
    """(minimum, maximum) years stated, or (None, None)."""
    s = re.sub(r"((?i:years?|yrs?))(?=[A-Z])", r"\1 ", "%s\n%s" % (title or "", text or ""))
    def good(m, xs):   # company history ("20 years in business") only counts against a number in the same sentence
        before = re.split(r"[.!?;]\s|\n", s[max(0, m.start() - 45): m.start()])[-1]; after = re.split(r"[.!?;]\s|\n", s[m.start(): m.end() + 30])[0]
        return all(float(x) <= 25 for x in xs) and not _HISTORY.search(before + after)
    ranges, spans = [], []
    for m in _RANGE.finditer(s):
        spans.append(m.span()); a, b = float(m.group(1)), float(m.group(2))
        if a <= b and good(m, (a, b)): ranges.append((a, b))
    if ranges:
        a = min(r[0] for r in ranges); return a, max(r[1] for r in ranges if r[0] == a)
    mins = [float(m.group(1)) for rx in _MINS for m in rx.finditer(s) if good(m, (m.group(1),)) and not any(a <= m.start() < b for a, b in spans)]
    if mins: return max(mins), None
    return (0.0, None) if _FRESH.search(s) else (None, None)

def years_label(label):
    """A listing's own label: '0-2 Yrs', 'Min. 3 years', 'Fresher'."""
    if not label: return None, None
    m = re.search(r"(\d+(?:\.\d)?)\s*(?:-|–|to)\s*(\d+(?:\.\d)?)", label)
    if m: return float(m.group(1)), float(m.group(2))
    if re.search(r"fresher|no experience", label, re.I): return 0.0, None
    m = re.search(r"(\d+(?:\.\d)?)", label)
    return (float(m.group(1)), None) if m else (None, None)

# ---------- dates ----------
def age_days(label):
    l = (label or "").lower()
    if not l: return None
    if re.search(r"just now|just posted|today|few hours|active today", l): return 0.0
    if "yesterday" in l: return 1.0
    m = re.search(r"(\d+)\s*\+?\s*(minute|min|hour|hr|h|day|d|week|wk|w|month|mo|year|yr|y)s?\b", l)
    if not m:
        m = re.search(r"\ban? (hour|day|week|month)\b", l)
        return {"hour": 0.1, "day": 1, "week": 7, "month": 30}[m.group(1)] if m else None
    n, u = int(m.group(1)), m.group(2)
    return n * {"m": 1 / 1440, "h": 1 / 24, "d": 1, "w": 7, "y": 365}[u[0]] if u not in ("month", "mo") else n * 30.0
def date_of(s):
    if s is None or s == "": return None
    if isinstance(s, (int, float)):
        try: return dt.datetime.fromtimestamp(s / 1000 if s > 1e11 else s, dt.timezone.utc).date().isoformat()
        except (OverflowError, OSError, ValueError): return None
    s = str(s).strip()
    m = re.match(r"(\d{4})[-/](\d{1,2})[-/](\d{1,2})", s) or re.match(r"(\d{1,2})[-/](\d{1,2})[-/](\d{4})", s)
    try:
        if m: g = [int(x) for x in m.groups()]; return (dt.date(*g) if g[0] > 999 else dt.date(g[2], g[1], g[0])).isoformat()
        return dt.datetime.strptime(re.sub(r"^\w{3}, ", "", s)[:11].strip(), "%d %b %Y").date().isoformat()
    except ValueError: return None
def posted_age(j):
    if j.get("posted_at"):
        try: return (today() - dt.date.fromisoformat(j["posted_at"][:10])).days
        except ValueError: return None
    return j.get("age_days")

# ---------- names ----------
_CO_STOP = r"\b(?:pvt|private|ltd|limited|inc|llc|llp|lp|corp|corporation|gmbh|plc|co|technologies|technology|solutions|software|services|systems|labs|india|group)\b\.?"
def norm(s): return re.sub(r"[^\w]+", " ", (s or "").lower()).strip()
def norm_company(s): return norm(re.sub(_CO_STOP, " ", (s or "").lower())) or norm(s)
def same_name(a, b, f=norm):
    x, y = norm(a), norm(b)
    if x and y and (x in y or y in x): return True
    ta, tb = set(f(a).split()), set(f(b).split())
    return bool(ta and tb) and len(ta & tb) >= max(1, min(len(ta), len(tb)) * 0.6)

_SPLIT = [(r"full[\s-]?stack", "full stack"), (r"front[\s-]?end", "front end"), (r"back[\s-]?end", "back end"), (r"\bsde\b|\bswe\b", "software engineer"), (r"\b(react|node|vue|next|angular)[\s.]?js\b", r"\1"), (r"\bdev[\s-]?ops\b", "devops"),
          (r"\be[\s-]commerce\b", "ecommerce"), (r"\bhr\b", "human resources"), (r"\bseo\b", "seo"), (r"\bui\s*/?\s*ux\b", "ui ux")]
def title_words(s):
    s = (s or "").lower()
    for a, b in _SPLIT: s = re.sub(a, b, s)
    return [w[:-1] if len(w) > 4 and w.endswith("s") and not w.endswith(("ss", "us", "is", "ics", "sales")) else w for w in re.findall(r"[^\W_]+[+#]*", s)]
def title_key(t): return " ".join(w for w in title_words(re.sub(r"\(.*?\)|\[.*?\]", " ", t or "")) if w not in ("sr", "jr", "i", "ii", "1", "2"))
def has_term(text, term):
    """Whole-word match that treats "Java" and "JavaScript", or "C" and "C++", as different."""
    return bool(re.search(r"(?<![\w+#])%s(?![\w+#]|\.\w)" % re.escape(term.strip()).replace(r"\ ", r"[\s-]+"), text or "", re.I))
