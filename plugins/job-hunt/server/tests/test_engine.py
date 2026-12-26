"""python3 -m unittest discover -s plugins/job-hunt/server/tests   (no network, no keys)"""
import shutil, datetime as dt, http.server, json, os, pathlib, stat, sys, tempfile, threading, unittest
from unittest import mock
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
_tmp = tempfile.TemporaryDirectory(); os.environ["COMPANY_RECORDS_HOME"] = _tmp.name
from jobhunt import config, contacts, dashboard, net, pages, places as P, rules as R, search as X, server, sources as S, text as T

BASE = {"roles": [], "avoid_title_words": [], "skills_know": [], "skills_learning": [], "skills_never": [], "experience_total_months": 24, "experience_fulltime_months": 24, "max_years_asked": 3, "seniority": ["entry", "mid"], "job_types": ["full_time"], "countries": ["IN"], "cities": [],
        "work_modes": ["onsite", "hybrid", "remote"], "global_remote": False, "salary_min": None, "salary_currency": "INR", "max_age_days": 14, "jobs_per_day": 20, "strictness": "balanced", "allow_agencies": False, "allow_unnamed_employers": False, "avoid_companies": [], "career_pages": [], "daily_spend_usd": 1, "contact_kinds": ["recruiter"], "contacts_per_job": 2, "notes": ""}
K = lambda n, *a: {"name": n, "aliases": list(a)}
JAVA = {**BASE, "roles": ["Java Developer", "Backend Developer", "Software Engineer"], "skills_know": [K("Java"), K("Spring Boot"), K("SQL")], "avoid_title_words": ["JavaScript", "Android"], "skills_never": ["PHP"]}
MARKETER = {**BASE, "roles": ["Digital Marketing Executive", "Marketing Specialist", "SEO Specialist"], "skills_know": [K("Google Ads", "AdWords"), K("SEO"), K("Email marketing")], "avoid_title_words": ["Telecalling"], "cities": ["Pune"]}
ANALYST = {**BASE, "roles": ["Data Analyst", "Business Analyst", "BI Analyst"], "skills_know": [K("SQL"), K("Power BI"), K("Excel")], "countries": ["GB"], "salary_min": 30000, "salary_currency": "GBP"}
ACCOUNTANT = {**BASE, "roles": ["Accountant", "Accounts Executive"], "skills_know": [K("Tally"), K("GST")], "seniority": ["entry", "mid", "senior"]}
def job(title, **k): return {"platform": "Naukri", "source": "Naukri", "url": "https://x.example/" + S.slug(title), "title": title, "company": "Acme Foods", "location": "Pune, India", "description": "", **k}

