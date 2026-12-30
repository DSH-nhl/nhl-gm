"""Do the games already played stay as they were when a running game opens on this build?

oldsaves.py and resume.py play both builds on the older rule number, so a fix that reaches running games at once (RV_NOW) isn't
tested there. This one is: a build from before plays with men called up and hurt, and at several stops the save is opened on this
build as it is. The standings, every box score and everybody's statistics so far have to be the same.
    python3 tools/play/played.py /tmp/before.js [TEAM] [seasons] [start|today]"""
import sys, shutil, tempfile
from gm import *

before = sys.argv[1]; team = sys.argv[2] if len(sys.argv) > 2 else "UTA"; seasons = int(sys.argv[3]) if len(sys.argv) > 3 else 2; start = (sys.argv[4] if len(sys.argv) > 4 else "start") == "start"
SO = r"""(() => { const c = HC; return ctxOf(c.A)(() => { const n = gmNow(c.A), z = statsOf(c.A, n.run), S = {}; if (z) (z.S instanceof Map ? [...z.S] : Object.entries(z.S)).forEach(([i, x]) => { S[i] = x; });
  return JSON.parse(JSON.stringify({ y: YR(), pos: n.pos, pts: n.run && n.run.pts, all: n.run ? n.run.all.map((m) => ({ ...m, gr: undefined })) : [], T: z && z.T, S })); }); })()"""
d = tempfile.mkdtemp(prefix="played"); bad = 0; n = 0; hurt = 0
def test(w, a):
    global bad, n, hurt
    e = tempfile.mkdtemp(prefix="playedb"); shutil.rmtree(e); shutil.copytree(d, e)
    with GM(e) as h: h.reload(); b = h.T(SO); er = h.errs(); hurt += h.T("ctxOf(HC.A)(() => rosterIn(HC.W, HC.t).filter((p) => p.status !== 'roster' && hurtOf(HC.A, p).some((x) => x[0] < stopDay(HC.pos))).length)")
    shutil.rmtree(e, ignore_errors=True); r = diff(a, b); n += 1
    if r or er: bad += 1; print(f"  {w}: DIFFERENT", r[:6], er[:1], flush=True)
def part(g, i, to):      # play stops i to `to`; False once the season's over
    for k in range(i, to):
        if k % 4 == 1: g.callup(k); g.home()
        if k % 5 == 2: g.lines(k); g.home()
        if g.play()[2]["phase"] != "season": return False
    return True
new = True
for y in range(seasons):
    i = 0
    for to in (6, 14, 25, 40, 99):
        with GM(d, app=before) as g:
            if new: g.new(team, inj=1, start=start); new = False
            else: g.reload()
            on = part(g, i, to); a = g.T(SO)
        test(f"season {y + 1}, stop {to}" if on else f"season {y + 1}, the end", a); i = to
        if not on: break
    with GM(d, app=before) as g: g.reload(); g.playoffs("round"); a = g.T(SO)
    test(f"season {y + 1}, after the playoffs", a)
    with GM(d, app=before) as g: g.reload(); g.summer(bids=1, picks=1)
shutil.rmtree(d, ignore_errors=True); print(f"{team}: {n} openings, {bad} different; called-up or signed men who had been hurt at them: {hurt}")
