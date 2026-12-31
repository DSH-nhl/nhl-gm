"""Does the season a prospect has just had say how much his outlook will move?

GM mode draws each prospect's summer at random around his forecast. This asks,
on real careers and without peeking, whether his season outside the NHL (the
AHL first of all) belongs in that draw.

For each season t1 (t0 = the season before), with models fit only on seasons
through t0:
  m0   his forecast after season t0 for the H seasons after t1 (prospects.py:
       league, points per game, draft slot, age)
  z    how far his points per game in t1 were from what that forecast and his
       age promise in his league (fit on seasons through t1), in spreads of
       that league
  y    what he really did in the NHL in those H seasons (point shares above a
       call-up, zero when he wasn't there)
Compared: y on m0 alone, and on m0 x (1 + rho x cv x z), where cv is how much
the game lets a prospect of his age and outlook move in a summer (app.js:
spreadOf, SETTLES), so rho is how strongly the season goes with the summer.
Error is measured leaving out whole seasons, and using earlier seasons only.

Usage: python3 pipeline/ahl_backtest.py  (prints; writes nothing)
"""
import json
import math
import pathlib
import sys

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import playermodel as pm  # noqa: E402
import prospects as prmod  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
H = 4
FIRST = 20082009
CHL, EUR = {"OHL", "WHL", "QMJHL"}, {"KHL", "SHL", "Liiga", "NL", "Czechia", "DEL"}
KIND = lambda g: "CHL" if g in CHL else "Europe" if g in EUR else g if g in ("AHL", "NCAA", "USHL") else "other"
SETTLES = [(19, .12), (20, .14), (21, .18), (22, .18), (23, .15), (99, .12)]


def cv_of(total, age):                       # app.js, develop(): the spread of one summer's move
    sp = min(6, 5.75 * max(total, .5) ** -.57)
    return math.sqrt((1 + sp * sp) ** next(v for a, v in SETTLES if age < a) - 1)