class People(unittest.TestCase):
    """The same code for people in different fields: right jobs stay, wrong ones go."""
    def verdicts(self, rules, keep, drop):
        for t in keep: self.assertIsNone(R.quick(job(t, **({"location": "London, UK"} if rules is ANALYST else {})), rules), t)
        for t in drop: self.assertIsNotNone(R.quick(job(t, **({"location": "London, UK"} if rules is ANALYST else {})), rules), t)
    def test_java(self): self.verdicts(JAVA, ["Java Developer", "Java Backend Engineer", "Software Development Engineer - Java", "Junior Java Developer", "Associate Software Engineer", "Spring Boot Developer"], ["JavaScript Developer", "Senior Java Developer", "Java Architect", "Android Developer (Java)", "Sales Executive", "Java Trainer", "Software Engineering Intern", "Marketing Manager"])
    def test_marketer(self): self.verdicts(MARKETER, ["Digital Marketing Executive", "Executive - Digital Marketing", "SEO Specialist", "SEO Executive", "Digital Marketing Specialist", "Digital Marketing & Lead Generation Executive", "SEO & Analytics Specialist"], ["Marketing Manager Trainee Internship", "Telecalling & Digital Marketing Executive", "Software Engineer", "Account Executive", "Senior SEO Specialist", "Executive Chef"])
    def test_analyst(self): self.verdicts(ANALYST, ["Data Analyst", "Junior Business Analyst", "Data Analytics Specialist - Analyst", "Power BI Analyst"], ["Data Entry Operator", "Data Engineer", "Head of Business Analysis", "Business Development Executive", "Data Centre Technician"])
    def test_accountant(self): self.verdicts(ACCOUNTANT, ["Accountant", "Senior Accountant", "Accounts Executive", "Accountant - GST & Tally"], ["Account Manager", "Software Engineer", "Chief Accountant"])
    def test_wanted_words_are_not_levels(self):
        lead = {**BASE, "roles": ["Team Lead"], "skills_know": [K("x")]}; self.assertIsNone(R.quick(job("Team Lead - Support"), lead)); self.assertIsNone(R.level("Executive Assistant", ["Executive Assistant"]))
    def test_staff(self): self.assertIsNone(R.level("Staff Nurse")); self.assertIsNone(R.level("Staff Accountant")); self.assertEqual(R.level("Staff Software Engineer"), "lead"); self.assertIsNone(R.level("Head Office Accountant"))
    def test_place(self):
        ok = lambda r, **k: R.place_ok(job("x", **k), r)[0]
        self.assertTrue(ok(MARKETER, location="Pune (Kothrud), Maharashtra")); self.assertFalse(ok(MARKETER, location="Mumbai, India")); self.assertTrue(ok(MARKETER, location="Remote - India")); self.assertTrue(ok(MARKETER, location="")); self.assertTrue(ok(MARKETER, location="India")); self.assertTrue(ok(MARKETER, location="Some Unknown Suburb, Maharashtra")); self.assertTrue(ok({**MARKETER, "cities": ["Mumbai"]}, location="Vasai East, Vasai")); self.assertFalse(ok({**ANALYST, "cities": ["London"]}, location="Manchester, UK"))
        self.assertFalse(ok(JAVA, location="Austin, TX")); self.assertFalse(ok(JAVA, location="Remote (US Only)")); self.assertFalse(ok(JAVA, location="Remote (worldwide)", work_mode="Remote")); self.assertTrue(ok({**JAVA, "global_remote": True}, location="Remote (worldwide)", work_mode="Remote")); self.assertTrue(ok(JAVA, location="Remote", work_mode="Remote")); self.assertFalse(ok(JAVA, location="Remote", applicant_location="United States, Canada")); self.assertTrue(ok(JAVA, location="Remote", applicant_location="India, Nepal"))
        self.assertTrue(ok({**JAVA, "cities": ["Gurgaon"]}, location="Gurugram, Haryana")); self.assertTrue(ok({**JAVA, "cities": ["Delhi NCR"]}, location="Noida")); self.assertFalse(ok({**JAVA, "work_modes": ["remote"]}, location="Pune", work_mode="On-site")); self.assertFalse(ok({**JAVA, "work_modes": ["onsite"]}, location="Remote", work_mode="Remote"))
    def test_full_description(self):
        d = "About us: 20 years in business.\nRequirements\n2+ years of experience in Java and SQL.\nNice to have:\n7+ years of leadership\n" + "x " * 200
        j = job("Java Developer", description=d); self.assertIsNone(R.full(j, JAVA)); self.assertEqual(j["min_years"], 2); self.assertEqual(j["skills_seen"], ["Java", "SQL"])
        for text, why in (("Minimum 6 years of experience in Java.", "asks for 6"), ("A refundable deposit of Rs 2000 is needed.", "money"), ("Job Type: Contract", "contract")): self.assertIn(why, R.full(job("Java Developer", description=text + "\n" + d.replace("2+", "1+")), JAVA) or "", text)
        self.assertIsNone(R.full(job("Java Developer", description="We never ask for a registration fee.\n" + d), JAVA))
        self.assertIn("United States", R.full(job("Java Developer", location="Remote", work_mode="Remote", description="You must be located in the United States.\n" + d), JAVA))
    def test_pay(self):
        self.assertEqual(R.pay_top("₹3L – ₹5L", "INR"), 500000); self.assertEqual(R.pay_top("8-9.5 Lacs PA ₹", "INR"), 950000); self.assertEqual(R.pay_top("£28,000 a year", "GBP"), 28000); self.assertIsNone(R.pay_top("$90k", "GBP")); self.assertEqual(R.pay_top("INR 25,000 per month", "INR"), 300000)
        self.assertIn("pays less", R.quick(job("Data Analyst", location="London", salary="£20,000 - £24,000 a year"), ANALYST)); self.assertIsNone(R.quick(job("Data Analyst", location="London"), ANALYST))
    def test_age_company(self):
        old = (T.today() - dt.timedelta(days=30)).isoformat(); self.assertIn("older", R.quick(job("Java Developer", posted_at=old), JAVA)); self.assertIsNone(R.quick(job("Java Developer", posted_at=old), {**JAVA, "max_age_days": 60}))
        self.assertEqual(R.quick(job("Java Developer", company="ABC Staffing Solutions"), JAVA), "staffing agency"); self.assertIsNone(R.quick(job("Java Developer", company="ABC Staffing Solutions"), {**JAVA, "allow_agencies": True}))
        self.assertEqual(R.quick(job("Java Developer", company="A leading MNC"), JAVA), "employer isn't named"); self.assertEqual(R.quick(job("Java Developer", company="Acme Foods Pvt Ltd"), {**JAVA, "avoid_companies": ["acme foods"]}), "company you avoid")

