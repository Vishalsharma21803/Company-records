#!/usr/bin/env python3
"""job-hunt plugin. Runs on the person's own computer, with Python 3.9 or newer and nothing to install.
  main.py            the tools for their AI (MCP over stdin/stdout)
  main.py connect    connects this computer to their dashboard; keys are typed here, never in a chat
  main.py search ID  one search, started by the start_search tool"""
import json, os, pathlib, sys
if sys.version_info < (3, 9): sys.exit("job-hunt needs Python 3.9 or newer. This is Python %d.%d." % sys.version_info[:2])
HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
if __name__ == "__main__":
    what = sys.argv[1] if len(sys.argv) > 1 else "serve"
    if what == "connect":
        from jobhunt.connect import main; sys.exit(main(sys.argv[2:]))
    if what == "search":
        from jobhunt.search import Search; s = Search(sys.argv[2]).run(); sys.exit(0 if s["status"] == "done" else 1)
    if what == "serve":
        from jobhunt.server import serve; sys.exit(serve())
    sys.exit(__doc__)
