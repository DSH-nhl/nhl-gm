"""Does on-ice defensive impact add anything beyond point shares?

Team-level backtest. For each team-season t+1 (2022-23 to 2025-26), predict its
goal differential per 82 games from its players' PREVIOUS-season ratings,
weighted by the minutes each player actually played for it in t+1 (so the
test measures the ratings, not roster forecasting):

  PS  = sum of (point shares per minute in t) x minutes in t+1, skaters + goalies
  DEF = sum of (defensive impact in t, xG per 60) x 5-on-5 minutes in t+1 / 60
  OFF = same with offensive impact

Models are compared by leave-one-season-out prediction error. The coefficient
on DEF in the PS + DEF model is the extra goal differential per expected goal
prevented that point shares don't already capture, which is what gets added
to player values (converted to point shares with the PS coefficient), so
nothing is counted twice.

Usage: python pipeline/defense_backtest.py [lambda]
Writes data/derived/defense_backtest.json.
"""
import json
import pathlib
import sys

import numpy as np

MULTI = False
ERRS = {}

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import pointshares as ps  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "derived" / "defense_backtest.json"
MIN_PRIOR = 200.0        # minutes in t needed to use a player's own rate
WEIGHTS = (5, 4, 3)      # most recent prior season first, like the projection model


def main():
    D = json.loads((ROOT / "data" / "derived" / "defense.json").read_text())
    global MULTI
    lam = sys.argv[1] if len(sys.argv) > 1 and sys.argv[1] != "multi" else str(int(D["lambda"]))
    MULTI = "multi" in sys.argv
    R = D["ratings"][lam]
    toi5 = {s: {int(p): v[0] for p, v in d["players"].items()} for s, d in D["seasons"].items()}
    players, teams = ps.load()
    rows = ps.compute(players, teams)
    st = ps.season_table(rows)
    seasons = sorted(int(s) for s in D["seasons"])
    team_res = {(t["teamFullName"], t["seasonId"]): t for t in teams}

    # per-minute point-share rates by player-season; call-up rate for players without enough minutes
    rate = {k: v["ps"] / v["toi"] for k, v in st.items() if v["toi"] >= MIN_PRIOR}
    low = {}
    for s in seasons:
        for g in ("F", "D", "G"):
            xs = [v["ps"] / v["toi"] for k, v in st.items() if k[1] == s and v["grp"] == g and 0 < v["toi"] < MIN_PRIOR]
            low[(s, g)] = float(np.median(xs)) if xs else 0.0

    def prior(pid, t0, field):
        """Minutes-weighted rate over up to three seasons ending t0 (weights 5:4:3)."""
        i0 = seasons.index(t0)
        num = den = 0.0
        for w, s in zip(WEIGHTS, seasons[max(0, i0 - 2): i0 + 1][::-1]):
            v = st.get((pid, s))
            if v and v["toi"] > 0:
                num += w * v[field]; den += w * v["toi"]
        return num / den if den >= MIN_PRIOR * 5 else None

    def prior_rapm(pid, t0, i):
        i0 = seasons.index(t0)
        num = den = 0.0
        for w, s in zip(WEIGHTS, seasons[max(0, i0 - 2): i0 + 1][::-1]):
            rr = R.get(str(s), {}).get(str(pid)); m = toi5.get(str(s), {}).get(pid, 0.0)
            if rr and m > 0:
                num += w * m * rr[i]; den += w * m
        return num / den if den > 0 else None

    data = []
    for t0, t1 in zip(seasons, seasons[1:]):
        by_team = {}
        for r in rows:
            if r["season"] != t1 or r["toi"] <= 0:
                continue
            key = (r["team"], t1)
            if key not in team_res:
                continue
            o = by_team.setdefault(key, {"ps": 0.0, "def": 0.0, "off": 0.0, "ops": 0.0, "dps": 0.0, "gps": 0.0})
            pid, g = r["pid"], r["grp"]
            if MULTI:
                pr = prior(pid, t0, "ps")
                rt = pr if pr is not None else low[(t0, g)]
                parts = {f: prior(pid, t0, f) for f in ("ops", "dps", "gps")}
            else:
                prev = st.get((pid, t0))
                rt = rate.get((pid, t0), low[(t0, g)])
                ok = prev and prev["toi"] >= MIN_PRIOR
                parts = {f: (prev[f] / prev["toi"] if ok else None) for f in ("ops", "dps", "gps")}
            o["ps"] += rt * r["toi"]
            if parts["ops"] is not None:
                for f in ("ops", "dps", "gps"):
                    o[f] += parts[f] * r["toi"]
            else:
                o["ops" if g != "G" else "gps"] += rt * r["toi"]
            if g != "G":
                tot1 = st.get((pid, t1), {}).get("toi", 0) or 1
                m5 = toi5.get(str(t1), {}).get(pid, 0.0) * (r["toi"] / tot1)     # this team's share of his 5v5 minutes
                if MULTI:
                    ro, rd = prior_rapm(pid, t0, 0), prior_rapm(pid, t0, 1)
                else:
                    rr = R.get(str(t0), {}).get(str(pid)); ro, rd = (rr if rr else (None, None))
                if ro is not None:
                    o["off"] += ro * m5 / 60
                    o["def"] += rd * m5 / 60
        for key, o in by_team.items():
            res = team_res[key]
            gd = (res["goalsFor"] - res["goalsAgainst"]) * 82 / res["gamesPlayed"]
            data.append({"season": t1, "team": key[0], "gd": gd, "gp": res["gamesPlayed"], **o})
    full = [d for d in data if d["gp"] >= 48]          # full seasons incl. the shortened 2019-20 and 2020-21; not the current one
    print("team-seasons:", len(full), "| partial-season teams:", len(data) - len(full))

    def cv(cols):
        errs, ys = [], []
        for s in sorted({d["season"] for d in full}):
            tr = [d for d in full if d["season"] != s]
            te = [d for d in full if d["season"] == s]
            X = np.array([[1.0] + [d[c] for c in cols] for d in tr]); y = np.array([d["gd"] for d in tr])
            b = np.linalg.lstsq(X, y, rcond=None)[0]
            Xe = np.array([[1.0] + [d[c] for c in cols] for d in te])
            errs += list(np.array([d["gd"] for d in te]) - Xe @ b); ys += [d["gd"] for d in te]
        errs, ys = np.array(errs), np.array(ys)
        ERRS[tuple(cols)] = errs
        X = np.array([[1.0] + [d[c] for c in cols] for d in full]); y = np.array([d["gd"] for d in full])
        b, res, *_ = np.linalg.lstsq(X, y, rcond=None)
        resid = y - X @ b
        se = np.sqrt(np.diag(np.linalg.inv(X.T @ X)) * resid.var(ddof=X.shape[1]))
        return {"cols": cols, "cv_rmse": round(float(np.sqrt(np.mean(errs ** 2))), 2),
                "cv_r2": round(float(1 - np.mean(errs ** 2) / np.var(ys)), 3),
                "coef": {c: [round(float(b[i + 1]), 3), round(float(se[i + 1]), 3)] for i, c in enumerate(cols)}}

    models = [cv(["ps"]), cv(["ps", "def"]), cv(["ps", "def", "off"]), cv(["ops", "dps", "gps"]), cv(["ops", "dps", "gps", "def"])]
    for m in models:
        print(m)
    boot = []
    rng = np.random.default_rng(1)
    X = np.array([[1.0, d["ps"], d["def"]] for d in full]); y = np.array([d["gd"] for d in full])
    for _ in range(2000):
        i = rng.integers(0, len(full), len(full))
        boot.append(np.linalg.lstsq(X[i], y[i], rcond=None)[0][2])
    ci = [round(float(np.percentile(boot, 5)), 3), round(float(np.percentile(boot, 95)), 3)]
    print("DEF coefficient 90% interval:", ci)
    # is a model's out-of-sample gain real? bootstrap the per-team-season difference in squared error
    paired = {}
    for cols in (("ps", "def"), ("ps", "def", "off")):
        d = ERRS[("ps",)] ** 2 - ERRS[cols] ** 2          # >0: the richer model predicted that team better
        bs = [d[rng.integers(0, len(d), len(d))].mean() for _ in range(4000)]
        paired["+".join(cols)] = {"mean_gain": round(float(d.mean()), 1), "share_better": round(float(np.mean(np.array(bs) > 0)), 3)}
    print("paired vs PS only:", paired)
    out = {"paired_vs_ps": paired, "lambda": float(lam), "window": "3 seasons (5:4:3)" if MULTI else "1 season", "team_seasons": len(full),
           "models": models, "def_coef_90ci": ci}
    prev = json.loads(OUT.read_text()) if OUT.exists() else {}
    prev["multi" if MULTI else "single"] = out
    OUT.write_text(json.dumps(prev, indent=1))
    return out


if __name__ == "__main__":
    main()
