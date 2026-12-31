"""Your minor-league team and the look back at your scouts (David, Dec 30: "let me see my minor-league team's lines and results", "show me
later whether my scouts were right about the prospects I scouted").

Plays seasons. At every stop: games already played stay as they were; every team's record adds up (wins = losses + overtime losses over the
league, goals for = goals against, nobody past 72 games or ahead of the calendar); your record is the one your own list of games gives; the
lines hold only healthy players in your minors, each once; the page has no errors and fits the screen. After the season: 72 games each, the
Calder Cup winner won his last series, and the season is kept in History. Scouts a prospect every fourth stop and reads History, Scouts.
    python3 tools/play/minors.py TEAM [seasons] [start|today] [seed] [width]"""
import sys, tempfile, shutil
from gm import *

team = sys.argv[1]; seasons = int(sys.argv[2]) if len(sys.argv) > 2 else 2; start = (sys.argv[3] if len(sys.argv) > 3 else "start") == "start"; seed = int(sys.argv[4]) if len(sys.argv) > 4 else 12345; width = int(sys.argv[5]) if len(sys.argv) > 5 else 390
Q = r"""(() => { const c = HC, A = c.A, H = A.ahl; if (!H) return null; return ctxOf(A)(() => { const t = H.t, i = D.teams.findIndex((x) => x.team === c.t), S = mnSquad(c, c.t), on = S.L.F.flat().concat(S.L.D.flat(), S.L.G).filter(Boolean), sum = (k) => D.teams.reduce((a, x, j) => a + t[5 * j + k], 0), today = c.phase === 'season' ? todayOf(c) : 999;
  return { y: YR(), phase: c.phase, d: H.d, today, me: H.me, rec: t.slice(5 * i, 5 * i + 5), w: sum(0), l: sum(1), o: sum(2), gf: sum(3), ga: sum(4), max: Math.max(...D.teams.map((x, j) => ahlGp(t, j))), min: Math.min(...D.teams.map((x, j) => ahlGp(t, j))), dup: on.length - new Set(on).size, bad: on.map((id) => PBY[id]).filter((p) => hurtNow(c, p) || upNow(c.W, p) || (c.W.teamOf[p.id] || p.team) !== c.t).map((p) => p.name), squad: S.l.length, po: H.po || null, size: JSON.stringify(H).length, mix: ahlForm(c)[i] }; }); })()"""
bad = []; n = dict(stops=0, pages=0, looks=0, size=0)
def note(*x): bad.append(" ".join(map(str, x))); print("  !!", *x, flush=True)
def look(g, last):
    q = g.T(Q); n["stops"] += 1
    if not q: note("no minor-league season"); return None
    w = f"{q['y']} {q['phase']} day {q['d']}:"; n["size"] = max(n["size"], q["size"])
    if q["d"] != q["today"]: note(w, "played to", q["d"], "and today is", q["today"])
    if q["w"] != q["l"] + q["o"] or q["gf"] != q["ga"]: note(w, "the league doesn't add up", q["w"], q["l"], q["o"], q["gf"], q["ga"])
    me = q["me"]; r = [sum(1 for x in me if x[3] > x[4]), sum(1 for x in me if x[3] < x[4] and not x[5]), sum(1 for x in me if x[3] < x[4] and x[5]), sum(x[3] for x in me), sum(x[4] for x in me)]
    if r != q["rec"]: note(w, "your record", q["rec"], "and your games", r)
    if any(x[0] > q["today"] or x[3] == x[4] for x in me): note(w, "a game ahead of time, or tied")
    if q["dup"] or q["bad"]: note(w, "lines", q["dup"], q["bad"])
    if q["max"] > 72: note(w, "more than 72 games", q["max"])
    if last and last["y"] == q["y"] and me[:len(last["me"])] != last["me"]: note(w, "games already played changed")
    return q
d = tempfile.mkdtemp(prefix="minors")
with GM(d, seed=seed, width=width) as g:
    g.new(team, inj=1, start=start)
    for y in range(seasons):
        last = None
        for i in range(90):
            g.home(); q = look(g, last); last = q or last
            if i % 4 == 1:
                p = g.T("ctxOf(HC.A)(() => { const l = PL.players.filter((p) => proOk(p)).sort((a, b) => b.value - a.value); return l.length ? l[HC.pos * 11 % Math.min(80, l.length)].id : 0; })"); g.go(f"#/gm/p/{p}"); n["looks"] += bool(g.js("() => G.click(G.$('[data-plook]'))"))
            if i % 3 == 0:
                g.go("#/gm/team/ahl"); n["pages"] += 1; t = g.js("() => [document.getElementById('app').innerText.length, document.documentElement.scrollWidth, [...document.querySelectorAll('.tablewrap')].filter((e) => e.scrollWidth > e.clientWidth + 2).length]")
                if t[0] < 600 or t[1] > width: note("page", t)
                if i % 6 == 3: g.js("() => { G.click(G.$('#app td.upc [data-up]')); G.boxes(); }")
            g.home(); j = g.play()[2]
            if j["phase"] != "season": break
        g.playoffs("round"); g.home(); q = look(g, last)
        if q:
            if (q["min"] != 72 or q["max"] != 72) and (start or y): note(q["y"], "season's end with", q["min"], "to", q["max"], "games")
            po = q["po"]
            if not po or po["ch"] == po["fin"]: note(q["y"], "no Calder Cup", po)
        for h in ("#/gm/team/ahl", "#/gm/history/scouts", "#/gm/t/" + ("BOS" if team != "BOS" else "MTL")): g.go(h)
        r = g.summer(bids=1, picks=1); g.go("#/gm/history/scouts"); s = g.js("() => document.getElementById('app').innerText"); h = g.T("JSON.stringify((HC.g.hist || []).slice(-1)[0].ahl)")
        if n["looks"] and "Were your scouts right?" not in s: note("History, Scouts says", s[:200])
        if not h: note("the season's minor-league line wasn't kept")
        g.go(f"#/gm/history/{q['y'] if q else 2026}"); e = g.errs()
        if e: note("page errors", e[:3])
        print("season", y + 1, n, "strength", q and round(q["mix"], 2), h, "|", [x for x in s.split("\n") if " right, " in x], flush=True)
shutil.rmtree(d, ignore_errors=True); print(f"{team}: {len(bad)} problems", n)
