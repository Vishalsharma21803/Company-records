"""Reading pages: job cards on a results page, the job data inside a job page, and proof that a job can still be applied to."""
import json, re
from urllib.parse import urljoin
from . import text as T
from bs4 import BeautifulSoup

def soup(h): return BeautifulSoup(h or "", "html.parser")

def cards(h, base, link_re):
    """Each job link plus the lines of its own card."""
    rx = re.compile(link_re); key = lambda x: urljoin(base, x.split("?")[0].split("#")[0]); seen, out = set(), []
    for a in soup(h).find_all("a", href=True):
        if not rx.search(a["href"]) or key(a["href"]) in seen: continue
        node = a
        while node.parent is not None and node.parent.name not in ("body", "html", "[document]"):
            if len({key(x["href"]) for x in node.parent.find_all("a", href=True) if rx.search(x["href"])}) > 1: break
            node = node.parent
        seen.add(key(a["href"]))
        out.append({"url": key(a["href"]), "href": a["href"], "title": a.get("title") or a.get_text(" ", strip=True), "lines": [l.strip() for l in node.get_text("\n").split("\n") if l.strip()]})
    return out

def ld_items(h):
    for s in soup(h).find_all("script", type=re.compile(r"ld\+json", re.I)):
        try: d = json.loads(s.string or s.get_text() or "", strict=False)
        except ValueError: continue
        for it in d if isinstance(d, list) else d.get("@graph", [d]) if isinstance(d, dict) else []:
            if isinstance(it, dict): yield it

def _s(x):
    if x is None: return ""
    if isinstance(x, (list, tuple)): return ", ".join(_s(i) for i in x if _s(i))
    if isinstance(x, dict): return _s(x.get("name") or x.get("addressLocality") or "")
    return str(x)
def _place(jp):
    out = []
    locs = jp.get("jobLocation") or []
    for l in locs if isinstance(locs, list) else [locs]:
        a = l.get("address") if isinstance(l, dict) else None
        if isinstance(a, dict): out.append(", ".join(dict.fromkeys(x for x in (_s(a.get("addressLocality")), _s(a.get("addressRegion")), _s(a.get("addressCountry"))) if x)))
        elif isinstance(a, str): out.append(a)
    return "; ".join(dict.fromkeys(x for x in out if x)) or None
def _pay(jp):
    b = jp.get("baseSalary"); v = b.get("value") if isinstance(b, dict) else None
    if not isinstance(v, dict): return None
    try: lo = float(v.get("minValue") or v.get("value") or 0); hi = float(v.get("maxValue") or 0)
    except (TypeError, ValueError): return None
    if lo <= 0: return None
    unit = (v.get("unitText") or "").lower(); f = lambda x: "{:,.0f}".format(x)
    return "%s %s%s%s" % ((b.get("currency") or "").upper(), f(lo), "–" + f(hi) if hi > lo else "", " per " + unit if unit else "")

TYPES = {"FULL_TIME": "Full-time", "PART_TIME": "Part-time", "INTERN": "Internship", "CONTRACTOR": "Contract", "TEMPORARY": "Contract"}
def job_data(h):
    """The page's own machine-readable job record (schema.org JobPosting), or None."""
    jp = next((i for i in ld_items(h) if "JobPosting" in str(i.get("@type"))), None)
    if not jp: return None
    exp = jp.get("experienceRequirements"); mn = mx = None
    if isinstance(exp, dict):
        try: mn = round(float(exp.get("monthsOfExperience")) / 6) / 2 or None   # to the half year. 0 or 1 month is a placeholder, so the text decides
        except (TypeError, ValueError): pass
    elif isinstance(exp, str) and re.search(r"\d|fresher", exp, re.I): mn, mx = T.years_label(exp)
    remote = "TELECOMMUTE" in str(jp.get("jobLocationType") or "").upper(); et = _s(jp.get("employmentType"))
    return {"title": T.html_to_text(_s(jp.get("title"))), "company": T.html_to_text(_s(jp.get("hiringOrganization"))) or None, "posted_at": T.date_of(jp.get("datePosted")), "valid_through": T.date_of(jp.get("validThrough")),
            "description": T.html_to_text(jp.get("description") or ""), "employment_type": ", ".join(TYPES.get(x.strip().upper().replace("-", "_").replace(" ", "_"), x.strip()) for x in et.split(",")) if et else None,
            "location": _place(jp) or ("Remote" if remote else None), "work_mode": "Remote" if remote else None, "salary": _pay(jp), "years_min": mn, "years_max": mx,
            "applicant_location": _s(jp.get("applicantLocationRequirements"))[:200] or None}

CLOSED = re.compile(r"^(?:sorry,? )?(?:(?:this|the) (?:job|role|position|listing|posting|vacancy|opening) (?:is |has (?:been )?)?(?:no longer (?:active|available|open|accepting applications)|closed|expired|filled)|no longer accepting applications|applications (?:are |have been )?closed|job (?:expired|no longer available)|position (?:has been )?filled)\b", re.I)
APPLY = re.compile(r"^(?:easy apply|quick apply|apply(?: now| here| online| today)?|apply (?:directly )?on (?:the )?(?:company|employer)(?:'s)? (?:site|website)|(?:sign|log) ?in to apply|register to apply|i'?m interested|apply (?:for|to) this (?:job|position|role|vacancy)|submit (?:your )?application)$", re.I)
def open_check(j, h):
    """(status, evidence, job data). "open" needs the same job, a real description and a working Apply button on the page itself."""
    d = job_data(h); page = soup(h)
    if any(CLOSED.search(t) for t in (e.get_text(" ", strip=True) for e in page.select("h1,h2,h3,[role=alert],p,span,div[class*=closed],div[class*=expired]")) if t and len(t) < 160): return "closed", "The page says the job is closed", d
    if d and d["valid_through"] and d["valid_through"] < T.today().isoformat(): return "closed", "The closing date %s has passed" % d["valid_through"], d
    if not d: return "unconfirmed", "The page has no readable job record", None
    if j.get("title") and not T.same_name(j["title"], d["title"], lambda x: " ".join(T.title_words(x))): return "unconfirmed", "The page shows another job: " + d["title"][:80], None
    if j.get("company") and d["company"] and not T.same_name(j["company"], d["company"], T.norm_company): return "unconfirmed", "The page shows another company: " + d["company"][:80], None
    if len(d["description"]) < 200: return "unconfirmed", "The description on the page is too short", d
    for e in page.select("button, a, [role=button], input[type=submit]"):
        if e.has_attr("disabled") or e.get("aria-disabled") == "true": continue
        label = re.sub(r"\s+", " ", e.get_text(" ", strip=True) or e.get("value") or e.get("aria-label") or "").strip()
        if len(label) <= 45 and APPLY.search(label): return "open", "Working Apply button on the job page", d
    return "unconfirmed", "No working Apply button seen on the page", d
