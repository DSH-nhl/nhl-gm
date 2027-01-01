"""Your minor-league team and the look back at your scouts (David, Dec 30: "let me see my minor-league team's lines and results", "show me
later whether my scouts were right about the prospects I scouted").

Plays seasons. At every stop: games already played stay as they were; every team's record adds up (wins = losses + overtime losses over the
league, goals for = goals against, nobody past 72 games or ahead of the calendar); your record is the one your own list of games gives; the
lines hold only healthy players in your minors, each once; the page has no errors and fits the screen. After the season: 72 games each, the
Calder Cup winner won his last series, and the season is kept in History. Rule 50: box scores (nobody has more games than the team,
goals don't pass the team's, a player's AHL line never shrinks), lines set by hand hold until changed and only the players in them play,
hot players' numbers are the ones their last ten games give, and a call-up brings his form with him. Scouts a prospect every fourth stop and reads History, Scouts.
    python3 tools/play/minors.py TEAM [seasons] [start|today] [seed] [width]"""
import sys, tempfile, shutil
from gm import *

team = sys.argv[1]; seasons = int(sys.argv[2]) if len(sys.argv) > 2 else 2; start = (sys.argv[3] if len(sys.argv) > 3 else "start") == "start"; seed = int(sys.argv[4]) if len(sys.argv) > 4 else 12345; width = int(sys.argv[5]) if len(sys.argv) > 5 else 390
Q = r"""(() => { const c = HC, A = c.A, H = A.ahl; if (!H) return null; return ctxOf(A)(() => { const t = H.t, i = D.teams.findIndex((x) => x.team === c.t), S = mnSquad(c, c.t), on = S.L.F.flat().concat(S.L.D.flat(), S.L.G).filter(Boolean), sum = (k) => D.teams.reduce((a, x, j) => a + t[5 * j + k], 0), today = c.phase === 'season' ? todayOf(c) : 999;
  return { y: YR(), phase: c.phase, d: H.d, today, me: H.me, rec: t.slice(5 * i, 5 * i + 5), w: sum(0), l: sum(1), o: sum(2), gf: sum(3), ga: sum(4), max: Math.max(...D.teams.map((x, j) => ahlGp(t, j))), min: Math.min(...D.teams.map((x, j) => ahlGp(t, j))), dup: on.length - new Set(on).size, bad: on.map((id) => PBY[id]).filter((p) => hurtNow(c, p) || upNow(c.W, p) || (c.W.teamOf[p.id] || p.team) !== c.t).map((p) => p.name).concat(c.phase === 'season' ? kidsOf(c).filter((x) => x.no === 'hurt or away' && S.l.includes(x.p)).map((x) => x.p.name + ' is hurt or away') : []), squad: S.l.length, po: H.po || null, size: JSON.stringify(H).length, mix: ahlForm(c)[i],
    bx: H.bx ? S.l.map((p) => { const b = H.bx[p.id], z = ahlNow(c, p); return b ? [p.id, p.name, b.t[0], p.grp === 'G' ? 0 : b.t[1], p.grp === 'G' ? 0 : b.t[2], b.fm == null ? null : b.fm, z ? z.gp : 0, z && z.g != null ? z.g + z.a : 0, b.l.length] : [p.id, p.name]; }) : null, hot: [...mnHot(c)].map(([id, h]) => [PBY[id].name, h.say]), up: c.phase === 'season' ? mnReady(c).map((x) => [x.p.id, x.r, x.m && x.m.fm, x.no || '', x.z.in]) : [],
    ox: H.ox == null ? null : (() => { const o = oxOf(H), men = minorsAll(c), T = D.teams.map((x) => x.team), gf = {}, bad = [], line = {}; Object.keys(o).forEach((id) => { const b = o[id], p = PBY[id]; if (H.bx && H.bx[id]) bad.push(id + ' in both'); if (!p) { bad.push(id + ' unknown'); return; } const z = ahlNow(c, p); line[id] = [z ? z.gp : 0, z && z.g != null ? z.g + z.a : 0]; });
      Object.entries(men).forEach(([a, l]) => { const k = T.indexOf(a); if (k < 0) return; const gp = ahlGp(H.t, k); l.forEach((p) => { const b = ahlBox(A, p.id); if (!b) { if (c.phase === 'season') bad.push(p.name + ' has no box'); return; } if (b.d !== H.d) bad.push(p.name + ' last seen ' + b.d + ', not ' + H.d); if (b.t[0] > 80) bad.push(p.name + ' ' + b.t[0] + ' games'); }); });
      return { bad: bad.slice(0, 4), line, n: Object.keys(o).length, size: H.ox.length, up: c.phase === 'season' && c.pos ? risers(c, () => true).length : 0 }; })(),
    ms: (() => { const l = msReport(c), bad = []; l.forEach((x) => { if (!(x.k2 >= 0.29 && x.k2 <= 3.01) || !Number.isFinite(x.v2) || !(x.like >= 0)) bad.push(x.p.name + ' ' + [x.k2, x.v2, x.like].join(' ')); if ((c.W.teamOf[x.p.id] || x.p.team) !== c.t) bad.push(x.p.name + ' is not yours'); if (x.cat === 'real' && x.k2 < 1.09) bad.push(x.p.name + ' real at ' + x.k2); }); const on = msrOn(c), kept = (c.g.mr || {})[YR()], past = Object.values(c.g.mr || {}).flat().filter((v) => v.length > 7); if (on && l.some((x) => x.cat !== 'same') && !kept) bad.push('report not kept'); return { on, n: l.length, bad: bad.slice(0, 3), past: past.length, right: past.filter((v) => msHit(v) > 0).length }; })(),
    vets: c.phase === 'season' || c.phase === 'playoffs' ? vetRows(c).map((x) => [x.p.id, x.p.name, x.p.age, x.o.next, x.o.reg, x.cat, vetSay(c, x), !!inMinors(c, x.p, c.t)]) : [],
    hand: A.mln || null, L: S.L, fitids: S.fit.map((p) => p.id), won: H.me.length, gfm: H.me.reduce((a, x) => a + x[3], 0) }; }); })()"""
