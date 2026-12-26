"""The person's rules applied in code. Only clear cases are dropped here, each with a reason; everything arguable goes to their AI.
Nothing in this file knows about any one field of work: it all comes from the rules in Settings."""
import re
from . import places as P, text as T

LEVEL = [("intern", re.compile(r"\b(?:intern(?:ship)?|trainee|apprentice(?:ship)?)\b", re.I)), ("lead", re.compile(r"\b(?:lead(?!\s*(?:gen|qualif|manage))|principal|staff(?=\s+(?:software|engineer|developer|data|product|designer|scientist|security|machine|back|front|full|site|platform))|head(?! office)|director|vp|vice president|chief|c[etfmo]o|architect)\b", re.I)),
         ("senior", re.compile(r"\b(?:senior|sr\.?|iii|iv)(?!\w)", re.I)), ("mid", re.compile(r"\b(?:mid[- ]?(?:level|senior)?|intermediate|ii)\b", re.I)),
         ("entry", re.compile(r"\b(?:entry[- ]level|junior|jr\.?|fresher|graduate|new grad|associate|assistant|i)(?!\w)", re.I))]
def level(title, roles=()):
    """Level named in a title. A word that is part of a role the person wants ("Team Lead", "Executive Assistant") isn't a level."""
    t = title or ""
    for r in roles: t = re.sub(r"(?<!\w)%s(?!\w)" % re.escape(r), " ", t, flags=re.I)
    return next((k for k, rx in LEVEL if rx.search(t)), None)

_TYPES = [("internship", re.compile(r"\bintern(?:s|ship)?\b|\bapprentice", re.I)), ("part_time", re.compile(r"part[\s_-]?time", re.I)), ("freelance", re.compile(r"freelanc", re.I)),
          ("contract", re.compile(r"\bcontract(?:or|ual)?\b|\btemporary\b|fixed[- ]term", re.I)), ("full_time", re.compile(r"full[\s_-]?time|\bpermanent\b", re.I))]
_TO_HIRE = re.compile(r"contract[- ]to[- ]hire|\bc2h\b|convert(?:ible|ed)? to (?:full[- ]time|permanent)", re.I)
def job_types(j):
    """Types the listing states. Empty = not stated."""
    s = "%s | %s" % (j.get("employment_type") or "", re.sub(r"\bcontracts?\b (?=manager|specialist|administrator|analyst|executive)", "", j.get("title") or "", flags=re.I))
    out = {k for k, rx in _TYPES if rx.search(s)}
    if "contract" in out and _TO_HIRE.search(s + " " + (j.get("description") or "")[:3000]): out.add("full_time")
    m = re.search(r"(?im)^\W*(?:job|employment|contract|position)?\s*type\s*[:\-–]\s*(.{3,60})$", j.get("description") or "")
    return out or {k for k, rx in _TYPES if m and rx.search(m.group(1))}

# Words that say what kind of post it is, not what the work is about. Same line = same kind of post.
_KIND = ["developer engineer programmer coder engineering development programming", "manager management head director", "executive officer associate specialist expert coordinator", "analyst analytics", "designer design", "consultant advisor", "assistant administrator admin", "writer editor copywriter",
         "teacher tutor trainer faculty lecturer instructor", "accountant accounting", "representative rep agent", "recruiter recruitment", "nurse nursing", "technician mechanic", "scientist researcher"]
_KIND_OF = {w: i for i, l in enumerate(_KIND) for w in l.split()}
_FILL = {"and", "or", "of", "the", "for", "in", "a", "an", "to", "with", "senior", "sr", "junior", "jr", "lead", "i", "ii", "iii", "entry", "level", "fresher", "graduate", "trainee", "intern", "internship"}
def _split(s):
    w = [x for x in T.title_words(s) if x not in _FILL]
    return {x for x in w if x not in _KIND_OF}, {_KIND_OF[x] for x in w if x in _KIND_OF}
def title_score(title, rules):
    """0 = different work, 1 = clearly one of the roles. In between = related; their AI decides."""
    about, kind = _split(title); best = 0.0
    for r in rules["roles"]:
        ra, rk = _split(r)
        if not ra: hit = 1.0 if rk & kind or not rk else 0.0   # "Accountant", "Nurse"
        else:
            part = len(ra & about) / len(ra); same = not rk or bool(rk & kind)
            hit = (1.0 if same else 0.7 if len(ra) > 1 else 0.3) if part == 1 else (0.5 if same and part >= 0.5 else 0.0)
        best = max(best, hit)
    if best < 0.5:   # "React Engineer" for someone whose role is "Frontend Developer" and who knows React
        kinds = set().union(*[_split(r)[1] for r in rules["roles"]]) if rules["roles"] else set()
        if (kind & kinds) and any(T.has_term(title, t) for s in rules["skills_know"] for t in [s["name"], *s.get("aliases", [])]): best = 0.5
    return best
