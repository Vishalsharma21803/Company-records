"""One search, start to finish: find, drop what clearly doesn't fit, open every remaining job, and leave a shortlist for the person's AI."""
import collections, datetime as dt, json, os, re, sys, threading, time, traceback
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit
from . import config, dashboard, net, pages, places as P, rules as R, sources as S, text as T

MAX_ROLES, MAX_PLACES = 8, 3
LIST_PAGES = {"treg": 10, "brightdata": 3}      # results pages per board
JOB_PAGES = {"treg": (40, 160), "brightdata": (12, 50)}   # job pages per board, and in total. Bright Data opens one page at a time
SLOW = {"glassdoor": 12}                        # opens slowly and seldom shows an Apply button, so it gets a small lane of its own
TIME_LIMIT = 40 * 60

def runs_dir(): return config.home() / "runs"
def write(path, data):
    tmp = path.with_suffix(".tmp"); tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1)); os.replace(tmp, path)
def read(path, default=None):
    try: return json.loads(path.read_text())
    except (OSError, ValueError): return default
def alive(pid):
    try: os.kill(pid, 0); return True
    except (OSError, TypeError): return False
def latest(finished=False):
    try: ids = sorted((p.name for p in runs_dir().iterdir() if (p / "state.json").exists()), reverse=True)
    except OSError: return None
    for i in ids:
        s = read(runs_dir() / i / "state.json", {})
        if s.get("status") == "running" and not alive(s.get("pid")): s.update(status="failed", error="The search stopped before it finished. Start it again.")
        if not finished or s.get("status") == "done": return s
    return None

def same_job(j): return "%s|%s" % (T.norm_company(j.get("company")), T.title_key(j.get("title"))) if j.get("company") else j["url"]
class Judged:
    """Jobs their AI already said no to, so they don't come back every day."""
    def __init__(self): self.path = config.home() / "skipped.json"; self.d = read(self.path, {})
    def has(self, j): return j["url"] in self.d or same_job(j) in self.d
    def add(self, j):
        old = (T.today() - dt.timedelta(days=60)).isoformat(); self.d = {k: v for k, v in read(self.path, {}).items() if v >= old}
        for k in (j["url"], same_job(j)): self.d[k] = T.today().isoformat()
        write(self.path, self.d)

PROOF = ("open_status", "open_evidence", "checked_at", "also_on", "score")
def undecided(but=None):
    """Jobs from the last finished search that never got saved (day's limit reached, or nobody judged them). They are opened again."""
    s = latest(finished=True)
    if not s or s["run_id"] == but: return []
    d = runs_dir() / s["run_id"]; done = read(d / "decisions.json", {})
    return [{k: v for k, v in j.items() if k not in PROOF + ("id",)} for j in read(d / "shortlist.json", []) if str(j["id"]) not in done]

