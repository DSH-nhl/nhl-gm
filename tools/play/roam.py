"""Play GM mode the way a person would and report what looks wrong.

    python3 tools/play/roam.py TEAM [seasons] [inj 0/1] [today|start] [width]
Plays every stop (offers, lines, extensions, call-ups), the playoffs, the draft, re-signings, free agency and the next
season, and opens every GM page at several points. Reports page errors, words like undefined or NaN, anything wider than
the screen, slow steps, and any point where play can't go on."""
import sys, shutil, tempfile, time, re, random
from gm import *

team = sys.argv[1]; seasons = int(sys.argv[2]) if len(sys.argv) > 2 else 1; inj = int(sys.argv[3]) if len(sys.argv) > 3 else 1
start = (sys.argv[4] if len(sys.argv) > 4 else "today") == "start"; width = int(sys.argv[5]) if len(sys.argv) > 5 else 390
found, slow = [], []

CHECK = r"""(w) => { const bad = []; const t = document.getElementById('app').innerText; const m = t.match(/.{0,50}\b(undefined|NaN|null|Infinity|\[object)\b.{0,40}/); if (m) bad.push('text: ' + m[0]);
  const vw = document.documentElement.clientWidth; document.querySelectorAll('#app *').forEach((e) => { if (bad.length > 4) return; const r = e.getBoundingClientRect(); if (r.width && r.right > vw + 2 && getComputedStyle(e).position !== 'fixed') { let p = e.parentElement, ok = false; while (p && p.id !== 'app') { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') { ok = true; break; } p = p.parentElement; } if (!ok) bad.push('too wide: ' + e.tagName + '.' + e.className + ' ' + Math.round(r.right - vw) + 'px "' + (e.innerText || '').slice(0, 40) + '"'); } });
  return bad; }"""

def note(where, what):
    k = f"{where}: {what}"
    if k not in found: found.append(k); print("  !!", k[:400], flush=True)

def look(g, where):
    for e in g.errs(): note(where, "ERROR " + e[:500])
    for b in g.js(CHECK, width): note(where, b)

def tour(g, tag):
    """every GM page, plus a few players and teams"""
    c = g.T("""(() => { const c = HC; return ctxOf(c.A)(() => { const r = rosterIn(c.W, c.t), on = (p) => c.W.teamOf[p.id] || p.team; return { ids: r.slice().sort((a, b) => b.value - a.value).slice(0, 2).concat(r.filter((p) => p.grp === 'G').slice(0, 1), PL.players.filter((p) => p.status === 'prospect' && on(p) === c.t).slice(0, 2)).map((p) => p.id),
      other: D.teams.map((t) => t.team).filter((a) => a !== c.t)[7], them: PL.players.filter((p) => p.status !== 'prospect' && p.grp && on(p) !== c.t).sort((a, b) => hash32(b.id + '|' + c.pos) - hash32(a.id + '|' + c.pos)).slice(0, 2).map((p) => p.id) }; }); })()""")
    pages = ["", "/team", "/team/roster", "/team/future", "/team/org", "/team/cap", "/team/prog", "/team/sched", "/needs", "/trades", "/trades/find", "/trades/block", "/trades/pack", "/fa", "/draft", "/league", "/league/leaders", "/league/teams", "/league/playoffs", "/league/hot", "/history", "/history/drafts", "/history/awards", "/history/records", "/moves", "/review", "/find", f"/t/{c['other']}"] + [f"/p/{i}" for i in c["ids"] + c["them"]]
    for p in pages:
        t0 = time.time(); g.go("#/gm" + p); dt = time.time() - t0
        if dt > 1.5: slow.append((round(dt, 1), f"{tag} page {p or 'home'}"))
        if p == "/league/hot": g.page.wait_for_timeout(60); g.page.wait_for_function("!/Going through/.test(document.getElementById('app').innerText)")
        look(g, f"{tag} #/gm{p}")
        if g.js("() => { const l = [...document.querySelectorAll('#app details:not([open])')]; l.forEach((d) => { d.open = true; }); return l.length; }"):      # everything folded away, too
            g.page.wait_for_timeout(60); g.page.wait_for_function("!/Going through/.test(document.getElementById('app').innerText)")
            if g.js("() => { const b = document.querySelector('[data-elall]'); if (b) b.click(); return !!b; }"): g.page.wait_for_timeout(60); g.page.wait_for_function("!/Going through/.test(document.getElementById('app').innerText)")
            look(g, f"{tag} #/gm{p} (opened)")
    t0 = time.time(); g.go("#/gmtrade"); look(g, f"{tag} #/gmtrade")

