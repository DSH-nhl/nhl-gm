"""Do saved games still play out the same on this build?

Makes games with an older build and stops them at each point a game can be saved at, then opens each one on two builds
(the one before and this one), plays on doing the same things, and compares everything the game holds at every stop.
    git show <commit>:docs/app.js > /tmp/before.js
    python3 tools/play/oldsaves.py /tmp/before.js [TEAM] [inj 0/1] [build that makes the saves, default before.js]
Stages: moves (trades made, nothing played), paused (mid-season), playoffs (one round shown), over (season done),
market (free agency open), y2open (second season, opening day), y2mid (second season, a few stops in)."""
import sys, shutil, tempfile, time
from gm import *

before = sys.argv[1]; team = sys.argv[2] if len(sys.argv) > 2 else "COL"; inj = int(sys.argv[3]) if len(sys.argv) > 3 else 1; maker = sys.argv[4] if len(sys.argv) > 4 else before
STAGES = ["moves", "paused", "playoffs", "over", "market", "y2open", "y2mid"]

def to_stop(g, n):
    for _ in range(n):
        dt, did, j = g.play()
        if j["phase"] != "season" or any("STUCK" in x for x in did): break

def finish(g):
    for _ in range(70):
        dt, did, j = g.play()
        if any("STUCK" in x for x in did): return False
        if j["phase"] != "season": return True

def make(root):
    """one game, copied to its own folder at each stage"""
    d = f"{root}/live"; saves = {}
    def keep(name, f):
        with GM(d, app=maker) as g: f(g); ok = not g.errs()
        shutil.copytree(d, f"{root}/{name}"); saves[name] = f"{root}/{name}"; print("  saved", name, "" if ok else "(page error while making it)", flush=True)
    def moves(g): g.new(team, inj=inj); g.take_offer(0); g.lines(3)
    def paused(g): g.reload(); to_stop(g, 5); g.take_offer(1); g.lines("best")
    def playoffs(g): g.reload(); assert finish(g), "couldn't finish the season"; g.home(); g.js("() => { const n = G.$('#newsok'); if (n) G.click(n); G.click(G.$('#ponext')); }")
    def over(g): g.reload(); g.playoffs()
    def market(g): g.reload(); g.draft(2); g.resign(6); g.market(days=2, bids=2)
    def y2open(g): g.reload(); g.market(); r = g.next_season(); assert not any("STUCK" in x for x in r), r
    def y2mid(g): g.reload(); to_stop(g, 6); g.take_offer(0)
    for name, f in [("moves", moves), ("paused", paused), ("playoffs", playoffs), ("over", over), ("market", market), ("y2open", y2open), ("y2mid", y2mid)]:
        try: keep(name, f)
        except Exception as e: print("  couldn't make", name, str(e)[:300]); break
    return saves

import re
def same_rule():
    """later seasons of a saved game move to the newest rule version; play both builds on the older one so only the code differs"""
    find = lambda s: re.search(r"const RV_NOW = \d+;", s); a, b = find(pathlib.Path(before).read_text()), find((DOCS / "app.js").read_text())
    return [(b.group(0), a.group(0))] if a and b and a.group(0) != b.group(0) else []

NEW = {"fl", "lfx", "hpo", "mr", "mrs", "mro", "yl", "unt"}      # kept with the game since Dec 30 (rule 44's build; mr, mrs: the scouts' midseason report, Dec 31), for the pages only: an older build doesn't write them
def strip(o):
    return {k: strip(v) for k, v in o.items() if k not in NEW} if isinstance(o, dict) else [strip(x) for x in o] if isinstance(o, list) else o

def on(app, src, stage):
    """open the save on a build and play on; the states along the way"""
    d = tempfile.mkdtemp(prefix="gm"); shutil.rmtree(d); shutil.copytree(src, d); out, t = [], 0
    with GM(d, app=app, patch=None if app else same_rule()) as g:
        g.reload(); out.append(("opened", g.dump(True)))
        def season(n):
            nonlocal t
            for i in range(n):
                if i % 3 == 1: g.take_offer(i)
                if i % 4 == 2: g.lines(i)
                dt, did, j = g.play(); t = max(t, dt); s = [x for x in did if "STUCK" in x]; out.append((f"stop {j['pos']}" + (f" {s[0][:120]}" if s else ""), g.dump()))
                if j["phase"] != "season" or any("STUCK" in x for x in did): break
        if stage in ("moves", "paused", "y2open", "y2mid"): season(60 if stage in ("paused", "y2mid") else 8)
        if g.info()["phase"] == "playoffs": g.playoffs("round"); out.append(("playoffs", g.dump()))
        if stage in ("playoffs", "over", "market"): r = g.summer(bids=1); out.append(("next season " + " ".join(r), g.dump(True))); season(4)
        errs = g.errs()
    shutil.rmtree(d, ignore_errors=True); return out, t, errs

root = tempfile.mkdtemp(prefix="saves"); print(team, "injuries", inj, "saves made by", pathlib.Path(maker).name, flush=True); S = make(root); allok = True
for st in STAGES:
    if st not in S: print(f"{st:9} no save"); allok = False; continue
    a, ta, ea = on(before, S[st], st); b, tb, eb = on(None, S[st], st); bad = []; na, nb = len(a), len(b)
    note = ""
    for (n, x), (m, y) in zip(a, b):
        if "STUCK" in n and "STUCK" not in m: note = f"  (the older build couldn't play on at {n}; this one can, compared up to there)"; a = b = []; break
        r = diff(strip(x), strip(y))
        if r: bad = [n] + r[:6]; break
    same = not bad and len(a) == len(b); allok &= same and not eb
    print(f"{st:9} {'SAME' if same else 'DIFFERENT'}{note}  {na}/{nb} states, slowest play {ta:.2f} -> {tb:.2f} s", *(["\n     "] + bad if bad else []), *(["\n   errors before:", ea] if ea else []), *(["\n   errors now:", eb] if eb else []), flush=True)
shutil.rmtree(root, ignore_errors=True); print("ALL THE SAME" if allok else "LOOK ABOVE")
