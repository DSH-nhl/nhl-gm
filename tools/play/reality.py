"""How close is a simulated league to the real NHL? Plays TEAM through SEASONS seasons and prints the same numbers, worked
out the same way, for the game and for the real seasons 2021-22 to 2025-26 (data/raw/history).
    python3 tools/play/reality.py TEAM [seasons=8] [inj=1] [start|today] [app.js or -] [out.json]
    python3 tools/play/reality.py show a.json b.json ...       (several games put together)
Teams (standings, special teams), who plays (ages, games, rookies, debuts, last seasons), scoring and what comes with it,
how much men and teams change from one year to the next, and what draft classes turn into."""
import sys, gzip, json, shutil, tempfile, collections, pathlib
import numpy as np
from gm import *

HIST = ROOT / "data/raw/history"
AGES = [(0, 20), (20, 23), (23, 26), (26, 29), (29, 32), (32, 35), (35, 38), (38, 60)]

def real(first=2021, last=2025):
    """season -> {teams: [...], men: {id: {...}}}; career: games before each season"""
    d = json.load(gzip.open(HIST / "players.json.gz")); out = {y: {"men": {}, "teams": []} for y in range(2000, last + 2)}
    for p in d.values():
        if not p["birth"]: continue
        born = int(p["birth"][:4]) + (int(p["birth"][5:7]) - .5) / 12; by = {}
        for s in p["seasons"]:
            if s["league"] != "NHL" or s["type"] != 2: continue
            y = s["season"] // 10000; q = by.setdefault(y, collections.Counter())
            m = s.get("avgToi") or "0:0"; mn = int(m.split(":")[0]) + int(m.split(":")[1]) / 60
            q.update({"gp": s["gamesPlayed"] or 0, "g": s.get("goals") or 0, "a": s.get("assists") or 0, "pm": s.get("plusMinus") or 0, "ppp": s.get("powerPlayPoints") or 0, "sog": s.get("shots") or 0, "pim": s.get("pim") or 0, "toi": mn * (s["gamesPlayed"] or 0), "sa": s.get("shotsAgainst") or 0, "ga": s.get("goalsAgainst") or 0, "w": s.get("wins") or 0})
        n = 0
        for y in sorted(by):
            if y in out and by[y]["gp"]: out[y]["men"][p["id"]] = {**by[y], "grp": p["pos"] if p["pos"] in "DG" else "F", "age": y + .79 - born, "before": n, "id": p["id"], "name": p["last"]}
            n += by[y]["gp"]
    for p in d.values():                            # the playoffs: every man's line
        by = {}
        for s in p["seasons"]:
            if s["league"] == "NHL" and s["type"] == 3 and s["season"] // 10000 in out: by.setdefault(s["season"] // 10000, collections.Counter()).update({"gp": s["gamesPlayed"] or 0, "g": s.get("goals") or 0, "a": s.get("assists") or 0, "sa": s.get("shotsAgainst") or 0, "ga": s.get("goalsAgainst") or 0, "w": s.get("wins") or 0})
        for y, q in by.items():
            if q["gp"]: out[y].setdefault("po", []).append({**q, "grp": p["pos"] if p["pos"] in "DG" else "F"})
    for t in json.load(open(HIST / "teams.json")):
        y = t["seasonId"] // 10000
        if y in out: out[y]["teams"].append({"t": t["teamFullName"], "gp": t["gamesPlayed"], "pts": t["points"], "gf": t["goalsFor"] / t["gamesPlayed"], "ga": t["goalsAgainst"] / t["gamesPlayed"], "pp": t["powerPlayPct"], "pk": t["penaltyKillPct"], "sf": t["shotsForPerGame"], "sa": t["shotsAgainstPerGame"]})
    return out