PAGE = """<html><title>Java Developer</title><script type="application/ld+json">%s</script><h1>Java Developer</h1>%s</html>"""
def page(extra="", body="<button>Apply now</button>", **k): return PAGE % (json.dumps({"@type": "JobPosting", "title": "Java Developer", "hiringOrganization": {"name": "Acme Foods Pvt Ltd"}, "description": "Work with Java. " * 30, "datePosted": "2026-12-20", **k}), body + extra)
class Pages(unittest.TestCase):
    def st(self, h, **k): return pages.open_check(job("Java Developer", **k), h)[0]
    def test_open_needs_proof(self):
        self.assertEqual(self.st(page()), "open"); self.assertEqual(self.st(page(body="<p>hello</p>")), "unconfirmed"); self.assertEqual(self.st(page(body="<button disabled>Apply now</button>")), "unconfirmed"); self.assertEqual(self.st(page("<p>This job is no longer accepting applications</p>")), "closed")
        self.assertEqual(self.st(page(validThrough="2020-01-01")), "closed"); self.assertEqual(self.st("<html>Please verify you are human</html>"), "unconfirmed"); self.assertEqual(self.st(page(), company="Other Bank"), "unconfirmed"); self.assertEqual(self.st(page(body="<a href='/x'>Apply for a loan</a>")), "unconfirmed")
    def test_years(self):
        for t, want in (("We have 20 years in business. 3+ years of experience in sales", 3), ("0-2 years", 0), ("Freshers welcome", 0), ("Minimum 4 years' experience", 4), ("Great place to work", None), ("Founded in 1990, serving clients for 25 years", None)): self.assertEqual(T.years_asked("", t)[0], want, t)
    def test_placeholder_years(self):
        for months, want in ((1, None), (0, None), (24, 2)): self.assertEqual(pages.job_data(page(experienceRequirements={"@type": "OccupationalExperienceRequirements", "monthsOfExperience": months}))["years_min"], want)
    def test_text(self):
        self.assertFalse(T.has_term("JavaScript developer", "Java")); self.assertTrue(T.has_term("Core Java, Spring", "java")); self.assertFalse(T.has_term("C++ developer", "C")); self.assertEqual(T.age_days("3 weeks ago"), 21); self.assertEqual(T.date_of(1798185087), "2026-12-25")
    def test_ats_links(self):
        self.assertEqual(S.ats_of("https://job-boards.greenhouse.io/acme/jobs/123"), ("greenhouse", "acme", "123")); self.assertIsNone(S.ats_of("https://evil.example/?u=https://job-boards.greenhouse.io/acme/jobs/123"))
        for bad in ("file:///etc/passwd", "http://localhost/x", "http://169.254.169.254/latest", "http://192.168.1.1/", "http://10.0.0.2", "ftp://x.com/a"): self.assertFalse(net.public_url(bad), bad)
        self.assertTrue(net.public_url("https://jobs.example.com/1"))

class Money(unittest.TestCase):
    def setUp(self): (config.home() / "spend.jsonl").unlink(missing_ok=True)
    def test_limit_holds_with_parallel_calls(self):
        b, ok, no = net.Budget(0.10), [], []
        def go():
            try: i = b.book(0.01, "x"); ok.append(i); b.settle(i, 0.009, 200)
            except net.SpendLimit: no.append(1)
        ts = [threading.Thread(target=go) for _ in range(40)]; [t.start() for t in ts]; [t.join() for t in ts]
        self.assertLessEqual(b.spent(), 0.10); self.assertTrue(no); self.assertGreaterEqual(len(ok), 10)
    def test_unknown_charge_counts_in_full_and_day_resets(self):
        day = ["2026-12-26"]; b = net.Budget(0.05, today=lambda: day[0]); i = b.book(0.05, "x"); b.settle(i, None, None)
        with self.assertRaises(net.SpendLimit): net.Budget(0.05, today=lambda: day[0]).book(0.01, "y")
        day[0] = "2026-12-27"; b.book(0.05, "x")
    def test_zero_means_nothing_paid(self):
        with self.assertRaises(net.SpendLimit): net.Budget(0).book(0.0001, "x")

