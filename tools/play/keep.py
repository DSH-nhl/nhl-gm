"""Do men stay in the league as long as real ones? Of the skaters with 40 or more NHL games in a season, how many play 40 (and 20) the next one, by age;
and how old the regulars are. The real league from data/raw/history/players.json.gz (2012-13 to 2025-26, the short seasons left out), the game from playing it.
    python3 tools/play/keep.py TEAM [seasons=5] [start|today] [app.js or -] [out.json]
    python3 tools/play/keep.py show a.json b.json ..."""
import sys, json, gzip, shutil, tempfile, collections
import datetime as dt
from gm import *

B = [(0, 22), (22, 24), (24, 26), (26, 28), (28, 30), (30, 32), (32, 34), (34, 36), (36, 60)]
GRAB = r"""(() => { const c = HC; return ctxOf(c.A)(() => { const z = statsOf(c.A, c.run), S = (z || {}).S || {}; return { y: YR(), l: Object.entries(S).filter(([id, q]) => q.gp && PBY[id] && PBY[id].grp !== 'G').map(([id, q]) => { const p = PBY[id]; return [+id, p.grp, Math.round(10 * p.age) / 10, q.gp, (q.g || 0) + (q.a || 0), p.aav, p.exp === YR() + 1 && !p.ext ? 1 : 0, Math.round(10 * (p.rp || 0)) / 10, Math.round(100 * (p.s[1] || 0)) / 100, p.draft ? p.draft[0] : 0, p.draft ? p.draft[2] : 0]; }) }; }); })()"""

def real():
    P = json.loads(gzip.decompress((ROOT / "data/raw/history/players.json.gz").read_bytes())); S = {}
    for i, p in P.items():
        if p["pos"] == "G" or not p.get("birth"): continue
        for x in p["seasons"]:
            if x["league"] == "NHL" and x["type"] == 2 and x["season"] >= 20122013:
                y = x["season"] // 10000; q = S.setdefault(y, {}).setdefault(int(i), ["D" if p["pos"] == "D" else "F", (dt.date(y + 1, 1, 15) - dt.date.fromisoformat(p["birth"])).days / 365.25, 0, 0]); q[2] += x.get("gamesPlayed") or 0; q[3] += x.get("points") or 0
    return S

PB = [(1, 5), (6, 15), (16, 32), (33, 64), (65, 400)]
def classes(runs, lo=27, hi=99):
    """share of drafted skaters who played 40+ games k seasons after their draft (0 = the fall after it): real 2021-22 to 2025-26, and the game's seasons lo to hi (the first ones are real prospects)"""
    D = json.load(open(ROOT / "data/raw/history/draft.json")); R = real(); pick = {d["playerId"]: (d["draftYear"], d["overallPickNumber"]) for d in D if d.get("playerId") and d.get("overallPickNumber") and d.get("position") != "G"}
    band = lambda o: next(b for b in PB if b[0] <= o <= b[1]); n = collections.Counter((d["draftYear"], band(d["overallPickNumber"])) for d in D if d.get("overallPickNumber") and d.get("position") != "G"); avg = {b: sum(n[y, b] for y in range(2018, 2026)) / 8 for b in PB}
    def tab(seasons):                       # [(season, [(draft year, pick)] of the regulars)]
        out = {}
        for b in PB:
            for k in range(7): out[b, k] = 100 * sum(sum(dy == y - k and b[0] <= o <= b[1] for dy, o in l) for y, l in seasons) / max(1e-9, sum(n[y - k, b] or avg[b] for y, _ in seasons))
        return out
    r = tab([(y, [pick[i] for i, q in R[y].items() if q[2] >= 40 and i in pick]) for y in range(2021, 2026)]); g = tab([(s["y"], [(x[9], x[10]) for x in s["l"] if x[3] >= 40 and x[9] and x[10]]) for run in runs for s in run if 2000 + lo <= s["y"] <= 2000 + hi])
    print(f"\n% playing 40+ games by seasons since the draft (NHL 2021-26 / the game, seasons {2000 + lo} on)"); [print(f"  picks {b[0]}-{b[1]}".ljust(16) + "".join(f"{r[b, k]:5.0f}/{g[b, k]:3.0f}" for k in range(7))) for b in PB]

def rows(S, skip=()):
    """{band: [regulars a season, share with 40+ games the next season, share with 20+]}"""
    n = collections.Counter(); k = collections.Counter(); k2 = collections.Counter(); ys = [y for y in S if y + 1 in S and y not in skip and y + 1 not in skip]; al = collections.Counter(); ay = [y for y in S if y not in skip]
    for y in ys:
        for i, q in S[y].items():
            if q[2] < 40: continue
            b = next(b for b in B if b[0] <= q[1] < b[1]); n[b] += 1; g = S[y + 1].get(i, [0, 0, 0])[2]; k[b] += g >= 40; k2[b] += g >= 20
    for y in ay:
        for q in S[y].values():
            if q[2] >= 40: al[next(b for b in B if b[0] <= q[1] < b[1])] += 1
    return {b: (al[b] / max(1, len(ay)), 100 * k[b] / max(1, n[b]), 100 * k2[b] / max(1, n[b])) for b in B}

def show(runs):
    R = real(); y1 = max(R); r = rows(R, skip={2012, 2019, 2020, 2026}); G = [rows({s["y"]: {x[0]: [x[1], x[2], x[3], x[4]] for x in s["l"]} for s in run}) for run in runs]
    print("skaters with 40+ games".ljust(30) + "".join(f"{a}-{b if b < 60 else ''}".rjust(7) for a, b in B) + "    all")
    for w, j in (("how many a season", 0), ("with 40+ the next season, %", 1), ("with 20+ the next season, %", 2)):
        for who, f in (("NHL", lambda b: r[b][j]), ("the game", lambda b: sum(g[b][j] for g in G) / len(G))):
            v = [f(b) for b in B]; print(f"{w[:20] if who == 'NHL' else '':21}{who:9}" + "".join(f"{x:7.0f}" for x in v) + (f"{sum(v):7.0f}" if j == 0 else ""))
    classes(runs, 27, 27); classes(runs, 28, 28); classes(runs, 29, 30); classes(runs, 31, 99)
    for run in runs:
        for s in run: print(s["y"], "regulars by age", [sum(a <= x[2] < b for x in s["l"] if x[3] >= 40) for a, b in B], "average", round(sum(x[2] for x in s["l"] if x[3] >= 40) / max(1, sum(x[3] >= 40 for x in s["l"])), 2))

if __name__ == "__main__":
    if sys.argv[1] == "show": show([json.load(open(f)) for f in sys.argv[2:]]); sys.exit()
    a = sys.argv + [None] * 4; n = int(a[2] or 5); d = tempfile.mkdtemp(prefix="gm"); out = []
    with GM(d, app=a[4] if a[4] and a[4] != "-" else None) as g:
        g.new(a[1], inj=1, start=a[3] != "today")
        for i in range(n):
            while g.info()["phase"] == "season":
                _, did, j = g.play(); s = [x for x in did if "STUCK" in x]
                if s and not g.unstick(s[0]): break
            out.append(g.T(GRAB)); print(out[-1]["y"], len(out[-1]["l"]), flush=True)
            if i < n - 1: g.summer()
    shutil.rmtree(d, ignore_errors=True)
    if a[5]: json.dump(out, open(a[5], "w"))
    else: show([out])
