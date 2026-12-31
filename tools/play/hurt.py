"""Is a man hurt on every page, or on none?  (David, Dec 30: a defenceman he was told is hurt, "perfectly fine in my lineup", with 39
of 57 games played.)

Plays seasons keeping prospects on the team, calling men up, trading and changing lines, and at every stop checks each man on your NHL team:
if he's hurt today he's in no line, pair, unit or net, the Injuries card and his page say so, and My team doesn't list him as healthy;
if he isn't, no page says he is. From one stop to the next a healthy man in the lineup plays, and a hurt man doesn't.
Since rule 48 nobody waits in a group the coach or "best" sets, and nobody from the minors is in your lines without a call-up.
"auto" at the end turns on "Put them back in for me": then nobody but a player coming off long-term injured reserve waits.
    python3 tools/play/hurt.py TEAM [seasons] [start|today] [app.js|-] [auto]"""
import sys, tempfile, shutil, re
from gm import *

team = sys.argv[1]; seasons = int(sys.argv[2]) if len(sys.argv) > 2 else 2; start = (sys.argv[3] if len(sys.argv) > 3 else "start") == "start"; app = sys.argv[4] if len(sys.argv) > 4 and sys.argv[4] not in ("-", "auto") else None; auto = "auto" in sys.argv
MEN = r"""(() => { const c = HC; return ctxOf(c.A)(() => { const po = c.phase === 'playoffs' && poEdit(c) ? poPos(c) : c.pos, N = linesNow(c.A, c.W, po), L = N.L, on = {}, put = (k, ids) => ids.forEach((id) => { if (id) (on[id] = on[id] || []).push(k); });
  put('lines', L.F.flat()); put('pairs', L.D.flat()); put('net', L.G); put('PP', (L.PP || []).flat()); put('PK', (L.PK || []).flat()); const card = new Set(hurtOn(c, c.t).map(idOf)), d = segDay(po), inj = injOn(c.A), out = {};
  rosterIn(c.W, c.t).filter((p) => !isFarm(c.W, p)).forEach((p) => { const h = hurtNow(c, p); out[p.id] = { n: p.name, st: p.status, up: !!(c.W.up && c.W.up[p.id]), sg: !!c.W.signed[p.id], g: p.grp, hurt: h ? injName(c.A, p, h) + ' ' + backText(h) : '', on: on[p.id] || [], card: card.has(p.id), bench: (N.bench || []).includes(p.id), gp: c.z && c.z.S[p.id] ? c.z.S[p.id].gp : 0, spells: inj ? hurtOf(c.A, p).map((x) => [x[0], x[1]]) : [] }; });
  const T = c.z && c.z.T[c.t]; return { y: YR(), pos: c.pos, phase: c.phase, d, day: stopDay(c.pos), men: out, res: T ? T.res.map((r) => r.d) : [], gp: T ? T.gp : 0, edit: poEdit(c), free: c.phase === 'season' && new48(c.A, c.pos) ? ['F', 'D', 'G'].filter((k) => !byHand(c.A, c.pos, k)) : [], ir: irNow(c).map((p) => String(p.id)) }; }); })()"""
bad = []; n = {"stops": 0, "hurt": 0, "pages": 0, "kinds": {}}
def note(*x):
    bad.append(" ".join(map(str, x))); print("  !!", *x, flush=True)
