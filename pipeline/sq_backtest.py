"""Weights for blending 5-on-5 shot quality into player values, from a backtest
that uses the site's own projection model, refit each time with only the
seasons before the one being predicted (no peeking).

For each season t1 from 2016-17 to 2025-26 (t0 = the season before):
  1. Refit the point-share projection model on seasons up to t0 and project
     every player's next-season value (point shares above replacement).
  2. Each player's shot-quality ratings through t0 (offense and defense, xG per
     60 at 5-on-5, three seasons weighted 5:4:3 by minutes) times his recent
     5-on-5 minutes per season = expected goals he adds or prevents.
  3. Sum both over the players who played for each team in t1 (split by games
     for traded players), and predict the team's goal differential per 82.

Model A: GD ~ projected value.  Model B: GD ~ projected value + offense + defense.
Compared by leave-one-season-out error and a paired bootstrap. In model B the
ratio of the offense (defense) coefficient to the projection coefficient is how
many point shares one expected goal is worth beyond what the projection
already counts; players.py uses those ratios.

Writes data/derived/sq_weights.json.
"""
import json
import pathlib
import sys

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import playermodel as pm  # noqa: E402
import pointshares as ps  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "derived" / "sq_weights.json"
W3 = (5, 4, 3)


def minutes_per82(D):
    """5-on-5 minutes per 82 games for each player-season. A season's games are
    counted from its total minutes, so games with no shift charts (and the part
    of this season still to come) don't read as missed games."""
    per_team_game = []
    tot = {}
    for sn, blk in D["seasons"].items():
        ms = [v[0] for v in blk["players"].values()]
        teams = {v[3] for v in blk["players"].values()}
        tot[sn] = (sum(ms), len(teams))
    full = [t / (n * 82) for sn, (t, n) in tot.items() if sn in ("20152016", "20162017", "20172018", "20182019", "20212022", "20222023", "20232024", "20252026")]
    m = float(np.median(full))                         # skater 5v5 minutes per team-game
    out = {}
    for sn, (t, n) in tot.items():
        games = t / (n * m)                            # effective games per team with shift data
        out[sn] = {pid: v[0] * 82 / games for pid, v in D["seasons"][sn]["players"].items()}
    return out


def debuts(M):
    """First season with 5-on-5 minutes, per player."""
    out = {}
    for sn in sorted(M):
        for pid, m in M[sn].items():
            if m > 0 and pid not in out:
                out[pid] = int(sn)
    return out


def sq_inputs(M, R, pid, t0, seasons, debut, partial=None):
    """(offense rating, defense rating, 5v5 minutes per 82) from the three
    seasons through t0, weighted 5:4:3 (ratings also by minutes). Seasons
    missed through injury count as zero minutes; seasons before his NHL debut
    don't count at all, so a first-year regular isn't read as a part-timer.
    partial: {season: share played} for a season still under way, which then
    counts for that share of its weight."""
    i0 = seasons.index(t0)
    first = debut.get(str(pid), 10 ** 9)
    no = nd = den = mw = wsum = 0.0
    for w, s in zip(W3, seasons[max(0, i0 - 2): i0 + 1][::-1]):
        if s < first:
            continue
        w = w * (partial or {}).get(s, 1.0)
        m = M[str(s)].get(str(pid), 0.0)
        rr = R.get(str(s), {}).get(str(pid))
        wsum += w
        mw += w * m
        if rr and m > 0:
            no += w * m * rr[0]; nd += w * m * rr[1]; den += w * m
    if den <= 0:
        return 0.0, 0.0, 0.0
    return no / den, nd / den, mw / wsum


def split_keep(dd, ys, A):
    """Projection weight for players under 23.5 and the rest, with shot quality in."""
    X = np.array([[1.0, d["young"], d["ps"] - d["young"], d["off"], d["def"]] for d in dd])
    b = np.linalg.lstsq(X, ys, rcond=None)[0]
    cov = np.sum((ys - X @ b) ** 2) / (len(ys) - 5) * np.linalg.inv(X.T @ X)
    return {"young": [round(float(b[1] / A), 3), round(float(np.sqrt(cov[1, 1]) / A), 3)],
            "older": [round(float(b[2] / A), 3), round(float(np.sqrt(cov[2, 2]) / A), 3)]}


