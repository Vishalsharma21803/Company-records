"""Connects this computer. Asked in a terminal so that no key ever goes through an AI chat."""
import getpass, sys
from . import config, dashboard, net

def ask(label, old, hidden=False, optional=False):
    hint = " [Enter keeps %s]" % (config.last4(old) if hidden else old) if old else " [Enter to skip]" if optional else ""
    v = (getpass.getpass if hidden else input)("%s%s: " % (label, hint)).strip()
    return v or old
def treg_balance(key):
    r = net.request("GET", "https://treg.to/billing", {"X-Treg-Token": key}, private=True, timeout=20)
    if r.status in (401, 403): return False
    try: return r.json().get("balance_usd")
    except ValueError: return None
def bright_ok(key):
    r = net.request("GET", "https://api.brightdata.com/status", {"Authorization": "Bearer " + key}, private=True, timeout=20)
    if r.status in (401, 403): return False
    try: return r.json().get("status")
    except ValueError: return None

def main(args):
    old = config.load(); new = dict(old)
    if "--forget" in args:
        config.save({}); print("Removed the dashboard address and all keys from this computer."); return 0
    if not sys.stdin.isatty(): print("Run this in a terminal window, not through an AI: it asks for keys."); return 1
    print("Connecting job-hunt on this computer. What you type for keys stays hidden and is saved only here, in %s\n" % (config.home() / "config.json"))
    try:
        try: new["url"] = dashboard.clean_url(ask("Dashboard address", old.get("url")))
        except ValueError as e: print(e); return 1
        new["token"] = ask("Token (Settings → Connect your AI)", old.get("token"), hidden=True)
        if not new["token"]: print("A token is needed."); return 1
        try: who = dashboard.call("get_started", cfg=new)
        except (dashboard.DashboardError, dashboard.NotConnected) as e: print("\nNot connected. %s" % e); return 1
        config.save(new); print("Connected as %s.\n" % who["user"])
        print("Job boards need a Treg or Bright Data key of your own. Without one, only the free sources are searched.")
        k = ask("Treg key", old.get("treg_key"), hidden=True, optional=True)
        if k:
            try: b = treg_balance(k)
            except ConnectionError: b = None
            if b is False: print("  Treg didn't accept that key, so it wasn't saved.")
            else: new["treg_key"] = k; print("  Saved." + (" Balance: $%.2f" % b if isinstance(b, (int, float)) else " (couldn't check it just now)"))
        k = ask("Bright Data key", old.get("brightdata_key"), hidden=True, optional=True)
        if k:
            try: b = bright_ok(k)
            except ConnectionError: b = None
            if b is False: print("  Bright Data didn't accept that key, so it wasn't saved.")
            else: new["brightdata_key"] = k; print("  Saved." + (" Account: %s" % b if b else " (couldn't check it just now)"))
        config.save(new)
    except (KeyboardInterrupt, EOFError): print("\nStopped."); return 1
    print("\nDone. Go back to your AI and say: set up my job search"); return 0
