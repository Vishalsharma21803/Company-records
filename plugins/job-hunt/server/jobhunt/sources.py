"""Where jobs come from. Each source returns listings in one shape; nothing here decides whether a job fits."""
import html, json, re, threading, time
import xml.etree.ElementTree as ET
from urllib.parse import quote, quote_plus, urlsplit
from . import net, pages, places as P, text as T

slug = lambda s: re.sub(r"[^a-z0-9]+", "-", (s or "").lower()).strip("-")
def listing(platform, source, url, **kw):
    return {"platform": platform, "source": source, "url": url, "description": "", **{k: v for k, v in kw.items() if v not in (None, "")}}
def _find(lines, rx, flags=re.I): return next((m.group(0) for l in lines for m in [re.search(rx, l, flags)] if m), None)
AGE = r"(?:posted\s*)?(?:\d+\+?\s*(?:minutes?|mins?|hours?|hrs?|days?|weeks?|months?|[hdw]|mo)\s*ago|just (?:now|posted)|today|yesterday|few hours ago)"
EXP = r"\d+(?:\.\d)?\s*(?:-|–|to)\s*\d+(?:\.\d)?\s*(?:yrs?|years?)|min\.?\s*\d+\s*years?|\d+\+?\s*(?:yrs?|years?|year\(s\))(?: of exp)?|fresher|no experience required"
def _step(days, steps): return next((s for s in steps if days <= s), steps[-1])
class BadPage(RuntimeError): pass

class Query:
    """One search: a role in one place, with the person's limits."""
    def __init__(self, role, country, city, rules, days): self.role, self.country, self.city, self.rules, self.days = role, country, city, rules, days
    @property
    def where(self): return self.city or P.name(self.country)