def aging_check(cv, dd, e_plain, rng):
    """Same model with each player's ratings moved along the age curve to the
    season predicted: does it predict better?"""
    e_aged = cv(dd, ["ps", "aoff", "adef"])
    i = rng.integers(0, len(dd), (2000, len(dd)))
    better = float(np.mean(((e_plain ** 2)[i] - (e_aged ** 2)[i]).mean(1) > 0))
    return {"cv_rmse_plain": round(float(np.sqrt(np.mean(e_plain ** 2))), 2), "cv_rmse_aged": round(float(np.sqrt(np.mean(e_aged ** 2))), 2),
            "share_better": round(better, 3)}


def survival(players, panel, last_full):
    """Chance a skater who played 20+ games at age a plays NHL games the next season."""
    num, den = {}, {}
    for pid, hist in panel.items():
        p = players.get(str(pid))
        if not p or not p.get("birth") or pm.psmod.group(p["pos"]) == "G":
            continue
        for s, r in hist.items():
            if r.get("gp", 0) < 20 or s >= last_full or s < 20052006:
                continue
            nxt = pm.SEASONS[pm.IDX[s] + 1]
            a = int(round(pm.age_at(p["birth"], s)))
            a = min(max(a, 19), 40)
            den[a] = den.get(a, 0) + 1
            num[a] = num.get(a, 0) + (1 if hist.get(nxt, {}).get("gp", 0) > 0 else 0)
    return {a: round(num[a] / den[a], 3) for a in sorted(den) if den[a] >= 30}


H_MAX = 4
LAG = 0.83          # the 5:4:3 window sits this many seasons before its last season, on average


def aging_fit(D, R, players, seasons, upto):
    """Season-to-season change in each rating by age (players with 300+ 5v5
    minutes both seasons, weighted by minutes), as a quadratic in age, from
    pairs of full seasons ending no later than `upto`."""
    X, Yo, Yd, W = [], [], [], []
    for s0, s1 in zip(seasons, seasons[1:]):
        if s1 > upto or s1 == seasons[-1]:
            continue
        a, b = D["seasons"][str(s0)]["players"], D["seasons"][str(s1)]["players"]
        for pid, v0 in a.items():
            v1 = b.get(pid)
            r0, r1 = R[str(s0)].get(pid), R[str(s1)].get(pid)
            p = players.get(pid)
            if not v1 or v0[0] < 300 or v1[0] < 300 or not r0 or not r1 or not p or not p.get("birth"):
                continue
            X.append(pm.age_at(p["birth"], s0)); Yo.append(r1[0] - r0[0]); Yd.append(r1[1] - r0[1])
            W.append(2 / (1 / v0[0] + 1 / v1[0]))
    X, W = np.array(X), np.sqrt(np.array(W))
    A = np.column_stack([np.ones(len(X)), X - 25, (X - 25) ** 2]) * W[:, None]
    return (np.linalg.lstsq(A, np.array(Yo) * W, rcond=None)[0], np.linalg.lstsq(A, np.array(Yd) * W, rcond=None)[0])


def aged(fit, age0, h):
    """Expected change in (offense, defense) rating from the window's middle to h seasons ahead."""
    out = np.zeros(2)
    for k, w in [(-1, LAG)] + [(k, 1.0) for k in range(h)]:
        a = min(max(age0 + k, 19), 36)
        z = np.array([1.0, a - 25, (a - 25) ** 2])
        out += w * np.array([fit[0] @ z, fit[1] @ z])
    return out