class Search:
    def __init__(self, run_id, cfg=None, remote=None):
        self.id, self.dir = run_id, runs_dir() / run_id; self.dir.mkdir(parents=True, exist_ok=True)
        self.cfg, self.remote = cfg or config.load(), remote or dashboard.call
        self.t0, self.lock = time.time(), threading.Lock()
        self.state = {"run_id": run_id, "status": "running", "pid": os.getpid(), "started_at": T.now_iso(), "step": "Starting"}
        self.waiting, self.errors, self.dropped, self.by_source = [], [], collections.Counter(), collections.defaultdict(collections.Counter); self.save()
    def save(self, **kw):
        with self.lock: self.state.update(kw); write(self.dir / "state.json", self.state)
    def log(self, msg):
        with self.lock, open(self.dir / "log.txt", "a") as f: f.write("%s %s\n" % (time.strftime("%H:%M:%S"), config.scrub(msg, self.cfg)))
    def problem(self, msg):
        msg = config.scrub(msg, self.cfg)[:300]; self.log("PROBLEM " + msg)
        if msg not in self.errors: self.errors.append(msg)
    def drop(self, j, why):
        with self.lock: self.dropped[why] += 1; self.by_source[j["source"]]["dropped"] += 1
        with open(self.dir / "dropped.jsonl", "a") as f: f.write(json.dumps({"title": j.get("title"), "company": j.get("company"), "url": j["url"], "source": j["source"], "why": why}, ensure_ascii=False) + "\n")

    def later(self, j, why):
        self.drop(j, why); self.waiting.append({k: v for k, v in j.items() if k not in PROOF})

    # ---------- set-up ----------
    def prepare(self):
        c = self.remote("search_config")
        if c["missing"]: raise RuntimeError("Setup isn't finished. Still missing: %s." % ", ".join(c["missing"]))
        self.rules, self.sources = c["rules"], c["scraper"]; r = self.rules
        last = read(config.home() / "last_search.json", {}).get("finished"); gap = (time.time() - last) / 86400 if last else 1e9
        self.days = max(1, min(r["max_age_days"], int(gap) + 2))   # after the first search, only what is new since the last one
        self.budget = net.Budget(r["daily_spend_usd"], self.id); self.treg = self.bright = None
        try: self.treg = net.Treg(self.cfg.get("treg_key"), self.budget)
        except net.Blocked: pass
        try: self.bright = net.Bright(self.cfg.get("brightdata_key"))
        except net.Blocked: pass
        roles = r["roles"][:MAX_ROLES]
        self.queries = [S.Query(role, c_, city, r, self.days) for c_ in (r["countries"][:MAX_PLACES]) for city in ([x for x in r["cities"][:MAX_PLACES] if P.countries_in(x) in (set(), {c_})] or [None]) for role in roles]
        self.queries.sort(key=lambda q: roles.index(q.role)); self.roles = roles
        self.log("roles %s; %d searches; jobs up to %d days old; limit $%.2f, spent today $%.2f" % (roles, len(self.queries), self.days, r["daily_spend_usd"], self.budget.spent()))
    def provider(self, board):
        b = self.sources["boards"].get(board) or {}; p = b.get("provider", "default"); p = self.sources["default_provider"] if p == "default" else p
        return p, self.treg if p == "treg" else self.bright

    # ---------- find ----------
    def board(self, name):
        address, reader, countries, deep = S.BOARDS[name]; label = {"naukri": "Naukri", "indeed": "Indeed"}.get(name, name.capitalize())
        qs = [q for q in self.queries if not countries or q.country in countries]
        if not qs: return []
        p, client = self.provider(name)
        if not client: self.problem("%s: skipped, no %s key on this computer" % (label, "Treg" if p == "treg" else "Bright Data")); return []
        todo = [(q, n) for n in range(1, deep + 1) for q in qs]; seen_url, out, bad = set(), [], 0
        for q, n in todo:
            u = address(q, n)
            if not u or u in seen_url: continue
            if len(seen_url) >= LIST_PAGES[p] or self.late(0.4): break
            seen_url.add(u)
            try: got = reader(client.page(u, label, q.country), q)
            except net.Blocked as e: self.problem("%s: stopped, %s" % (label, e)); break
            except Exception as e:
                bad += 1; self.log("%s “%s” in %s, page %d: %s" % (label, q.role, q.where, n, e))
                if bad >= 3 and not out: break
                continue
            out += got; self.log("%s “%s” in %s, page %d: %d jobs" % (label, q.role, q.where, n, len(got)))
        if bad: self.problem("%s: %d of %d results pages couldn't be read" % (label, bad, len(seen_url)))
        return out
    def linkedin(self):
        p, client = self.provider("linkedin")
        if not client: self.problem("LinkedIn: skipped, no %s key on this computer" % ("Treg" if p == "treg" else "Bright Data")); return []
        if p == "brightdata": return S.linkedin_bright(self.queries[:LIST_PAGES["treg"]], self.cfg["brightdata_key"], self.log)
        out = []
        for q in self.queries[:LIST_PAGES["treg"]]:
            for n in (1, 2):
                got = S.linkedin(q, client, n); out += got
                if len(got) < 20: break
        return out
    def each_query(self, fn, client, limit):
        out = []
        for q in self.queries[:limit]:
            try: out += fn(q, client)
            except net.Blocked: raise
            except Exception as e: self.log("“%s”: %s" % (q.role, e))
        return out
    def employers(self):
        boards = {(b["ats"], b["slug"].lower()): (b["ats"], b["slug"], b["company"]) for b in [*self.rules["career_pages"], *read(config.home() / "employers.json", [])]}
        out, bad = [], []
        def one(b):
            try: return [S.ats_open(dict(j)) for j in S.ats_board(*b, countries=self.rules["countries"]) if not R.quick(j, self.rules)]
            except Exception as e: bad.append("%s (%s)" % (b[2], e)); return []
        with ThreadPoolExecutor(8) as ex:
            for got in ex.map(one, list(boards.values())[:200]): out += got
        if bad: self.problem("Company job boards: %d of %d couldn't be read: %s" % (len(bad), len(boards), ", ".join(bad[:5])))
        return out
    def find(self):
        on, r, tasks = self.sources["sources"], self.rules, {}
        for b in S.BOARDS:
            if (self.sources["boards"].get(b) or {}).get("enabled"): tasks[b] = lambda b=b: self.board(b)
        if (self.sources["boards"].get("linkedin") or {}).get("enabled") and self.queries: tasks["linkedin"] = self.linkedin
        if on.get("ats"): tasks["ats"] = self.employers
        if "remote" in r["work_modes"]:
            if on.get("himalayas"): tasks["himalayas"] = lambda: S.himalayas(r, self.roles, self.log)
            if on.get("global"): tasks["remoteok"] = lambda: S.remoteok(r, self.roles, self.log); tasks["weworkremotely"] = lambda: S.weworkremotely(r, self.roles, self.log)
        if on.get("hirist") and "IN" in r["countries"]: tasks["hirist"] = lambda: self.each_query(lambda q, _: S.hirist(q, 1), None, 8)
        for k, fn in (("google", lambda: self.each_query(S.google, self.treg, 6)), ("hirebase", lambda: S.hirebase(r, self.roles, self.days, self.treg))):
            if on.get(k) and self.queries:
                if self.treg: tasks[k] = fn
                else: self.problem("%s: skipped, no Treg key on this computer" % k.capitalize())
        self.save(step="Searching %d places" % len(tasks)); found = []
        def run(k):
            try: got = tasks[k](); self.log("== %s: %d jobs" % (k, len(got))); return got
            except net.Blocked as e: self.problem("%s: stopped, %s" % (k.capitalize(), e))
            except Exception as e: self.problem("%s: %s" % (k.capitalize(), str(e)[:200])); self.log(traceback.format_exc())
            return []
        with ThreadPoolExecutor(8) as ex:
            for got in ex.map(run, list(tasks)): found += got
        if not found and self.errors: raise RuntimeError("No source could be searched. " + " · ".join(self.errors[:6]))   # before adding old jobs, so they can't hide it
        for j in found: self.by_source[j["source"]]["found"] += 1
        old = read(config.home() / "waiting.json", []) + undecided(self.id); self.log("%d jobs kept from last time" % len(old)); found += old   # jobs there was no time for
        return found

    # ---------- narrow down ----------
    def narrow(self, found):
        seen, keep, judged = {}, [], Judged()
        for j in found:
            if j.get("age_days") is not None and not j.get("posted_at"): j["posted_at"] = (T.today() - dt.timedelta(days=round(j.pop("age_days")))).isoformat()
            if not j.get("url") or not urlsplit(j["url"]).scheme.startswith("http"): continue
            k = (j["platform"], j.get("external_id") or j["url"])
            if k in seen: continue
            seen[k] = 1; why = R.quick(j, self.rules) or ("you already said no to it" if judged.has(j) else None)
            if why: self.drop(j, why); continue
            keep.append(j)
        groups = collections.OrderedDict()   # the same job on several boards: the best copy is opened, the others are kept as links
        for j in sorted(keep, key=lambda j: (j["platform"] != "Career site", j.get("open_status") != "open", -R.score(j, self.rules))):
            groups.setdefault(same_job(j), []).append(j)
        keep = []
        for g in groups.values():
            g[0]["also_on"] = [{"platform": o["platform"], "url": o["url"]} for o in g[1:6]]; keep.append(g[0])
            for o in g[1:]: self.drop(o, "same job on another board")
        known = set()
        for i in range(0, len(keep), 500):
            part = keep[i:i + 500]; known |= {i + n for n in self.remote("known_jobs", {"jobs": [{x: j[x] for x in ("url", "external_id", "platform", "company", "title") if j.get(x)} for j in part]})}
        for i in known: self.drop(keep[i], "already on your dashboard")
        return [j for i, j in enumerate(keep) if i not in known]

    # ---------- open every job ----------
    def late(self, share=1.0): return time.time() - self.t0 > TIME_LIMIT * share
    def check(self, j):
        def done(st, why): j.update(open_status=st, open_evidence=why, checked_at=T.now_iso())
        if j.get("open_status"): return
        if S.ats_of(j.get("apply_url")) or S.ats_of(j["url"]): return done(*S.ats_check(j, self.rules["countries"]))
        if j["platform"] == "LinkedIn":
            if not self.treg: return done("unconfirmed", "LinkedIn jobs need a Treg key to check")
            return done(*S.linkedin_page(j, self.treg))
        board = j["platform"].lower(); own = board in S.BOARDS; h = None
        client = self.provider(board)[1] if own else (self.treg or self.bright)
        if not own:   # employers' pages and remote boards: a plain read is free and often enough
            try: h = net.fetch(j["url"])
            except Exception: pass
        st, why, d = self.read(j, h) if h else ("unconfirmed", "", None)
        if st == "unconfirmed" and client and not (own is False and d):
            h = client.page(j["url"], j["platform"] if own else j["source"], None); st, why, d = self.read(j, h)
        if d:
            for k, v in d.items():
                if v in (None, "") or (k == "location" and P.names_a_city(j.get("location")) and not P.names_a_city(v)): continue   # "Pune" beats "India"
                if k == "posted_at" and j.get("posted_at"): j[k] = min(j[k], v)
                elif k in ("title", "company", "location", "description", "employment_type", "valid_through", "salary", "work_mode", "applicant_location") or not j.get(k): j[k] = v
        done(st, why if st != "unconfirmed" else j.get("needs_open") or why or "The job page couldn't be read")
    def read(self, j, h):
        st, why, d = pages.open_check(j, h)
        if st != "open" and j["platform"] == "Indeed":
            x = S.indeed_page(j, h)
            if x: return x[0], x[1], {**(d or {}), "description": x[2]}
        return st, why, d
    def open_all(self, jobs):
        jobs.sort(key=lambda j: -R.score(j, self.rules)); per, todo = collections.Counter(), []; slow = 0
        for j in jobs:
            free = j.get("open_status") or S.ats_of(j.get("apply_url")) or S.ats_of(j["url"]); b = j["platform"].lower()
            p = self.provider(b)[0] if b in S.BOARDS or b == "linkedin" else "treg" if self.treg else "brightdata"; each, total = JOB_PAGES[p]; each = min(each, SLOW.get(b, each))
            if not free and (per[b] >= each or slow >= total): self.later(j, "kept for the next search: enough better matches this time"); continue
            if not free: per[b] += 1; slow += 1
            todo.append(j)
        fails, done = collections.Counter(), [0]; self.save(step="Opening %d job pages" % len(todo))
        def one(j):
            b = j["platform"]
            if self.late() or fails[b] >= 10: j.update(open_status="unconfirmed", open_evidence="Not opened: %s" % ("the search ran out of time" if self.late() else "%s refused 10 pages in a row" % b), checked_at=T.now_iso(), not_opened=True)
            else:
                try: self.check(j); fails[b] = 0
                except net.Blocked as e: self.problem("Opening jobs: stopped, %s" % e); j.update(open_status="unconfirmed", open_evidence="Not opened: %s" % e, checked_at=T.now_iso(), not_opened=True)
                except Exception as e: fails[b] += 1; self.log("%s %s: %s" % (b, j["url"][:120], e)); j.update(open_status="unconfirmed", open_evidence="The job page couldn't be opened", checked_at=T.now_iso())
            with self.lock: done[0] += 1; n = done[0]
            if n % 10 == 0: self.save(step="Opened %d of %d job pages" % (n, len(todo)))
        with ThreadPoolExecutor(6) as ex, ThreadPoolExecutor(2) as side: list(map(lambda f: f.result(), [(side if j["platform"].lower() in SLOW else ex).submit(one, j) for j in todo]))
        for b, n in fails.items():
            if n >= 10: self.problem("%s refused 10 job pages in a row, so the rest weren't opened" % b)
        return todo

    # ---------- finish ----------
    def finish(self, jobs):
        keep, seen = [], set(); employers = read(config.home() / "employers.json", []); have = {(e["ats"], e["slug"].lower()) for e in employers}
        for j in jobs:
            if j.pop("not_opened", False) and len(j.get("description") or "") < 300: self.later(j, "kept for the next search: not opened this time"); continue
            a = S.ats_of(j.get("apply_url")) or S.ats_of(j["url"])
            if a and j["open_status"] == "open" and (a[0], a[1].lower()) not in have: have.add((a[0], a[1].lower())); employers.append({"ats": a[0], "slug": a[1], "company": j.get("company") or a[1]})
            why = R.full(j, self.rules)
            if not why and same_job(j) in seen: why = "same job on another board"
            if why: self.drop(j, why); continue
            seen.add(same_job(j)); j["score"] = R.score(j, self.rules); keep.append(j)
        write(config.home() / "employers.json", employers[-300:])   # boards found once are read for free next time
        keep.sort(key=lambda j: -j["score"]); size = max(20, min(80, self.rules["jobs_per_day"] * 2))
        for j in keep[size:]: self.later(j, "kept for the next search: enough better matches this time")
        write(config.home() / "waiting.json", self.waiting[:300])
        out = []
        for i, j in enumerate(keep[:size], 1):
            self.by_source[j["source"]]["shortlisted"] += 1; out.append({"id": i, **{k: v for k, v in j.items() if k not in ("ref", "ats_id", "title_guess", "needs_open")}})
        write(self.dir / "shortlist.json", out); return out
    def report(self, **stats):
        rows = [x for x in self.budget.receipts(self.id)]; known = sum(x["charge"] for x in rows if x.get("charge") is not None); cost = collections.defaultdict(float)
        for x in rows: cost[x.get("source") or "Other"] += x["charge"] if x.get("charge") is not None else 0
        src = {k: {"found": v["found"], "shortlisted": v["shortlisted"], "cost_usd": round(cost.get(k, 0), 6)} for k, v in self.by_source.items()}
        for k in cost: src.setdefault(k, {"found": 0, "shortlisted": 0, "cost_usd": round(cost[k], 6)})
        self.save(status="done", step="Finished", finished_at=T.now_iso(), sources=src, dropped=dict(self.dropped.most_common()), problems=self.errors, cost_usd=round(known, 4), unknown_charges=sum(1 for x in rows if x.get("charge") is None),
                  spent_today_usd=round(self.budget.spent(), 4), daily_limit_usd=self.rules["daily_spend_usd"], minutes=round((time.time() - self.t0) / 60, 1), **stats)
        send_report(self.state, rows, self.remote)
        write(config.home() / "last_search.json", {"finished": time.time(), "run_id": self.id})
    def run(self):
        try:
            self.prepare(); found = self.find()
            self.save(step="Comparing %d jobs" % len(found)); left = self.narrow(found); self.log("%d found, %d left to open" % (len(found), len(left)))
            opened = self.open_all(left); short = self.finish(opened)
            self.report(found=len(found), opened=len(opened), shortlisted=len(short), open_now=sum(j["open_status"] == "open" for j in short))
        except Exception as e:
            self.log(traceback.format_exc()); self.save(status="failed", error=config.scrub(e, self.cfg)[:600], finished_at=T.now_iso(), problems=self.errors)
        for p in sorted(runs_dir().iterdir(), reverse=True)[15:]:   # keep the last 15 searches
            for f in p.iterdir(): f.unlink()
            p.rmdir()
        return self.state

def send_report(state, receipts, remote):
    """Puts the counts and costs on the dashboard. A failure here never loses the search itself."""
    s = {k: state.get(k) for k in ("found", "opened", "shortlisted", "open_now", "dropped", "minutes", "cost_usd", "saved") if state.get(k) is not None}
    spend = [{"at": x["at"], "endpoint": x["endpoint"], "status": x.get("status"), "charge_usd": x.get("charge"), "source": x.get("source"), "key": x["id"]} for x in receipts if x.get("at")]
    try: remote("save_run", {"run_id": state["run_id"], "started_at": state["started_at"], "finished_at": state["finished_at"], "stats": s, "sources": state["sources"], "errors": state["problems"][:100], "spend": spend[:3000]})
    except Exception as e: state["problems"] = [*state["problems"], "The summary couldn't be sent to the dashboard"]; write(runs_dir() / state["run_id"] / "state.json", state)
