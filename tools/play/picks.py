"""Picks on your block, picks and positions you ask for, untouchables, looks at other teams' prospects and the scouts' June letter, through whole seasons.

At every stop where trading is open: one of your picks on the block, a 1st, 2nd or 3rd asked for, what you want back or pay with
changed now and then. Every offer has to be one both teams could make (dealCheck), at 65% or more of a first's or second's value, and
the block page has to say what happened when nobody calls. Some are accepted.
A man you ask for by position or type (a penalty killer, a sniper) has to be that and fit the kind asked for; on Find a player the
strength filter shows only such men, and what "What would it cost?" says fits under your cap does; nobody may ask for an untouchable, in any offer or any deal the
pages suggest.
    python3 tools/play/picks.py TEAM [seasons] [start|today] [win|bal|reb] [seed]"""
import sys, tempfile, random, collections
from gm import *
team = sys.argv[1]; seasons = int(sys.argv[2]) if len(sys.argv) > 2 else 1; start = (sys.argv[3] if len(sys.argv) > 3 else "start") == "start"
mode = sys.argv[4] if len(sys.argv) > 4 else "reb"; rnd = random.Random(int(sys.argv[5]) if len(sys.argv) > 5 else 1)
bad, n = [], collections.Counter()
JUDGE = """(() => { const c = HC, box = pkBox(c); if (!box) return []; return ctxOf(c.A)(() => inTrade(c, () => { MYDIR = [c.t, c.mode]; try { return box.list.filter((o) => o.pk && o.st === 'open').map((o) => { const v = (l) => packageValue(l.map((x) => assetVal(x).bal)), k = dealCheck(c, o.from, o.get, o.give, o.ret), early = o.get.some((x) => x[0] === 'k' && +x.split('-')[1] <= 2);
  return { pk: o.pk, id: o.id, no: k.no, room: k.room, was: k.was, ratio: early ? v(o.give) / v(o.get) : null, opt: pkOpt(c, o.pk), fit: !isMan(o.pk.slice(1)) || o.pk[0] !== 'w' || ((p, kd) => !!p && (o.pk[1] === 't' ? !!typeOf(p, o.pk.slice(2)) : plays(p, o.pk.slice(2))) && (kd !== 'kid' || p.age < 25) && (kd !== 'now' || p.status === 'roster'))(PBY[+o.get[0].slice(1)], wKind(c, o.pk.slice(1))), give: o.give.map(codeName), get: o.get.map(codeName) }; }); } finally { MYDIR = null; } })); })()"""
ASKS = """(() => { const c = HC, box = pkBox(c), u = new Set(c.g.unt || []); if (!box || !u.size) return []; return box.list.filter((o) => o.st === 'open' && (o.give.some((x) => u.has(x)) || (o.alt && o.alt.give.some((x) => u.has(x))))).map((o) => [o.id, o.give]); })()"""
def unt(g, where):
    """nobody asks for an untouchable, and no link to a suggested deal gives one up"""
    l = g.T(ASKS)
    if l: bad.append([where, "asked for an untouchable", l])
    l = g.js("() => { const u = (JSON.parse(localStorage.getItem('nhlgm-v1') || '{}').unt) || []; return [...document.querySelectorAll('a[href*=\"gmtrade?\"]')].map((a) => a.getAttribute('href')).filter((h) => { const m = h.match(/[?&]ga=([^&]*)/); return m && m[1].split('.').some((x) => u.includes(x)); }); }")
    if l: bad.append([where, "a suggested deal gives up an untouchable", l[:3]])
def boxes(g): return " ".join(g.js("() => G.boxes()"))
FITS = """(() => { const c = HC; return ctxOf(c.A)(() => inTrade(c, () => { MYDIR = [c.t, c.mode]; try { return [...document.querySelectorAll('.askbox li')].map((li) => { const m = new URLSearchParams(li.querySelector('a[href*="gmtrade?"]').getAttribute('href').split('?')[1]), k = dealCheck(c, m.get('b'), (m.get('gb') || '').split('.').filter(Boolean), (m.get('ga') || '').split('.').filter(Boolean)); return { no: k.no, room: k.room, was: k.was, fits: /fits your cap/.test(li.innerText), over: /over the cap/.test(li.innerText), txt: li.innerText }; }); } finally { MYDIR = null; } })); })()"""
def find(g, where):
    g.go("#/gm/trades/find"); k = g.js("(z) => { const s = G.$('[data-fs=kn]'); if (!s) return ''; const o = [...s.options]; s.value = o[Math.floor(z * o.length)].value; const v = s.value; s.onchange(); return v; }", rnd.random()); n["found"] += 1
    if k:
        l = g.T(f"ctxOf(HC.A)(() => inTrade(HC, () => [...document.querySelectorAll('[data-ask]')].map((b) => PBY[+b.dataset.ask.slice(1)]).filter((p) => !typeOf(p, '{k}')).map((p) => p.name)))")
        if l: bad.append([where, "not a", k, l[:3]])
    for i in range(3):
        g.js("(z) => { const l = G.$$('[data-ask]'); if (l.length) G.click(l[Math.floor(z * l.length)]); }", rnd.random()); g.page.wait_for_function("![...document.querySelectorAll('.askbox')].some((x) => x.innerText.includes('Calling'))")
    for x in g.T(FITS):
        n["costs"] += 1; n["fits"] += x["fits"]
        if x["no"] or (x["fits"] and x["room"] < min(0, x["was"]) - 1e-3) or (x["room"] < min(0, x["was"]) - 1e-3) != x["over"]: bad.append([where, "what it would cost", x])
