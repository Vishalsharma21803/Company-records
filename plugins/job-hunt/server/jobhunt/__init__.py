"""Job search engine and local tools of the job-hunt plugin. Standard library only, plus the bundled page parser in ../vendor."""
import pathlib, sys
_v = str(pathlib.Path(__file__).resolve().parents[1] / "vendor")
if _v not in sys.path: sys.path.insert(0, _v)
