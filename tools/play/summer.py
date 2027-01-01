"""Can you do in a summer everything a GM should be able to? (David, Dec 28: he couldn't sign the man he'd just drafted first
overall for next season's team, or extend players whose deals end next summer.) Plays TEAM to the draft and checks:
  - every man you drafted is on "Your prospects", and can be signed from there, from under your picks and from his own page;
  - he's on the team on opening night, on an entry-level deal;
  - June says when next summer's free agents can be extended; from July 1 each has talks on Home, the Cap page and his own page;
  - an extension signed there is on his contract next season;
  - men you trade for in June (another team's unsigned draftee, a restricted free agent, a man with one season left) can be
    signed and extended like your own.
    python3 tools/play/summer.py TEAM [seasons before that summer=0] [app.js]"""
import sys, shutil, tempfile
from gm import *

team = sys.argv[1]; before = int(sys.argv[2]) if len(sys.argv) > 2 else 0; app = sys.argv[3] if len(sys.argv) > 3 else None
bad = []
def check(ok, what): print("  ok  " if ok else "  !!  ", what); bad.append(what) if not ok else None

def season(g):
    for _ in range(80):
        dt, did, j = g.play(); q = [x for x in did if "STUCK" in x]
        if q and not g.unstick(q[0]): break
        if j["phase"] != "season": break
    g.playoffs(); g.draft()