def metrics(s, nxt=None):
    """one season's numbers; nxt: the season after, for what changes"""
    T, men = s["teams"], list(s["men"].values()); G = max(t["gp"] for t in T); k = 82 / G; m = {}
    col = lambda f: np.array([t[f] for t in T], float)
    pts = col("pts") * k; m["points sd"] = pts.std(); m["points best"] = pts.max(); m["points worst"] = pts.min(); m["points 16th"] = np.sort(pts)[::-1][15]
    for f, n in (("gf", "goals for a game sd"), ("ga", "goals against sd"), ("pp", "PP% sd"), ("pk", "PK% sd"), ("sf", "shots for sd"), ("sa", "shots against sd")): m[n] = col(f).std() * (100 if f in ("pp", "pk") else 1)
    m["goals a team-game"] = col("gf").mean(); m["PP%"] = 100 * col("pp").mean(); m["PP% best"] = 100 * col("pp").max(); m["PP% worst"] = 100 * col("pp").min(); m["shots a game"] = col("sf").mean()
    S = [x for x in men if x["grp"] != "G"]; F = [x for x in S if x["grp"] == "F"]; D = [x for x in S if x["grp"] == "D"]; tot = sum(x["gp"] for x in S)
    m["skaters used"] = len(S); m["goalies used"] = len(men) - len(S)
    for a, n in ((.25, "25%+ of games"), (.5, "50%+"), (.75, "75%+"), (.9, "90%+"), (.999, "every game")): m["skaters playing " + n] = sum(x["gp"] >= a * G for x in S)
    m["average age (by games)"] = sum(x["age"] * x["gp"] for x in S) / tot
    for a, b in AGES: m[f"games % at {a or 18}-{b - 1 if b < 60 else ''}"] = 100 * sum(x["gp"] for x in S if a <= x["age"] < b) / tot
    P = sum(x["g"] + x["a"] for x in S)
    for a, b in AGES: m[f"points % at {a or 18}-{b - 1 if b < 60 else ''}"] = 100 * sum(x["g"] + x["a"] for x in S if a <= x["age"] < b) / P
    R = [x for x in S if x["before"] < 26 and x["gp"] >= .3 * G and x["age"] < 27]; m["rookies (30% of games)"] = len(R); m["rookie average age"] = np.mean([x["age"] for x in R]); r = sorted((x["g"] + x["a"] for x in R), reverse=True); m["best rookie, points"] = r[0] * k; m["5th rookie"] = r[4] * k; m["rookies at 40+ points"] = sum(v * k >= 40 for v in r)
    m["debuts"] = sum(x["before"] == 0 for x in S); m["debut age"] = np.mean([x["age"] for x in S if x["before"] == 0])
    reg = [x for x in S if x["gp"] >= .6 * G]; pm = np.array([x["pm"] for x in reg]) * k; m["+/- sd (60%+ of games)"] = pm.std(); m["+/- best"] = pm.max(); m["+/- worst"] = pm.min()
    m["defencemen's share of points %"] = 100 * sum(x["g"] + x["a"] for x in D) / P; m["defencemen's share of goals %"] = 100 * sum(x["g"] for x in D) / sum(x["g"] for x in S)
    pp = sorted((x["ppp"] for x in S), reverse=True); m["power-play points share %"] = 100 * sum(pp) / P; m["power-play points, 1st"] = pp[0] * k; m["power-play points, 20th"] = pp[19] * k
    sg = sorted((x["sog"] for x in S), reverse=True); m["shots, 1st"] = sg[0] * k; m["shots, 20th"] = sg[19] * k; m["shooting %"] = 100 * sum(x["g"] for x in S) / max(1, sum(x["sog"] for x in S)); m["PIM a team-game"] = sum(x["pim"] for x in men) / sum(t["gp"] for t in T)
    for g, n, l in (("F", "forwards", (20, 18, 16)), ("D", "defencemen", (25, 23, 21))):
        q = [x["toi"] / x["gp"] for x in reg if x["grp"] == g]; m[f"ice time, top {n[:-1] if g == 'F' else 'defenceman'}"] = max(q)
        for v in l: m[f"{n} at {v}+ minutes"] = sum(a >= v for a in q)
    gl = [x for x in men if x["grp"] == "G"]; m["goalies: most games"] = max(x["gp"] for x in gl) * k; m["goalies at 60%+ of games"] = sum(x["gp"] >= .6 * G for x in gl); sv = np.array([1000 * (1 - x["ga"] / x["sa"]) for x in gl if x["gp"] >= .3 * G and x["sa"]]); m["save %, all (x1000)"] = 1000 * (1 - sum(x["ga"] for x in gl) / sum(x["sa"] for x in gl)); m["save % sd (30%+ of games)"] = sv.std(); m["save %, best"] = sv.max(); m["save %, worst"] = sv.min(); m["goalie average age"] = sum(x["age"] * x["gp"] for x in gl) / sum(x["gp"] for x in gl)
    po = [x for x in s.get("po") or [] if x["gp"]]
    if po:
        W = sum(x["w"] for x in po if x["grp"] == "G"); k = [x for x in po if x["grp"] != "G"]; r = sorted((x["g"] + x["a"] for x in k), reverse=True); m["playoffs: games"] = W; m["playoffs: goals a team-game"] = sum(x["g"] for x in k) / (2 * W); m["playoffs: save % (x1000)"] = 1000 * (1 - sum(x["ga"] for x in po) / sum(x["sa"] for x in po))
        m["playoffs: points, 1st"] = r[0]; m["playoffs: points, 5th"] = r[4]; m["playoffs: points, 20th"] = r[19]; m["playoffs: goals, 1st"] = max(x["g"] for x in k); m["playoffs: skaters used"] = len(k)
    if nxt:
        a = {t["t"]: t["pts"] / t["gp"] for t in T}; b = {t["t"]: t["pts"] / t["gp"] for t in nxt["teams"]}; c = [t for t in a if t in b]; m["teams: points, this year to next, r"] = np.corrcoef([a[t] for t in c], [b[t] for t in c])[0, 1]
        both = [(x, nxt["men"][x["id"]]) for x in S if x["id"] in nxt["men"] and x["gp"] >= .45 * G and nxt["men"][x["id"]]["gp"] >= .45 * G]
        u = np.array([(x["g"] + x["a"]) / x["gp"] for x, z in both]); v = np.array([(z["g"] + z["a"]) / z["gp"] for x, z in both]); m["skaters: points a game, this year to next, r"] = np.corrcoef(u, v)[0, 1]; m["   sd of the change, per 82"] = (82 * (v - u)).std()
        gg = [(x, nxt["men"][x["id"]]) for x in gl if x["id"] in nxt["men"] and x["gp"] >= 25 and nxt["men"][x["id"]]["gp"] >= 25]; m["goalies: save %, this year to next, r"] = np.corrcoef([1 - x["ga"] / x["sa"] for x, z in gg], [1 - z["ga"] / z["sa"] for x, z in gg])[0, 1]
        R5 = [x for x in S if x["gp"] >= .5 * G]
        for lo, hi in ((20, 27), (27, 31), (31, 34), (34, 37), (37, 60)):
            q = [x for x in R5 if lo <= x["age"] < hi]; m[f"regulars {lo}-{hi - 1 if hi < 60 else ''} with under 10 games the next year %"] = 100 * sum((nxt["men"].get(x["id"]) or {"gp": 0})["gp"] < 10 for x in q) / max(1, len(q))
    return m

