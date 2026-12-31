"""Does picking the season up from the last stop give exactly what replaying it from opening night gives?

Plays the same game twice, with the kept states on and off (or on two builds), doing the same things at every stop
(offers, lines, extensions, call-ups, men back from injury, page reloads), and compares everything the game holds:
results, trades, statistics, ratings, the trade engine's view of every team.
    python3 tools/play/resume.py TEAM [inj 0/1] [start|today] [seasons] [old app.js to compare with] [rule version]"""
import sys, shutil, tempfile, time, random
from gm import *

team = sys.argv[1]; inj = int(sys.argv[2]) if len(sys.argv) > 2 else 1; start = (sys.argv[3] if len(sys.argv) > 3 else "start") == "start"
seasons = int(sys.argv[4]) if len(sys.argv) > 4 else 1; old = sys.argv[5] if len(sys.argv) > 5 and sys.argv[5] != "-" else None; rv = sys.argv[6] if len(sys.argv) > 6 else None
OFF = [("const snapOn = (g) =>", "const snapOn = (g) => false && ")]

def rvp(app):
    s = (pathlib.Path(app) if app else DOCS / "app.js").read_text(); import re
    return [(re.search(r"const RV_NOW = \d+;", s).group(0), f"const RV_NOW = {rv};")] if rv else []

def acts(g, i, rnd):
    out = []; r = rnd.random()
    if i % 3 == 1: out.append(g.take_offer(i))
    if i % 4 == 2: out.append(g.lines("best" if r < 0.5 else "coach"))
    if i % 4 == 0: out.append(g.lines(i))
    if i in (3, 8, 13): out.append(g.extend(i))
    if i % 5 == 3: out.append(g.callup(i))
    if i % 2 == 0: out.append(g.back_in())
    if i % 6 == 4: out.append(g.shut_down())
    return [x for x in out if x]

def run(app, patch, reload):
    d = tempfile.mkdtemp(prefix="gm"); rnd = random.Random(5); snaps, times, log = [], [], []
    with GM(d, app=app, patch=patch) as g:
        g.new(team, inj=inj, start=start)
        for y in range(seasons):
            for i in range(60):
                a = acts(g, i, rnd)
                if reload and i % 6 == 5: g.reload()
                dt, did, j = g.play(); times.append(dt); e = g.errs(); log.append((j["pos"], j["rec"], a, did, e))
                if any("STUCK" in x for x in did): print("  stuck", did); break
                snaps.append(g.dump())
                if j["phase"] != "season": break
            if g.info()["phase"] == "playoffs":
                g.lines(3); g.home(); snaps.append(g.dump()); times.append(0)
                if y + 1 < seasons: g.summer()
    shutil.rmtree(d, ignore_errors=True)
    return snaps, times, log

if old and not rv: import re; rv = re.search(r"const RV_NOW = (\d+);", pathlib.Path(old).read_text()).group(1)      # both on the older build's rules
a = run(old, rvp(old) + ([] if old else OFF), False); b = run(None, rvp(None), True)
bad = 0; TUCK = {"dpk", "xs", "shed", "moves", "tk", "shop", "mkt", "cfa", "pg", "elc", "ln", "sm", "off", "ais", "osIn", "rev", "fx", "dr", "osd", "xh", "talk", "resign", "deal", "sgn"}
for i, (x, y) in enumerate(zip(a[0], b[0])):
    for z in (x["g"], y["g"]):      # seasons behind the last two are put away with the game's data in the background (tuckGame), a moment sooner or later
        for q in ([z] + z.get("more", []))[:-2]:
            for k in list(q):
                if q is not z or k in TUCK: q.pop(k)
    r = diff(x, y)
    if r: bad += 1; print("stop", i + 1, a[2][i][2:4] if i < len(a[2]) else "", *r, sep="\n   "); 
    if bad >= 3: break
# what's been played must stay played: every state's results and trades start with the ones of the state before
def last(x): r = list(x["runs"].values()); return r[-1] if r else None
for w, l in (("replay", a[0]), ("new", b[0])):
    n = 0
    for x, y in zip(l, l[1:]):
        p, q = last(x), last(y)
        if not p or not q or x["g"].get("more", []) != y["g"].get("more", []) and len(x["g"].get("more", [])) != len(y["g"].get("more", [])): continue
        tr = lambda r: [[m["type"], m.get("a"), m.get("b"), m.get("ga"), m.get("gb"), m.get("p"), m.get("day")] for m in r["all"] if m.get("modes") or m.get("ai")]
        if not q["log"].startswith(p["log"]) or tr(q)[:len(tr(p))] != tr(p):
            n += 1
            if n <= 3: print(f"  history changed ({w}) going from stop {x['now']['pos']} to {y['now']['pos']}: results {'same' if q['log'].startswith(p['log']) else 'changed'}, moves {'same' if tr(q)[:len(tr(p))] == tr(p) else 'changed'}")
    print(f"  {w}: history rewritten {n} times")
for l in (a[2], b[2]):
    for z in l:
        if z[4]: print("page error at", z[0], z[4])
print(team, "inj", inj, "start" if start else "today", "rv", rv or "now", f"{len(a[0])}/{len(b[0])} states compared:", "SAME" if not bad and len(a[0]) == len(b[0]) else "DIFFERENT",
      f"| replay {sum(a[1]):.1f} s (slowest {max(a[1]):.2f}), new {sum(b[1]):.1f} s (slowest {max(b[1]):.2f})", "| did:", sum(len(z[2]) for z in b[2]))
if "-v" in sys.argv: [print(z) for z in b[2]]
