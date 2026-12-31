"""Does a goalie prospect's AHL save percentage say anything his draft slot and age don't?

The forecast for a goalie with fewer than 82 NHL games came from his draft slot
and the seasons since, nothing else (the scoring models in prospects.py leave
goalies out). This asks, on real careers, whether his AHL save percentage
belongs in it, and fits the numbers players.py uses (ahl_goalie_k).

Each row is a goalie's AHL season t1: 12+ games, under 27, fewer than 82 NHL
games by then. y = point shares above a call-up in the NHL in the four seasons
after it (zero when he wasn't there). v = his AHL save percentage over the last
three seasons (weights 1, .7, .5) against the league's, in points of save
percentage x 10 (1.0 = .010), pulled toward the league by K0 shots.
  base   exp(slot, age, NHL games so far)            Poisson, leaving out the season
  +sv    base x exp(BETA v - C), kept between LO and HI   BETA and C from the other seasons

Usage: python3 pipeline/goalie_ahl_backtest.py  (prints; writes nothing)
"""
import json
import math
import pathlib
import sys

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import playermodel as pm  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
H, FIRST, K0, LO, HI, W = 4, 20032004, 3000, 0.35, 2.5, (1.0, 0.7, 0.5)


def rows():
    players, _teams, panel, _tgp, _ = pm.load_all()
    draft = json.loads((ROOT / "data" / "raw" / "history" / "draft.json").read_text())
    slot = {int(d["playerId"]): d.get("overallPickNumber") for d in draft if d.get("playerId")}
    ahl, tot = {}, {}
    for pid, p in players.items():
        if p["pos"] != "G" or not p.get("birth"):
            continue
        for x in p["seasons"]:
            if x["league"] == "AHL" and x["type"] == 2 and x.get("savePctg") and x.get("gamesPlayed"):
                sa = 28.5 * x["gamesPlayed"]
                a = ahl.setdefault(pid, {}).setdefault(x["season"], [0, 0.0, 0.0])
                a[0] += x["gamesPlayed"]; a[1] += sa; a[2] += sa * x["savePctg"]
                t = tot.setdefault(x["season"], [0.0, 0.0]); t[0] += sa; t[1] += sa * x["savePctg"]
    lg = {s: v[1] / v[0] for s, v in tot.items()}
    ss, out = pm.SEASONS, []
    for i, t1 in enumerate(ss[:-1]):
        ahead = [s for s in ss[i + 1:i + 1 + H] if s <= pm.LAST_FULL]
        if t1 < FIRST or len(ahead) < 3:
            continue
        for pid, d in ahl.items():
            if t1 not in d or d[t1][0] < 12:
                continue
            p, hist = players[pid], panel.get(int(pid), {})
            age = pm.age_at(p["birth"], t1); before = sum(h["gp"] for s, h in hist.items() if s <= t1)
            if age is None or age >= 27 or before >= 82:
                continue
            sh = diff = 0.0
            for w, s in zip(W, reversed(ss[max(0, i - 2):i + 1])):
                if s in d:
                    sh += w * d[s][1]; diff += w * (d[s][2] - d[s][1] * lg[s])
            y = [hist[s]["ps82"] if s in hist else 0.0 for s in ahead]
            out.append(dict(season=t1, name=p["last"], pid=int(pid), age=age, pick=slot.get(int(pid)), nhl=before, v=100 * diff / (sh + K0),
                            y=max(0.0, float(sum(y))) * H / len(ahead), nx=sum(hist[s]["gp"] for s in ahead if s in hist)))
    return out


def poisson(X, y, ridge=1e-3):
    b = np.zeros(X.shape[1]); b[0] = math.log(y.mean() + 1e-6)
    for _ in range(80):
        mu = np.exp(np.clip(X @ b, -12, 6))
        st = np.linalg.solve((X * mu[:, None]).T @ X + ridge * np.eye(len(b)), X.T @ (y - mu) - ridge * b)
        st *= min(1, 2 / np.abs(st).max()); b += st
        if np.abs(st).max() < 1e-8:
            break
    return b


