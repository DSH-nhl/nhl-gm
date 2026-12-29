"""Does your team stay yours, and does every page agree on where a man plays?  (David, Dec 29: men sent down by themselves; a
rookie in the lineup with a growing WHL line; a man with an AHL line who "plays in the NCAA" when called up)

Plays seasons keeping prospects on the team from opening day, calling men up and signing prospects, and at every stop checks every
man in your organization: nobody leaves the NHL team unless you sent him, traded him, lost him on waivers or let his contract go;
a man on the NHL team gains no games anywhere else; his line, the prospects table, Search and the call-up list name one league.
    python3 tools/play/stays.py TEAM [seasons] [inj 0/1] [start|today] [app.js that makes the first season and summer]"""
import sys, tempfile, shutil
from gm import *

team = sys.argv[1]; seasons = int(sys.argv[2]) if len(sys.argv) > 2 else 3; inj = int(sys.argv[3]) if len(sys.argv) > 3 else 1; start = (sys.argv[4] if len(sys.argv) > 4 else "start") == "start"; maker = sys.argv[5] if len(sys.argv) > 5 and sys.argv[5] != "-" else None
MEN = r"""(() => { const c = HC; return ctxOf(c.A)(() => { const W = c.W, K = c.phase === 'season' ? kidsOf(c) : [], by = Object.fromEntries(K.map((x) => [x.p.id, x])), out = {};
  PL.players.filter((p) => (W.teamOf[p.id] || p.team) === c.t && p.status !== 'fa').forEach((p) => { const up = onTeam(W, p) && !isFarm(W, p), k = by[p.id], aw = typeof awayNow === 'function' && c.phase === 'season' ? awayNow(c, p).map((x) => [x.lg, x.t, x.gp]) : [];
    out[p.id] = { n: p.name, age: Math.floor(p.age), st: p.status, up, exp: p.exp || 0, aav: p.aav, sgd: p.sgd || 0, aw, no: k ? k.no || '' : null, hurt: k ? !!k.hurt : false, nhl: c.z && c.z.S && c.z.S[p.id] ? c.z.S[p.id].gp : 0 }; });
  return { y: YR(), pos: c.pos, phase: c.phase, men: out, down: c.A.moves.filter((m) => m.type === 'down').map((m) => m.p) }; }); })()"""
LG = {"NCAA": "NCAA", "junior": "CHL", "CHL": "CHL", "USHL": "USHL", "Russia": "EUR", "Europe": "EUR"}
bad = []; said = []
def note(*x): bad.append(" ".join(map(str, x))); print("  !!", *x, flush=True)

def check(a, b, cuts):
    for i, p in b["men"].items():
        o = a and a["men"].get(i)
        if o and o["up"] and not p["up"] and int(i) not in b["down"] and p["n"] not in cuts: note(f"{b['y']} stop {b['pos']}: {p['n']} ({p['age']}, {o['st']}) was on the team and is down, not by you")
        if b["phase"] != "season": continue
        if p["up"] and o and o["up"] and a["y"] == b["y"]:
            for x, y in zip(o["aw"], p["aw"]):
                if y[2] > x[2]: note(f"{b['y']} stop {b['pos']}: {p['n']} is on your team ({p['nhl']} NHL GP) and his {y[1]} line grew {x[2]} to {y[2]}")
        if not p["up"] and p["no"] is not None and p["aw"]:
            lg = p["aw"][-1][0]
            if lg == "AHL" and p["no"] and not p["hurt"]: note(f"{b['y']} stop {b['pos']}: {p['n']} ({p['age']}) has an AHL line, but: {p['no'][:90]}")
            for w, l in LG.items():
                if f"in the {w}" in p["no"] and l in ("NCAA", "CHL", "USHL") and lg != l and not p["hurt"]: note(f"{b['y']} stop {b['pos']}: {p['n']} line {p['aw'][-1]}, but: {p['no'][:90]}"); break