def visit(g, where):
    g.go("#/gm/trades/block")
    if not g.js("() => !!document.getElementById('blksel')"): return
    n["visits"] += 1; ks = g.js("() => [...document.querySelectorAll('#blksel optgroup[label=\"Draft picks\"] option')].map((o) => o.value)"); on = g.js("() => [...document.querySelectorAll('[data-unpk]')].map((b) => b.dataset.unpk)")
    if ks and sum(k[0] == "k" for k in on) < 2:
        k = rnd.choice(ks[:6]); g.js("(k) => { const s = document.getElementById('blksel'); s.value = k; s.onchange(); }", k); t = boxes(g); n["on the block"] += 1
        if "is on the block" not in t: bad.append([where, "block", k, t])
    r = rnd.choice(["1", "1", "2", "3", "pC", "pL", "pR", "pD", "pRD", "pLD", "pG"])
    if rnd.random() < 0.35:      # a type of player, from the menu
        ty = g.js("(z) => { const s = G.$('#wtyp'); if (!s) return ''; const o = [...s.options].filter((x) => x.value); if (!o.length) return ''; s.value = o[Math.floor(z * o.length)].value; const v = s.value; s.onchange(); return v; }", rnd.random()); t = boxes(g)
        if ty: n["types"] += 1
        if ty and "The league knows" not in t: bad.append([where, "type", ty, t])
    if "w" + r not in on:
        g.js("(r) => G.click(G.$(`[data-wpk='${r}']`))", r); t = boxes(g); n["asked for"] += 1
        if "The league knows" not in t: bad.append([where, "want", r, t])
    if rnd.random() < 0.4:
        t = g.js("(z) => { const l = G.$$('[data-pko]'); if (!l.length) return ''; const e = l[Math.floor(z * l.length)], o = [...e.options]; e.value = o[Math.floor(z * 97) % o.length].value; e.onchange(); return e.value; }", rnd.random()); boxes(g); n["changed"] += 1
    if rnd.random() < 0.4:
        g.js("(z) => { const l = G.$$('[data-pkk]'); if (!l.length) return; const e = l[Math.floor(z * l.length)], o = [...e.options]; e.value = o[Math.floor(z * 97) % o.length].value; e.onchange(); }", rnd.random()); boxes(g)
    if rnd.random() < 0.5:
        k = g.js("(z) => { const l = G.$$('#untsel option').filter((o) => o.value).slice(0, 12); if (!l.length) return ''; const s = G.$('#untsel'), v = l[Math.floor(z * l.length)].value; s.value = v; s.onchange(); return v; }", rnd.random()); t = boxes(g); n["untouchable"] += 1
        if k and "is untouchable" not in t: bad.append([where, "untouchable", k, t])
    elif rnd.random() < 0.3 and g.js("() => G.$$('.chipbtn[data-unt]').length") > 3:
        g.js("() => G.click(G.$('.chipbtn[data-unt]'))"); t = boxes(g); n["off the list"] += 1
        if "off your untouchable list" not in t: bad.append([where, "off the list", t])
    for k in g.js("() => G.$$('[data-pkask]').map((b) => b.dataset.pkask)")[:1]:
        g.js("(k) => G.click(G.$(`[data-pkask='${k}']`))", k); g.page.wait_for_function("![...document.querySelectorAll('.askbox')].some((x) => x.innerText.includes('Calling'))"); n["who'd give one"] += 1
    for x in g.js("() => G.$$('[data-unpk]').map((b) => b.closest('.fa').querySelector('.small:not(.muted)').innerText.trim())"):
        if not x: bad.append([where, "nothing said"])
        n["nobody" if x.startswith("Nobody") else "over the cap" if "over the cap" in x else "offers"] += 1
    unt(g, where)
    if rnd.random() < 0.3: find(g, where); g.go("#/gm/trades/block")
    for o in g.T(JUDGE):
        if not o["fit"]: bad.append([where, "not what was asked for", o])
        n["give" if o["pk"][0] == "k" else "want"] += 1
        no = [x for x in o["no"] if "short of" not in x]
        if no or o["room"] < min(0, o["was"]) - 1e-3 or (o["ratio"] is not None and o["ratio"] < 0.63): bad.append([where, o])
    if rnd.random() < 0.35:
        g.go("#/gm/trades"); unt(g, where + " offers"); i = g.js("() => { const l = G.$$('.offer').filter((x) => /You asked for|which is on your block/.test(x.innerText)); if (!l.length) return ''; const b = l[0].querySelector('[data-act=yes]'), id = b.dataset.offer; G.click(b); return id; }"); t = boxes(g)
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
