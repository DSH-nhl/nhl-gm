"""Qualifying offers (rule 37): plays TEAM to the summer, then checks the man you wouldn't qualify.
   python3 tools/play/qualify.py TEAM [today|start]
   He should be unrestricted unless you sign him or press "Qualify him", and other teams' men too."""
import sys, shutil, tempfile; sys.path.insert(0, __file__.rsplit("/", 1)[0])
from gm import *
team, start = sys.argv[1], (sys.argv[2:] or ["today"])[0] == "start"; d = tempfile.mkdtemp(prefix="qo"); bad = []
Q = """(() => { const c = HC; return ctxOf(c.A)(() => { const S = summerOf(c.A, c.run), T = S.T[c.t].ros; return PL.players.filter((p) => S.mineExp.includes(p) && !isUfa(p)).map((p) => ({ id: p.id, n: p.name, aav: p.aav, qo: qoNhl(p, S.minN), ask: S.stayAsk(p), nt: S.noTender(p), est: !!p.aav_est, q: S.quals.has(p.id), on: (T.find((r) => r.p.id === p.id) || {}).hit || null, mk: S.market.includes(p), rs: c.A.resign[p.id] || null, own: c.W.teamOf[p.id] || p.team })); }); })()"""
with GM(d) as g:
    g.new(team, inj=1, start=start)
    while g.play()[2]["phase"] == "season": pass
    g.playoffs(); g.draft(2); g.home(); l = g.T(Q)
    for x in l: print(f"{x['n']:24} {x['aav']:5.2f} qualifying {x['qo']:5.2f} asks {x['ask']:5.2f} {'NOT QUALIFIED' if x['nt'] else ''} {'yours at %.2f' % x['on'] if x['on'] else 'market' if x['mk'] else ''}")
    for x in l:
        if x["nt"] and (x["q"] or x["on"] or not x["mk"]): bad.append(f"{x['n']} kept without a word")
        if not x["nt"] and not x["est"] and not x["rs"] and x["aav"] >= 1.5 and x["on"] and x["on"] < x["qo"] - 0.01: bad.append(f"{x['n']} yours at {x['on']} under his qualifying offer {x['qo']}")
    for x in [z for z in l if z["nt"]][:1]:
        t = lambda: g.js("(n) => { const e = [...document.querySelectorAll('#contracts .fa')].find((x) => x.innerText.includes(n)); return e ? e.innerText || e.textContent : null; }", x["n"]); print("--", t())
        g.js("(id) => document.querySelector(`[data-rs=\"${id}\"][data-v=qo]`).click()", x["id"]); y = [z for z in g.T(Q) if z["id"] == x["id"]][0]; print("qualified:", y["q"], y["on"])
        if not y["q"] or abs((y["on"] or 0) - x["qo"]) > 0.3 * x["qo"] and (y["on"] or 0) < x["qo"]: bad.append("Qualify him didn't work")
        g.js("(id) => document.querySelector(`[data-rs=\"${id}\"][data-v=qo]`).click()", x["id"]); y = [z for z in g.T(Q) if z["id"] == x["id"]][0]
        if y["q"]: bad.append("undo didn't work")
        g.js("() => G.click(G.$('#openfa'))"); print("box:", g.js("() => G.boxes()")); g.home(); m = g.T("(() => { const c = HC; return ctxOf(c.A)(() => c.A.mkt.ids); })()")
        print("on the market:", x["id"] in m); print("--", t())
        if x["id"] not in m: bad.append("not on the market")
        g.go(f"#/gm/p/{x['id']}"); print("his page offers a contract:", bool(g.js("() => document.querySelector('[data-bid]')")))
    bad += [e[:300] for e in g.errs()]
print(team, "PROBLEMS" if bad else "OK", bad); shutil.rmtree(d, ignore_errors=True)