# ---------------- job boards: page address + reader ----------------
def naukri(q, page):
    return "https://www.naukri.com/%s-jobs-in-%s%s?jobAge=%d&experience=%d" % (slug(q.role), slug(q.where), "-%d" % page if page > 1 else "", _step(q.days, [1, 3, 7, 15, 30]), q.rules["experience_total_months"] // 12)
def read_naukri(h, q):
    out = []
    for d in pages.ld_items(h):
        if d.get("@type") != "ItemList": continue
        for it in d.get("itemListElement") or []:
            m = re.search(r"-(\d{12})$", it.get("url") or "")
            if not m: continue
            y = re.search(r"-(\d+)-to-(\d+)-years?-\d{12}$", it["url"]); i = m.group(1)   # ids start with the posting date, DDMMYY
            out.append(listing("Naukri", "Naukri", it["url"], external_id=i, title=T.html_to_text(it.get("name")), years_min=float(y.group(1)) if y else None, posted_at=T.date_of("%s-%s-20%s" % (i[:2], i[2:4], i[4:6]))))
    if not out and not re.search(r"no result|no jobs? found|0 jobs", h, re.I): raise BadPage("the page had no job list")
    return out

def glassdoor(q, page):
    s = slug(q.role); return "https://www.glassdoor.co.in/Job/india-%s-jobs-SRCH_IL.0,5_IN115_KO6,%d%s.htm?fromAge=%d&sortBy=date_desc" % (s, 6 + len(s), "_IP%d" % page if page > 1 else "", _step(q.days, [1, 3, 7, 14, 30]))
def read_glassdoor(h, q):
    if "/job-listing/" not in h and "no jobs" not in h.lower(): raise BadPage("the page had no job list")
    out = []
    for c in pages.cards(h, "https://www.glassdoor.co.in", r"/job-listing/"):
        ln, t = c["lines"], c["title"]; i = re.search(r"jl=(\d+)", c["href"])
        if not t or t not in ln: continue
        n = ln.index(t); co = ln[n - 2] if n >= 2 and re.fullmatch(r"\d\.\d", ln[n - 1]) else ln[n - 1] if n else None
        out.append(listing("Glassdoor", "Glassdoor", c["url"] + ("?jl=" + i.group(1) if i else ""), external_id=i and i.group(1), title=t, company=co, location=ln[n + 1] if n + 1 < len(ln) else None, age_days=T.age_days(_find(ln, r"^\d+[dh]\+?$|^24h$")),
                           salary=_find(ln, r"₹\s?[\d.]+[LK]?\s*-\s*₹\s?[\d.]+[LK]?"), easy_apply=True if "Easy Apply" in ln else None))
    return out

def foundit(q, page):
    return "https://www.foundit.in/srp/results?query=%s&locations=%s&experienceRanges=0~%d&jobFreshness=%d%s" % (quote(q.role), quote(q.where), max(1, round(q.rules["max_years_asked"])), _step(q.days, [1, 3, 7, 15, 30]), "&start=%d" % ((page - 1) * 15) if page > 1 else "")
def read_foundit(h, q):
    out = []
    for c in pages.soup(h).select("div.cardContainer[id]"):
        t, co = c.select_one(".jobTitle"), c.select_one(".companyName")
        if not t: continue
        ln = [x.strip() for x in c.get_text("\n").split("\n") if x.strip()]; title, comp = t.get_text(" ", strip=True), co.get_text(" ", strip=True) if co else None
        loc = _find(ln[2:], r"[A-Za-z ]+,\s*India|Remote")
        out.append(listing("Foundit", "Foundit", "https://www.foundit.in/job/%s-%s-%s-%s" % (slug(title), slug(comp), slug((loc or "india").split(",")[0]), c["id"]), external_id=c["id"], title=title, company=comp, location=loc, years_min=T.years_label(_find(ln, EXP))[0], age_days=T.age_days(_find(ln, AGE))))
    return out

def wellfound(q, page): return "https://wellfound.com/role/l/%s/%s%s" % (slug(q.role), slug(P.name(q.country)), "?page=%d" % page if page > 1 else "")
def read_wellfound(h, q):
    out = []
    for c in pages.cards(h, "https://wellfound.com", r"^/jobs/\d+-"):
        ln = c["lines"]; e = re.search(r"(\d+)\s*\|?\s*years?\s*\|?\s*of exp", " | ".join(ln))
        out.append(listing("Wellfound", "Wellfound", c["url"], external_id=re.search(r"/jobs/(\d+)", c["url"]).group(1), title=c["title"], company=ln[0] if ln and ln[0] != c["title"] else None, years_min=float(e.group(1)) if e else None, age_days=T.age_days(_find(ln, AGE)),
                           location=re.sub(r"^(?:In office|Hybrid)\s*•\s*", "", _find(ln, r"^(?:In office|Remote|Hybrid)\b.*") or "") or P.name(q.country), work_mode=_find(ln, r"^(?:Remote|Hybrid)\b") or ("On-site" if _find(ln, r"^In office") else None),
                           employment_type=_find(ln, r"^(?:Full-time|Part-time|Internship|Contract)$"), salary=_find(ln, r"[₹$£€][\d.,]+[kKL]?\s*[–-]\s*[₹$£€][\d.,]+[kKL]?")))
    return out

def internshala(q, page):
    kind = "internships" if q.rules["job_types"] == ["internship"] else "jobs"
    return "https://internshala.com/%s/keywords-%s/%s" % (kind, quote(q.role.lower()), "page-%d/" % page if page > 1 else "")
def read_internshala(h, q):
    out = []
    for c in pages.cards(h, "https://internshala.com", r"/(?:job|internship)/detail/"):
        ln, t = c["lines"], c["title"]; i = re.search(r"(\d{6,})$", c["url"]); n = ln.index(t) if t in ln else -1
        out.append(listing("Internshala", "Internshala", c["url"], external_id=i and i.group(1), title=t, company=ln[n + 1] if 0 <= n < len(ln) - 1 else None, years_min=T.years_label(_find(ln, EXP))[0], age_days=T.age_days(_find(ln, AGE)),
                           employment_type="Internship" if "/internship/" in c["url"] else _find(ln, r"^(?:part time|full time)$"), work_mode="Remote" if _find(ln, r"^work from home$") else None))
    return out

def shine(q, page): return "https://www.shine.com/job-search/%s-jobs%s%s?sort=1" % (slug(q.role), "-in-" + slug(q.city) if q.city else "", "-%d" % page if page > 1 else "")
def read_shine(h, q):
    out = []
    for c in pages.cards(h, "https://www.shine.com", r"^/jobs/[^/]+/[^/]+/\d+"):
        ln = c["lines"]; co = next((l for l in ln if l != c["title"] and not re.search(AGE, l, re.I) and not re.match(r"(?:\d|new$|hot$|urgent|featured)", l, re.I)), None)
        out.append(listing("Shine", "Shine", c["url"], external_id=re.search(r"/(\d+)$", c["url"]).group(1), title=c["title"], company=co, years_min=T.years_label(_find(ln, EXP))[0], age_days=T.age_days(_find(ln, AGE))))
    return out

def apna(q, page): return "https://apna.co/jobs/%s-jobs%s%s" % (slug(q.role), "-in-" + slug(q.city) if q.city else "", "?page=%d" % page if page > 1 else "")
def read_apna(h, q):
    out = []
    for c in pages.cards(h, "https://apna.co", r"^/job/"):
        ln = c["lines"]; i = re.search(r"(\d{6,})", c["url"])
        out.append(listing("Apna", "Apna", c["url"], external_id=i and i.group(1), title=ln[0] if ln else c["title"], company=ln[1] if len(ln) > 1 else None, location=ln[2] if len(ln) > 2 else None, years_min=T.years_label(_find(ln, r"min\.?\s*\d+\s*years?|fresher"))[0]))
    return out

def indeed(q, page):
    site = P.C[q.country][1] if q.country in P.C else None
    if not site: return None
    return "https://%s.indeed.com/jobs?q=%s&l=%s&fromage=%d&sort=date" % (site, quote_plus(q.role), quote_plus(q.city or (P.name(q.country) if q.country != "US" else "")), _step(q.days, [1, 3, 7, 14]))
def read_indeed(h, q):
    m = re.search(r'window\.mosaic\.providerData\["mosaic-provider-jobcards"\]\s*=\s*(\{.*?\});', h, re.S)
    if not m:
        if re.search(r"jobsearch-NoResult|did not match any jobs", h): return []
        raise BadPage("the page had no job list")
    out, site = [], P.C[q.country][1]
    for r in json.loads(m.group(1))["metaData"]["mosaicProviderJobCardsModel"]["results"]:
        if not r.get("jobkey"): continue
        out.append(listing("Indeed", "Indeed", "https://%s.indeed.com/viewjob?jk=%s" % (site, r["jobkey"]), external_id=r["jobkey"], title=r.get("displayTitle") or r.get("title"), company=r.get("company"), location=r.get("formattedLocation"), posted_at=T.date_of(r.get("pubDate")),
                           salary=(r.get("salarySnippet") or {}).get("text"), easy_apply=bool(r.get("indeedApplyEnabled")), employment_type=", ".join(r.get("jobTypes") or []), closed=bool(r.get("expired")) or None))
    return out
#        address, reader, countries (None = any), pages per search, page is needed to prove it's open
BOARDS = {"naukri": (naukri, read_naukri, {"IN"}, 2), "glassdoor": (glassdoor, read_glassdoor, {"IN"}, 1), "foundit": (foundit, read_foundit, {"IN"}, 2), "wellfound": (wellfound, read_wellfound, None, 1), "internshala": (internshala, read_internshala, {"IN"}, 1),
          "shine": (shine, read_shine, {"IN"}, 1), "apna": (apna, read_apna, {"IN"}, 1), "indeed": (indeed, read_indeed, None, 1)}   # Indeed asks for sign-in from page 2

def indeed_page(j, h):
    """Indeed draws its Apply button with script, so the page's own data is read instead."""
    page = pages.soup(h); d = page.select_one("#jobDescriptionText") or page.select_one(".simple-job-description-html"); t = page.title.get_text(" ", strip=True) if page.title else ""
    if not d or not j.get("title") or j["title"].lower()[:25] not in t.lower(): return None
    desc = d.get_text("\n", strip=True)[:20000]
    if re.search(r'"expiredJobMetadataModel":\{', h) or re.search(r"this job has expired|no longer accepting applications", h, re.I): return "closed", "Indeed marks the job as expired", desc
    live = re.search(r'"expiredJobMetadataModel":null', h) and re.search(r'indeedapply/applybyapplyablejobid|"applyButtonLinkModel":\{|"companyApplyUrl"|apply on company site', h, re.I)
    return ("open", "Indeed shows the job as open, with a working apply link", desc) if live else ("unconfirmed", "No working Apply button seen on the page", desc)

# ---------------- LinkedIn through Treg (public job search; no LinkedIn account is used) ----------------
_LI_LEVEL = {"intern": ["internship"], "entry": ["entry", "associate"], "mid": ["associate", "mid-senior"], "senior": ["mid-senior"], "lead": ["mid-senior", "director"]}
def linkedin(q, treg, page):
    levels = list(dict.fromkeys(x for s in q.rules["seniority"] for x in _LI_LEVEL[s]))
    d = treg.call("harvestapi.linkedin.search.jobs", None, "GET", {"search": q.role, "location": q.where, "sortBy": "date", "postedLimit": "24h" if q.days <= 1 else "week" if q.days <= 7 else "month", "experienceLevel": ",".join(levels), "page": page}, max_cost=0.01, source="LinkedIn")
    out = []
    for e in d.get("elements") or []:
        if not e.get("id"): continue
        loc = e.get("location"); loc = loc.get("linkedinText") if isinstance(loc, dict) else loc; co = e.get("company")
        out.append(listing("LinkedIn", "LinkedIn", "https://www.linkedin.com/jobs/view/%s" % e["id"], external_id=str(e["id"]), title=e.get("title"), company=co.get("name") if isinstance(co, dict) else co, location=loc, posted_at=T.date_of(e.get("postedDate")), easy_apply=e.get("easyApply"), work_mode="Remote" if re.search("remote", loc or "", re.I) else None))
    return out
def linkedin_page(j, treg):
    e = treg.call("harvestapi.linkedin.job.get", None, "GET", {"url": j["url"]}, max_cost=0.01, source="LinkedIn").get("element") or {}
    if not e: raise RuntimeError("LinkedIn returned no details for the job")
    co = e.get("company") or {}; loc = e.get("location") or {}; am = e.get("applyMethod") or {}
    j.update({k: v for k, v in {"description": e.get("descriptionText") or T.html_to_text(e.get("descriptionHtml")), "title": e.get("title"), "company": co.get("name") if isinstance(co, dict) else None, "location": loc.get("linkedinText") if isinstance(loc, dict) else None, "posted_at": T.date_of(e.get("postedDate")),
        "employment_type": (e.get("employmentType") or "").replace("_", "-").capitalize(), "work_mode": {"remote": "Remote", "hybrid": "Hybrid", "on_site": "On-site", "onsite": "On-site"}.get((e.get("workplaceType") or "").lower()), "apply_url": am.get("companyApplyUrl"), "valid_through": T.date_of(e.get("expireAt"))}.items() if v})
    try: j["applicants"] = int(e["applicants"])
    except (KeyError, TypeError, ValueError): pass
    st = (e.get("jobState") or "").upper()
    if e.get("closedAt") or st in ("CLOSED", "EXPIRED", "SUSPENDED") or e.get("jobApplicationLimitReached"): return "closed", "LinkedIn shows the job as closed"
    return ("open", "LinkedIn lists the job as open for applications") if st == "LISTED" else ("unconfirmed", "LinkedIn doesn't say whether the job is open")

_BD = "https://api.brightdata.com/datasets/v3"
def linkedin_bright(queries, key, log, wait=900):
    """Bright Data's ready-made LinkedIn collection. Paid from the Bright Data account, so it doesn't count towards the Treg limit."""
    h = {"Authorization": "Bearer " + key}
    body = [{"keyword": q.role, "location": q.where, "country": q.country, "selective_search": True, "time_range": "Past 24 hours" if q.days <= 1 else "Past week" if q.days <= 7 else "Past month"} for q in queries]
    r = net.request("POST", _BD + "/trigger", h, body, {"dataset_id": "gd_lpfll7v5hcqtkxl6l", "include_errors": "true", "type": "discover_new", "discover_by": "keyword", "limit_per_input": 25}, 60, private=True)
    if not r.ok: raise net.Blocked("Bright Data's LinkedIn collection isn't available on this account (HTTP %d)" % r.status)
    sid = r.json()["snapshot_id"]; end = time.time() + wait
    while time.time() < end:
        s = net.request("GET", "%s/progress/%s" % (_BD, sid), h, private=True).json().get("status")
        if s == "ready": break
        if s == "failed": raise RuntimeError("Bright Data's LinkedIn collection failed")
        time.sleep(15)
    else: raise RuntimeError("Bright Data's LinkedIn collection took too long")
    out = []
    for l in net.request("GET", "%s/snapshot/%s" % (_BD, sid), h, params={"format": "ndjson"}, timeout=120, private=True).text.splitlines():
        try: r = json.loads(l)
        except ValueError: continue
        if r.get("error") or not r.get("job_posting_id"): continue
        n = re.sub(r"\D", "", str(r.get("job_num_applicants") or "")); is_open = r.get("application_availability")
        out.append(listing("LinkedIn", "LinkedIn", "https://www.linkedin.com/jobs/view/%s" % r["job_posting_id"], external_id=str(r["job_posting_id"]), title=r.get("job_title"), company=r.get("company_name"), location=r.get("job_location"), posted_at=T.date_of(r.get("job_posted_date")), apply_url=r.get("apply_link"),
                           description=T.html_to_text(r.get("job_description_formatted")) or r.get("job_summary"), employment_type=r.get("job_employment_type"), applicants=int(n) if n else None, easy_apply=bool(r.get("is_easy_apply")), agency=bool(re.search("staffing and recruiting", r.get("job_industries") or "", re.I)) or None,
                           open_status="open" if is_open is True else "closed" if is_open is False else "unconfirmed", open_evidence="LinkedIn lists the job as open for applications" if is_open is True else "LinkedIn doesn't say whether the job is open", checked_at=T.now_iso()))
    return out

# ---------------- company job boards (free). Being on the employer's live board is proof that the job is open ----------------
_ATS = [("greenhouse", r"https?://(?:job-boards|boards)(?:\.eu)?\.greenhouse\.io/([\w-]+)/jobs/(\d+)"), ("lever", r"https?://jobs\.(?:eu\.)?lever\.co/([\w.-]+)/([0-9a-f-]{36})"), ("ashby", r"https?://jobs\.ashbyhq\.com/([\w.%-]+)/([0-9a-f-]{36})"), ("smartrecruiters", r"https?://(?:jobs|careers)\.smartrecruiters\.com/([\w-]+)/(\d{6,})")]
def ats_of(url):
    for a, rx in _ATS:
        m = re.match(rx, url or "")
        if m: return a, m.group(1), m.group(2)
    return None
_cache, _lock = {}, threading.Lock()
def ats_board(ats, name, company=None, countries=()):
    k = (ats, name.lower())
    with _lock:
        if k in _cache: return _cache[k]
    if not re.fullmatch(r"[\w.%-]{1,80}", name): raise ValueError("bad board name")
    co, out = company or name, []
    def add(i, title, loc, url, posted, desc, apply=None, etype=None, mode=None, company=None, ref=None):
        if url: out.append({**listing("Career site", "Company job boards", url, external_id="%s:%s:%s" % (ats, name, i), title=title, company=company or co, location=loc, posted_at=T.date_of(posted), description=desc, apply_url=apply or url, employment_type=etype, work_mode=mode), "ats_id": str(i), "ref": ref})
    if ats == "greenhouse":
        d = net.get_json("https://boards-api.greenhouse.io/v1/boards/%s/jobs?content=true" % name)
        for j in d.get("jobs") or []:
            loc = (j.get("location") or {}).get("name"); add(j["id"], j.get("title"), loc, j.get("absolute_url"), j.get("first_published") or j.get("updated_at"), T.html_to_text(html.unescape(j.get("content") or "")), mode="Remote" if re.search("remote", loc or "", re.I) else None, company=company or j.get("company_name"))
    elif ats == "lever":
        for j in net.get_json("https://api.lever.co/v0/postings/%s?mode=json" % name):
            c = j.get("categories") or {}; desc = (j.get("descriptionPlain") or "") + "".join("\n%s:\n%s" % (l.get("text") or "", T.html_to_text(l.get("content"))) for l in j.get("lists") or []) + "\n" + (j.get("additionalPlain") or "")
            add(j["id"], j.get("text"), "; ".join(x for x in c.get("allLocations") or [c.get("location")] if x) + (" (%s)" % j["country"] if j.get("country") else ""), j.get("hostedUrl"), j.get("createdAt"), desc.strip(), j.get("applyUrl"), c.get("commitment"), {"remote": "Remote", "hybrid": "Hybrid", "onsite": "On-site"}.get(j.get("workplaceType")))
    elif ats == "ashby":
        for j in net.get_json("https://api.ashbyhq.com/posting-api/job-board/%s" % name).get("jobs") or []:
            if j.get("isListed", True): add(j["id"], j.get("title"), "; ".join(x for x in [j.get("location")] + [s.get("location") for s in j.get("secondaryLocations") or []] if x), j.get("jobUrl"), j.get("publishedAt"), j.get("descriptionPlain") or T.html_to_text(j.get("descriptionHtml")), j.get("applyUrl"),
                {"FullTime": "Full-time", "PartTime": "Part-time", "Intern": "Internship"}.get(j.get("employmentType"), j.get("employmentType")), {"Remote": "Remote", "Hybrid": "Hybrid", "OnSite": "On-site"}.get(j.get("workplaceType")))
    elif ats == "smartrecruiters":
        for c in list(countries)[:4] or [""]:
            for off in range(0, 300, 100):
                page = net.get_json("https://api.smartrecruiters.com/v1/companies/%s/postings?limit=100&offset=%d%s" % (name, off, "&country=" + c.lower() if c else "")).get("content") or []
                for j in page:
                    l = j.get("location") or {}; u = "https://jobs.smartrecruiters.com/%s/%s" % (name, j["id"])
                    add(j["id"], j.get("name"), l.get("fullLocation") or ", ".join(x for x in (l.get("city"), l.get("region"), (l.get("country") or "").upper()) if x), u, j.get("releasedDate"), "", None, (j.get("typeOfEmployment") or {}).get("label"), "Remote" if l.get("remote") else "Hybrid" if l.get("hybrid") else None, (j.get("company") or {}).get("name"), j.get("ref"))
                if len(page) < 100: break
    else: raise ValueError("no public feed for " + ats)
    with _lock: _cache[k] = out
    return out
def ats_open(j):
    """Marks a listing from a live employer board as open, filling in what its list leaves out."""
    if not j.get("description") and j.get("ref") and urlsplit(j["ref"]).hostname == "api.smartrecruiters.com":
        s = ((net.get_json(j["ref"]).get("jobAd") or {}).get("sections") or {}); j["description"] = "\n".join("%s:\n%s" % ((v or {}).get("title") or "", T.html_to_text((v or {}).get("text"))) for v in s.values())
    j.update(open_status="open", open_evidence="On the employer's own live job board", checked_at=T.now_iso()); return j
def ats_check(j, countries):
    """An employer-board link found somewhere else: read the board again."""
    ats, name, i = ats_of(j.get("apply_url")) or ats_of(j["url"])
    hit = next((x for x in ats_board(ats, name, None, countries) if x["ats_id"].lower() == i.lower()), None)
    if not hit: return "closed", "No longer on the employer's job board"
    ats_open(hit); j.update({k: v for k, v in hit.items() if v not in (None, "") and k not in ("source", "platform")}); return "open", hit["open_evidence"]

# ---------------- free remote-job feeds. They are lists, so each job's own page still has to prove it is open ----------------
def himalayas(rules, roles, log):
    out, seen = [], set()
    for role in roles:
        for c in rules["countries"][:2] or [None]:
            try: d = net.get_json("https://himalayas.app/jobs/api/search?q=%s%s&sort=recent" % (quote(role), "&country=" + c if c else ""))
            except Exception as e: log("Himalayas “%s”: %s" % (role, e)); continue
            for r in d.get("jobs") or []:
                u = r.get("guid") or r.get("applicationLink"); lim = r.get("locationRestrictions") or []
                if not u or u in seen: continue
                seen.add(u); pay = "%s %s–%s per year" % (r["currency"], r["minSalary"], r["maxSalary"]) if r.get("minSalary") and r.get("currency") and r.get("salaryPeriod") == "annual" else None
                out.append(listing("Himalayas", "Himalayas", u, external_id=u.rstrip("/").split("/companies/")[-1], title=r.get("title"), company=r.get("companyName"), location="Remote (%s)" % (", ".join(lim[:6]) if lim else "worldwide"), posted_at=T.date_of(int(r["pubDate"])) if r.get("pubDate") else None, valid_through=T.date_of(int(r["expiryDate"])) if r.get("expiryDate") else None,
                                   description=T.html_to_text(r.get("description") or r.get("excerpt")), employment_type="Internship" if r.get("employmentType") == "Intern" else r.get("employmentType"), work_mode="Remote", applicant_location=", ".join(lim), salary=pay, apply_url=r.get("applicationLink"), needs_open="Himalayas lists it as open; check on the employer's site"))
    return out
def remoteok(rules, roles, log):
    out = []
    for r in net.get_json("https://remoteok.com/api"):
        if r.get("position") and r.get("url"):
            out.append(listing("Remote OK", "Remote OK", r["url"], external_id=str(r.get("id")), title=html.unescape(r["position"]), company=html.unescape(r.get("company") or ""), location="Remote (%s)" % (r.get("location") or "worldwide"), posted_at=T.date_of(r.get("date")), description=T.html_to_text(r.get("description")), work_mode="Remote", applicant_location=r.get("location"),
                               salary="USD %s–%s per year" % (r["salary_min"], r["salary_max"]) if r.get("salary_min") else None, needs_open="Listed on Remote OK; check on the employer's site"))
    return out
def weworkremotely(rules, roles, log):
    r = net.request("GET", "https://weworkremotely.com/remote-jobs.rss")
    if not r.ok: raise RuntimeError("HTTP %d" % r.status)
    if b"<!ENTITY" in r.body[:5000]: raise RuntimeError("unexpected feed")
    out = []
    for i in ET.fromstring(r.body).iter("item"):
        g = lambda k: (i.findtext(k) or "").strip(); co, _, title = g("title").partition(": ")
        if g("link"): out.append(listing("We Work Remotely", "We Work Remotely", g("link"), external_id=g("link").rstrip("/").rsplit("/", 1)[-1], title=title or co, company=co if title else None, location="Remote (%s)" % (g("region") or "worldwide"), applicant_location=g("region"), posted_at=T.date_of(g("pubDate")), description=T.html_to_text(g("description")), employment_type=g("type"), work_mode="Remote", needs_open="Listed on We Work Remotely; check on the employer's site"))
    return out
def hirist(q, page):
    """Free. Technology jobs in India only."""
    out = []
    for j in net.get_json("https://gladiator.hirist.com/job/search?query=%s&page=%d&posting=%d&industry=&size=20" % (quote_plus(q.role), page - 1, _step(q.days, [1, 3, 5, 7, 15, 30]))).get("data") or []:
        num = lambda k: float(j[k]) if str(j.get(k) or "").replace(".", "", 1).isdigit() else None; t = j.get("title") or ""
        out.append(listing("Hirist", "Hirist", j.get("jobDetailUrl") or "https://www.hirist.tech/j/%s" % j["id"], external_id=str(j["id"]), title=t.split(" - ", 1)[1] if " - " in t else t, company=(j.get("companyData") or {}).get("companyName") or j.get("creatorDomainName"), location=", ".join(l.get("name", "") for l in j.get("locations") or [] if isinstance(l, dict)), years_min=num("min"), posted_at=T.date_of(num("createdTimeMs")), applicants=int(num("applyCount") or 0) or None))
    return out

# ---------------- Google and Hirebase through Treg: links to employers' own pages ----------------
_ELSEWHERE = re.compile(r"\.keka\.com/careers/jobdetails/\d+|\.darwinbox\.in/ms/candidate/careers/|zohorecruit\.(?:in|com|eu)/jobs/Careers/\d+|\.freshteam\.com/jobs/|apply\.workable\.com/[^/]+/j/|ats\.rippling\.com/[^/]+/jobs/|\.bamboohr\.com/careers/\d+|\.recruitee\.com/o/|\.teamtailor\.com/jobs/\d+|\.breezy\.hr/p/|\.jobs\.personio\.(?:de|com)/job/\d+", re.I)
_SITES = "(site:job-boards.greenhouse.io OR site:boards.greenhouse.io OR site:jobs.lever.co OR site:jobs.ashbyhq.com OR site:jobs.smartrecruiters.com OR site:apply.workable.com%s)"
def google(q, treg):
    query = '"%s" %s %s' % (q.role, q.where, _SITES % (" OR site:keka.com OR site:zohorecruit.in OR site:darwinbox.in" if q.country == "IN" else ""))
    d = treg.call("treg.google.serp.organic", {"q": query, "country": q.country.lower(), "limit": 20, "tbs": "qdr:w" if q.days <= 7 else "qdr:m"}, max_cost=0.01, source="Google"); out = []
    for r in (d.get("output") or d).get("results") or []:
        u = (r.get("url") or r.get("link") or "").split("?")[0]; a = ats_of(u); t = r.get("title") or ""
        if a or _ELSEWHERE.search(u): out.append(listing("Career site", "Google", u, external_id="%s:%s:%s" % a if a else u, title=re.split(r"\s+(?:[|–@-]|at)\s+", t)[0].strip() or t, company=a[1] if a else None, description=r.get("snippet"), title_guess=True))
    return out
def hirebase(rules, roles, days, treg):
    body = {"job_titles": roles, "geo_locations": [{"country": P.name(c)} for c in rules["countries"][:3]], "days_ago": days, "limit": 50, "page": 1}
    d = treg.call("hirebase.jobs.search", body, max_cost=0.2, source="Hirebase"); out = []
    for r in d.get("jobs") or (d.get("output") or {}).get("jobs") or []:
        u = r.get("application_link")
        if u: out.append(listing("Career site", "Hirebase", u, external_id=str(r.get("_id") or u), title=r.get("job_title"), company=r.get("company_name"), location=r.get("location_raw"), posted_at=T.date_of(r.get("date_posted")), description=T.html_to_text(r.get("description")), employment_type=r.get("job_type"), work_mode={"Remote": "Remote", "Hybrid": "Hybrid", "In-Person": "On-site"}.get(r.get("location_type")), agency=str(r.get("recruiter_agency")).lower() == "true" or None))
    return out