def test(R, label):
    A = lambda c: np.array([r[c] for r in R], float)
    y, s, v = A("y"), A("season"), A("v"); lp = np.array([math.log(max(20, min(r["pick"] or 234, 234))) for r in R]) - 4.5      # the first round counts as one: a dozen goalies since 2000
    B = np.column_stack([np.ones(len(R)), lp, A("age") - 22, np.sqrt(A("nhl")) / 3]); Z = np.column_stack([B, v])
    mu = lambda X, b: np.exp(np.clip(X @ b, -12, 6))

    us, p0, p1, f0, f1 = np.unique(s), np.zeros(len(y)), np.zeros(len(y)), np.full(len(y), np.nan), np.full(len(y), np.nan)

    def fitted(tr, te):
        b0, b1 = poisson(B[tr], y[tr]), poisson(Z[tr], y[tr])[-1]
        c = math.log(np.sum(mu(B[tr], b0) * np.exp(b1 * v[tr])) / np.sum(y[tr])); m = mu(B[te], b0)
        return m, m * np.clip(np.exp(b1 * v[te] - c), LO, HI)
    for n, u in enumerate(us):
        te = s == u; p0[te], p1[te] = fitted(~te, te)
        if n >= H + 4:
            f0[te], f1[te] = fitted(s <= us[n - H], te)          # only seasons whose outcome was known by then
    r = lambda p: float(np.sqrt(np.nanmean((y - p) ** 2)))
    dev = lambda p: float(2 * np.nansum(np.where(y > 0, y * np.log(np.maximum(y, 1e-9) / p), 0) - (y - p)))
    made = A("nx") >= 40; auc = lambda p: float(np.mean([(p[made] > q).mean() + .5 * (p[made] == q).mean() for q in p[~made]]))
    win = sum(((y - p1)[s == u] ** 2).sum() < ((y - p0)[s == u] ** 2).sum() for u in us)
    b0, b1 = poisson(B, y), poisson(Z, y)[-1]; c = math.log(np.sum(mu(B, b0) * np.exp(b1 * v)) / np.sum(y))
    print(f"{label:24s} n={len(y):4d} | error {r(p0):.3f} -> {r(p1):.3f} ({100 * (r(p1) / r(p0) - 1):+.1f}%), better in {win}/{len(us)} seasons | deviance {dev(p0):.0f} -> {dev(p1):.0f} | earlier seasons only {r(f0):.3f} -> {r(f1):.3f} | who played 40+ games (AUC) {auc(p0):.2f} -> {auc(p1):.2f} | BETA {b1:.2f} C {c:.2f}")
    return p0, p1


if __name__ == "__main__":
    R = rows(); print(len(R), "AHL seasons,", len({r["pid"] for r in R}), "goalies\n")
    p0, p1 = test(R, "all"); test([r for r in R if r["pick"]], "drafted only"); test([r for r in R if r["nhl"] == 0], "no NHL games yet"); test([r for r in R if r["age"] < 23], "under 23"); test([r for r in R if r["age"] >= 23], "23 to 26")
    v, y, nx = (np.array([r[k] for r in R], float) for k in ("v", "y", "nx")); q = np.quantile(v, [0, .2, .4, .6, .8, 1])
    print("\nby AHL save percentage (points against the league, pulled in): forecast without it, forecast with it, what they did; played 40+ NHL games")
    for a, b in zip(q[:-1], q[1:]):
        m = (v >= a) & (v <= b); print(f"  {10 * a:+6.1f} to {10 * b:+6.1f}: n={m.sum()}  {p0[m].mean():5.2f}  {p1[m].mean():5.2f}  {y[m].mean():5.2f}   {100 * np.mean(nx[m] >= 40):.0f}%")