class Fake(http.server.BaseHTTPRequestHandler):
    seen = []
    def log_message(self, *a): pass
    def do_GET(self): Fake.seen.append((self.path, dict(self.headers))); self.send_response(302 if self.path == "/go" else 200); self.send_header("Location", "/other"); self.end_headers(); self.wfile.write(b"{}")
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"]))); Fake.seen.append((body, dict(self.headers))); p = body["params"]
        if body["method"] == "tools/list": out = {"tools": [{"name": n, "description": "", "inputSchema": {}, **({"_meta": {"internal": True}} if n == "secret_new" else {})} for n in ("get_started", "save_jobs", "search_config", "secret_new")]}
        else:
            r = {"search_config": {"missing": [], "rules": JAVA, "scraper": {}}, "save_jobs": [{"url": j["url"], "title": j["title"], "company": j["company"], "result": "skipped" if j["verdict"] == "skip" else "over_limit" if j["company"] == "Full" else "ready"} for j in p["arguments"].get("jobs", [])]}.get(p["name"], "fine")
            out = {"content": [{"type": "text", "text": json.dumps(r)}]}
        self.send_response(200 if self.headers.get("Authorization") == "Bearer crp_secret_token_1234" else 401); self.end_headers(); self.wfile.write(json.dumps({"jsonrpc": "2.0", "id": 1, "result": out}).encode())
