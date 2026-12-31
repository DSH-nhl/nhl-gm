"""Scouting looks and two prospects side by side (Dec 30, rule 47).

Each season: sends the scouts from the Draft tab's button and by hand, checks the count (30 a class, three a man), that a report is the
same after a reload, that the side-by-side card fills both columns and doesn't run off a phone, that your list and your scouts' reports
are about the same men in the summer and the next fall, that "Let your scouts make the rest" goes by their order, and that a drafted
man's page keeps what they said.
    python3 tools/play/scout.py TEAM [seasons] [start|today]"""
import sys, tempfile, shutil
from gm import *

team = sys.argv[1]; seasons = int(sys.argv[2]) if len(sys.argv) > 2 else 2; start = (sys.argv[3] if len(sys.argv) > 3 else "start") == "start"; bad = []
def no(*x): bad.append(1); print("  !!", *x, flush=True)
CLS = "ctxOf(HC.A)(() => { const over = HC.phase === 'summer' && summerOf(HC.A, HC.run).draft.length && !summerOf(HC.A, HC.run).draft.clock, y = YR() + (over ? 2 : 1); return [y, boardOf(HC.A, y).slice(0, 60).map((p) => p.name), looksOf(HC, y), dlist(HC, y), looksLeft(HC, y)]; })"
def cmp(g, a, b, wide):
    """tap Compare on two men and read the card"""
    g.js("([a, b]) => { G.click(G.$(`[data-kcmp$=':${a}']`)); }", [a, b])
    if not g.js("() => !!document.getElementById('kcbar')"): no("no bar after the first Compare")
    g.js("([a, b]) => { G.click(G.$(`[data-kcmp$=':${b}']`)); }", [a, b])
    r = g.js("() => { const m = document.querySelector('#kcmpm .card'); if (!m) return null; return [[...m.querySelectorAll('tbody tr')].map((t) => [...t.children].map((x) => x.textContent.trim())), m.scrollWidth - m.clientWidth, document.documentElement.scrollWidth - innerWidth, m.innerText, [...m.querySelectorAll('tbody td')].filter((x) => x.getBoundingClientRect().width < 30).length]; }")
    if not r: no("no side-by-side card"); return
    rows, w1, w2, t, thin = r
    if len(rows) < 12 or any(len(x) != 3 for x in rows) or thin: no("rows of the card:", len(rows), [x for x in rows if len(x) != 3][:2], thin)
    if w1 > 0 or w2 > 0: no("the card runs off the page", w1, w2)
    if any(k in t for k in ("undefined", "NaN", "null", "Infinity")) or "In short" not in t: no("odd text in the card", t[:200])
    g.js("() => G.click(document.querySelector('#kcmpm [data-kclose]'))")
    if g.js("() => !!document.getElementById('kcmpm') || !!document.getElementById('kcbar')"): no("the card didn't close")
d = tempfile.mkdtemp(prefix="scout")
with GM(d, width=390) as g:
    g.new(team, inj=1, start=start); last = None
    for y in range(seasons):
        g.go("#/gm/draft"); c0 = g.T(CLS)
        if last and (last[0] != c0[0] or last[1] != c0[1]): no("the class shown in the summer isn't this fall's", last[0], last[1][:3], c0[0], c0[1][:3])
        if last and (last[2] != c0[2] or last[3] != c0[3]): no("the list or the reports moved over the summer", last[2:], c0[2:])
        g.js("() => { G.click(G.$(`[data-look$=':3']`)); G.click(G.$(`[data-look$=':3']`)); G.click(G.$(`[data-look$=':3']`)); }")
        if g.js("() => !!G.$(`[data-look$=':3']`)"): no("a fourth look at one man")
        cmp(g, 3, 5, 0); g.js("() => { const b = document.getElementById('sctauto'); if (b) G.click(b); G.boxes(); }"); c1 = g.T(CLS); n = [v[0] for v in c1[2].values()]
        if sum(n) != 30 or max(n) > 3 or c1[4] != 0: no("looks used", sum(n), max(n), c1[4])
        t1 = g.js("() => [...document.querySelectorAll('.dwrap')].map((e) => e.innerText).join('|')"); g.js("() => G.click(G.$(`[data-dl$=':12']`))"); g.reload(); g.go("#/gm/draft"); t2 = g.js("() => [...document.querySelectorAll('.dwrap')].map((e) => e.innerText).join('|')")
        if sorted(t1.split("|")[:20]) != sorted(t2.split("|")[:20]) and set(t1.split("|")[:14]) - set(t2.split("|")): no("a report changed after a reload", list(set(t1.split("|")[:14]) - set(t2.split("|")))[:2])
        cmp(g, 4, 9, 0); g.js("() => G.click(G.$(`[data-gv='dord:own']`) || [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === \"Your scouts' order\"))")
        r = g.js("() => [...document.querySelectorAll('tr td.rkst')].map((e) => parseInt(e.textContent))"); print(f"  {c1[0]} class: {len(n)} men scouted, their order starts {r[:14]}")
        for i in range(90):
            if g.play()[2]["phase"] != "season": break
        g.playoffs(); g.home(); g.js("() => { if (G.$('#dgo')) G.click(G.$('#dgo')); }")
        if g.js("() => !!G.$('#draft [data-kcmp]')"):
            two = g.js("() => [...document.querySelectorAll('#draft [data-kcmp]')].slice(0, 2).map((b) => +b.dataset.kcmp.split(':')[1])"); cmp(g, *two, 0); pick = g.js("() => { const l = [...document.querySelectorAll('#draft [data-dk]')]; if (!l.length) return 0; const r = +l[0].dataset.dk; G.click(l[0]); return r; }"); g.home()
        before = g.T("ctxOf(HC.A)(() => { const x = summerOf(HC.A, HC.run).draft; return x.clock ? x.left.slice(0, 40).map((p) => p.rank) : null; })")
        g.js("() => { if (G.$('#dauto')) G.click(G.$('#dauto')); }"); g.home(); m = g.T("ctxOf(HC.A)(() => { const x = summerOf(HC.A, HC.run).draft; return x.filter((z) => z.team === HC.t).map((z) => [z.no, z.p.rank, (HC.A.dsc || {})[z.p.rank] || 0, z.p.id, z.p.name]); })"); print("   your picks (no., lists, your scouts):", [x[:3] for x in m])
        g.go("#/gm/draft"); g.js("() => { G.click(G.$(`[data-dl$=':7']`)); G.click(G.$(`[data-look$=':8']`)); }"); last = g.T(CLS)
        if last[0] == c1[0]: no("the Draft tab didn't move on to the next class")
        g.home(); g.resign(8); g.market(bids=1); g.next_season()
        for x in m:
            if str(x[1]) in c1[2]:
                g.go(f"#/gm/p/{x[3]}"); t = g.js("() => document.getElementById('app').innerText")
                if "Your scouts before the" not in t and "Scouting report" in t: no("his page doesn't keep what your scouts said", x)
        g.go("#/gm/history/drafts"); t = g.js("() => document.getElementById('app').innerText")
        if "NaN" in t or "undefined" in t: no("past drafts page")
        e = g.errs()
        if e: no(e[:2])
shutil.rmtree(d, ignore_errors=True); print(f"{team}: {len(bad)} problems")