def classes_real(first=2008, last=2017, after=8):
    """what a draft class has done `after` seasons later: skaters and goalies, by pick range"""
    d = json.load(gzip.open(HIST / "players.json.gz")); out = collections.defaultdict(list)
    for x in json.load(open(HIST / "draft.json")):
        y = x["draftYear"]
        if not first <= y <= last: continue
        p = d.get(str(x["playerId"])); gp = pts = 0
        if p:
            for s in p["seasons"]:
                if s["league"] == "NHL" and s["type"] == 2 and s["season"] // 10000 < y + after: gp += s["gamesPlayed"] or 0; pts += (s.get("goals") or 0) + (s.get("assists") or 0)
        out[rng(x["overallPickNumber"])].append((gp, pts))
    return out
RNG = [(1, 5), (6, 15), (16, 32), (33, 64), (65, 128), (129, 224)]
rng = lambda n: next((r for r in RNG if r[0] <= n <= r[1]), RNG[-1])

STATS = r"""(() => { const c = HC; return ctxOf(c.A)(() => { const z = c.z, dr = []; PL.players.forEach((p) => { if (p.draft && p.draft[0] >= 2027) dr.push([p.id, p.draft[0], p.draft[2], p.grp]); });
  return { y: YR(), dr, teams: D.teams.map((t) => { const T = z.T[t.team]; return { t: t.team, gp: T.gp, pts: 2 * T.w + T.otl, gf: T.gf / T.gp, ga: T.ga / T.gp, pp: T.ppg / Math.max(1, T.ppo), pk: 1 - T.pkg / Math.max(1, T.pko), sf: T.sf / T.gp, sa: T.sa / T.gp }; }),
    po: Object.entries((playoffsOf(c.A, c.run) || { S: {} }).S).filter(([id, q]) => PBY[id] && q.gp).map(([id, q]) => ({ grp: PBY[id].grp, gp: q.gp, g: q.g || 0, a: q.a || 0, sa: q.sa || 0, ga: q.ga || 0, w: q.w || 0 })),
    men: Object.entries(z.S).filter(([id, q]) => PBY[id] && q.gp).map(([id, q]) => ({ id: +id, name: PBY[id].name, grp: PBY[id].grp, age: PBY[id].age - (YR() === 2026 && !D.start ? 0.24 : 0), cgp: YR() === 2026 ? (PBY[id].cgp || 0) - (PBY[id].gp || 0) : null, gp: q.gp, g: q.g || 0, a: q.a || 0, pm: q.pm || 0, ppp: q.ppp || 0, sog: q.sog || 0, pim: q.pim || 0, toi: q.toi || 0, sa: q.sa || 0, ga: q.ga || 0, w: q.w || 0 })) }; }); })()"""

