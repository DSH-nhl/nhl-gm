"""College free agents in the spring (rule 42): does the season stop for them, do they answer once, does a man who says yes
turn up in your system the next season, and one promised a spot on your NHL roster?
    python3 tools/play/spring.py TEAM [start|today] [inj 0/1]"""
import sys, tempfile
from gm import *
team = sys.argv[1]; start = (sys.argv[2] if len(sys.argv) > 2 else "start") == "start"; inj = int(sys.argv[3]) if len(sys.argv) > 3 else 0; bad = []
def check(ok, what): print("  ok  " if ok else "  !!  ", what, flush=True); bad.append(what) if not ok else None
NOTE = "() => [...document.querySelectorAll('li, .card')].some((x) => /college free agent/i.test(x.innerText))"
with GM(tempfile.mkdtemp(prefix="spring")) as g:
    g.new(team, inj=inj, start=start); g.play(); g.go("#/gm/fa/college"); check(not g.js("() => !!document.querySelector('#cfau [data-cfa]')"), "nobody can sign before his season is over"); hit = None
    for i in range(90):
        dt, did, j = g.play(); s = [x for x in did if "STUCK" in x]
        if s and not g.unstick(s[0]): check(False, s[0][:160]); break
        if j["phase"] != "season": break
        g.go("#/gm/fa/college")
        if g.js("() => !!document.querySelector('#cfau [data-cfa]')"): hit = j["pos"]; break
    check(hit is not None, f"the season stopped for them (stop {hit})"); g.home(); check(g.js(NOTE), "Home says so"); g.go("#/gm/fa/college"); got = []
    for m in range(14):
        r = g.js("(prm) => { const b = document.querySelector(`#cfau [data-cfa]${prm ? '[data-prm]' : ':not([data-prm])'}`); if (!b) return null; const id = b.dataset.cfa; b.click(); return [id, G.boxes()[0], prm]; }", m % 2)
        if not r: break
        got.append(r)
    yes = [(int(x[0]), x[2]) for x in got if "signs with you" in x[1]]; print(f"  {len(got)} asked, {len(yes)} said yes"); check(not g.errs(), "no page errors")
    ids = [x[0] for x in got]; check(not g.js("(l) => l.some((id) => document.querySelector(`#cfau [data-cfa='${id}']`))", ids), "a man who answered isn't asked again")
    for i in range(90):
        dt, did, j = g.play(); s = [x for x in did if "STUCK" in x]
        if s and not g.unstick(s[0]): check(False, s[0][:160]); break
        if j["phase"] != "season": break
    g.playoffs(); g.draft(1); g.go("#/gm/fa/cfa"); check(not g.js("(l) => l.some((id) => document.querySelector(`[data-cfa='${id}']`))", ids), "the summer list leaves out who has answered")
    g.resign(12); g.market(bids=1); print("  ", g.next_season())
    now = g.T(f"(() => {{ const c = HC; return ctxOf(c.A)(() => {json.dumps(yes)}.map(([id, prm]) => {{ const p = PBY[id]; return p ? [p.name, p.team, p.status, prm, onTeam(c.W, p) && !isFarm(c.W, p)] : [id, '', 'gone', prm, false]; }})); }})()")
    for n, t, st, prm, up in now: check(t == team and (up or not prm), f"{n}: {t} {st}{', promised a spot' if prm else ''}{', on the NHL team' if up else ''}")
    check(not g.errs(), "no page errors")
print("problems:", len(bad)); [print("  -", x) for x in bad]
