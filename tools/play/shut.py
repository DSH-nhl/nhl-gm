"""Shutting a hurt man down for the year (Dec 30): his page and Home offer it, it frees what it says, undo puts it back, nothing
already played changes, he doesn't play again that season or in the playoffs, and he's back the next one.
    python3 tools/play/shut.py TEAM [app.js that starts the season]"""
import sys, tempfile
from gm import *
team = sys.argv[1]; maker = sys.argv[2] if len(sys.argv) > 2 else None; bad = []; d = tempfile.mkdtemp(prefix="shut")
def check(ok, what): print("  ok  " if ok else "  !!  ", what, flush=True); bad.append(what) if not ok else None
WHO = "(() => { const c = HC; return ctxOf(c.A)(() => { const l = PL.players.filter((p) => shutOk(c, p)).sort((a, b) => (b.aav || 0) - (a.aav || 0)); return JSON.stringify({ room: c.room, men: l.map((p) => [p.id, p.name, p.aav, shutRoom(c, p), (c.z.S[p.id] || {}).gp || 0, hurtNow(c, p)[1]]), log: c.run ? c.run.log : '' }); }); })()"
GP = "(id) => window.__T(`(() => { const c = HC; return ctxOf(c.A)(() => JSON.stringify([(c.z.S[${id}] || {}).gp || 0, c.over && playoffsOf(c.A, c.run) ? (playoffsOf(c.A, c.run).S[${id}] || {}).gp || 0 : 0, c.room, PBY[${id}].team])); })()`)"
with GM(d, app=maker) as g: g.new(team, inj=1, start=True); g.play()
with GM(d) as g:
    g.reload(); who = None
    for i in range(70):
        dt, fx, j = g.play()
        if j["phase"] != "season": break
        z = json.loads(g.T(WHO)); l = [x for x in z["men"] if x[5] < 175 and (x[2] or 0) > 1]
        if l and i > 6: who = l[0]; break
    check(who is not None, f"a man on long-term injured reserve: {who}")
    if who:
        g.go(f"#/gm/p/{who[0]}"); inj = g.js("() => (document.getElementById('app').innerText.match(/Hurt: [^,]*/) || [''])[0]"); b = g.js("(id) => (document.querySelector(`[data-shut='${id}']`) || {}).textContent || ''", who[0]); check(b == "Shut him down for the year", "his page has the button")
        g.js("(id) => G.twice(`[data-shut='${id}']`)", who[0]); m = " ".join(g.js("() => G.boxes()")); check("done for the year" in m, m); check(g.js("() => (document.getElementById('app').innerText.match(/Hurt: [^,]*/) || [''])[0]") == inj, f"the same injury: {inj}")
        y = json.loads(g.js(GP, who[0])); check(abs(y[2] - who[3]) < 0.001 and y[2] >= z["room"] - 1e-9, f"cap room {z['room']:.2f} -> {y[2]:.2f}, as it said ({who[3]:.2f})"); check(json.loads(g.T(WHO))["log"] == z["log"], "nothing already played changed")
        g.go("#/gm"); g.js("() => G.boxes()"); g.go(f"#/gm/p/{who[0]}"); g.js("(id) => G.click(G.$(`[data-unshut='${id}']`))", who[0]); y2 = json.loads(g.js(GP, who[0])); check(abs(y2[2] - z["room"]) < 0.001, "undo puts the room back")
        g.js("(id) => G.twice(`[data-shut='${id}']`)", who[0]); g.js("() => G.boxes()")
        for i in range(70):
            dt, fx, j = g.play()
            if any("STUCK" in x for x in fx) and not g.unstick(fx[-1]): check(False, str(fx)[:200]); break
            if j["phase"] != "season": break
        check(not g.errs(), "no page errors"); g.playoffs(); y3 = json.loads(g.js(GP, who[0])); check(y3[0] == who[4] and not y3[1], f"he didn't play again: {who[4]} games then, {y3[0]} at the end, {y3[1]} in the playoffs")
        g.draft(1); g.resign(12); g.market(bids=0); g.next_season(); g.play(); check(not g.T(f"(() => {{ const c = HC; return ctxOf(c.A)(() => !!(c.A.shut || {{}})[{who[0]}]); }})()"), "a clean slate next season"); check(not g.errs(), "no page errors")
print("problems:", len(bad)); [print("  -", x) for x in bad]
