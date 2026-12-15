"""Projection model: expected future point shares for every player.

Fit on every NHL player-season from 2002-03 to 2024-25. For a player who
played in season t, the target is his point shares in each later season
t+k (zero if he was out of the NHL), so the fit captures aging, regression
to the mean, injuries and players leaving the league all at once.

Features (seasons t, t-1, t-2 weighted 5:4:3, each scaled to an 82-game
season): weighted point shares, weighted share of games played, and age.
One least-squares fit per position group (F, D, G) and per horizon k.
"""
import collections
import datetime as dt
import json
import pathlib

import numpy as np

import pointshares as psmod

ROOT = pathlib.Path(__file__).resolve().parent.parent
HIST = ROOT / "data" / "raw" / "history"
WEIGHTS = (5, 4, 3)
K_MAX = 20
FIT_FIRST, FIT_LAST = 20022003, 20242025   # base seasons used for fitting
LAST_FULL = 20252026


def season_list(first=20002001, last=20262027):
    out = []
    y = first // 10000
    while y * 10000 + y + 1 <= last:
        if y != 2004:
            out.append(y * 10000 + y + 1)
        y += 1
    return out


SEASONS = season_list()
IDX = {s: i for i, s in enumerate(SEASONS)}


def age_at(birth, season):
    """Age on Feb 1 of the season (Hockey-Reference convention)."""
    if not birth:
        return None
    b = dt.date.fromisoformat(birth)
    ref = dt.date(season % 10000, 2, 1)
    return (ref - b).days / 365.25


def team_games(teams):
    g = collections.defaultdict(list)
    for t in teams:
        g[t["seasonId"]].append(t["gamesPlayed"])
    return {s: float(np.mean(v)) for s, v in g.items()}


REP_GP = (5, 20)          # "replacement level": players called up for 5-20 games


def replacement_levels(st, players, tgp):
    """Point shares per 82 games played by replacement-level players (5-20 GP
    call-ups), by season and position group. Pooled over neighbouring seasons
    (+-1 for skaters, +-2 for goalies) because single seasons are noisy."""
    acc = collections.defaultdict(lambda: [0.0, 0.0])
    for (pid, s), v in st.items():
        if REP_GP[0] <= v["gp"] <= REP_GP[1]:
            g = psmod.group(players[str(pid)]["pos"])
            a = acc[(s, g)]
            a[0] += v["ps"] * 82 / tgp[s]; a[1] += v["gp"] * 82 / tgp[s]
    rep = {}
    for s in SEASONS:
        for g, win in (("F", 1), ("D", 1), ("G", 2)):
            i = IDX[s]
            num = den = 0.0
            for ss in SEASONS[max(0, i - win): i + win + 1]:
                if ss == SEASONS[-1] and s != ss:
                    continue          # the season in progress is too early to use
                n, d = acc.get((ss, g), (0.0, 0.0))
                num += n; den += d
            rep[(s, g)] = 82 * num / den if den else 0.0
    # the season in progress uses the previous seasons only
    last = SEASONS[-1]
    for g in ("F", "D", "G"):
        rep[(last, g)] = rep[(SEASONS[-2], g)]
    return rep


class Panel(collections.defaultdict):
    rep = None
    rep_sv = None


def goalie_replacement(st, players):
    """League save % by season, and replacement save % = league save % plus
    how far below the league goalies with 5-20 GP (call-ups) were, pooled over
    +-2 seasons. Measured relative to each season's league save % so a
    high- or low-scoring season doesn't move it."""
    lg = collections.defaultdict(lambda: [0, 0])
    for (pid, s), v in st.items():
        if players[str(pid)]["pos"] == "G" and v["sa"]:
            lg[s][0] += v["sa"]; lg[s][1] += v["ga"]
    lgsv = {s: (1 - lg[s][1] / lg[s][0]) if lg[s][0] else None for s in SEASONS}
    rp = collections.defaultdict(lambda: [0, 0.0])        # shots, goals allowed above league rate
    for (pid, s), v in st.items():
        if players[str(pid)]["pos"] == "G" and v["sa"] and REP_GP[0] <= v["gp"] <= REP_GP[1]:
            rp[s][0] += v["sa"]; rp[s][1] += v["ga"] - v["sa"] * (1 - lgsv[s])
    out = {}
    for s in SEASONS:
        i = IDX[s]
        sa = xg = 0.0
        for ss in SEASONS[max(0, i - 2): i + 3]:
            if ss == SEASONS[-1]:
                continue                  # the season in progress is too early to use
            sa += rp[ss][0]; xg += rp[ss][1]
        out[s] = {"lg": lgsv[s], "rep": lgsv[s] - xg / sa if sa and lgsv[s] else None}
    return out


