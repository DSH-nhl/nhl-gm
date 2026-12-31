"""Picks on your block, picks you ask for, looks at other teams' prospects and the scouts' June letter, through whole seasons.

At every stop where trading is open: one of your picks on the block, a 1st, 2nd or 3rd asked for, what you want back or pay with
changed now and then. Every offer has to be one both teams could make (dealCheck), at 65% or more of a first's or second's value, and
the block page has to say what happened when nobody calls. Some are accepted.
    python3 tools/play/picks.py TEAM [seasons] [start|today] [win|bal|reb] [seed]"""
import sys, tempfile, random, collections
from gm import *
team = sys.argv[1]; seasons = int(sys.argv[2]) if len(sys.argv) > 2 else 1; start = (sys.argv[3] if len(sys.argv) > 3 else "start") == "start"
mode = sys.argv[4] if len(sys.argv) > 4 else "reb"; rnd = random.Random(int(sys.argv[5]) if len(sys.argv) > 5 else 1)
bad, n = [], collections.Counter()
JUDGE = """(() => { const c = HC, box = pkBox(c); if (!box) return []; return ctxOf(c.A)(() => inTrade(c, () => { MYDIR = [c.t, c.mode]; try { return box.list.filter((o) => o.pk && o.st === 'open').map((o) => { const v = (l) => packageValue(l.map((x) => assetVal(x).bal)), k = dealCheck(c, o.from, o.get, o.give, o.ret), early = o.get.some((x) => x[0] === 'k' && +x.split('-')[1] <= 2);
  return { pk: o.pk, id: o.id, no: k.no, room: k.room, was: k.was, ratio: early ? v(o.give) / v(o.get) : null, opt: pkOpt(c, o.pk), give: o.give.map(codeName), get: o.get.map(codeName) }; }); } finally { MYDIR = null; } })); })()"""
def boxes(g): return " ".join(g.js("() => G.boxes()"))
def visit(g, where):
    g.go("#/gm/trades/block")
    if not g.js("() => !!document.getElementById('blksel')"): return
    n["visits"] += 1; ks = g.js("() => [...document.querySelectorAll('#blksel optgroup[label=\"Draft picks\"] option')].map((o) => o.value)"); on = g.js("() => [...document.querySelectorAll('[data-unpk]')].map((b) => b.dataset.unpk)")
    if ks and sum(k[0] == "k" for k in on) < 2:
        k = rnd.choice(ks[:6]); g.js("(k) => { const s = document.getElementById('blksel'); s.value = k; s.onchange(); }", k); t = boxes(g); n["on the block"] += 1
        if "is on the block" not in t: bad.append([where, "block", k, t])
    r = str(rnd.choice([1, 1, 2, 3]))
    if "w" + r not in on:
        g.js("(r) => G.click(G.$(`[data-wpk='${r}']`))", r); t = boxes(g); n["asked for"] += 1
        if "The league knows" not in t: bad.append([where, "want", r, t])
    if rnd.random() < 0.4:
        t = g.js("(z) => { const l = G.$$('[data-pko]'); if (!l.length) return ''; const e = l[Math.floor(z * l.length)], o = [...e.options]; e.value = o[Math.floor(z * 97) % o.length].value; e.onchange(); return e.value; }", rnd.random()); boxes(g); n["changed"] += 1
    for k in g.js("() => G.$$('[data-pkask]').map((b) => b.dataset.pkask)")[:1]:
        g.js("(k) => G.click(G.$(`[data-pkask='${k}']`))", k); g.page.wait_for_function("![...document.querySelectorAll('.askbox')].some((x) => x.innerText.includes('Calling'))"); n["who'd give one"] += 1
    for x in g.js("() => G.$$('[data-unpk]').map((b) => b.closest('.fa').querySelector('.small:not(.muted)').innerText.trim())"):
        if not x: bad.append([where, "nothing said"])
        n["nobody" if x.startswith("Nobody") else "over the cap" if "over the cap" in x else "offers"] += 1
    for o in g.T(JUDGE):
        n["give" if o["pk"][0] == "k" else "want"] += 1
        no = [x for x in o["no"] if "short of" not in x]
        if no or o["room"] < min(0, o["was"]) - 1e-3 or (o["ratio"] is not None and o["ratio"] < 0.63): bad.append([where, o])
    if rnd.random() < 0.35:
        g.go("#/gm/trades"); i = g.js("() => { const l = G.$$('.offer').filter((x) => /You asked for|which is on your block/.test(x.innerText)); if (!l.length) return ''; const b = l[0].querySelector('[data-act=yes]'), id = b.dataset.offer; G.click(b); return id; }"); t = boxes(g)
        if i: n["accepted" if "over the cap" not in t and "over" not in t[:60] else "too dear"] += 1
with GM(tempfile.mkdtemp(prefix="pk"), width=390) as g:
    g.new(team, inj=1, start=start); g.go("#/gm/needs"); g.js("(m) => G.click(G.$(`[data-dir='${m}']`))", mode)
    for y in range(seasons):
        while True:
            visit(g, f"season {y + 1} stop {g.info()['pos']}")
            if g.T("ctxOf(HC.A)(() => msrOn(HC))"):
                g.go("#/gm/league/ahl"); g.js("() => { const b = [...document.querySelectorAll('.seg button')].find((x) => x.innerText.trim() === 'Rising'); if (b) b.click(); }")
                for i in range(2):
                    if g.js("() => G.click(G.$('[data-plook]'))"): n["looks"] += 1; g.page.wait_for_timeout(70)
                g.go("#/gm/team/future"); t = g.js("() => document.querySelector('#app').innerText")
                if "Other teams' prospects" not in t: bad.append(["no list of looks"])
            e = g.errs(); bad += [[y + 1, "error", x] for x in e]
            dt, did, j = g.play()
            if any("STUCK" in x for x in did): bad.append([did]); break
            if j["phase"] != "season": break
        g.playoffs(); g.home(); t = g.js("() => { const l = document.getElementById('letter'); return l ? l.innerText : ''; }"); n["letter"] += len(t) > 300
        if len(t) < 300 or "undefined" in t or "NaN" in t: bad.append([y + 1, "letter", t[:400]])
        visit(g, f"summer {y + 1} before the draft"); g.go("#/gmtrade"); bad += [[y + 1, "error", x] for x in g.errs()]
        if y + 1 < seasons: g.home(); g.summer()
    print({"mro": g.T("Object.fromEntries(Object.entries(HC.g.mro || {}).map(([y, l]) => [y, l.length]))")})
print(f"{team}: {len(bad)} problems", dict(n)); [print("  ", x) for x in bad[:20]]
