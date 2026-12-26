"""Finding people to write to about one job. Paid (Treg), inside the same daily limit. Only people whose current employer matches are returned."""
import re
from urllib.parse import urlsplit
from . import config, dashboard, net, places as P, rules as R, text as T

RECRUIT = ["recruiter", "talent acquisition", "human resources", "hr manager", "hr executive", "people operations"]
_RECRUITER = re.compile(r"recruit|talent|\bhr\b|human resources|people (?:ops|operations|partner)|hiring", re.I)
_BOSS = re.compile(r"manager|head|lead|director|founder|owner|\bv\.?p\b|vice president|chief|\bc[etmfo]o\b", re.I)
_NOT_SITE = re.compile(r"linkedin|facebook|instagram|twitter|youtube|wikipedia|glassdoor|indeed|naukri|ambitionbox|crunchbase|zaubacorp|tofler|justdial|indiamart|google\.|foundit|shine\.com|internshala|wellfound|greenhouse|lever\.co|ashbyhq|smartrecruiters|workable|apna\.co|hirist|himalayas|remoteok|weworkremotely", re.I)

def tokens(name): return [w for w in T.norm_company(name).split() if len(w) > 1] or T.norm(name).split()
def works_there(person_company, name):
    have = T.norm(person_company).split(); want = tokens(name)
    return bool(have and want) and ("".join(have) == "".join(want) or all(w in have for w in want))
def site_of(url, name):
    """The employer's own domain, or None. A lookalike ("broadwayworld.com" for "Broadway") isn't accepted."""
    h = re.sub(r"^(?:www\d?|careers|jobs)\.", "", (urlsplit(url or "").hostname or "").lower())
    if not h or _NOT_SITE.search(h) or h.count(".") > 2: return None
    label, whole = h.split(".")[0].replace("-", ""), "".join(tokens(name))
    return h if label == whole or label in [whole + s for s in ("tech", "technologies", "labs", "ai", "hq", "app", "india", "global", "software", "solutions", "group", "digital", "inc", "co", "online")] else None

def find(job_id, kinds=None, limit=None, with_email=False):
    job = dashboard.call("get_job", {"job_id": job_id}); c = dashboard.call("search_config"); rules = c["rules"]; name = job.get("company")
    if not name: raise dashboard.DashboardError("This job has no company name, so nobody can be looked up.")
    cfg = config.load(); limit = max(1, min(limit or rules["contacts_per_job"] or 2, 5)); kinds = kinds or rules["contact_kinds"] or ["recruiter"]
    if not cfg.get("treg_key"): raise dashboard.DashboardError("Finding people needs a Treg key on this computer. Call connect_help and show the command.")
    budget = net.Budget(rules["daily_spend_usd"]); before = budget.spent(); treg = net.Treg(cfg["treg_key"], budget)
    country = (sorted(P.countries_in(job.get("location")) & set(rules["countries"])) or rules["countries"] or [None])[0]
    site = site_of(job.get("apply_url"), name) or site_of(job.get("url"), name); notes = []
    if not site:
        d = treg.call("treg.google.serp.organic", {"q": name + " official website", "country": (country or "us").lower(), "limit": 5}, max_cost=0.01, source="Contacts")
        site = next((s for r in (d.get("output") or d).get("results") or [] for s in [site_of(r.get("url") or r.get("link"), name)] if s), None)
    if not site: notes.append("The company's website couldn't be confirmed. Check it's the same company before writing to anyone.")
    def people(titles, words):
        body = {"company_domain": site, "title": titles, "limit": 6} if site else {"q": "%s currently working at %s%s" % (words, name, " in " + P.name(country) if country else ""), "limit": 6}
        if site and country: body["country"] = country
        return (treg.call("treg.people.search", body, max_cost=0.05, source="Contacts").get("output") or {}).get("people") or []
    out, seen = [], set()
    def take(kind, rows, fits):
        for p in rows:
            t, u = p.get("title") or "", p.get("profile_url") or ""
            if u in seen or not re.match(r"https://([a-z]+\.)?linkedin\.com/in/", u) or p.get("title_match") not in (None, "current") or not works_there(p.get("company"), name) or not fits(t): continue
            if country and p.get("location") and P.countries_in(p["location"]) and country not in P.countries_in(p["location"]): continue
            seen.add(u); out.append({"kind": kind, "name": p["name"], "title": t, "linkedin_url": u, "location": p.get("location"), "evidence": "%s at %s, current on LinkedIn%s" % (t, p.get("company"), " since " + p["title_since"][:7] if p.get("title_since") else "")})
    work = [job["title"]] + rules["roles"][:4]
    if "recruiter" in kinds: take("recruiter", people(RECRUIT, "recruiters or HR"), lambda t: bool(_RECRUITER.search(t)))
    if "hiring_manager" in kinds and len(out) < limit: take("hiring_manager", people([x + s for x in rules["roles"][:2] for s in (" manager", " lead")] + ["founder", "director"], "managers of " + rules["roles"][0]), lambda t: bool(_BOSS.search(t)) and not _RECRUITER.search(t))
    if "referral" in kinds and len(out) < limit: take("referral", people(work, "people in the role " + rules["roles"][0]), lambda t: R.title_score(t, rules) >= 0.5 and not _BOSS.search(t))
    out = out[:limit]
    if with_email and site:
        for p in out[:2]:
            o = treg.call("treg.people.email.find", {"domain": site, "full_name": p["name"]}, max_cost=0.01, source="Contacts").get("output") or {}
            if not o.get("email"): continue
            st = "verified" if o.get("verified") else None
            if not st:
                v = treg.call("treg.people.email.verify", {"email": o["email"]}, max_cost=0.01, source="Contacts").get("output") or {}
                st = None if v.get("status") == "invalid" else "verified" if v.get("status") == "valid" or v.get("valid") else "unverified"
            if st: p.update(email=o["email"], email_status=st)
    if not out: notes.append("Nobody was found whose current employer clearly matches. That isn't proof nobody works there.")
    return {"company": name, "job": job["title"], "people": out, "notes": notes, "cost_usd": round(budget.spent() - before, 4)}
