"""Talking to the person's dashboard: the same tools endpoint their AI could use, with this computer's token."""
import json, re
from urllib.parse import urlsplit
from . import config, net

class NotConnected(Exception): pass
class DashboardError(Exception): pass
HOW = "This computer isn't connected to a dashboard yet. Call connect_help and show the person the command it returns."

def clean_url(u):
    u = (u or "").strip().rstrip("/"); u = u if "://" in u else "https://" + u; p = urlsplit(u)
    if not p.hostname or (p.scheme != "https" and p.hostname not in ("localhost", "127.0.0.1")): raise ValueError("Use the dashboard's https address")
    return "%s://%s" % (p.scheme, p.netloc)

def rpc(method, params=None, cfg=None, timeout=90):
    cfg = cfg or config.load()
    if not cfg.get("url") or not cfg.get("token"): raise NotConnected(HOW)
    try: r = net.request("POST", clean_url(cfg["url"]) + "/api/mcp", {"Authorization": "Bearer " + cfg["token"], "Accept": "application/json, text/event-stream"}, {"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}, timeout=timeout, private=True)
    except ConnectionError as e: raise DashboardError("The dashboard couldn't be reached (%s). Check the internet connection and try again." % e) from None
    if r.status == 401: raise DashboardError("The dashboard didn't accept this computer's token. Make a new one in Settings → Connect your AI, then run the connect command again.")
    if not r.ok: raise DashboardError("The dashboard answered with an error (HTTP %d)." % r.status)
    try: d = r.json()
    except ValueError: raise DashboardError("That address answered, but it isn't a job dashboard.") from None
    if d.get("error"): raise DashboardError(str(d["error"].get("message") or "The dashboard refused the request.")[:300])
    return d["result"]

def call(name, args=None, cfg=None):
    """Calls one tool and returns its data. A refusal raises with the dashboard's own explanation."""
    r = rpc("tools/call", {"name": name, "arguments": args or {}}, cfg)
    text = "".join(c.get("text", "") for c in r.get("content") or [])
    if r.get("isError"): raise DashboardError(text)
    try: return json.loads(text)
    except ValueError: return text
