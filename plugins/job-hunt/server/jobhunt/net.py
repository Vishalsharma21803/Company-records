"""Network calls: plain HTTP, Treg (paid, with a hard daily stop) and Bright Data's browser."""
import contextlib, datetime as dt, gzip, ipaddress, json, os, re, ssl, threading, time, uuid, zlib
import urllib.error, urllib.parse, urllib.request
from . import config

UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"

def _ssl():
    ctx = ssl.create_default_context()
    if not ctx.cert_store_stats().get("x509_ca"):   # python.org builds on macOS ship without certificates
        for p in ("/etc/ssl/cert.pem", "/etc/ssl/certs/ca-certificates.crt", "/etc/pki/tls/certs/ca-bundle.crt"):
            if os.path.exists(p): ctx.load_verify_locations(p); break
    return ctx
_CTX = None

class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k): return None   # a key must never follow a redirect to another site

def public_url(url):
    """Links come from job pages, so only ordinary web addresses are opened: no files, no addresses on this network."""
    u = urllib.parse.urlsplit(url or "")
    if u.scheme not in ("http", "https") or not u.hostname: return False
    if u.hostname == "localhost" or u.hostname.endswith((".local", ".internal", ".localhost")): return False
    try: return ipaddress.ip_address(u.hostname).is_global
    except ValueError: return "." in u.hostname

class Response:
    def __init__(self, status, headers, body, url): self.status, self.headers, self.body, self.url = status, headers, body, url
    @property
    def ok(self): return 200 <= self.status < 300
    @property
    def text(self): return self.body.decode("utf-8", "replace")
    def json(self): return json.loads(self.text)

def request(method, url, headers=None, body=None, params=None, timeout=30, limit=25_000_000, private=False):
    """Any HTTP status is returned, not raised. A connection problem raises ConnectionError without the URL (it can hold a key).
    private=True is for calls that carry a key: redirects aren't followed."""
    global _CTX
    if _CTX is None: _CTX = _ssl()
    if params: url += ("&" if "?" in url else "?") + urllib.parse.urlencode(params)
    h = {"User-Agent": UA, "Accept-Encoding": "gzip, deflate", **(headers or {})}
    data = None
    if body is not None: data = json.dumps(body).encode(); h.setdefault("Content-Type", "application/json")
    try:
        opener = urllib.request.build_opener(urllib.request.HTTPSHandler(context=_CTX), *([_NoRedirect()] if private else []))
        try: r = opener.open(urllib.request.Request(url, data=data, headers=h, method=method), timeout=timeout)
        except urllib.error.HTTPError as e: r = e
        with r:
            raw, status, hd, final = r.read(limit), r.status if hasattr(r, "status") else r.code, {k.lower(): v for k, v in r.headers.items()}, r.geturl()
    except Exception as e: raise ConnectionError(type(e).__name__) from None
    enc = hd.get("content-encoding", "")
    try:
        if enc == "gzip": raw = gzip.decompress(raw)
        elif enc == "deflate": raw = zlib.decompress(raw)
    except Exception: raise ConnectionError("page could not be unpacked") from None
    return Response(status, hd, raw, final)

def fetch(url, timeout=25):
    if not public_url(url): raise RuntimeError("not a public web address")
    r = request("GET", url, timeout=timeout, limit=6_000_000)
    if not r.ok: raise RuntimeError("HTTP %d" % r.status)
    return r.text

def get_json(url, timeout=25):
    r = request("GET", url, timeout=timeout)
    if not r.ok: raise RuntimeError("HTTP %d" % r.status)
    return r.json()

class Blocked(Exception): """An account problem. Stops that service for the rest of the run."""
class SpendLimit(Blocked): """The person's daily limit. Nothing paid runs after this."""

# ---------- spending ----------
@contextlib.contextmanager
def _file_lock(path):
    with open(path, "a+") as f:
        try:
            import fcntl; fcntl.flock(f, fcntl.LOCK_EX)
        except ImportError: pass
        yield

