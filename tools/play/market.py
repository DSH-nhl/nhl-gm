"""Contracts, free agency and trades: is the game's market like the real one? Plays TEAM through SEASONS seasons and prints the
same numbers for the real league (docs/data/players.json, data/derived/contracts.json, data/trades.json) and the game.
    python3 tools/play/market.py TEAM [seasons=6] [inj=1] [app.js or -] [out.json]
    python3 tools/play/market.py show a.json b.json ..."""
import sys, json, shutil, tempfile, collections
import numpy as np
from gm import *

BK = [(0, 1), (1, 2), (2, 4), (4, 6), (6, 8), (8, 10), (10, 13), (13, 21)]
def book(l, cap):
    """the contracts on NHL rosters: l = [aav, seasons left with this one, entry-level, group, age, clause, ends as]"""
    m = {}; h = sorted((x[0] / cap * 100 for x in l), reverse=True); n = len(l); ex = [x for x in l if not x[2]]
    m["contracts"] = n; m["payroll, % of cap (a team)"] = sum(h) / 32; m["entry-level deals"] = sum(1 for x in l if x[2])
    for r in (1, 5, 10, 20, 50, 100, 200, 300, 400, 500): m[f"cap hit, #{r} (% of cap)"] = h[r - 1] if r <= n else float("nan")
    for a, b in BK: m[f"men at {a}-{b}% of cap" if b < 21 else f"men at {a}%+"] = sum(a <= v < b for v in h)
    for g, w in (("F", "forwards"), ("D", "defencemen"), ("G", "goalies")): m[f"share of pay: {w} %"] = 100 * sum(x[0] for x in l if x[3] == g) / sum(x[0] for x in l)
    for y in (1, 2, 3, 4, 5, 6, 7, 8): m[f"seasons left: {y} (%, no entry-level)" + ("+" if y == 8 else "")] = 100 * sum(x[1] == y or (y == 8 and x[1] > 8) for x in ex) / len(ex)
    m["average seasons left"] = np.mean([x[1] for x in ex]); m["UFAs next summer"] = sum(x[1] == 1 and x[6] == "UFA" for x in l); m["RFAs next summer"] = sum(x[1] == 1 and x[6] == "RFA" for x in l)
    for lo, hi in ((0, 2), (2, 5), (5, 8), (8, 21)):
        q = [x for x in ex if lo <= 100 * x[0] / cap < hi and x[4] >= 27]; m[f"27+, {lo}-{hi if hi < 21 else ''}% of cap: with a clause %"] = 100 * sum(bool(x[5]) for x in q) / max(1, len(q)); m[f"   average age"] = m.get("   average age", 0)
    m.pop("   average age", None)
    m["average age, 6%+ of cap"] = np.mean([x[4] for x in ex if x[0] / cap >= .06]); m["average age, under 2%, no entry-level"] = np.mean([x[4] for x in ex if x[0] / cap < .02])
    return m
def deals(l, cap):
    """deals signed for one season's start: l = [aav, years, age when it starts, kind 'new' (another team) or 'stay', 'UFA' or 'RFA', NHL games]"""
    m = {}      # "80+ NHL games": the real list has only men on NHL rosters whose pay is known, the game's also has every minor-leaguer, who signs for the minimum in both (Dec 29)
    for k, f in (("UFA, new team", lambda x: x[4] == "UFA" and x[3] == "new"), ("UFA, stayed", lambda x: x[4] == "UFA" and x[3] == "stay"), ("RFA", lambda x: x[4] == "RFA"), ("RFA, 80+ NHL games", lambda x: x[4] == "RFA" and len(x) > 5 and x[5] is not None and x[5] >= 80)):
        q = [x for x in l if f(x)]; m[f"{k}: signed"] = len(q)
        if not q: continue
        y = np.array([x[1] for x in q]); a = np.array([100 * x[0] / cap for x in q]); m[f"{k}: total, % of one team's cap"] = a.sum(); m[f"{k}: average years"] = y.mean(); m[f"{k}: 1 year %"] = 100 * (y == 1).mean(); m[f"{k}: 2-3 years %"] = 100 * ((y == 2) | (y == 3)).mean(); m[f"{k}: 4-6 years %"] = 100 * ((y >= 4) & (y <= 6)).mean(); m[f"{k}: 7-8 years %"] = 100 * (y >= 7).mean()
        m[f"{k}: at the minimum (under 1%) %"] = 100 * (a < 1).mean(); m[f"{k}: at 5%+ of cap"] = (a >= 5).sum(); m[f"{k}: biggest, % of cap"] = a.max(); m[f"{k}: average age"] = np.mean([x[2] for x in q])
    return m