class Plugin(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Fake); threading.Thread(target=cls.web.serve_forever, daemon=True).start(); cls.url = "http://127.0.0.1:%d" % cls.web.server_port
        config.save({"url": cls.url, "token": "crp_secret_token_1234", "treg_key": "treg_secret_key_9876"})
    @classmethod
    def tearDownClass(cls): cls.web.shutdown(); cls.web.server_close()
    def tool(self, name, **a): r = server.run_tool(name, a); return r.get("isError", False), r["content"][0]["text"]
    def test_config_is_private(self): self.assertEqual(stat.S_IMODE((config.home() / "config.json").stat().st_mode), 0o600)
    def test_ai_never_sees_the_proof_tools(self):
        names = [t["name"] for t in server.handle({"method": "tools/list"})["tools"]]; self.assertIn("get_started", names); self.assertIn("start_search", names)
        for n in ("save_jobs", "search_config", "save_run", "known_jobs", "secret_new"): self.assertNotIn(n, names)
        self.assertTrue(self.tool("save_jobs", jobs=[])[0])
    def test_shipped_list_has_no_internal_tools_shown(self):
        with mock.patch.object(dashboard, "rpc", side_effect=dashboard.NotConnected("x")): names = {t["name"] for t in server.remote_tools()}
        self.assertIn("get_playbook", names); self.assertFalse(names & server.HIDDEN)
    def test_keys_never_come_back(self):
        err, text = self.tool("connect_help"); self.assertIn("…9876", text); self.assertNotIn("treg_secret_key", text); self.assertNotIn("crp_secret", text)
        with mock.patch.object(server, "RUN", {"connect_help": lambda: "boom treg_secret_key_9876"}): self.assertNotIn("treg_secret", self.tool("connect_help")[1])
    def test_key_does_not_follow_a_redirect(self):
        Fake.seen.clear(); r = net.request("GET", self.url + "/go", {"X-Treg-Token": "k"}, private=True); self.assertEqual(r.status, 302); self.assertEqual([p for p, _ in Fake.seen], ["/go"])
    def test_decisions_carry_scraped_proof(self):
        d = X.runs_dir() / "20261226-120000"; d.mkdir(parents=True, exist_ok=True)
        jobs = [{**job("Java Developer"), "id": 1, "open_status": "unconfirmed", "open_evidence": "no page", "checked_at": T.now_iso(), "min_years": 2, "description": "d" * 400}, {**job("Backend Developer"), "id": 2, "open_status": "open", "open_evidence": "Working Apply button", "checked_at": T.now_iso(), "min_years": None, "description": "d" * 400}]
        X.write(d / "shortlist.json", jobs); X.write(d / "state.json", {"run_id": "20261226-120000", "status": "done", "started_at": T.now_iso(), "finished_at": T.now_iso(), "sources": {}, "problems": []})
        self.assertEqual(len(json.loads(self.tool("get_shortlist")[1])["jobs"]), 2)
        err, t = self.tool("save_decisions", decisions=[{"id": 1, "verdict": "fit", "reason": "Java and SQL are the main work here", "open": {"status": "open"}}]); self.assertTrue(err); self.assertIn("unknown open", t)
        self.assertTrue(self.tool("save_decisions", decisions=[{"id": 9, "verdict": "fit", "reason": "Java and SQL are the main work here"}])[0]); self.assertTrue(self.tool("save_decisions", decisions=[{"id": 1, "verdict": "great", "reason": "Java and SQL are the main work here"}])[0])
        Fake.seen.clear(); err, t = self.tool("save_decisions", decisions=[{"id": 1, "verdict": "fit", "reason": "Java and SQL are the main work here", "min_years": 0}, {"id": 2, "verdict": "skip", "reason": "Needs PHP, which is on the never list"}]); self.assertFalse(err, t); self.assertEqual(json.loads(t)["still_waiting"], 0)
        sent = next(b for b, _ in Fake.seen if isinstance(b, dict) and b["params"].get("name") == "save_jobs")["params"]["arguments"]["jobs"]; sent.sort(key=lambda j: j["verdict"]); self.assertEqual(sent[0]["open"]["status"], "unconfirmed"); self.assertEqual(sent[0]["min_years"], 2); self.assertTrue(X.Judged().has(jobs[1])); self.assertFalse(X.Judged().has(jobs[0]))
    def test_strong_matches_get_the_days_places_first(self):
        d = X.runs_dir() / "20261226-121500"; d.mkdir(parents=True, exist_ok=True); why = "Java and SQL are the main work here"
        X.write(d / "shortlist.json", [{**job("Java Developer", company=c, url="https://a.example/h%d" % i), "id": i, "open_status": "open", "open_evidence": "Working Apply button", "checked_at": T.now_iso(), "min_years": None, "description": "d" * 400} for i, c in enumerate(("A", "B", "C", "Full"), 1)])
        X.write(d / "state.json", {"run_id": d.name, "status": "done", "started_at": T.now_iso(), "finished_at": T.now_iso(), "sources": {}, "problems": []}); names = lambda: [j["company"] for b, _ in Fake.seen if b["params"].get("name") == "save_jobs" for j in b["params"]["arguments"]["jobs"]]
        Fake.seen.clear(); r = json.loads(self.tool("save_decisions", decisions=[{"id": 1, "verdict": "check", "match_pct": 60, "reason": why}, {"id": 2, "verdict": "check", "match_pct": 80, "reason": why}])[1])
        self.assertEqual(names(), []); self.assertEqual(r["still_waiting"], 2); self.assertIn("kept_until_all_are_judged", r); self.assertEqual([j["id"] for j in json.loads(self.tool("get_shortlist")[1])["jobs"]], [3, 4])
        r = json.loads(self.tool("save_decisions", decisions=[{"id": 4, "verdict": "check", "match_pct": 50, "reason": why}, {"id": 3, "verdict": "fit", "match_pct": 70, "reason": why}])[1])
        self.assertEqual(names(), ["C", "B", "A", "Full"]); self.assertEqual(r["still_waiting"], 0); self.assertIn("1 didn't fit", r["not_saved_today"])
        kept = X.undecided(); self.assertEqual([j["company"] for j in kept], ["Full"]); self.assertNotIn("open_status", kept[0]); self.assertEqual(X.undecided(d.name), [])
        shutil.rmtree(d)
    def test_contacts_same_company_only(self):
        self.assertTrue(contacts.works_there("Acme Foods Private Limited", "Acme Foods Pvt Ltd")); self.assertFalse(contacts.works_there("Acme Steel", "Acme Foods")); self.assertEqual(contacts.site_of("https://www.acmefoods.com/careers", "Acme Foods Pvt Ltd"), "acmefoods.com"); self.assertIsNone(contacts.site_of("https://broadwayworld.com", "Broadway"))
    def test_protocol(self): self.assertEqual(server.handle({"method": "initialize", "params": {"protocolVersion": "2025-06-18"}})["protocolVersion"], "2025-06-18"); self.assertRaises(KeyError, server.handle, {"method": "nope"})