class Budget:
    """Daily limit checked before every paid call. Each call first books the most it can cost, then the real charge replaces it,
    so parallel calls, a crash or a second search can't push the day over the limit. A call whose charge is unknown keeps its booking."""
    _lock = threading.Lock()
    def __init__(self, limit_usd, run_id=None, today=None):
        self.limit, self.run_id = float(limit_usd), run_id
        self.path = config.home() / "spend.jsonl"; self.path.parent.mkdir(parents=True, exist_ok=True)
        self._today = today or (lambda: dt.date.today().isoformat())
    def _rows(self):
        out = {}
        try: lines = self.path.read_text().splitlines()
        except OSError: return out
        for l in lines:
            try: d = json.loads(l)
            except ValueError: continue
            out[d.get("id")] = {**out.get(d.get("id"), {}), **d}
        return out
    def spent(self):
        day = self._today()
        return sum(r["charge"] if r.get("charge") is not None else r.get("max", 0) for r in self._rows().values() if r.get("day") == day)
    def _add(self, row):
        with open(self.path, "a") as f: f.write(json.dumps(row) + "\n")
    def book(self, max_usd, endpoint, source=None):
        with self._lock, _file_lock(str(self.path) + ".lock"):
            if self.spent() + max_usd > self.limit + 1e-9:
                raise SpendLimit("today's spending limit of $%.2f is reached" % self.limit)
            i = uuid.uuid4().hex
            self._add({"id": i, "day": self._today(), "max": max_usd, "endpoint": endpoint, "source": source, "run_id": self.run_id})
            return i
    def settle(self, i, charge, status):
        with self._lock, _file_lock(str(self.path) + ".lock"):
            self._add({"id": i, "charge": charge, "status": status, "at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="milliseconds")})
    def receipts(self, run_id):
        return [r for r in self._rows().values() if r.get("run_id") == run_id]

# ---------- Treg ----------
def _site_refused(r):
    """403/429 can mean the JOB SITE refused one page. That isn't a problem with the Treg account."""
    try: b = r.json()
    except ValueError: return False
    if not isinstance(b, dict): return False
    b = b["data"] if isinstance(b.get("data"), dict) else b
    t = json.dumps(b)[:3000].lower()
    return bool(b.get("failure") or b.get("ladder")) or "upstream" in t or "site refused" in t

PAGE_COST = 0.005   # the most one page may cost; hard sites cost $0.0037
class Treg:
    name = "treg"
    _slots = threading.BoundedSemaphore(6)
    _glassdoor = threading.BoundedSemaphore(2)   # Glassdoor answers 503 to bursts
    def __init__(self, key, budget):
        if not key: raise Blocked("no Treg key on this computer")
        self.key, self.budget, self.blocked = key, budget, None
    def call(self, endpoint, body=None, method="POST", params=None, max_cost=0.01, source=None, timeout=90):
        with Treg._slots:
            if self.blocked: raise Blocked(self.blocked)
            i = self.budget.book(max_cost, endpoint, source)
            try: r = request(method, "https://treg.to/call/" + endpoint, {"X-Treg-Token": self.key, "X-Treg-Route-Max-Cost": "%g" % max_cost}, body if method != "GET" else None, params, timeout, private=True)
            except ConnectionError as e:
                self.budget.settle(i, None, None); raise RuntimeError("Treg %s: %s" % (endpoint, e)) from None
            try: charge = int(r.headers["x-treg-cost-micro"]) / 1e6
            except (KeyError, ValueError): charge = None if r.ok else 0.0
            self.budget.settle(i, charge, r.status)
            if r.status in (401, 402, 403, 429) and not _site_refused(r):
                self.blocked = {401: "Treg didn't accept the key", 402: "the Treg balance is used up"}.get(r.status, "Treg refused the request (HTTP %d)" % r.status)
                raise Blocked(self.blocked)
            if not r.ok: raise RuntimeError("Treg %s: HTTP %d" % (endpoint, r.status))
            try: return r.json()
            except ValueError: raise RuntimeError("Treg %s: the reply wasn't readable" % endpoint) from None
    def lite(self, url, fmt="html", source=None):
        d = self.call("litescrape.web.fetch", None, "GET", {"url": url, "respond_with": fmt}, max_cost=PAGE_COST, source=source)
        return d.get("content") or d.get("text") or d.get("html") or ""
    def crawl(self, url, fmt="html", source=None, country=None):
        d = self.call("crawl4ai.web.scrape", {"url": url + ("&" if "?" in url else "?") + "_cb=%d" % time.time(), "format": fmt, "country": (country or "in").lower()}, max_cost=PAGE_COST, source=source)
        d = d["data"] if isinstance(d.get("data"), dict) else d
        if d.get("engine") == "cache" or d.get("cache") == "archive": raise RuntimeError("only an old copy of the page was available")
        return d.get("html") or d.get("markdown") or ""
    def page(self, url, source=None, country=None):
        if "glassdoor." in url:
            with Treg._glassdoor: return self._page(url, source, country)
        return self._page(url, source, country)
    def _page(self, url, source, country):
        url = re.sub(r"(https://[a-z.]*indeed\.com)/viewjob\?", r"\1/m/viewjob?", url)   # the desktop job page is walled, the mobile one isn't
        last = None
        for n, how in enumerate((self.crawl, self.lite, self.crawl)):   # three tries at most
            try:
                h = how(url, "html", source, country) if how == self.crawl else how(url, "html", source)
                if h and len(h) > 800: return h
                last = RuntimeError("the page came back empty")
            except Blocked: raise
            except Exception as e: last = e
            time.sleep(2 * (n + 1))
        raise last

# ---------- Bright Data ----------
class Bright:
    """Bright Data's hosted browser. One page at a time: pages opened side by side get mixed up."""
    name = "brightdata"
    _one = threading.Lock()
    def __init__(self, key):
        if not key: raise Blocked("no Bright Data key on this computer")
        self.key, self.blocked = key, None
        self.url = "https://mcp.brightdata.com/mcp?" + urllib.parse.urlencode({"token": key})
    def _post(self, sid, body, timeout):
        return request("POST", self.url, {"Accept": "application/json, text/event-stream", **({"mcp-session-id": sid} if sid else {})}, body, timeout=timeout, private=True)
    def _call(self, sid, tool, args, timeout=120):
        r = self._post(sid, {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": tool, "arguments": args}}, timeout)
        m = re.search(r"data: (\{.*\})", r.text) or re.match(r"\s*(\{.*\})\s*$", r.text, re.S)
        if not m: raise RuntimeError("Bright Data: HTTP %d" % r.status)
        d = json.loads(m.group(1))
        if "error" in d: raise RuntimeError("Bright Data: " + str(d["error"])[:150])
        text = "".join(c.get("text", "") for c in d["result"].get("content", []))
        if d["result"].get("isError"): raise RuntimeError("Bright Data: " + text[:150])
        inner = re.search(r"_BEGIN=====\n(.*)\n=====UNTRUSTED_[0-9a-f]+_END", text, re.S)
        return inner.group(1) if inner else text
    def page(self, url, source=None, country=None):
        last = None
        for n in range(3):
            if self.blocked: raise Blocked(self.blocked)
            try:
                with Bright._one:
                    r = self._post(None, {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "job-hunt", "version": "1"}}}, 60)
                    if r.status in (401, 403): self.blocked = "Bright Data didn't accept the key"; raise Blocked(self.blocked)
                    sid = r.headers.get("mcp-session-id")   # newer servers don't send one; it isn't needed
                    self._post(sid, {"jsonrpc": "2.0", "method": "notifications/initialized"}, 30)
                    self._call(sid, "scraping_browser_navigate", {"url": url})
                    time.sleep(3)
                    h = self._call(sid, "scraping_browser_get_html", {"full_page": True})
                if len(h) > 800: return h
                last = RuntimeError("the page came back empty")
            except Blocked: raise
            except Exception as e:
                last = RuntimeError(config.scrub(e, {"brightdata_key": self.key}))
                if re.search(r"not active|customer not found|\b402\b|quota", str(e), re.I): self.blocked = "the Bright Data account isn't active or its free pages are used up"; raise Blocked(self.blocked) from None
            time.sleep(3 * (n + 1))
        raise last
