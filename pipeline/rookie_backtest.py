"""Do first-year players belong in a team's strength on paper?

`roster_strength` (players.py) rates each team by projections made from finished
seasons, so a player in his first NHL season adds nothing to it. This tests, on
past seasons and without peeking, whether adding what those players were
forecast to do predicts the season better.

For each season t1 (t0 = the season before), everything is refit with only the
seasons through t0:
  base   projections of the players with an NHL record + shot quality, summed
         over the players who played for each team in t1 (as sq_backtest.py),
         goalies at GOALIE_CREDIT as on the site
  rk     forecasts (prospects.py: league, points per game, draft slot, age) of
         that team's players with no NHL season in the last two
  part   for everyone else under 82 NHL games: what the site's blend of forecast
         and NHL record adds to his NHL projection
  n      how many players with no NHL season in the last two it used
Each player counts for the share of his games he played for that team, and only
if he played MIN_GP of them, because the site rates the players a team has kept,
not every call-up. The last test counts only first-year players forecast to be
regulars (known before the season, so no call-ups of a losing team), with a
weight of their own and at the same weight as everyone else. Compared by leave-one-season-out error, by error when only
earlier seasons are used, and by resampling whole seasons.

Result (Dec 31, 2026; 524 team-seasons 2009-10 to 2025-26, 314 with shot
quality): no. Error 37.07 goals per 82 without them; 37.2 with every first-year
player's forecast; 37.04 to 37.07 with the good ones at everyone's weight (better
in half the seasons). The players themselves do what they were forecast to and a
little more, so their own ratings stand. The number of first-year players a team
used does predict (about -5 goals each), but only because losing and hurt teams
call players up: it isn't known when the odds are made. So the odds leave them out.

Usage: python3 pipeline/rookie_backtest.py [first season]  (prints; writes nothing)
"""
import json
import math
import pathlib
import sys

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import playermodel as pm  # noqa: E402
import pointshares as ps  # noqa: E402
import prospects as prmod  # noqa: E402
import sq_backtest as sqb  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
GOALIE_CREDIT = 0.3
FIRST = int(sys.argv[1]) if len(sys.argv) > 1 else 20092010        # first season predicted
GPS = (1, 10, 20, 41)
LIMS = (0.65, 1, 1.5, 2, 2.5)                                      # forecast point shares above a call-up (0.65: about a fourth-line forward)


