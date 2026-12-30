"""Long-term injured reserve (rule 42): uses a hurt man's cap relief to trade for salary, then plays until he's healthy. The
season must go on (he stays on LTIR until he fits), he can't be put back in while it takes you over the cap, he can once
there's room, and he may dress in the playoffs. Also: a man traded for after an injury he's over goes straight in.
    python3 tools/play/ltir.py TEAM [app.js that starts the season]"""
import sys, tempfile
from gm import *
team = sys.argv[1]; maker = sys.argv[2] if len(sys.argv) > 2 else None; bad = []; d = tempfile.mkdtemp(prefix="ltir")
def check(ok, what): print("  ok  " if ok else "  !!  ", what, flush=True); bad.append(what) if not ok else None
ST = """(() => { const c = HC, A = c.A; return ctxOf(A)(() => { const d = stopDay(c.pos), W = c.W; return JSON.stringify({ pos: c.pos, d, room: c.room, over: overCap(c), ltir: rostersOf(W)[c.t].filter((p) => { const h = hurtAt(A, p, d); return h && ltirOk(h); }).map((p) => [p.name, p.aav, hurtAt(A, p, d)[1]]), ir: irNow(c).map((p) => [p.id, p.name, p.aav]), bench: linesNow(A, W, c.pos).bench || [] }); }); })()"""
SPEND = """(() => { const c = HC, A = c.A; return ctxOf(A)(() => { const W = c.W, d = stopDay(c.pos), out = []; let need = teamCap(c.t).space - (W.capDelta[c.t] || 0) + reliefOf(A, W, c.t, c.pos) - 0.3;
  for (const p of PL.players.filter((p) => p.status === 'roster' && (W.teamOf[p.id] || p.team) !== c.t && p.grp === 'F' && p.aav > 2 && !hurtAt(A, p, d)).sort((a, b) => (hurtOf(A, b).some((x) => x[1] <= d) - hurtOf(A, a).some((x) => x[1] <= d)) || b.aav - a.aav)) { if (p.aav > need || out.length > 7) continue; need -= p.aav; out.push([p.id, p.name, p.aav, hurtOf(A, p).filter((x) => x[1] <= d).length]); const k = D.picks.find((r) => (gmNow(A).W.pickOwner[pickKey(r)] || r.owner) === c.t); A.moves.push({ type: 'trade', a: c.t, b: W.teamOf[p.id] || p.team, ga: ['k' + pickKey(k)], gb: ['p' + p.id], ret: {}, at: c.pos }); if (need < 0.5) break; } gmSave(c.g); return out; }); })()"""
with GM(d, app=maker) as g: g.new(team, inj=1, start=True); g.play()
with GM(d) as g:
    g.reload(); got = None; held = 0; stuck = 0; why = []; seen = None; back = None
    for i in range(70):
        dt, fx, j = g.play(); w = [x for x in fx if "cap: down" in x or "STUCK" in x]; stuck += len(w) > 0; why = why + [(j["pos"], w, g.js("() => (document.getElementById('capout') || {}).innerText || ''")[:200])] if w else why
        if j["phase"] != "season": break
        z = json.loads(g.T(ST))
        if got is None and z["d"] > 40 and [x for x in z["ltir"] if x[1] > 2 and x[2] < 175]:
            got = g.T(SPEND); g.go("#/gm"); z = json.loads(g.T(ST)); print("  spent the relief on", got, "with out:", z["ltir"])
            if maker is None: check(not [x for x in got if x[3] and x[0] in z["bench"]], "men who came after an old injury aren't benched")
        if z["ir"]:
            held += 1; seen = z["ir"][0]
            if held == 1:
                g.go("#/gm/team"); t = g.js("() => document.getElementById('app').innerText"); check("Still on long-term injured reserve" in t and seen[1] in t, f"My team says {seen[1]} is still on it"); btn = g.js("(id) => (document.querySelector(`[data-backin='${id}']`) || {}).textContent || ''", seen[0]); fix = g.T(f"(() => {{ const c = HC; return ctxOf(c.A)(() => (irFix(c, PBY[{seen[0]}]) || ['no']).map((p) => p.name || p)); }})()"); check((btn == "") == (fix == ["no"]), f"a button only if he can fit ({btn or 'none'}; {fix})")
        elif held and back is None and seen: back = z["pos"]
    check(got is not None, "someone was hurt long enough to test with"); check(held > 0, f"he stayed on it for {held} stops"); check(not [x for x in why if "STUCK" in str(x)], "play never stopped for good" + (f"; sent down on the way: {str(why)[:300]}" if stuck else "")); check(not g.errs(), "no page errors")
    if g.info()["phase"] == "playoffs" and seen: g.go("#/gm/team"); check(not g.T("irNow(HC).length"), "in the playoffs he can dress"); check(not g.errs(), "no page errors")
print("problems:", len(bad)); [print("  -", x) for x in bad]