def pages(g, m):
    """the prospects table and Search against the line itself"""
    g.go("#/gm/team/future"); g.page.wait_for_timeout(40)
    rows = g.js("() => Object.fromEntries([...document.querySelectorAll('#app .stats tr.click[data-gp]')].map((r) => [r.dataset.gp, r.innerText.replace(/\\s+/g, ' ')]))")
    for i, p in m["men"].items():
        t = rows.get(i)
        if not t: continue
        if p["up"] and "with your NHL team" not in t: note(f"{m['y']} stop {m['pos']}: prospects table has {p['n']} elsewhere: {t[:110]}")
        if not p["up"] and "with your NHL team" in t: note(f"{m['y']} stop {m['pos']}: prospects table has {p['n']} in the NHL: {t[:110]}")
    e = g.errs()
    if e: note("page error", e[0][:300])

def keep(g, n):
    """opening day: keep up to n prospects from the camp card, else call them up from the roster page"""
    got = []; g.home()
    for _ in range(n):
        r = g.js("() => { const b = G.$('#camp [data-up]'); if (!b) return ''; const t = b.closest('.fa').innerText.split('\\n')[0]; G.click(b); return t + ' | ' + G.boxes().join(' ').slice(0, 80); }")
        if not r: break
        got.append(r); g.home()
    while len(got) < n:
        r = g.callup(len(got))
        if not r: break
        got.append(r)
    return got

d = tempfile.mkdtemp(prefix="stay"); prev = None; cuts = set()
def season(g, last):
    global prev
    print(g.info()["y"], "kept:", keep(g, 3), flush=True); m = g.T(MEN); check(prev, m, cuts); prev = m
    for i in range(70):
        g.home(); b4 = len(g.T("HC.A.moves").copy()); did = g.js("() => G.fix()"); mv = g.T("HC.A.moves.slice(%d)" % b4)
        if mv: cuts.update(x["n"] for k, x in (prev["men"].items()) if any(z.get("p") == int(k) or ("p" + k) in (z.get("ga") or []) for z in mv))
        dt, did, j = g.play()
        if any("STUCK" in x for x in did):
            if not g.unstick([x for x in did if "STUCK" in x][0]): print("stuck", did); return
        if i % 5 == 3: g.callup(i)
        m = g.T(MEN); check(prev, m, cuts); prev = m
        if i % 3 == 1: pages(g, m)
        if j["phase"] != "season": break
def summer(g):
    global prev
    g.playoffs(); g.draft(1)
    # sign a few prospects without putting them on the team, as a GM filling his AHL team does
    g.home(); n = g.js("() => { let n = 0; for (let k = 0; k < 6; k++) { const l = G.$$('#elc [data-sgn], #due [data-sgn]').filter((b) => /Sign/.test(b.textContent)); if (!l[k]) break; G.click(l[k]); G.boxes(); n++; } return n; }"); g.resign(12); g.market(bids=1); r = g.next_season(); print("  summer: signed", n, "prospects;", r, flush=True)
    gone = {x["n"] for x in prev["men"].values()} if any("STUCK" in x for x in r) else set(); prev = {**prev, "men": {k: x for k, x in prev["men"].items()}}
    cuts.clear(); m = g.T(MEN)
    lost = [f"{p['n']} ({p['age']}, {prev['men'][i]['st']})" for i, p in m["men"].items() if i in prev["men"] and prev["men"][i]["up"] and not p["up"]]
    ups = sum(p["up"] for p in m["men"].values()); print(f"  opening day {m['y']}: {ups} on the team; down from last season's team: {lost}")
    if lost: note(f"{m['y']} opening day: down without you: {lost}")
    prev = m

if maker:
    with GM(d, app=maker) as g:
        g.new(team, inj=inj, start=start)
        for i in range(70):
            dt, did, j = g.play()
            if j["phase"] != "season": break
        g.playoffs(); g.draft(1); g.home(); n = g.js("() => { let n = 0; for (let k = 0; k < 8; k++) { const l = G.$$('#elc [data-sgn], #due [data-sgn]').filter((b) => /Sign/.test(b.textContent)); if (!l[k]) break; G.click(l[k]); G.boxes(); n++; } return n; }"); g.resign(12); g.market(bids=1); print("made with", maker.split("/")[-1], "signed", n, g.next_season())
with GM(d) as g:
    if maker: g.reload()
    else: g.new(team, inj=inj, start=start)
    for y in range(seasons):
        season(g, y == seasons - 1)
        if y < seasons - 1: summer(g)
print(f"{team}: {len(bad)} problems"); shutil.rmtree(d, ignore_errors=True)