def build():
    D = json.loads((ROOT / "data" / "derived" / "defense.json").read_text())
    R = D["ratings"][str(int(D["lambda"]))]
    M = sqb.minutes_per82(D); deb = sqb.debuts(M); ss = sorted(int(s) for s in D["seasons"])
    players, teams, panel, tgp, _ = pm.load_all()
    draft = json.loads((ROOT / "data" / "raw" / "history" / "draft.json").read_text())
    slot = {d["playerId"]: d.get("overallPickNumber") for d in draft if d.get("playerId")}
    rows = ps.compute(*ps.load())
    res = {(t["teamFullName"], t["seasonId"]): t for t in teams}
    gp_tot = {}
    for r in rows:
        gp_tot[(r["pid"], r["season"])] = gp_tot.get((r["pid"], r["season"]), 0) + r["gp"]
    last, fl, dr = pm.LAST_FULL, pm.FIT_LAST, prmod.DRAFTS
    out, who = [], []
    for t0 in pm.SEASONS:
        i = pm.IDX[t0]
        if i + 1 >= len(pm.SEASONS):
            break
        t1 = pm.SEASONS[i + 1]
        if t1 < FIRST or t1 > last:
            continue
        pm.LAST_FULL, pm.FIT_LAST, prmod.DRAFTS = t0, pm.SEASONS[i - 1], range(2000, t0 // 10000 + 1)
        models = pm.fit(pm.training_rows(players, panel))
        pmod = prmod.fit(prmod.training_rows(players, panel, draft))
        prev, memo, by = pm.SEASONS[i - 1], {}, {}

        def rate(pid):
            p, h = players[str(pid)], {s: r for s, r in panel.get(pid, {}).items() if s <= t0}
            grp, age = pm.psmod.group(p["pos"]), pm.age_at(p["birth"], t0)
            if age is None:
                return None
            seen, proj = t0 in h or prev in h, 0.0
            if seen:
                w, g, hr = pm.features(h, t0, age)
                proj = float(pm.predict(models, grp, w, g, age, hr)[0, 0])
            gp, fc = sum(r["gp"] for r in h.values()), None
            if grp != "G" and gp < 82 and age + 1 < 27:
                ml = prmod.main_league(p, t0)
                if ml and ml[1] >= 10:
                    fc = float(prmod.predict(pmod, grp, age, math.log(min(slot.get(pid) or 234, 234)), ml[0], ml[2] / ml[1], gp)[0])
            xo = xd = 0.0
            if grp != "G" and t0 in ss:
                o, d, m = sqb.sq_inputs(M, R, pid, t0, ss, deb)
                xo, xd = o * m / 60, d * m / 60
            return grp, proj * (GOALIE_CREDIT if grp == "G" else 1), seen, gp, fc, xo, xd, age
        for r in rows:
            if r["season"] != t1 or r["gp"] <= 0 or (r["team"], t1) not in res:
                continue
            pid = r["pid"]
            if pid not in memo:
                memo[pid] = rate(pid)
            v = memo[pid]
            if v is None:
                continue
            grp, proj, seen, gp, fc, xo, xd, age = v
            share = r["gp"] / max(1, gp_tot[(pid, t1)])
            o = by.setdefault(r["team"], dict(ps=0.0, off=0.0, df=0.0, **{f"{k}{m}": 0.0 for k in ("rk", "part", "n") for m in GPS}, rkg=0.0, partg=0.0, ng=0.0))
            o["ps"] += share * proj; o["off"] += share * xo; o["df"] += share * xd
            if grp == "G":
                continue
            part = max(0.0, (1 - gp / 82) * (fc - proj)) if seen and fc is not None else 0.0
            for m in GPS:
                if r["gp"] >= m:
                    if not seen:
                        o[f"n{m}"] += share; o[f"rk{m}"] += share * (fc or 0.0)
                    o[f"part{m}"] += share * part
            z = r["gp"] / res[(r["team"], t1)]["gamesPlayed"]
            if not seen:
                o["ng"] += z; o["rkg"] += z * (fc or 0.0)
                a = panel[pid].get(t1)
                who.append((t1, r["team"], pid, players[str(pid)]["last"], fc, a["ps82"], a["gp"], grp, age))
            o["partg"] += z * part
        for team, o in by.items():
            t = res[(team, t1)]
            if t["gamesPlayed"] >= 48:
                out.append(dict(season=t1, team=team, gd=(t["goalsFor"] - t["goalsAgainst"]) * 82 / t["gamesPlayed"], pts=t["points"] * 82 / t["gamesPlayed"], sq=t0 in ss[1:], **o))
        print(t1, len(out), flush=True)
    pm.LAST_FULL, pm.FIT_LAST, prmod.DRAFTS = last, fl, dr
    return out, who


def fitp(tr, te, cols, y="gd"):
    X = lambda dd: np.array([[1.0] + [c(d) if callable(c) else d[c] for c in cols] for d in dd])
    b = np.linalg.lstsq(X(tr), np.array([d[y] for d in tr]), rcond=None)[0]
    return np.array([d[y] for d in te]) - X(te) @ b, b


def report(dd, base, alts, label):
    ss = sorted({d["season"] for d in dd}); rng = np.random.default_rng(5)
    loso = lambda cols: np.concatenate([fitp([d for d in dd if d["season"] != s], [d for d in dd if d["season"] == s], cols)[0] for s in ss])
    fwd = lambda cols: np.concatenate([fitp([d for d in dd if d["season"] < s], [d for d in dd if d["season"] == s], cols)[0] for s in ss[4:]])
    seas = np.array([d["season"] for s in ss for d in dd if d["season"] == s]); sf = seas[np.isin(seas, ss[4:])]
    e0, f0 = loso(base), fwd(base); var = np.var([d["gd"] for d in dd])
    print(f"\n{label}: {len(dd)} team-seasons {ss[0]}-{ss[-1]} | base rmse {np.sqrt(np.mean(e0**2)):.2f} r2 {1 - np.mean(e0**2) / var:.3f} | forward {np.sqrt(np.mean(f0**2)):.2f}")
    for name, cols in alts.items():
        e, f = loso(cols), fwd(cols)
        def better(a, b, sea):
            u = np.unique(sea); g = np.array([np.sum(a[sea == s] ** 2 - b[sea == s] ** 2) for s in u]); i = rng.integers(0, len(u), (4000, len(u)))
            return float(np.mean(g[i].sum(1) > 0)), int((g > 0).sum()), len(u)
        b = fitp(dd, dd, cols)[1]; p1, w1, n1 = better(e0, e, seas); p2, w2, n2 = better(f0, f, sf)
        print(f"  {name:34s} rmse {np.sqrt(np.mean(e**2)):.2f} ({np.sqrt(np.mean(e**2)) - np.sqrt(np.mean(e0**2)):+.2f}), better in {w1}/{n1} seasons, {100 * p1:.0f}% of resamples | forward {np.sqrt(np.mean(f**2)):.2f} ({np.sqrt(np.mean(f**2)) - np.sqrt(np.mean(f0**2)):+.2f}), {w2}/{n2}, {100 * p2:.0f}% | coef {[round(float(x), 2) for x in b[1:]]}")


if __name__ == "__main__":
    dd, who = build()
    good = {}
    for t1, team, pid, name, fc, did, gp, grp, age in who:
        for lim in LIMS:
            if (fc or 0) >= lim:
                good[(t1, team, lim)] = good.get((t1, team, lim), 0.0) + fc
    for d in dd:
        for lim in LIMS:
            d[f"g{lim}"] = good.get((d["season"], d["team"], lim), 0.0)
    alts = lambda base: {**{f"+{'+'.join(k)} ({m}+ games)": base + [f"{x}{m}" for x in k] for k in (["rk"], ["part"], ["rk", "part"], ["n"], ["rk", "n"]) for m in GPS},
                         **{f"forecast {lim}+, own weight": base + [f"g{lim}"] for lim in LIMS},
                         **{f"forecast {lim}+, everyone's weight": [lambda d, k=f"g{lim}": d["ps"] + d[k]] + base[1:] for lim in LIMS}}
    report(dd, ["ps"], alts(["ps"]), "Projections only")
    report([d for d in dd if d["sq"]], ["ps", "off", "df"], alts(["ps", "off", "df"]), "With shot quality (the site's)")
    f = np.array([(w[4], w[5]) for w in who if w[4] is not None])
    print("\nforecast against what they did (players who played):", ", ".join(f"{lo}-{hi}: {f[m, 0].mean():.2f} -> {f[m, 1].mean():.2f} (n={m.sum()})" for lo, hi in ((0, 0.3), (0.3, 0.65), (0.65, 1), (1, 1.5), (1.5, 2.5), (2.5, 9)) for m in [(f[:, 0] >= lo) & (f[:, 0] < hi)]))