MIN_TITLE = {"strict": 0.6, "balanced": 0.5, "wide": 0.3}

_AGENCY = re.compile(r"recruit|staffing|manpower|placement|talent (?:acquisition|solutions|corner|hub|connect|partners?)|\bhr (?:solutions|services|consult\w*)|job ?(?:sphere|hub|portal|consult\w*)|hiring (?:hub|partners?)|head ?hunt|"
                     r"^(?:crossover|turing|toptal|mercor|andela|braintrust|uplers|crossing hurdles|micro1|randstad|adecco|manpowergroup|teamlease|quess|robert half|hays|michael page|kforce|teksystems|careernet|careerxperts|instahyre|cutshort|talentrabbit|jobgether|lensa|dice|jobot|cybercoders)\b", re.I)
_UNNAMED = re.compile(r"^(?:(?:a|an|the|our)\s+)?(?:leading|reputed|top|well[- ]known|large|growing|fast[- ]growing|confidential|undisclosed|stealth|client|mnc|hiring for|company name)\b|\b(?:mnc|it company|it firm|client)$|^(?:n/?a|none|not disclosed|private advertiser)$", re.I)
_SCAM = re.compile(r"registration fee|security deposit|refundable deposit|training fee|pay (?:for|to) (?:the )?training|processing fee|joining fee|gift cards?", re.I)
_NOT_SCAM = re.compile(r"(?:\bno|never|\bnot?|don['’]?t|doesn['’]?t|without)\b[^.\n]{0,60}$", re.I)
_ONLY = re.compile(r"\b(?:must (?:be )?(?:located|based|resid\w*|live|living) in|(?:open|available) only to|only (?:open|available) to|candidates? (?:must|should) (?:be )?(?:based|located|resid\w*) in|remote[ (]*(?:within|in)|(?:us|usa|uk|eu|canada|europe|united states)[- ](?:only|based))\b[^.\n]{0,80}", re.I)
_AUTH = re.compile(r"authori[sz]ed to work in|work authori[sz]ation|right to work in|security clearance|green card|citizens? only", re.I)

def place_ok(j, rules):
    """(ok, reason). Unknown places are kept."""
    want, loc, mode = set(rules["countries"]), j.get("location") or "", (j.get("work_mode") or "").lower()
    remote = "remote" in mode or bool(P.REMOTE.search(loc)); there = P.countries_in(loc)
    if remote:
        limit = P.countries_in(j.get("applicant_location"))
        if limit and want and not limit & want: return False, "remote, but only for %s" % ", ".join(sorted(P.name(c) for c in limit)[:3])
        if "remote" not in rules["work_modes"] and "hybrid" not in mode: return False, "remote, which you don't want"
        if there and want and not there & want: return False, "remote, but only in %s" % ", ".join(sorted(P.name(c) for c in there)[:3])
        if there & want: return True, None
        if rules["global_remote"] or limit & want: return True, None
        if P.ANYWHERE.search("%s %s" % (loc, j.get("applicant_location") or "")): return False, "remote for any country, which is off in your rules"
        return (True, None) if want else (False, "remote from another country")   # just "Remote": unknown, so it is kept
    if there and not there & want: return False, "in %s" % ", ".join(sorted(P.name(c) for c in there)[:3])
    hybrid = "hybrid" in mode
    if mode and not hybrid and "onsite" not in rules["work_modes"]: return False, "on-site, which you don't want"
    if hybrid and "hybrid" not in rules["work_modes"]: return False, "hybrid, which you don't want"
    if rules["cities"] and not P.in_cities(loc, rules["cities"]):   # a place this program doesn't know may be a suburb, so it is kept
        other = P.other_city(loc)
        if other: return False, "in %s, not one of your cities" % other
    return True, None

def pay_top(text, currency):
    """Highest yearly pay a listing states in the person's currency, or None."""
    t = (text or "").replace(",", ""); cur = {"INR": r"₹|\binr\b|\brs\b|lpa|lakh|lac", "USD": r"\$|\busd\b", "GBP": r"£|\bgbp\b", "EUR": r"€|\beur\b"}.get(currency, r"\b%s\b" % re.escape(currency))
    if not re.search(cur, t, re.I): return None
    xs = [float(a) * (1e5 if re.match(r"l", b or "", re.I) else 1e3 if re.match(r"k", b or "", re.I) else 1) for a, b in re.findall(r"(\d+(?:\.\d+)?)\s*(lpa|lakhs?|lacs?|l\b|k\b)?", t, re.I)]
    if re.search(r"lpa|lakh|lac|\dl\b", t, re.I): xs = [x * 1e5 if x < 200 else x for x in xs]
    if not xs: return None
    top = max(xs) * (12 if re.search(r"month|/mo", t, re.I) else 2080 if re.search(r"hour|/hr", t, re.I) else 1)
    return top if top > 1000 else None