def swaps(l):
    """in-season trades between teams: l = [[codes one side], [codes other side], retained]; p a player with NHL games, k a pick, q a prospect"""
    m = {"trades (season)": len(l)}; n = max(1, len(l)); pl = lambda s: sum(c == "p" for c in s)
    m["player for futures %"] = 100 * sum((pl(a) > 0) != (pl(b) > 0) for a, b, r in l) / n; m["players both ways %"] = 100 * sum(pl(a) > 0 and pl(b) > 0 for a, b, r in l) / n; m["no NHL player %"] = 100 * sum(pl(a) + pl(b) == 0 for a, b, r in l) / n
    m["pieces a trade"] = sum(len(a) + len(b) for a, b, r in l) / n; m["salary kept %"] = 100 * sum(bool(r) for a, b, r in l) / n; m["with a pick %"] = 100 * sum("k" in a + b for a, b, r in l) / n
    return m

def real():
    P = json.load(open(ROOT / "docs/data/players.json")); C = json.load(open(ROOT / "data/derived/contracts.json"))["contracts"]; pl = {str(p["id"]): p for p in P["players"]}; cap = 104.0
    bk = book([[p["aav"], p["yl"] or 1, p["elc"], p["grp"], p["age"], p.get("cl"), "UFA" if p.get("fa") == "UFA" else "RFA"] for p in P["players"] if p["status"] == "roster" and p.get("aav")], cap)
    was = {}                                                       # last season's team, for who stayed
    for p in P["players"]: was[str(p["id"])] = p.get("last_team")
    out = {}
    return bk, C, pl, was

GRAB = r"""(() => { const c = HC; return ctxOf(c.A)(() => { const cap = capIn(YR()), l = PL.players.filter((p) => p.status === 'roster' && p.aav != null).map((p) => [p.aav, p.yl || 1, !!p.elc, p.grp, p.age, (() => { const k = clauseOf(p, c.g); return k ? k.k : null; })(), p.fa === 'UFA' ? 'UFA' : 'RFA']); return { y: YR(), cap, l }; }); })()"""
SUM = r"""(() => { const c = HC; return ctxOf(c.A)(() => { const S = summerOf(c.A, c.run), M = c.A.mkt, W = S.W, out = [], T = mktTeams(S, M), seen = new Set();
  M.log.forEach((x) => { const p = PBY[x.p]; if (!p) return; seen.add(p.id); out.push([x.aav, x.y, ageNext(p), (W.teamOf[p.id] || p.team) === x.t ? 'stay' : 'new', isUfa(p) ? 'UFA' : 'RFA', p.grp, p.name, x.d, p.cgp || 0]); });
  Object.entries(T).forEach(([a, x]) => x.ros.forEach((r) => { const p = r.p; if (seen.has(p.id) || r.rook || p.exp !== S.y1 || p.ext || W.signed[p.id]) return; out.push([r.hit, r.y || termFor(r.hit, ageNext(p), S, p), ageNext(p), 'stay', isUfa(p) ? 'UFA' : 'RFA', p.grp, p.name, -1, p.cgp || 0]); }));
  const code = (x) => x[0] === 'k' ? 'k' : (PBY[+x.slice(1)] && PBY[+x.slice(1)].cgp >= 25 ? 'p' : 'q');
  return { cap: S.capN, deals: out, left: mktLeft(M).filter((p) => p.cgp >= 40).length, abo: (S.abo || []).length, exts: c.run.all.filter((m) => m.type === 'ext').map((m) => [m.aav, m.y, PBY[m.p] ? ageNext(PBY[m.p]) : 0, 'stay', PBY[m.p] && isUfa(PBY[m.p]) ? 'UFA' : 'RFA', (PBY[m.p] || {}).cgp || 0]),
    tr: c.run.all.filter((m) => m.type === 'trade' && !m.waiv && m.modes).map((m) => [m.ga.map(code), m.gb.map(code), Object.keys(m.ret || {}).length > 0, m.day]), str: (c.A.sm || []).filter((m) => m.type === 'trade' && m.ai && !m.sw).map((m) => [m.ga.map(code), m.gb.map(code), Object.keys(m.ret || {}).length > 0, m.d]) }; }); })()"""