S = "(() => { const c = HC; return ctxOf(c.A)(() => { const S = summerOf(c.A, c.run), M = c.A.mkt || noMkt(); %s }); })()"
d = tempfile.mkdtemp(prefix="gm")
with GM(d, app=app) as g:
    g.new(team, inj=1, start=True)
    for _ in range(before): season(g); g.resign(12); g.market(bids=1); g.next_season()
    season(g)
    mine = g.T(S % "return S.draft.filter((x) => x.team === c.t).map((x) => [x.p.id, x.p.name, x.no, x.round]);"); print(team, "drafted", [(n, f"#{no}") for i, n, no, r in mine][:4], "...", len(mine))
    if not mine: print("no picks: try another team"); sys.exit()
    g.go("#/gm/team/future"); g.js("() => { const b = G.$('[data-gv=\"elc:1\"]'); return b ? G.click(b) : 0; }"); t = g.page.inner_text("#elc")
    check(all(n in t for i, n, no, r in mine), "every draftee is under Your prospects"); check(g.js("(id) => !!G.$(`#elc [data-elc='${id}'][data-v='1']`)", mine[0][0]), "and can be put on the team there")
    if mine[0][3] <= 2:      # later picks who'd be nowhere near the team have no buttons there
        g.home(); check(g.js("(id) => !!G.$(`#draft [data-elc='${id}'][data-v='1']`)", mine[0][0]), "and under your picks on Home")
        g.go("#/gm/draft"); check(g.js("(id) => !!G.$(`#draft [data-elc='${id}'][data-v='1']`)", mine[0][0]), "and on the Draft tab")
    g.home(); check("Still to do" in g.page.inner_text("#stage"), "Home lists what's still to do")
    g.go(f"#/gm/p/{mine[0][0]}"); check(g.js("(id) => !!G.$(`[data-elc='${id}'][data-v='1']`)", mine[0][0]), "and on his own page")
    g.js("(id) => G.click(G.$(`[data-elc='${id}'][data-v='1']`))", mine[0][0]); g.page.wait_for_timeout(60); t = g.page.inner_text("#app"); check("On your team for" in t, "signed from his page: it says he's on the team"); check(g.js("(id) => !!G.$(`[data-elc='${id}'][data-v='2']`)", mine[0][0]), "with a way back")
    if len(mine) > 1:
        g.js("() => { G.boxes(); }"); g.go(f"#/gm/p/{mine[1][0]}"); g.js("(id) => G.click(G.$(`[data-sgn='${id}']`))", mine[1][0]); b = g.js("() => G.boxes()"); check(any("signed his entry-level deal" in x for x in b) and mine[1][1] in " ".join(b), f"the next one signs and stays where he is: {b[:1]}")
    nxt = g.T(S % "return PL.players.filter((p) => sumExtOk(c, S, p, 1)).map((p) => [p.id, p.name]);"); print("  deals ending next summer:", len(nxt))
    if nxt:
        g.home(); check("from July 1" in (g.page.inner_text("#sext") if g.page.query_selector("#sext") else ""), "June: Home says when they can be extended"); g.go(f"#/gm/p/{nxt[0][0]}"); check("from July 1" in g.page.inner_text("#app"), "and so does his page")
    g.home(); low = g.js("() => { const b = G.$('[data-coach]'); return b ? b.dataset.coach : ''; }")      # depth men: what the AHL coach would do, in one go
    if low:
        k, l = [[int(i) for i in x.split(".") if i] for x in low.split("~")]; g.home(); g.js("() => G.twice('[data-coach]')"); g.js("() => G.boxes()"); r = g.T("HC.A.resign"); dl = g.T("Object.keys(HC.A.deal || {})")
        check(all(r.get(str(i)) == "keep" and str(i) in dl for i in k) and all(r.get(str(i)) == "let" for i in l), f"the AHL coach's word on the depth players: {len(k)} signed, {len(l)} let go"); t = g.page.inner_text("#junelow"); check("undefined" not in t and "NaN" not in t, "and nothing odd in the list")
    # men who come in trades this summer (given for nothing here: it's the signing that's tested)
    got = g.T(S % """const out = {}, take = (k, l) => { for (const p of l.slice(0, 12)) { const a = S.draft.find((x) => x.p === p), b = a ? a.team : p.team; if (!addSummerTrade(c.A, { type: 'trade', a: c.t, b, ga: [], gb: ['p' + p.id], ret: {} })) { out[k] = [p.id, p.name, b]; return; } } }, by = (f) => PL.players.filter((p) => p.status === 'roster' && p.team !== c.t && !p.ext && p.aav != null && f(p)).sort((a, b) => a.aav - b.aav || b.value - a.value);
      take('pick', S.draft.filter((x) => x.team !== c.t && x.round === 2).map((x) => x.p)); take('rfa', by((p) => p.exp === S.y1 && !isUfa(p) && p.value > 3 && p.cgp > 100 && Object.values(S.T).some((x) => x.ros.some((r) => r.p === p)))); take('vet', by((p) => p.exp === S.y1 + 1 && p.value > 1)); gmSave(c.g); return out;"""); print("  traded for:", got)
    if "pick" in got: i = got["pick"][0]; g.go(f"#/gm/p/{i}"); check(g.js("(id) => !!G.$(`[data-elc='${id}'][data-v='1']`)", i), "a draftee you traded for can be signed from his page"); g.go("#/gm/team/future"); g.js("() => { const b = G.$('[data-gv=\"elc:1\"]'); return b && /Show all/.test(b.innerText) ? G.click(b) : 0; }"); check(got["pick"][1] in g.page.inner_text("#elc"), "and is under Your prospects")
    if "vet" in got: g.go(f"#/gm/p/{got['vet'][0]}"); check("from July 1" in g.page.inner_text("#app"), "a man you traded for with a season left: his page says when he can be extended")
    if "rfa" in got:
        i = got["rfa"][0]; g.home(); check(got["rfa"][1] in g.page.inner_text("#contracts"), "a restricted free agent you traded for is among your expiring contracts"); g.go(f"#/gm/p/{i}")
        if g.js("(i) => !!G.$(`#app [data-tkt='${i}']`)", i): g.js("(i) => G.twice(`#app [data-tkt='${i}']`)", i); b = g.js("() => G.boxes()"); check(any("signed:" in x for x in b), f"and he signs with you: {b[:1]}")
        else: got.pop("rfa"); print("  he won't talk now")
    g.resign(12); g.market(bids=1, days=2) if False else None
    g.home(); g.js("() => G.click(G.$('#openfa'))"); g.js("() => G.boxes()")
    nxt = g.T(S % "return PL.players.filter((p) => sumExtOk(c, S, p)).map((p) => [p.id, p.name, (talkOf(c, p, S) || {}).no || '']);"); talk = [x for x in nxt if not x[2]]; print("  from July 1:", len(nxt), "of them", len(talk), "willing to talk now;", [f"{n}: {w}" for i, n, w in nxt if w][:2])
    if talk:
        ids = [x[0] for x in talk]; has = lambda sel="": [i for i in ids if g.js("([s, i]) => !!G.$(`${s} [data-tkt='${i}']`)", [sel, i])]
        g.home(); g.js("() => { const b = G.$('#sext [data-gv=\"sxa:1\"]'); return b ? G.click(b) : 0; }"); check(len(has("#sext")) == len(ids), "Home: talks with each"); check(g.js("() => G.$('#sext').open"), "and the card is open"); g.go("#/gm/team/cap"); check(len(has("#sext")) == len(ids), "Cap page: talks with each"); g.go(f"#/gm/p/{ids[0]}"); check(bool(has("#talks")[:1]), "his own page: talks")
        g.js("(i) => G.twice(`#talks [data-tkt='${i}']`)", ids[0]); b = g.js("() => G.boxes()"); check(any("signed:" in x for x in b), f"signed there: {b[:1]}")
        g.go("#/gm/team/cap"); nm = talk[0][1].split()[-1]; t = [x for x in g.js("() => [...document.querySelectorAll('#app tr')].map((x) => x.innerText.replace(/\\s+/g, ' '))") if nm in x]; print("  Cap page rows:", t[:3]); check(any(x.count("$") > 1 for x in t) or any("extension" in x.lower() for x in t) or (not t and "Extended:" in g.page.inner_text("#app")), "the Cap page counts the new deal in the seasons after")
    g.market(bids=1); n = g.next_season(); check(not any("STUCK" in x for x in n), f"next season starts {n[:2]}")
    on = g.T("((id) => { const c = HC; return ctxOf(c.A)(() => { const p = PBY[id]; return p && [p.team, p.status, p.aav, p.exp, p.elc, p.team === c.t && onTeam(c.W, p)]; }); })(%d)" % mine[0][0]); check(bool(on and on[5] and on[4]), f"{mine[0][1]} is on the team on opening night: {on}")
    if len(mine) > 1: sg = g.T("((id) => { const c = HC; return ctxOf(c.A)(() => { const p = PBY[id]; return p && [p.status, !!p.sgd || (p.elc && p.exp), p.aav, p.exp]; }); })(%d)" % mine[1][0]); check(bool(sg and sg[1]), f"{mine[1][1]} is signed: {sg}")
    if "rfa" in got: x = g.T("((id) => { const c = HC; return ctxOf(c.A)(() => { const p = PBY[id], d = ((c.g.log || []).slice(-1)[0] || {}).deal || {}; return p && [p.name, p.team === c.t, p.aav, p.exp, p.team]; }); })(%d)" % got["rfa"][0]); away = [y for y in n if y.startswith(f"gave {got['rfa'][1]} to ")]; check(bool(x and (x[4] == away[0][-3:] if away else x[1])), f"the restricted free agent's new deal: {x}")
    if talk: ex = g.T("((id) => { const c = HC; return ctxOf(c.A)(() => { const p = PBY[id]; return p && [p.name, p.exp, p.ext]; }); })(%d)" % talk[0][0]); check(bool(ex and ex[2]), f"his extension is on his contract: {ex}")
    check(not g.errs(), f"no page errors {g.errs()[:2]}")
shutil.rmtree(d, ignore_errors=True)
print(team, len(bad), "problems", bad if bad else "")