d = tempfile.mkdtemp(prefix="gm"); rnd = random.Random(team); t00 = time.time()
with GM(d, width=width, height=844 if width < 700 else 900) as g:
    g.new(team, inj=inj, start=start); print(team, "injuries", inj, "start" if start else "today", f"{width}px"); tour(g, "day one")
    for y in range(seasons):
        i = 0; stuck = 0
        while True:
            i += 1; r = rnd.random(); did = []
            if r < 0.35: did.append(g.take_offer(i))
            if rnd.random() < 0.25: did.append(g.lines(rnd.choice(["best", "coach", i])))
            if rnd.random() < 0.2: did.append(g.extend(i))
            if rnd.random() < 0.15: did.append(g.callup(i))
            if rnd.random() < 0.6: did.append(g.back_in())
            look(g, f"season {y + 1} stop {i}")
            dt, fixed, j = g.play()
            if dt > 1.5: slow.append((round(dt, 1), f"season {y + 1} play to stop {j['pos']}"))
            look(g, f"season {y + 1} after play {i}")
            s = [x for x in fixed if "STUCK" in x]
            if s:
                stuck += 1; ok = g.unstick(s[0]); print(f"  blocked at stop {j['pos']}: {s[0][:110]} -> {'cleared: ' + getattr(g, 'last', 'signed a free agent') if ok else 'NOT cleared'}", flush=True)
                if not ok: print("    ", g.T("(() => { const c = HC; return ctxOf(c.A)(() => { const l = PL.players.filter((p) => p.status === 'fa' && !c.W.signed[p.id]); return { room: c.room, emerg: emergOf(c), fa: ['F', 'D', 'G'].map((gr) => [gr, l.filter((p) => p.grp === gr).length, Math.min(...l.filter((p) => p.grp === gr).map((p) => faPrice(c.A, p).need))]), kids: kidsOf(c).slice(0, 12).map((k) => [k.p.name, k.p.grp, k.no || 0, k.cost]), down: Object.values(c.W.down).filter((m) => m.t === c.t).map((m) => PBY[m.p].name) }; }); })()"))
                if not ok or stuck > 6: note(f"season {y + 1} stop {j['pos']}", s[0] + " (did: " + "; ".join(x for x in did if x)[:200] + ")"); break
                continue
            if i == 6 and y == 0: tour(g, "mid-season")
            if j["phase"] != "season": break
        rec = g.info(); print(f"  {rec['y']}-{str(rec['y'] + 1)[2:]}: {rec['rec']}, {i} plays, {time.time() - t00:.0f} s so far", flush=True)
        if g.info()["phase"] == "season": break
        t0 = time.time(); g.playoffs(["all", "round", "game"][y % 3]); look(g, "playoffs"); tour(g, f"summer {y + 1}")
        g.draft(3); look(g, "draft"); signed = g.resign(); look(g, "re-signing"); t1 = time.time(); g.market(bids=2); look(g, "market")
        if time.time() - t1 > 12: slow.append((round(time.time() - t1, 1), "free agency, all days"))
        tour(g, f"end of summer {y + 1}"); t1 = time.time(); r = g.next_season(); dt = time.time() - t1; look(g, "next season")
        if dt > 4: slow.append((round(dt, 1), "start the next season"))
        for x in r:
            if "STUCK" in x: note("summer", x)
        print("  summer: re-signed", len(signed), "·", "; ".join(r) or "straight into the next season", flush=True)
        if any("STUCK" in x for x in r): break
    if seasons > 1 or True: tour(g, "last look")
shutil.rmtree(d, ignore_errors=True)
print(f"{team}: {len(found)} things found; slow steps: {sorted(slow, reverse=True)[:6]}; {time.time() - t00:.0f} s")
