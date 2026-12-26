"""Where this computer keeps its settings: ~/.company-records/config.json, readable by this user only."""
import json, os, pathlib

def home():
    return pathlib.Path(os.environ.get("COMPANY_RECORDS_HOME") or pathlib.Path.home() / ".company-records")

FIELDS = ("url", "token", "treg_key", "brightdata_key")

def load():
    """Saved settings. COMPANY_RECORDS_URL, _TOKEN, _TREG_KEY and _BRIGHTDATA_KEY win, for people who keep keys in a password manager."""
    try: d = json.loads((home() / "config.json").read_text())
    except (OSError, ValueError): d = {}
    d.update({k: os.environ["COMPANY_RECORDS_" + k.upper()] for k in FIELDS if os.environ.get("COMPANY_RECORDS_" + k.upper())})
    return {k: v for k, v in d.items() if k in FIELDS and isinstance(v, str) and v}

def save(values):
    h = home(); h.mkdir(parents=True, exist_ok=True)
    try: os.chmod(h, 0o700)
    except OSError: pass
    tmp = h / "config.json.tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f: json.dump({k: v for k, v in values.items() if k in FIELDS and v}, f, indent=1)
    os.replace(tmp, h / "config.json")

def last4(key): return ("…" + key[-4:]) if key else "not set"

def scrub(text, cfg=None):
    """Nothing that looks like one of this computer's keys may reach a log, a file or the AI."""
    text = str(text)
    for k in ("token", "treg_key", "brightdata_key"):
        v = (cfg or load()).get(k)
        if v and len(v) > 6: text = text.replace(v, "[key]")
    return text