def build_panel(players, teams):
    """Per player-season records. "ps82" is point shares ABOVE REPLACEMENT on
    an 82-game scale (what the models use); "ps" is raw point shares."""
    rows = psmod.compute(players, teams)
    st = psmod.season_table(rows)
    tgp = team_games(teams)
    rep = replacement_levels(st, players, tgp)
    rsv = goalie_replacement(st, players)
    panel = Panel(dict)                         # pid -> season -> rec
    for (pid, s), v in st.items():
        f = 82.0 / tgp[s]
        g = psmod.group(players[str(pid)]["pos"])
        gpf = min(1.0, v["gp"] / tgp[s])
        if g == "G":
            # Goalies: goals saved above a replacement (call-up) goalie on the
            # same shots, converted to standings points at the league's goals
            # per point. Full credit for every save, unlike point shares'
            # 2-of-7 split.
            gsar = v["sa"] * (1 - rsv[s]["rep"]) - v["ga"] if v["sa"] else 0.0
            val82 = gsar / v["mgpp"] * f
        else:
            val82 = v["ps"] * f - rep[(s, g)] * v["gp"] * f / 82
        panel[pid][s] = {"ps82": val82, "raw82": v["ps"] * f,
                         "sa": v["sa"], "ga": v["ga"],
                         "gpf": gpf, "ps": v["ps"], "rep": rep[(s, g)],
                         "gp": v["gp"], "g": v["g"], "a": v["a"], "toi": v["toi"],
                         "ops": v["ops"], "dps": v["dps"], "gps": v["gps"], "teams": v["teams"]}
    panel.rep = rep
    panel.rep_sv = rsv
    return panel, tgp, rows


def features(hist, season, age, weights=None):
    """hist: season -> rec. Returns (wps, wgp, hr): weighted production, weighted
    share of games played, and production per full season of games actually
    played (so a season lost to injury doesn't read as a season of no value)."""
    i = IDX[season]
    ss = SEASONS[max(0, i - 2): i + 1][::-1]
    w = weights or WEIGHTS
    num = den = gnum = rn = rd = 0.0
    for s, wt in zip(ss, w):
        r = hist.get(s)
        num += wt * (r["ps82"] if r else 0.0)
        gnum += wt * (r["gpf"] if r else 0.0)
        den += wt
        if r and r["gpf"] > 0.05:
            rn += wt * r["ps82"]
            rd += wt * r["gpf"]
    hr = min(rn / rd, 25.0) if rd else 0.0
    return num / den, gnum / den, hr


def design(wps, wgp, age, hr):
    a = (np.asarray(age) - 27.0) / 5.0
    wps = np.asarray(wps); wgp = np.asarray(wgp); hr = np.asarray(hr)
    w2 = wps ** 2 / 10.0
    return np.column_stack([np.ones_like(a), a, a ** 2, a ** 3, wps, wps * a, wps * a ** 2,
                            wgp, wgp * a, wps * wgp, w2, w2 * a,
                            hr, hr * a, hr * wgp, (1 - wgp) * hr])


def training_rows(players, panel):
    out = {"F": [], "D": [], "G": []}
    for pid, hist in panel.items():
        p = players[str(pid)]
        grp = psmod.group(p["pos"])
        for s in hist:
            if not (FIT_FIRST <= s <= FIT_LAST) or hist[s]["gp"] < 1:
                continue
            age = age_at(p["birth"], s)
            if age is None:
                continue
            wps, wgp, hr = features(hist, s, age)
            i = IDX[s]
            ys = []
            for k in range(1, K_MAX + 1):
                if i + k >= len(SEASONS) or SEASONS[i + k] > LAST_FULL:
                    ys.append(np.nan)
                else:
                    r = hist.get(SEASONS[i + k])
                    ys.append(r["ps82"] if r else 0.0)
            nxt = hist.get(SEASONS[i + 1]) if i + 1 < len(SEASONS) else None
            out[grp].append((wps, wgp, age, ys, pid, s, bool(nxt and nxt["gp"] > 0), hr))
    return out


def fit_next_if_active(train, ridge=1e-3):
    """Next-season point shares (82-game scale) for players who did play the
    next season: used for the rest of the current season."""
    models = {}
    for grp, rows in train.items():
        rows = [r for r in rows if r[6] and not np.isnan(r[3][0])]
        X = design([r[0] for r in rows], [r[1] for r in rows], [r[2] for r in rows], [r[7] for r in rows])
        y = np.array([r[3][0] for r in rows])
        A = X.T @ X + ridge * len(y) * np.eye(X.shape[1])
        models[grp] = np.linalg.solve(A, X.T @ y)[None, :]
    return models


def fit(train, ridge=1e-3):
    models = {}
    for grp, rows in train.items():
        wps = np.array([r[0] for r in rows]); wgp = np.array([r[1] for r in rows])
        age = np.array([r[2] for r in rows]); Y = np.array([r[3] for r in rows])
        X = design(wps, wgp, age, np.array([r[7] for r in rows]))
        coefs = []
        for k in range(K_MAX):
            ok = ~np.isnan(Y[:, k])
            if ok.sum() < 200:
                coefs.append(coefs[-1] if coefs else np.zeros(X.shape[1]))
                continue
            Xk, yk = X[ok], Y[ok, k]
            A = Xk.T @ Xk + ridge * len(yk) * np.eye(X.shape[1])
            coefs.append(np.linalg.solve(A, Xk.T @ yk))
        models[grp] = np.array(coefs)          # K_MAX x n_features
    return models


def predict(models, grp, wps, wgp, age, hr):
    X = design(np.atleast_1d(wps), np.atleast_1d(wgp), np.atleast_1d(age), np.atleast_1d(hr))
    P = X @ models[grp].T                      # n x K_MAX
    return np.clip(P, 0, None)


def load_all():
    players, teams = psmod.load()
    panel, tgp, rows = build_panel(players, teams)
    return players, teams, panel, tgp, rows
