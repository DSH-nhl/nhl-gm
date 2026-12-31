"""Best lines, call-ups from the lines, and healthy players going back in (David, Dec 30: "there is option of put back in, but when I hit
coach's lines or best lines, he doesn't go in?"; "should be allowed to call up someone from the lineup"; "LW is on RW and RW on LW, why?").

Plays seasons one stop at a time. At each stop: nobody from the minors stands in your lines without a call-up; short of 12, 6 or 2, the
pop-up or the Lines page says so and calls somebody up (one time in three from an open spot's own menu); "Use my best lines" is used
whenever it shows. Then: every healthy player who's clearly better than one in the lineup is in it, wingers aren't the wrong way round,
the best lines aren't worse than the coach's, and nobody waits to be put back in. Every tenth stop it scouts a prospect on another team.
    python3 tools/play/lineup.py TEAM [seasons] [start|today] [seed] [width]"""
import sys, tempfile, shutil
from gm import *

team = sys.argv[1]; seasons = int(sys.argv[2]) if len(sys.argv) > 2 else 2; start = (sys.argv[3] if len(sys.argv) > 3 else "start") == "start"; seed = int(sys.argv[4]) if len(sys.argv) > 4 else 12345; width = int(sys.argv[5]) if len(sys.argv) > 5 else 390
Q = r"""(() => { const c = HC; return ctxOf(c.A)(() => { if (c.phase !== 'season') return { phase: c.phase }; const N = linesNow(c.A, c.W, c.pos), L = N.L, U = setLines(c.A, c.pos) || {}, on = new Set(dressedOf(N)), up = rosterIn(c.W, c.t).filter((p) => !isFarm(c.W, p) && !hurtNow(c, p) && !irNow(c).includes(p)), nm = (p) => p.name + ' ' + posOf(p) + ' ' + rpLive(p).toFixed(1);
  const out = { y: YR(), phase: c.phase, pos: c.pos, rec: c.me ? c.me.gp : 0, short: shortOf(c), best: ['F', 'D', 'G'].every((k) => (new49(c.A, c.pos) ? !Array.isArray(U[k]) : U[k] === 'best')), bench: (N.bench || []).filter((id) => !irNow(c).some((p) => p.id === id)).map((id) => nm(PBY[id])), farm: [...on].map((id) => PBY[id]).filter((p) => isFarm(c.W, p)).map(nm), fx: linesFx(c.A, N, c.pos), left: [], wings: [] };
  ['F', 'D', 'G'].forEach((g) => { const inn = up.filter((p) => p.grp === g && on.has(p.id)).sort((a, b) => rpLive(a) - rpLive(b))[0]; up.filter((p) => p.grp === g && !on.has(p.id)).forEach((p) => { if (inn && rpLive(p) > rpLive(inn) + 1.5) out.left.push(nm(p) + ' over ' + nm(inn)); }); });
  L.F.forEach((l) => { const [a, , b] = l.map((i) => PBY[i]); if (a && b && a.pos === 'R' && b.pos === 'L') out.wings.push(nm(a) + ' / ' + nm(b)); }); return out; }); })()"""