def play(team, seasons, inj, app):
    d = tempfile.mkdtemp(prefix="gm"); out = []
    with GM(d, app=app) as g:
        g.new(team, inj=inj, start=True)
        for _ in range(seasons):
            b = g.T(GRAB)
            for i in range(80):
                dt, did, j = g.play(); s = [x for x in did if "STUCK" in x]
                if s and not g.unstick(s[0]): break
                if j["phase"] != "season": break
            g.playoffs(); g.draft(); g.resign(12); g.market(bids=1); b["sum"] = g.T(SUM); out.append(b); n = g.next_season()
            if any("STUCK" in x for x in n): print(n[-1][:200]); break
    shutil.rmtree(d, ignore_errors=True); return out

def show(runs):
    bk, C, pl, was = real(); H = len(runs[0]) // 2
    E = [book(b["l"], b["cap"]) for r in runs for b in r[1:1 + H]]; L = [book(b["l"], b["cap"]) for r in runs for b in r[1 + H:]] or E; F = [book(r[0]["l"], r[0]["cap"]) for r in runs]
    av = lambda l, k: np.nanmean([m.get(k, np.nan) for m in l])
    print(f"{'Contracts on NHL rosters':52}{'NHL now':>9}{'opening':>9}{'early':>9}{'late':>9}")
    for k in bk: print(f"{k:52}{bk[k]:9.1f}{av(F, k):9.1f}{av(E, k):9.1f}{av(L, k):9.1f}")
    # deals: the real ones that started in 2026-27 (signed since the summer of 2025), against each summer of the game with the extensions signed during the season before
    R = [[c["aav"], c["years"], pl[i]["age"] - .24, "stay", "UFA" if pl[i]["age"] >= 27.3 else "RFA", (pl[i].get("cgp") or 0) - (pl[i].get("gp") or 0)] for i, c in C.items() if i in pl and c.get("aav") and not c.get("elc") and c.get("start") == 2026 and str(c.get("signed") or "") >= "2025-03" and pl[i]["status"] in ("roster", "other")]
    G = [[x[:5] + [x[8] if len(x) > 8 else None] for x in b["sum"]["deals"] if x[6]] for r in runs for b in r]; X = [b["sum"]["exts"] for r in runs for b in r]; cap = [b["sum"]["cap"] for r in runs for b in r]
    allg = [deals([x[:3] + ["stay"] + x[4:6] for x in q + e], c) for q, e, c in zip(G, X, cap)]; rr = deals(R, 104.0); gd = [deals(q, c) for q, c in zip(G, cap)]
    print(f"\n{'Deals for one season (new and re-signed together)':52}{'NHL 26-27':>9}{'game':>9}")
    for k in rr: print(f"{k.replace(', stayed', ''):52}{rr[k]:9.1f}{av(allg, k):9.1f}")
    print(f"\n{'The game, by where he signed':52}{'game':>9}"); [print(f"{k:52}{av(gd, k):9.1f}") for k in gd[0]]
    print(f"{'extensions during the season':52}{np.mean([len(x) for x in X]):9.1f}"); print(f"{'unsigned with 40+ NHL games when it ends':52}{np.mean([b['sum']['left'] for r in runs for b in r]):9.1f}"); print(f"{'June buyouts by other teams':52}{np.mean([b['sum']['abo'] for r in runs for b in r]):9.1f}")
    T = [swaps([x[:3] for x in b["sum"]["tr"]]) for r in runs for b in r]; U = [swaps([x[:3] for x in b["sum"]["str"]]) for r in runs for b in r]; print(f"\n{'Trades between other teams':52}{'season':>9}{'summer':>9}"); [print(f"{k:52}{av(T, k):9.1f}{av(U, k):9.1f}") for k in T[0]]

if __name__ == "__main__":
    if sys.argv[1] == "show": show([json.load(open(f)) for f in sys.argv[2:]]); sys.exit()
    R = play(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 6, int(sys.argv[3]) if len(sys.argv) > 3 else 1, sys.argv[4] if len(sys.argv) > 4 and sys.argv[4] != "-" else None)
    if len(sys.argv) > 5: json.dump(R, open(sys.argv[5], "w"))
    else: show([R])