bad = []; n = dict(stops=0, pages=0, looks=0, size=0)
GOT = set()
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
    if q["phase"] != "next" and q["bx"] is None: note(w, "no box scores")
    for b in q["bx"] or []:
        if len(b) < 9: note(w, "no box for", b); continue
        if b[2] > len(me) + (6 if b[1] in GOT else 0): note(w, b[1], "played", b[2], "of", len(me))      # a man you traded for brings his games for his last AHL team
        if b[6] < b[2]: note(w, b[1], "AHL line", b[6], "games, box", b[2])
        old = last and last["y"] == q["y"] and next((x for x in last["bx"] or [] if x[0] == b[0] and len(x) == 9), None)
        if old and (b[6] < old[6] or b[7] < old[7]): note(w, b[1], "line shrank", old, b)
    own = [b for b in q["bx"] or [] if len(b) == 9 and b[1] not in GOT]      # goals for his last AHL team come with a man you traded for
    if sum(b[3] for b in own) > q["gfm"]: note(w, "more goals than the team", sum(b[3] for b in own), q["gfm"], [[b[1], b[3]] for b in own if b[3]])
    n["hot"] = n.get("hot", 0) + len(q["hot"])
    for b in q["ms"]["bad"]: note(w, "midseason report:", b)
    for v in q["vets"]:
        n["vets"] = n.get("vets", 0) + 1; n["v_" + v[5]] = n.get("v_" + v[5], 0) + 1
        if v[2] < 25 or not v[7] or not (0 < (v[3] or 0) < 0.8) or not (0 < (v[4] or 0) < 0.8) or "undefined" in v[6] or "NaN" in v[6]: note(w, "the coach on", v)
    n["report"] = max(n.get("report", 0), q["ms"]["n"]); n["calls"], n["right"] = q["ms"]["past"], q["ms"]["right"]
    if q["ox"]:
        for b in q["ox"]["bad"]: note(w, "other teams:", b)
        n["ox"] = max(n.get("ox", 0), q["ox"]["size"]); n["rising"] = max(n.get("rising", 0), q["ox"]["up"])
        if last and last["y"] == q["y"] and last["ox"]:
            for i, x in q["ox"]["line"].items():
                y = last["ox"]["line"].get(i)
                if y and (x[0] < y[0] or x[1] < y[1]): note(w, "another team's line shrank", i, y, x); break
    if q["hand"]:
        for u in q["hand"]:
            want = [i for l in (q["hand"][u] if u != "G" else [q["hand"][u]]) for i in l if i in q["fitids"]]; have = [i for l in (q["L"][u] if u != "G" else [q["L"][u]]) for i in l]
            if any(i not in have for i in want): note(w, "a line set by hand lost", u, [i for i in want if i not in have])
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
            if i % 5 == 2:      # a depth player the coach would get for a late pick: the deal goes through and he's in your minors
                k = g.T("ctxOf(HC.A)(() => (depthGets(HC) || []).map((x) => [x.p.id, x.p.name, x.a, x.k.id, x.rank, x.r, x.over && x.over[0]]))"); n["gets"] = n.get("gets", 0) + len(k)
                if any(x[6] is not None and x[5] < x[6] for x in k) or any(x[4] > 2 for x in k): note("depth", k)
                if k:
                    x = k[0]; g.go("#/gm/team/ahl"); h = g.js("() => { const a = document.querySelector('#mndepth a.linkbtn'); return a ? a.getAttribute('href') : ''; }"); g.go(h); g.js("() => G.click(document.getElementById('togm'))"); t = " ".join(g.js("() => G.boxes()"))
                    ok = g.T(f"ctxOf(HC.A)(() => inMinors(HC, PBY[{x[0]}], HC.t))"); n["got"] = n.get("got", 0) + bool(ok); GOT.add(x[1])
                    if not ok: note("the coach's man didn't come", x, h, t[:200])
            if i % 3 == 0:
                g.go("#/gm/team/ahl"); n["pages"] += 1; t = g.js("() => [document.getElementById('app').innerText.length, document.documentElement.scrollWidth, [...document.querySelectorAll('.tablewrap')].filter((e) => e.scrollWidth > e.clientWidth + 2).length]")
                if t[0] < 600 or t[1] > width: note("page", t)
                if i % 9 == 6 and g.js("() => G.click(G.$('[data-mum=\"F:own\"]'))"):
                    k = g.js("() => { const l = [...document.querySelectorAll('[data-mnl^=\"F:\"]')], a = l[0], v = [...a.options].map((o) => o.value).filter(Boolean); if (!v.length) return 0; a.value = v[v.length - 1]; a.dispatchEvent(new Event('change')); return +v[v.length - 1]; }"); n["hand"] = n.get("hand", 0) + 1
                    if k and g.T("ctxOf(HC.A)(() => mnSquad(HC, HC.t).L.F[0][0])") != k: note("setting a spot by hand didn't take", k)
                if i % 9 == 0: g.js("() => { const b = G.$('[data-mum=\"F:best\"]'); if (b) b.click(); }")
                if i % 6 == 3:
                    r = g.T("ctxOf(HC.A)(() => HC.phase === 'season' ? mnReady(HC).filter((x) => upCan(HC, x)).map((x) => [x.p.id, x.r, x.m.fm == null ? null : x.m.fm]) : [])")
                    if r:
                        g.js(f"() => {{ G.click(G.$('#mnup [data-up=\"{r[0][0]}\"]')); G.boxes(); }}"); v = g.T(f"ctxOf(HC.A)(() => {{ const p = PBY[{r[0][0]}]; return [upNow(HC.W, p), rpLive(p), fmUp(HC.A, p.id, HC.pos)]; }})")
                        if v[0]:
                            n["ups"] = n.get("ups", 0) + 1
                            if (r[0][2] or 0) != v[2] or abs(v[1] - r[0][1]) > 0.9: note("called up", r[0], "and now", v)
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
