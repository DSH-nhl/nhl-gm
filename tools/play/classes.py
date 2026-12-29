"""Do the game's draft classes grow up like real ones? From games saved by reality.py (its out.json), season by season after
the draft and by where a man was taken: how many have arrived, games, points, and how careers spread out.
    python3 tools/play/reality.py TEAM 9 1 start - a.json      (then)      python3 tools/play/classes.py a.json b.json ...
Real classes: 2009 to 2019 (data/raw/history), counting only games up to 2025-26."""
import sys, gzip, json, collections
import numpy as np
from gm import *

HIST = ROOT / "data/raw/history"
RNG = [(1, 3), (4, 10), (11, 20), (21, 32), (33, 64), (65, 128), (129, 224)]
rng = lambda n: next((r for r in RNG if r[0] <= n <= r[1]), RNG[-1])
FULL = {2012: 48, 2019: 70, 2020: 56, 2026: 84}      # short seasons, put on 82 games (from 2026-27: 84)

def real(first=2009, last=2019):
    d = json.load(gzip.open(HIST / "players.json.gz")); out = []
    for x in json.load(open(HIST / "draft.json")):
        y = x["draftYear"]
        if not first <= y <= last: continue
        p = d.get(str(x["playerId"])); s = collections.defaultdict(lambda: [0, 0, 0])
        for q in (p or {}).get("seasons", []):
            if q["league"] == "NHL" and q["type"] == 2 and q["season"] // 10000 < 2026:
                k = q["season"] // 10000; f = 82 / FULL.get(k, 82); s[k - y][0] += (q["gamesPlayed"] or 0) * f; s[k - y][1] += (q.get("goals") or 0) * f; s[k - y][2] += (q.get("assists") or 0) * f
        pos = x["position"] or (p or {}).get("pos") or "C"; out.append({"y": y, "n": x["overallPickNumber"], "grp": "G" if pos == "G" else "D" if "D" in pos else "F", "s": dict(s), "last": 2025 - y})
    return out

def game(files):
    out = []
    for f in files:
        j = json.load(open(f)); L = {int(y): {m["id"]: m for m in x["men"]} for y, x in j["L"].items()}; end = max(L)
        for i, (y, n, *g) in j["dr"].items():
            s = {}; grp = g[0] if g else None
            for k, men in L.items():
                m = men.get(int(i))
                if m and m["gp"]: s[k - y] = [m["gp"] * 82 / 84, m["g"] * 82 / 84, m["a"] * 82 / 84]; grp = m["grp"]
            out.append({"y": y, "n": n, "grp": grp, "s": s, "last": end - y})
    return out

def tab(title, R, G, fn, years, fmt="{:.0f}"):
    print(f"\n{title}\n{'picks':>9} " + " ".join(f"{'+' + str(k):>13}" for k in years))
    for r in RNG:
        cells = []
        for k in years:
            a = [x for x in G if rng(x["n"]) == r and x["last"] >= k]; b = [x for x in R if rng(x["n"]) == r and x["last"] >= k]; u, v = fn(a, k), fn(b, k)
            cells.append(f"{(fmt.format(u) if u is not None else '-') + ' (' + (fmt.format(v) if v is not None else '-') + ')':>13}")
        print(f"{r[0]:>4}-{r[1]:<4} " + " ".join(cells))

if __name__ == "__main__":
    R, G = real(), game(sys.argv[1:]); Y = range(0, 8)
    print("the game (the real NHL). +0 is the season right after the draft.", len(G), "game draftees,", len(R), "real ones")
    tab("Share with 10 or more NHL games that season, %", R, G, lambda l, k: 100 * np.mean([x["s"].get(k, [0])[0] >= 10 for x in l]) if l else None, Y)
    tab("Games that season, average over everybody drafted there", R, G, lambda l, k: np.mean([x["s"].get(k, [0])[0] for x in l]) if l else None, Y)
    sk = lambda l: [x for x in l if x["grp"] != "G"]
    tab("Points per 82, skaters who played 20 or more games that season", R, G, lambda l, k: (lambda q: 82 * sum(v[1] + v[2] for v in q) / sum(v[0] for v in q) if len(q) >= 3 else None)([x["s"][k] for x in sk(l) if x["s"].get(k, [0])[0] >= 20]), Y)
    print("\nFive seasons after the draft, games so far: share with none / 1-49 / 50-149 / 150-299 / 300+")
    for r in RNG:
        row = []
        for l in (G, R):
            t = [sum(v[0] for k, v in x["s"].items() if k <= 5) for x in l if rng(x["n"]) == r and x["last"] >= 5]; row.append(" / ".join(f"{100 * np.mean([a <= v < b for v in t]):.0f}" for a, b in ((0, .5), (.5, 50), (50, 150), (150, 300), (300, 999))) if t else "-")
        print(f"{r[0]:>4}-{r[1]:<4} {row[0]:>24}   ({row[1]})")
    print("\nBest season in the first six, points per 82 (20+ games): share at 40+ / 60+ / 80+ / 100+")
    for r in RNG[:5]:
        row = []
        for l in (G, R):
            t = [max([82 * (v[1] + v[2]) / v[0] for k, v in x["s"].items() if k <= 5 and v[0] >= 20] or [0]) for x in sk(l) if rng(x["n"]) == r and x["last"] >= 5]; row.append(" / ".join(f"{100 * np.mean([v >= a for v in t]):.0f}" for a in (40, 60, 80, 100)) if t else "-")
        print(f"{r[0]:>4}-{r[1]:<4} {row[0]:>24}   ({row[1]})")
    print("\nBy position, games in the first six seasons, picks 1-64")
    for g in "FDG":
        q = [np.mean(t) if (t := [sum(v[0] for k, v in x["s"].items() if k <= 5) for x in l if x["grp"] == g and x["n"] <= 64 and x["last"] >= 5]) else None for l in (G, R)]; print(g, *(f"{v:.0f}" if v is not None else "-" for v in q))