def play(team, seasons, inj, start, app=None):
    d = tempfile.mkdtemp(prefix="gm"); out, career, drafted = {}, {}, {}
    with GM(d, app=app) as g:
        g.new(team, inj=inj, start=start)
        base = {int(k): v for k, v in g.T("Object.fromEntries(PL.players.map((p) => [p.id, (p.cgp || 0) - (D.start ? 0 : p.gp || 0)]))").items()}
        for _ in range(seasons):
            for i in range(80):
                dt, did, j = g.play(); s = [x for x in did if "STUCK" in x]
                if s and not g.unstick(s[0]): print("stuck", s[0][:200]); break
                if j["phase"] != "season": break
            r = g.T(STATS); men = {}
            for x in r["men"]: x["before"] = career.get(x["id"], base.get(x["id"], 0)); career[x["id"]] = x["before"] + x["gp"]; men[x["id"]] = x
            for i, y, n, grp in r["dr"]: drafted[i] = (y, n, grp)
            out[r["y"]] = {"teams": r["teams"], "men": men, "po": r["po"]}
            g.playoffs(); g.draft(); g.resign(12); g.market(bids=1); n = g.next_season()
            if any("STUCK" in x for x in n): print(n[-1][:200]); break
    shutil.rmtree(d, ignore_errors=True); return out, drafted

def avg(l): return {k: np.nanmean([m[k] for m in l if k in m]) for k in max(l, key=len)}, {k: np.nanstd([m[k] for m in l if k in m]) for k in max(l, key=len)}

def carried(H, ys, lo, hi):
    """games by men lo to hi years old, three years later, for every 100 they played (who lasts, whatever the size of the age group)"""
    a = b = 0
    for y in ys:
        if y + 3 not in H: continue
        o = {i: x for i, x in H[y]["men"].items() if x["grp"] != "G" and lo <= x["age"] < hi}; k = max(t["gp"] for t in H[y]["teams"]) / max(t["gp"] for t in H[y + 3]["teams"])
        a += sum(x["gp"] for x in o.values()); b += sum(H[y + 3]["men"][i]["gp"] * k for i in o if i in H[y + 3]["men"])
    return 100 * b / max(1, a)