def main():
    D = json.loads((ROOT / "data" / "derived" / "defense.json").read_text())
    R = D["ratings"][str(int(D["lambda"]))]
    M = minutes_per82(D)
    debut = debuts(M)
    seasons = sorted(int(s) for s in D["seasons"])
    players, teams, panel, tgp, _ = pm.load_all()
    rows = ps.compute(*ps.load())
    team_res = {(t["teamFullName"], t["seasonId"]): t for t in teams}
    full_last, fit_last = pm.LAST_FULL, pm.FIT_LAST
    gp_tot = {}
    for r in rows:
        gp_tot[(r["pid"], r["season"])] = gp_tot.get((r["pid"], r["season"]), 0) + r["gp"]
    data = {h: [] for h in range(1, H_MAX + 1)}
    for t0 in seasons:
        if seasons.index(t0) < 1 or t0 >= full_last:
            continue
        # 1. projection model refit with only seasons up to t0
        pm.LAST_FULL = t0
        pm.FIT_LAST = pm.SEASONS[pm.IDX[t0] - 1]
        models = pm.fit(pm.training_rows(players, panel))
        agefit = aging_fit(D, R, players, seasons, t0)
        proj, ages = {}, {}
        for pid, hist in panel.items():
            if t0 not in hist and pm.SEASONS[pm.IDX[t0] - 1] not in hist:
                continue
            p = players[str(pid)]
            age = pm.age_at(p["birth"], t0)
            if age is None:
                continue
            wps, wgp, hr = pm.features(hist, t0, age)
            ages[pid] = age
            proj[pid] = pm.predict(models, pm.psmod.group(p["pos"]), wps, wgp, age, hr)[0]
        sq = {}
        for h in range(1, H_MAX + 1):
            t1 = pm.SEASONS[pm.IDX[t0] + h]
            if t1 > full_last:
                break
            by_team = {}
            for r in rows:
                if r["season"] != t1 or r["gp"] <= 0 or (r["team"], t1) not in team_res:
                    continue
                share = r["gp"] / max(1, gp_tot[(r["pid"], t1)])
                o = by_team.setdefault((r["team"], t1), {"ps": 0.0, "off": 0.0, "def": 0.0, "young": 0.0, "aoff": 0.0, "adef": 0.0})
                pr = proj.get(r["pid"])
                o["ps"] += share * (float(pr[h - 1]) if pr is not None else 0.0)
                if pr is not None and ages[r["pid"]] < 23.5:
                    o["young"] += share * float(pr[h - 1])
                if r["grp"] != "G":
                    if r["pid"] not in sq:
                        sq[r["pid"]] = sq_inputs(M, R, r["pid"], t0, seasons, debut)
                    xo, xd, mins = sq[r["pid"]]
                    o["off"] += share * xo * mins / 60
                    o["def"] += share * xd * mins / 60
                    ag = aged(agefit, ages[r["pid"]], h) if mins > 0 and r["pid"] in ages else np.zeros(2)
                    o["aoff"] += share * (xo + ag[0]) * mins / 60
                    o["adef"] += share * (xd + ag[1]) * mins / 60
            for key, o in by_team.items():
                res = team_res[key]
                if res["gamesPlayed"] >= 48:
                    data[h].append({"season": t1, "gd": (res["goalsFor"] - res["goalsAgainst"]) * 82 / res["gamesPlayed"], **o})
        print(t0, {h: len(v) for h, v in data.items()}, flush=True)
    pm.LAST_FULL, pm.FIT_LAST = full_last, fit_last

    def cv(dd, cols):
        errs = []
        for s in sorted({d["season"] for d in dd}):
            tr = [d for d in dd if d["season"] != s]; te = [d for d in dd if d["season"] == s]
            X = np.array([[1.0] + [d[c] for c in cols] for d in tr]); y = np.array([d["gd"] for d in tr])
            b = np.linalg.lstsq(X, y, rcond=None)[0]
            errs += list(np.array([d["gd"] for d in te]) - np.array([[1.0] + [d[c] for c in cols] for d in te]) @ b)
        return np.array(errs)

    rng = np.random.default_rng(7)
    out = {"horizons": {}, "survival": survival(players, panel, full_last),
           "note": "keep = weight on the projection, w_off/w_def = point shares per expected goal, all in the projection-only model's units"}
    for h, dd in data.items():
        if len(dd) < 150:
            continue
        ys = np.array([d["gd"] for d in dd])
        eA, eB, eD = cv(dd, ["ps"]), cv(dd, ["ps", "off", "def"]), cv(dd, ["ps", "def"])
        X = np.array([[1.0, d["ps"], d["off"], d["def"]] for d in dd])
        b = np.linalg.lstsq(X, ys, rcond=None)[0]
        A = np.linalg.lstsq(X[:, :2], ys, rcond=None)[0][1]
        res = ys - X @ b
        yg = np.array([d["young"] / max(d["ps"], 1e-6) for d in dd])
        Xy = np.column_stack([X, yg])
        by = np.linalg.lstsq(Xy, ys, rcond=None)[0]
        se_y = float(np.sqrt(np.sum((ys - Xy @ by) ** 2) / (len(ys) - 5) * np.linalg.inv(Xy.T @ Xy)[4, 4]))
        boot, gain = [], []
        for _ in range(2000):
            i = rng.integers(0, len(dd), len(dd))
            bb = np.linalg.lstsq(X[i], ys[i], rcond=None)[0]
            aa = np.linalg.lstsq(X[i][:, :2], ys[i], rcond=None)[0][1]
            boot.append((bb[1] / aa, bb[2] / aa, bb[3] / aa))
            gain.append(np.mean(eA[i] ** 2 - eB[i] ** 2))
        boot = np.array(boot)
        ci = lambda k: [round(float(np.percentile(boot[:, k], 5)), 3), round(float(np.percentile(boot[:, k], 95)), 3)]
        out["horizons"][str(h)] = {
            "team_seasons": len(dd), "seasons": [min(d["season"] for d in dd), max(d["season"] for d in dd)],
            "cv_rmse": {"projection": round(float(np.sqrt(np.mean(eA ** 2))), 2), "projection+def": round(float(np.sqrt(np.mean(eD ** 2))), 2),
                        "projection+off+def": round(float(np.sqrt(np.mean(eB ** 2))), 2)},
            "cv_r2": {"projection": round(float(1 - np.mean(eA ** 2) / np.var(ys)), 3), "projection+def": round(float(1 - np.mean(eD ** 2) / np.var(ys)), 3),
                      "projection+off+def": round(float(1 - np.mean(eB ** 2) / np.var(ys)), 3)},
            "share_better": round(float(np.mean(np.array(gain) > 0)), 3),
            "coef_projection_only": round(float(A), 3),
            "coef": {"projection": round(float(b[1]), 3), "off": round(float(b[2]), 3), "def": round(float(b[3]), 3)},
            "keep": round(float(b[1] / A), 3), "w_off": round(float(b[2] / A), 3), "w_def": round(float(b[3] / A), 3),
            "young_share_effect": [round(float(by[4]), 1), round(se_y, 1)],
            "keep_by_age": split_keep(dd, ys, A),
            "aged_ratings": aging_check(cv, dd, eB, rng),
            "keep_90ci": ci(0), "w_off_90ci": ci(1), "w_def_90ci": ci(2),
        }
    # one set of weights for every season: horizons pooled by precision
    hz = out["horizons"].values()
    pooled = {}
    for k in ("keep", "w_off", "w_def"):
        se = [max(1e-6, (v[k + "_90ci"][1] - v[k + "_90ci"][0]) / 3.29) for v in hz]
        wts = [1 / e ** 2 for e in se]
        pooled[k] = round(sum(w * v[k] for w, v in zip(wts, hz)) / sum(wts), 3)
    pooled["share_better_h1"] = out["horizons"]["1"]["share_better"]
    out["pooled"] = pooled
    fit = aging_fit(D, R, players, seasons, full_last)
    out["aging_curve"] = {str(a): [round(float(fit[0] @ [1, a - 25, (a - 25) ** 2]), 4), round(float(fit[1] @ [1, a - 25, (a - 25) ** 2]), 4)]
                          for a in range(19, 37, 2)}
    print(json.dumps(out, indent=1))
    OUT.write_text(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