bad = []; n = dict(stops=0, short=0, news=0, menu=0, ups=0, best=0, looks=0, hurtback=0)
def note(*x): bad.append(" ".join(map(str, x))); print("  !!", *x, flush=True)
def stop(g, i):
    q = g.T(Q); n["stops"] += 1
    if q["phase"] != "season": return
    w = f"{q['y']} stop {q['pos']}:"
    if q["farm"]: note(w, "in your lines without a call-up", q["farm"])
    for k in range(9):      # short: call up until the lineup is full
        if not q["short"]: break
        n["short"] += k == 0; pop = g.js("() => !!G.$('#news [data-up], #news [data-fsign]')")
        if pop and (i + k) % 3: n["news"] += 1; g.js("() => G.click(G.$('#news [data-up], #news [data-fsign]'))")
        else:
            g.js("() => { G.click(G.$('#newsok')); }"); g.go("#/gm/team")
            how = g.js("""(m) => { if (m) { for (const s of document.querySelectorAll('.lines select')) { const o = !s.value || /call/i.test(s.options[s.selectedIndex].textContent) ? [...s.options].find((x) => /^up:/.test(x.value)) : null; if (o) { s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); return 'menu'; } } } const b = document.querySelector('.lnh [data-up], .lnh [data-fsign]'); return G.click(b) ? 'list' : ''; }""", (i + k) % 3 == 0)
            if how == "menu": n["menu"] += 1
            if not how: print("  ", w, "nobody to call up,", q["short"], g.js("() => (G.$('.lnh') || {}).innerText || ''")[:160]); break
        n["ups"] += 1; g.page.wait_for_timeout(60); b = g.js("() => G.boxes()"); r = g.T(Q)
        if sum(x[1] for x in r["short"]) + 3 * (3 - len(r["short"])) <= sum(x[1] for x in q["short"]) + 3 * (3 - len(q["short"])) and len(r["short"]) >= len(q["short"]): print("  ", w, "a call-up changed nothing:", q["short"], r["short"], b)
        q = r
    if g.js("() => { const b = G.$('#news [data-best]'); return G.click(b); }"): n["best"] += 1
    else:
        g.js("() => { G.click(G.$('#newsok')); }"); g.go("#/gm/team")
        if g.js("() => G.click(G.$('[data-best]') || G.$('[data-uall=best]'))"): n["best"] += 1
    g.js("() => { G.boxes(); G.click(G.$('#newsok')); }"); q = g.T(Q)
    if q["phase"] == "season" and not q["short"]:
        if not q["best"]: note(w, "best lines weren't set")
        if q["left"]: note(w, "healthy, better and not in the best lines:", q["left"])
        if q["wings"]: note(w, "wings the wrong way round", q["wings"])
        if q["fx"] < -0.3: note(w, "best lines worse than the coach's:", q["fx"])
        if q["bench"]: note(w, "waiting though the lines are the best ones:", q["bench"])
    if i % 7 == 3 and q["phase"] == "season" and not q["short"]:      # one spot by hand: nobody else moves, nobody healthy starts waiting, and the button brings the best lines back
        g.go("#/gm/team"); d0 = g.T("ctxOf(HC.A)(() => dressedOf(linesNow(HC.A, HC.W, HC.pos)))"); n["hand"] = n.get("hand", 0) + 1
        ch = g.js("(k) => { const l = [...document.querySelectorAll('.lines select')].filter((e) => /^[FD]/.test(e.dataset.ln)), s = l[k % l.length], o = [...s.options].filter((x) => x.value && x.value !== s.value && !/^up:/.test(x.value))[k % 5]; if (!o) return null; const was = [+s.value, +o.value]; s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); return was; }", i)
        q2 = g.T(Q); d1 = g.T("ctxOf(HC.A)(() => dressedOf(linesNow(HC.A, HC.W, HC.pos)))")
        if ch and q2["bench"]: note(w, "one change by hand and now waiting:", q2["bench"])
        if ch and set(d0) - {ch[0]} - set(d1): note(w, "one change by hand took out", set(d0) - {ch[0]} - set(d1), ch)
        g.go("#/gm/team"); b = g.js("() => G.click(G.$('[data-uall=best]'))"); q2 = g.T(Q)
        if ch and (not b or not q2["best"]): note(w, "couldn't go back to the best lines", b)
        g.js("() => G.boxes()")
    if i % 10 == 4:      # a prospect on another team
        p = g.T("ctxOf(HC.A)(() => { const l = PL.players.filter((p) => proOk(p) && p.team !== HC.t).sort((a, b) => b.value - a.value); return l.length ? l[HC.pos * 7 % Math.min(60, l.length)].id : 0; })")
        if p:
            g.go(f"#/gm/p/{p}"); a = g.js("() => { const b = G.$('[data-plook]'); return G.click(b); }"); g.page.wait_for_timeout(80); s = g.js("() => (G.$('.prob') || {}).innerText || ''"); n["looks"] += 1
            if not a or "Your scouts:" not in s: note(w, "scouting", p, "gave", a, s[:120])
    e = g.errs()
    if e: note(w, e[:2])
d = tempfile.mkdtemp(prefix="lineup")
with GM(d, seed=seed, width=width) as g:
    g.new(team, inj=1, start=start)
    for y in range(seasons):
        stuck = 0; last = None
        for i in range(90):
            stop(g, i); g.home(); b = g.info(); pos = b["pos"]
            if b["phase"] != "season": break
            ok = g.js("(to) => { const b = G.$(`#stage [data-play='${to}']`) || G.$('#stage [data-play]'); return G.click(b); }", pos + 1); j = g.info()
            if j["phase"] != "season": break
            if j["pos"] == pos:
                f = g.js("() => { G.click(G.$('#newsok')); return G.fix(); }"); print("   had to fix:", pos, f, flush=True); g.play()
        g.playoffs("round"); g.summer(bids=1, picks=1); print("season", y + 1, n, flush=True)
shutil.rmtree(d, ignore_errors=True); print(f"{team}: {len(bad)} problems", n)