class WholeSearch(unittest.TestCase):
    def setUp(self): shutil.rmtree(X.runs_dir()); X.runs_dir().mkdir(exist_ok=True)
    def test_find_drop_open_shortlist(self):
        rows = [job("Java Developer", url="https://a.example/1"), job("Java Developer", url="https://b.example/2", platform="Shine", source="Shine"), job("Java Developer II", company="Beta Labs", url="https://a.example/3"), job("Chef", url="https://a.example/4"), job("Backend Developer", company="Gamma", url="https://a.example/5"), job("Java Engineer", company="Delta", url="https://a.example/6")]
        sent = []
        def remote(name, a=None):
            sent.append(name)
            return {"search_config": {"missing": [], "rules": JAVA, "scraper": {"default_provider": "treg", "boards": {"naukri": {"provider": "default", "enabled": True}}, "sources": {}}}, "known_jobs": [i for i, j in enumerate((a or {}).get("jobs", [])) if j["company"] == "Gamma"], "save_run": "ok"}[name]
        class Client:
            def page(self, url, *_):
                if url.endswith("/6"): raise RuntimeError("refused")
                return page(title="Java Developer II" if url.endswith("/3") else "Java Developer", hiringOrganization={"name": "Beta Labs" if url.endswith("/3") else "Acme Foods"})
        with mock.patch.object(S, "BOARDS", {"naukri": (lambda q, n: "https://list.example/%s/%d" % (S.slug(q.role), n), lambda h, q: [dict(r) for r in rows], None, 1)}), mock.patch.object(net, "Treg", lambda k, b: Client()):
            s = X.Search("20261226-130000", {"treg_key": "k"}, remote).run()
        self.assertEqual(s["status"], "done", s.get("error")); got = X.read(X.runs_dir() / "20261226-130000" / "shortlist.json")
        self.assertEqual({j["company"]: j["open_status"] for j in got}, {"Acme Foods": "open", "Beta Labs": "open", "Delta": "unconfirmed"}); self.assertEqual(next(j for j in got if j["company"] == "Acme Foods")["also_on"], [{"platform": "Shine", "url": "https://b.example/2"}]); self.assertEqual(s["dropped"]["already on your dashboard"], 1); self.assertIn("save_run", sent)
    def test_limit_reached_keeps_jobs_for_next_time(self):
        rows = [job("Java Developer", company="C%d" % i, url="https://a.example/%d" % i, age_days=1) for i in range(5)]; left = [2]
        remote = lambda n, a=None: {"search_config": {"missing": [], "rules": JAVA, "scraper": {"default_provider": "treg", "boards": {"naukri": {"provider": "default", "enabled": True}}, "sources": {}}}, "known_jobs": [], "save_run": "ok"}[n]
        class Client:
            def page(self, url, *_):
                if "list." in url: return ""
                if not left[0]: raise net.SpendLimit("today's spending limit is reached")
                left[0] -= 1; return page(hiringOrganization={"name": "C" + url[-1]})
        with mock.patch.object(S, "BOARDS", {"naukri": (lambda q, n: "https://list.example/1", lambda h, q: [dict(r) for r in rows], None, 1)}), mock.patch.object(net, "Treg", lambda k, b: Client()):
            s = X.Search("20261226-150000", {"treg_key": "k"}, remote).run()
        self.assertEqual(s["shortlisted"], 2); kept = X.read(config.home() / "waiting.json"); self.assertEqual(len(kept), 3); self.assertTrue(all("open_status" not in j and j["posted_at"] for j in kept)); X.write(config.home() / "waiting.json", [])
    def test_no_sources_is_a_failure_not_an_empty_success(self):
        remote = lambda n, a=None: {"missing": [], "rules": JAVA, "scraper": {"default_provider": "treg", "boards": {"naukri": {"provider": "default", "enabled": True}}, "sources": {}}}
        d = X.runs_dir() / "20261225-100000"; d.mkdir(); X.write(d / "state.json", {"run_id": d.name, "status": "done"}); X.write(d / "shortlist.json", [{**job("Java Developer"), "id": 1}])   # a job from yesterday can't hide it
        s = X.Search("20261226-140000", {"token": "x"}, remote).run(); self.assertEqual(s["status"], "failed"); self.assertIn("no Treg key", s["error"])
if __name__ == "__main__": unittest.main()
