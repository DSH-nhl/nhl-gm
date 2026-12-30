"""Do other teams call you with a pick or prospect to take a contract (Dec 30), and does saying yes work?

Plays seasons and summers; at each stop it lists the calls to take a contract (cc 1: they pay you; 2: a man for less than usual,
from a team short of cap room), checks what's in them (you get the man, futures only, he fits, he isn't hurt, the other side would
still say yes in the trade builder), accepts one in three, asks for more on one in three, and checks who holds what afterwards.
    python3 tools/play/calls.py TEAM [seasons] [start|today]"""
import sys, tempfile, shutil
from gm import *

team = sys.argv[1]; seasons = int(sys.argv[2]) if len(sys.argv) > 2 else 2; start = (sys.argv[3] if len(sys.argv) > 3 else "start") == "start"
LIST = r"""(() => { const c = HC; return ctxOf(c.A)(() => { const sum = c.phase === 'summer', box = sum ? summerCalls(c.A, summerOf(c.A, c.run)) : (c.A.off || {})[c.pos]; if (!box) return { l: [] };
  return inTrade(c, () => ({ y: YR(), st: sum ? box.st : c.pos, room: teamCap(c.t).space, n: box.list.length, l: box.list.filter((o) => o.cc && o.st === 'open').map((o) => { const p = PBY[o.main], k = dealCheck(c, o.from, o.get, o.give); return { id: o.id, from: o.from, cc: o.cc, w: o.w, n: p.name, aav: p.aav, exp: p.exp, v: +assetVal('p' + p.id).bal.toFixed(1), hurt: !!p.hurt, team: p.team, get: o.get.map((x) => codeText(x, o.from).replace(/<[^>]+>/g, '')), give: o.give.map((x) => codeText(x, c.t).replace(/<[^>]+>/g, '')), add: +packageValue(o.get.concat(o.give).filter((x) => x !== 'p' + p.id).map((x) => assetVal(x).bal)).toFixed(1), r: o.r.map((x) => +x.toFixed(2)), no: k.no, after: k.room, alt: !!o.alt, codes: [o.get, o.give] }; }) })); }); })()"""
bad = []; seen = {1: [], 2: []}; got = 0; stops = 0
def note(*x): bad.append(" ".join(map(str, x))); print("  !!", *x, flush=True)
def at_stop(g, i, page):
    global got, stops
    stops += 1; q = g.T(LIST)
    for k, o in enumerate(q["l"]):
        w = f"{q['y']} {q['st']}: {o['from']} {o['n']} ({o['aav']} through {o['exp']}, value {o['v']})"
        seen[o["cc"]].append(o); print(f"  {w} {'+ ' + ' and '.join(o['get'][1:]) if o['cc'] == 1 else 'for ' + ' and '.join(o['give'])} ({o['add']}) grades {o['r']}{' alt' if o['alt'] else ''} | {o['w']}", flush=True)
        if o["hurt"]: note(w, "he's hurt")
        if o["team"] != o["from"]: note(w, "he plays for", o["team"])
        if o["no"]: note(w, "the trade builder says", o["no"])
        if o["after"] < -1e-6: note(w, "doesn't fit your cap", o["after"])
        if o["r"][0] < -0.05: note(w, "bad for you", o["r"])
        act = ["yes", "more", "no"][len(seen[1] + seen[2]) % 3]
        g.go(page); g.js("([i, a]) => { const e = G.$(`[data-offer='${i}'][data-act='${a}']`); if (!e) window.__err.push('no button ' + i); else { G.click(e); const f = G.$(`[data-offer='${i}'][data-act='${a}']`); if (f && a === 'yes' && /again/.test(f.textContent)) G.click(f); } }", [o["id"], act]); b = g.js("() => G.boxes()")
        if act == "yes":
            r = g.T("((get, give) => ctxOf(HC.A)(() => { const c = HC; return inTrade(c, () => [get.map((x) => x[0] === 'p' ? PBY[+x.slice(1)].team === c.t : c.phase === 'summer' ? true : holds(c.W, c.t, x)), give.map((x) => c.phase === 'summer' || !holds(c.W, c.t, x))]); }))(" + json.dumps(o["codes"][0]) + "," + json.dumps(o["codes"][1]) + ")"); got += 1
            if not all(r[0] + r[1]): note(w, "accepted, but who holds what is", r, b)
    e = g.errs()
    if e: note(q["st"] if "st" in q else "", e[:2])
d = tempfile.mkdtemp(prefix="calls")
with GM(d) as g:
    g.new(team, inj=1, start=start)
    for y in range(seasons):
        for i in range(90):
            g.home(); g.js("() => G.fix()"); at_stop(g, i, "#/gm/trades")
            if g.play()[2]["phase"] != "season": break
        g.playoffs("round"); g.go("#/gm"); n0 = stops
        g.draft(2); at_stop(g, 0, "#/gm/trades"); g.resign(4); g.home()
        for k in range(12):
            r = g.js("() => { const b = G.$('#mktgo') || G.$('[data-mkt]'); return b ? b.outerHTML.slice(0, 200) : ''; }")
            g.market(days=1, bids=1); at_stop(g, k, "#/gm/trades")
            if g.T("ctxOf(HC.A)(() => !!(HC.A.mkt && HC.A.mkt.done))"): break
        g.next_season(); print("season", y + 1, {k: len(v) for k, v in seen.items()}, "stops", stops, "accepted", got, flush=True)
shutil.rmtree(d, ignore_errors=True); print(f"{team}: {len(bad)} problems; {len(seen[1])} calls to take a contract, {len(seen[2])} for a man they can't fit, {got} accepted")
