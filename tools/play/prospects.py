"""Prospects' projected types and sizes, and the pages that came with them (Dec 30, rule 46).

Each season: the draft board's types (none missing for a skater, a spread like the NHL's), then drafts and follows three men: the type,
height and weight he's shown with on the board are the ones he has after the draft, next season, and on his own page. Then the best one is
put on the team on opening day, and whenever he's hurt he has to be out of the lineup (David's defenceman). Also: every trade the other
teams made has a reason, the schedule has 84 games that add up to the record, and past drafts count no contracts.
    python3 tools/play/prospects.py TEAM [seasons]"""
import sys, tempfile, shutil; from collections import Counter
from gm import *

team = sys.argv[1]; seasons = int(sys.argv[2]) if len(sys.argv) > 2 else 2; bad = []
def no(*x): bad.append(1); print("  !!", *x, flush=True)
MAN = "((id) => { const c = HC; return ctxOf(c.A)(() => { let p = PBY[id]; if (!p && c.phase === 'summer') { const S = summerOf(c.A, c.run); p = (S.draft.find((x) => x.p.id === id) || {}).p; } if (!p) return null; const st = styleOf(p); return [p.name, st ? st.t : p.grp, bodyOf(p).slice(0, 2).join('/'), p.status]; }); })"
HURT = "((id) => { const c = HC; return ctxOf(c.A)(() => { const p = PBY[id]; if (!p || (c.W.teamOf[id] || p.team) !== c.t) return null; const N = linesNow(c.A, c.W, c.pos), h = hurtNow(c, p); return { hurt: !!h, on: N.L.D.flat().concat(N.L.F.flat(), N.L.G).includes(id), gp: c.z && c.z.S[id] ? c.z.S[id].gp : 0 }; }); })"
d = tempfile.mkdtemp(prefix="types"); kid = None
with GM(d) as g:
    g.new(team, inj=1, start=True)
    for y in range(seasons):
        b = g.T("ctxOf(HC.A)(() => boardOf(HC.A, YR() + 1).map((p) => [p.id, p.name, p.grp, (styleOf(p) || {}).t || '', bodyOf(p).slice(0, 2)]))"); sk = [x for x in b if x[2] != "G"]
        miss = [x[1] for x in b if (x[2] != "G" and not x[3]) or not x[4][0] or not 66 <= x[4][0] <= 81 or not 135 <= x[4][1] <= 265]
        if miss: no("no type or an odd size:", miss[:5])
        for G in "FD": c = Counter(x[3] for x in sk[:100] if x[2] == G); n = sum(c.values()); print(f"  board, first 100 skaters, {G}: " + ", ".join(f"{k} {100 * v / n:.0f}%" for k, v in c.most_common()))
        hurt = 0
        for i in range(90):
            if kid:
                h = g.T(HURT + f"({kid})")
                if h and h["hurt"]:
                    hurt += 1
                    if h["on"]: no("your first pick is hurt and in the lineup")
            if g.play()[2]["phase"] != "season": break
        r = g.T("ctxOf(HC.A)(() => { const all = HC.run.all.filter((m) => m.modes), z = HC.z.T[HC.t]; return [all.length, all.filter((m) => !tradeWhy(m)).map((m) => aiText(m).replace(/<[^>]+>/g, '')), z.res.length, z.w + z.l + z.otl]; })")
        if r[1]: no("no reason for", r[1][:3])
        g.go("#/gm/team/sched"); s = g.js("() => [document.querySelectorAll('tr[data-sg]').length, document.querySelector('.stats .v').textContent]"); n = sum(map(int, s[1].split("-")))
        if s[0] != r[2] or n != r[2]: no("the schedule has", s, "and the season", r[2])
        for k in ("0", str(max(0, s[0] - 1))): g.js("(k) => document.querySelector(`tr[data-sg='${k}']`).click()", k)
        t = g.js("() => [...document.querySelectorAll('tr.dxr')].map((x) => x.innerText)")
        if len(t) != 2 or any("In net" not in x for x in t): no("a game doesn't say who played:", t)
        g.playoffs(); g.home(); g.js("() => G.click(G.$('#dgo'))"); men = []
        for k in range(3):
            i = g.js("() => { const b = G.$('[data-dk]'); if (!b) return 0; const r = +b.dataset.dk; G.click(b); return r; }")
            if i: men.append(b[i - 1])
        g.js("() => G.click(G.$('#dauto'))"); g.home()
        for m in men:
            x = g.T(MAN + f"({m[0]})")
            if not x or x[0] != m[1] or x[1] != (m[3] or "G") or x[2] != "/".join(map(str, m[4])): no("after the draft", m, x)
        s = g.js("() => [...document.querySelectorAll('#aisum li')].map((e) => e.textContent)"); w = [x for x in s if "Why:" not in x]
        if w: no("a summer trade without a reason:", w[:2])
        g.resign(8); g.market(bids=1); g.next_season(); print(f"  season {y + 1}: {r[0]} trades with reasons, hurt at {hurt} stops; drafted", [(m[1], m[3]) for m in men], flush=True)
        for m in men:
            x = g.T(MAN + f"({m[0]})"); g.go(f"#/gm/p/{m[0]}"); t = g.js("() => document.getElementById('app').innerText")
            if not x or x[2] != "/".join(map(str, m[4])): no("next season", m, x)
            if m[3] and x and x[1].lower() not in t.lower(): no("his page doesn't name his type", x)
        if men: kid = men[0][0]; g.go(f"#/gm/p/{kid}"); print("  opening day:", g.js("(id) => { const b = G.$(`[data-up='${id}']`); if (!b) return 'stays where he is'; G.click(b); return G.boxes().join(' '); }", kid)[:90])
        g.go("#/gm/history/drafts"); t = g.js("() => document.getElementById('app').innerText")
        if "Contracts don't count" not in t or "NaN" in t or "undefined" in t: no("past drafts:", t[:200])
        e = g.errs()
        if e: no(e[:2])
shutil.rmtree(d, ignore_errors=True); print(f"{team}: {len(bad)} problems")
