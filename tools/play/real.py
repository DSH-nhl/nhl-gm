"""The site's real tabs on a phone and a wide screen: anything that runs off the page, broken text or errors.   python3 tools/play/real.py [docs folder]"""
import sys, tempfile
from gm import *
CHECK = (pathlib.Path(__file__).parent / "roam.py").read_text().split('CHECK = r"""')[1].split('"""')[0]
TABS = ["#/", "#/players", "#/fa", "#/trade", "#/finder", "#/trades", "#/standings", "#/standings/games", "#/chart", "#/draft", "#/draft/wj", "#/draft/past", "#/insights", "#/method", "#/team/NYR", "#/team/VAN", "#/team/UTA", "#/player/8478048", "#/player/8485407", "#/compare"]
n = 0
for w in (390, 1280):
    with GM(tempfile.mkdtemp(prefix="gm"), width=w, docs=sys.argv[1] if len(sys.argv) > 1 else None) as g:
        for h in TABS:
            g.go(h); g.page.wait_for_timeout(700 if "wj" in h or "player/" in h else 60); b = g.js(CHECK, w); e = g.errs()
            if b or e: n += 1; print(w, h, b, e, flush=True)
print(f"real tabs checked: {n} things found")