def save(f, L, drafted): json.dump({"L": {y: {"teams": x["teams"], "men": list(x["men"].values()), "po": x.get("po")} for y, x in L.items()}, "dr": drafted}, open(f, "w"))
def load(f): d = json.load(open(f)); return {int(y): {"teams": x["teams"], "men": {m["id"]: m for m in x["men"]}, "po": x.get("po")} for y, x in d["L"].items()}, {int(i): v for i, v in d["dr"].items()}

def show(runs):
    H = real(); ys = [2021, 2022, 2023, 2024, 2025]; rm, rs = avg([metrics(H[y], H[y + 1] if y < 2025 else None) for y in ys]); e, l = [], []
    for L, _ in runs:
        yy = sorted(L); half = len(yy) // 2; ms = [metrics(L[y], L.get(y + 1)) for y in yy]; e += ms[:half]; l += ms[half:]
    a1, a2 = avg(e)[0], avg(l)[0]; old = [y for y in range(2005, 2024) if y not in (2012, 2019, 2020) and y + 3 not in (2012, 2019, 2020)]
    for lo, hi in ((19, 23), (23, 27), (27, 30), (30, 33), (33, 36), (36, 60)):
        n = f"games 3 years later per 100, at {lo}-{hi - 1 if hi < 60 else ''}"; rm[n] = carried(H, old, lo, hi); rs[n] = 0; a1[n] = np.mean([carried(L, sorted(L)[:len(L) // 2], lo, hi) for L, _ in runs]); a2[n] = np.mean([carried(L, sorted(L)[len(L) // 2 - 1:], lo, hi) for L, _ in runs])
    print(f"{'':58}{'NHL':>8}{'(sd)':>7}{'early':>9}{'late':>9}   {len(e)} and {len(l)} seasons")
    for k in rm:
        x, y = a1.get(k, float('nan')), a2.get(k, float('nan')); off = (y - rm[k]) / max(rs[k], abs(rm[k]) * .03, 1e-9); f = ".2f" if abs(rm[k]) < 10 else ".1f"
        print(f"{k:58}{rm[k]:8{f}}{rs[k]:7{f}}{x:9{f}}{y:9{f}}  {'!!' if abs(off) > 4 else '!' if abs(off) > 2.5 else ''}")
    # draft classes: what they've done some seasons on, against the NHL's own classes (in brackets)
    for after in (3, 5, 7, 9):
        G = collections.defaultdict(list); n = 0
        for L, dr in runs:
            for cl in range(2027, max(L) + 2 - after):
                n += 1; tot = collections.Counter()
                for y in range(cl, cl + after):
                    for i, x in L[y]["men"].items(): tot[i] += x["gp"]
                for i, (y, no, *_) in dr.items():
                    if y == cl: G[rng(no)].append(tot[i])
        if n: Q = classes_real(2008, 2026 - after, after); print(f"{after} seasons on ({n} classes): " + "; ".join(f"#{a}-{b} {np.mean(G[(a, b)] or [0]):.0f} games ({np.mean([x[0] for x in Q[(a, b)]]):.0f}), {100 * np.mean([x >= 41 for x in G[(a, b)]] or [0]):.0f}% at 41+ ({100 * np.mean([x[0] >= 41 for x in Q[(a, b)]]):.0f}%)" for a, b in RNG))

if __name__ == "__main__":
    if sys.argv[1] == "show": show([load(f) for f in sys.argv[2:]]); sys.exit()
    team = sys.argv[1]; seasons = int(sys.argv[2]) if len(sys.argv) > 2 else 8; inj = int(sys.argv[3]) if len(sys.argv) > 3 else 1; start = (sys.argv[4] if len(sys.argv) > 4 else "start") == "start"; app = sys.argv[5] if len(sys.argv) > 5 and sys.argv[5] != "-" else None
    R = play(team, seasons, inj, start, app)
    if len(sys.argv) > 6: save(sys.argv[6], *R)
    else: show([R])