def quick(j, rules):
    """Checks on the listing alone, before a page is opened. Returns why it's dropped, or None."""
    t, co = (j.get("title") or "").strip(), (j.get("company") or "").strip()
    if not t or not j.get("url"): return "no title or link"
    if j.get("closed"): return "closed"
    if j.get("valid_through") and j["valid_through"] < T.today().isoformat(): return "closing date has passed"
    age = T.posted_age(j)
    if age is not None and age > rules["max_age_days"]: return "older than %d days" % rules["max_age_days"]
    w = next((x for x in rules["avoid_title_words"] if T.has_term(t, x)), None)
    if w: return "title has “%s”" % w
    if title_score(t, rules) < MIN_TITLE[rules["strictness"]]: return "different kind of work"
    lv = level(t, rules["roles"])
    if lv and lv != "intern" and lv not in rules["seniority"] and not (lv == "mid" and "entry" in rules["seniority"]): return "%s level" % lv
    types = job_types(j)
    if types and not types & set(rules["job_types"]): return "%s job" % sorted(types)[0].replace("_", "-")
    ok, why = place_ok(j, rules)
    if not ok: return why
    if any(T.norm_company(c) and T.norm_company(c) == T.norm_company(co) for c in rules["avoid_companies"]): return "company you avoid"
    if not rules["allow_agencies"] and (j.get("agency") or _AGENCY.search(co)): return "staffing agency"
    if not rules["allow_unnamed_employers"] and co and _UNNAMED.search(co): return "employer isn't named"
    mn = j.get("years_min")
    if mn is not None and mn > rules["max_years_asked"]: return "asks for %g+ years" % mn
    if rules["salary_min"]:
        top = pay_top(j.get("salary"), rules["salary_currency"])
        if top and top < rules["salary_min"]: return "pays less than your minimum"
    return None

def full(j, rules):
    """Everything again with the full description. Adds min_years, skills found and a score for ordering."""
    if j.get("open_status") == "closed": return "closed"
    why = quick(j, rules)
    if why: return why
    desc = j.get("description") or ""
    m = _SCAM.search(desc)
    if m and not _NOT_SCAM.search(desc[max(0, m.start() - 80):m.start()]): return "asks applicants for money"
    if not j.get("company") and not rules["allow_unnamed_employers"]: return "employer isn't named"
    mn, _ = T.years_asked(j.get("title"), T.required_text(desc))
    listed = j.get("years_min"); mn = max([x for x in (mn, listed) if x is not None], default=None)
    if mn is not None and mn > rules["max_years_asked"]: return "asks for %g+ years" % mn
    j["min_years"] = mn
    if "remote" in ((j.get("work_mode") or "") + (j.get("location") or "")).lower():
        want = set(rules["countries"])
        for m in _ONLY.finditer(desc):
            where = P.countries_in(m.group(0)) or P.countries_in(re.sub(r"(?i)\bus\b", "USA", m.group(0)))
            if where and want and not where & want and not P.ANYWHERE.search(desc[:4000]): return "remote, but only in %s" % ", ".join(sorted(P.name(c) for c in where)[:2])
        if want and not P.countries_in(j.get("location")) & want and _AUTH.search(desc):
            line = next((l for l in desc.splitlines() if _AUTH.search(l)), "")
            if P.countries_in(re.sub(r"(?i)\bus\b|\bu\.s\.?", "USA", line)) - want and not P.countries_in(line) & want: return "remote, but needs the right to work elsewhere"
    text = "%s\n%s" % (j["title"], desc); hit = lambda names: any(T.has_term(text, n) for n in names)
    j["skills_seen"] = [s["name"] for s in rules["skills_know"] if hit([s["name"], *s.get("aliases", [])])]
    j["skills_learning_seen"] = [s for s in rules["skills_learning"] if hit([s])]; j["skills_never_seen"] = [s for s in rules["skills_never"] if hit([s])]
    return None

def score(j, rules):
    """Order of the shortlist: right work 45, their skills 25, fresh 15, proven open 10, few applicants 5."""
    age = T.posted_age(j); n = len(j.get("skills_seen") or []); bad = len(j.get("skills_never_seen") or [])
    s = 45 * title_score(j.get("title"), rules) + 25 * min(1, n / 4) - 4 * min(3, bad)
    s += 7 if age is None else 15 if age <= 1 else 12 if age <= 3 else 9 if age <= 7 else 5 if age <= 14 else 2
    s += 10 if j.get("open_status") == "open" else 0
    a = j.get("applicants"); s += 2 if a is None else 5 if a < 25 else 3 if a < 100 else 0
    if j.get("min_years") is not None and j["min_years"] * 12 > rules["experience_total_months"]: s -= 8
    return round(s, 1)