def build():
    players, teams, panel, tgp, _ = pm.load_all()
    draft = json.loads((ROOT / "data" / "raw" / "history" / "draft.json").read_text())
    slot = {d["playerId"]: d.get("overallPickNumber") for d in draft if d.get("playerId")}
    last, dr, out = pm.LAST_FULL, prmod.DRAFTS, []
    for i, t0 in enumerate(pm.SEASONS[:-2]):
        t1 = pm.SEASONS[i + 1]
        if t1 < FIRST or pm.SEASONS[i + 2] > last:
            continue
        pm.LAST_FULL, prmod.DRAFTS = t0, range(2000, t0 // 10000 + 1)
        models = prmod.fit(prmod.training_rows(players, panel, draft))
        pm.LAST_FULL = last
        ahead = [s for s in pm.SEASONS[i + 2:i + 2 + H] if s <= last]
        for pid, p in players.items():
            pid = int(pid)
            if p["pos"] == "G" or not p.get("birth"):
                continue
            g, age, hist = "D" if p["pos"] == "D" else "F", pm.age_at(p["birth"], t0), panel.get(pid, {})
            if age is None or age + 1 >= 26 or prmod.nhl_gp_before(hist, t1) >= 82:
                continue
            a, b = prmod.main_league(p, t0), prmod.main_league(p, t1)
            if not a or a[1] < 10 or not b or b[1] < 25:
                continue
            f = prmod.predict(models, g, age, math.log(min(slot.get(pid) or 234, 234)), a[0], a[2] / a[1], prmod.nhl_gp_before(hist, t1))
            ys = [hist[s]["ps82"] if s in hist else 0.0 for s in ahead]
            out.append(dict(season=t1, pid=pid, name=p["last"], g=g, age=age + 1, lg=KIND(b[0]), gp=b[1], ppg=b[2] / b[1], tot=float(f[:10].sum()),
                            m0=float(f[1:1 + len(ahead)].sum()), y=float(sum(ys)), n=len(ahead), cv=cv_of(float(f[1:11].sum()), age + 1), nhl=hist[t1]["gp"] if t1 in hist else 0))
        print(t1, len(out), flush=True)
    prmod.DRAFTS = dr
    for r in out:                            # the surprise: against everybody in that league and position up to that season
        r["z"] = None
    for lg in sorted({r["lg"] for r in out}):
        for g in "FD":
            l = [r for r in out if r["lg"] == lg and r["g"] == g]
            for t in sorted({r["season"] for r in l}):
                tr = [r for r in l if r["season"] <= t]
                if len(tr) < 60:
                    continue
                X = lambda d: np.array([[1, math.log1p(r["tot"]), r["age"], r["age"] ** 2] for r in d])
                b = np.linalg.lstsq(X(tr), np.array([r["ppg"] for r in tr]), rcond=None)[0]
                sd = np.std(np.array([r["ppg"] for r in tr]) - X(tr) @ b)
                for r in [r for r in l if r["season"] == t]:
                    r["res"] = float(r["ppg"] - (X([r]) @ b)[0]); r["sd"] = float(sd); r["z"] = max(-3, min(3, r["res"] / sd))
    return [r for r in out if r["z"] is not None]


def test(rows, label):
    A = lambda k: np.array([r[k] for r in rows], float)
    y, m, z, cv, s = A("y"), A("m0"), A("z"), A("cv"), A("season")
    X0, X1 = m[:, None], np.column_stack([m, m * cv * z])
    fit = lambda X, i: np.linalg.lstsq(X[i], y[i], rcond=None)[0]
    us = np.unique(s); e = {"loso": [np.zeros(len(y)), np.zeros(len(y))], "fwd": [np.full(len(y), np.nan), np.full(len(y), np.nan)]}
    for j, X in enumerate((X0, X1)):
        for n, u in enumerate(us):
            te = s == u; e["loso"][j][te] = y[te] - X[te] @ fit(X, ~te)
            if n >= 4:
                e["fwd"][j][te] = y[te] - X[te] @ fit(X, s < u)
    rng, b = np.random.default_rng(3), fit(X1, np.ones(len(y), bool)); boot = []
    for _ in range(600):
        pick = np.concatenate([np.flatnonzero(s == u) for u in rng.choice(us, len(us))]); c = np.linalg.lstsq(X1[pick], y[pick], rcond=None)[0]; boot.append(c[1] / c[0])
    r = lambda v: float(np.sqrt(np.nanmean(v ** 2)))
    win = sum(np.nansum(e["loso"][1][s == u] ** 2) < np.nansum(e["loso"][0][s == u] ** 2) for u in us)
    print(f"{label:26s} n={len(y):5d} | error {r(e['loso'][0]):.3f} -> {r(e['loso'][1]):.3f} ({100 * (r(e['loso'][1]) / r(e['loso'][0]) - 1):+.1f}%), better in {win}/{len(us)} seasons | earlier seasons only {r(e['fwd'][0]):.3f} -> {r(e['fwd'][1]):.3f} | rho {b[1] / b[0]:.2f} (90%: {np.quantile(boot, .05):.2f} to {np.quantile(boot, .95):.2f}) | m0 x {b[0]:.2f}")
    return b[1] / b[0]


if __name__ == "__main__":
    rows = build()
    pathlib.Path("/tmp/ahl_bt.json").write_text(json.dumps(rows))
    print()
    for lg in ("AHL", "CHL", "NCAA", "Europe", "USHL", "other"):
        l = [r for r in rows if r["lg"] == lg]
        if len(l) > 300:
            test(l, lg)
    a = [r for r in rows if r["lg"] == "AHL"]
    for lab, f in (("AHL forwards", lambda r: r["g"] == "F"), ("AHL defencemen", lambda r: r["g"] == "D"), ("AHL under 22", lambda r: r["age"] < 22), ("AHL 22 and over", lambda r: r["age"] >= 22), ("AHL, no NHL games in t1", lambda r: r["nhl"] == 0), ("AHL, 50+ games", lambda r: r["gp"] >= 50)):
        test([r for r in a if f(r)], lab)
    print("\nAHL by how the season went (z): forecast -> did, per player over", H, "seasons")
    for lo, hi in ((-3.1, -1), (-1, -.33), (-.33, .33), (.33, 1), (1, 2), (2, 3.1)):
        l = [r for r in a if lo <= r["z"] < hi]; print(f"  {lo:+.2f} to {hi:+.2f}: n={len(l):4d}  {np.mean([r['m0'] for r in l]):.2f} -> {np.mean([r['y'] for r in l]):.2f}")
    for g in "FD":
        l = [r for r in a if r["g"] == g]; print(g, "spread of the surprise", round(float(np.std([r["res"] for r in l])), 3), "average games", round(float(np.mean([r["gp"] for r in l])), 1), "average rate", round(float(np.mean([r["ppg"] for r in l])), 3))