def look(g, a):
    b = g.T(MEN); n["stops"] += 1; w = f"{b['y']} {b['phase']} stop {b['pos']}:"
    for i, p in b["men"].items():
        k = p["st"] + ("+up" if p["up"] else "") + ("+signed" if p["sg"] else "")
        if p["hurt"]:
            n["hurt"] += 1; n["kinds"][k] = n["kinds"].get(k, 0) + 1
            if p["on"] and not (b["phase"] == "playoffs" and not b["edit"]): note(w, f"{p['n']} ({k}) is hurt ({p['hurt']}) and in your {', '.join(p['on'])}")
            if not p["card"]: note(w, f"{p['n']} ({k}) is hurt ({p['hurt']}) and not on the Injuries card")
        elif auto and p["bench"] and p["spells"] and max((x[1] - x[0], x) for x in p["spells"] if x[1] <= b["day"])[1][1] - max((x[1] - x[0], x) for x in p["spells"] if x[1] <= b["day"])[1][0] < 24: note(w, f"{p['n']} ({k}) is healthy and waits, though you said to put men back in: {p['spells']}")
        elif p["bench"] and p["g"] in b["free"] and i not in b["ir"]: note(w, f"{p['n']} ({k}) is healthy and waits, though the coach or \"best\" sets his group")
        elif p["card"]: note(w, f"{p['n']} ({k}) is healthy and on the Injuries card")
        o = a and a["y"] == b["y"] and b["phase"] == "season" and a["men"].get(i)
        if o:      # the games between the two stops, and whether he was fit for them
            days = b["res"][len(a["res"]):]; fit = [d for d in days if not any(x[0] < d < x[1] for x in p["spells"])]; played = p["gp"] - o["gp"]
            if played > len(fit): note(w, f"{p['n']} ({k}) played {played} games since the last stop and was fit for {len(fit)} of {len(days)}")
            if o["on"] and set(o["on"]) & {"lines", "pairs"} and not o["hurt"] and played < len(fit) and (p["bench"] or (p["on"] and any(x[1] > a["day"] and x[0] < b["day"] for x in p["spells"]))): note(w, f"{p['n']} ({k}) was in your lineup and healthy for {len(fit)} of {len(days)} games, and played {played} (days {days}, his injuries {[x for x in p['spells'] if x[1] > a['day'] - 9 and x[0] <= b['day']]}, stops {a['day']} to {b['day']}, {o['on']} -> {p['on']}{', benched' if p['bench'] else ''})")
    if b["phase"] == "season" and n["stops"] % 3 == 0:      # what the pages say
        g.go("#/gm/team"); n["pages"] += 1; t = g.js("() => ({ dressed: [...document.querySelectorAll('.lcell b')].map((e) => e.textContent), nd: ([...document.querySelectorAll('.card.small')].find((e) => /^Not dressed/.test(e.textContent)) || {}).textContent || '', h: ([...document.querySelectorAll('.card.small')].find((e) => /^Hurt/.test(e.textContent)) || {}).textContent || '' })")
        for i, p in b["men"].items():
            if p["hurt"] and p["n"] not in t["h"]: note(w, f"My team's Hurt list leaves out {p['n']} ({p['hurt']})")
            if p["hurt"] and p["n"] in t["nd"] and sum(1 for x in b["men"].values() if x["n"] == p["n"]) < 2: note(w, f"My team says {p['n']} just isn't dressed; he's hurt ({p['hurt']})")
        g.go("#/gm/team/roster"); r = g.js("() => Object.fromEntries([...document.querySelectorAll('#app tr[data-gp]')].map((e) => [e.dataset.gp, e.innerText.replace(/\\s+/g, ' ')]))")
        for i, p in b["men"].items():
            if i in r and bool(p["hurt"]) != bool(re.search(r"\bhurt\b|out until|out for|out through", r[i], re.I)): note(w, f"Players: {p['n']} is {'hurt (' + p['hurt'] + ')' if p['hurt'] else 'healthy'}, his row: {r[i][:160]}")
        for i in [i for i, p in b["men"].items() if p["hurt"]][:3]:
            g.go("#/gm/p/" + i); s = g.js("() => document.getElementById('app').innerText")
            if "Hurt:" not in s and "long-term injured reserve" not in s: note(w, f"{b['men'][i]['n']}'s own page doesn't say he's hurt")
        g.home()
    e = g.errs()
    if e: note(w, e[:2])
    return b
d = tempfile.mkdtemp(prefix="hurt")
with GM(d, app=app) as g:
    g.new(team, inj=1, start=start); a = None
    if auto: g.lines(3); g.home(); print("auto:", g.js("() => { const b = document.querySelector('[data-ab]'); if (!b) return 'no switch'; b.click(); return document.querySelector('[data-ab]').textContent; }"))
    for y in range(seasons):
        g.js("() => 1")
        for i in range(90):
            if i % 4 == 1: g.callup(i); g.home()
            if i % 5 == 2: g.lines(i); g.home()
            if i % 6 == 3: g.take_offer(0); g.home()
            a = look(g, a if i else None); j = g.play()[2]
            if j["phase"] != "season": break
        a = look(g, a); g.playoffs("round"); r = g.summer(bids=1, picks=1); print("season", y + 1, n, flush=True); a = None
shutil.rmtree(d, ignore_errors=True); print(f"{team}: {len(bad)} problems", n)
