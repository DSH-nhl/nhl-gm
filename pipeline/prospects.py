"""Production model for prospects: what a drafted player's scoring in his
league says about his NHL future.

For every drafted skater (drafts 2005-2019) and every season after his draft
in which he was still a prospect (fewer than 82 NHL games before it), the
features are his draft slot, his age, his league and his points per game
there. The target is his point shares above replacement in each later NHL
season (zero if he wasn't in the NHL). One ridge-regularised least-squares fit
per horizon and position group (forwards, defencemen), the same set-up as
playermodel.py. League strength is learned from the data, not assumed.
"""
import collections
import math

import numpy as np

import playermodel as pm

K_MAX = 20
DRAFTS = range(2005, 2020)
SKIP = ("WJC", "WC", "OG", "Champions", "Hlinka", "Nations", "Spengler", "World Cup", "Olympics",
        "Memorial", "U17 WHC", "U18 WJC", "WHC-17", "Ivan Hlinka", "U18", "Sweden U18 Five")

LEAGUE_GROUPS = {
    "AHL": ["AHL"], "ECHL": ["ECHL"], "OHL": ["OHL"], "WHL": ["WHL"], "QMJHL": ["QMJHL"],
    "NCAA": ["NCAA", "WCHA", "H-East", "CCHA", "ECAC", "NCHC", "Big Ten", "BIG10", "Big10", "B1G", "AHA",
             "Atlantic", "CHA", "Hockey East"],
    "USHL": ["USHL"], "NTDP": ["NTDP", "USDP", "U-17", "U-18", "USNTDP"],
    "KHL": ["KHL", "Russia"], "SHL": ["SHL", "Sweden"], "Liiga": ["Liiga", "Finland", "SM-liiga"],
    "NL": ["NL", "Swiss"], "Czechia": ["Czechia", "CzRep", "Czech"], "DEL": ["DEL", "Germany"],
    "Allsv": ["HockeyAllsvenskan", "Sweden-2", "Allsvenskan"],
    "SweJr": ["J20 Nationell", "J20 SuperElit", "Swe-Jr.", "J20 Elit"],
    "FinJr": ["U20 SM-sarja", "U20 SM-liiga", "Fin-Jr.", "Jr. A SM-liiga"],
    "MHL": ["MHL"], "VHL": ["VHL"], "Mestis": ["Mestis", "Finland-2"],
    "JrA": ["BCHL", "AJHL", "CCHL", "OJHL", "SJHL", "MJHL", "NAHL", "QJAAAHL"],
    "USHS": ["USHS-Prep", "High-MN", "USHS-MN", "High-MA", "High-MI", "High-NY"],
}
NAME2GROUP = {n: g for g, ns in LEAGUE_GROUPS.items() for n in ns}
GROUPS = list(LEAGUE_GROUPS) + ["Other"]


def league_group(name):
    if not name:
        return None
    if any(t in name for t in SKIP):
        return None
    return NAME2GROUP.get(name, "Other")


def main_league(p, season):
    """(group, gp, points) of the non-NHL league where he played most games."""
    acc = collections.defaultdict(lambda: [0, 0])
    for s in p["seasons"]:
        if s["season"] != season or s["type"] != 2 or s["league"] == "NHL":
            continue
        g = league_group(s["league"])
        if not g:
            continue
        a = acc[g]
        a[0] += s.get("gamesPlayed") or 0
        a[1] += s.get("points") or 0
    if not acc:
        return None
    g, (gp, pts) = max(acc.items(), key=lambda kv: kv[1][0])
    return (g, gp, pts) if gp > 0 else None


def nhl_gp_before(hist, season):
    return sum(r["gp"] for s, r in hist.items() if s < season)


def design(age, lp, grp, ppg, nhl_cum):
    a = (np.asarray(age, float) - 20.0) / 2.0
    lp = np.asarray(lp, float)
    n = len(a)
    cols = [np.ones(n), a, a ** 2, lp, lp ** 2, lp * a, np.log1p(np.asarray(nhl_cum, float))]
    ppg = np.asarray(ppg, float)
    for g in GROUPS:
        m = np.array([x == g for x in grp], float)
        cols += [m, m * ppg, m * ppg * a, m * ppg ** 2]       # squared term: elite scorers pull away
    return np.column_stack(cols)


def training_rows(players, panel, draft):
    rows = {"F": [], "D": []}
    for d in draft:
        y, pick, pid = d["draftYear"], d.get("overallPickNumber"), d.get("playerId")
        if y not in DRAFTS or not pick or not pid or str(pid) not in players:
            continue
        p = players[str(pid)]
        grp = "D" if p["pos"] == "D" else ("G" if p["pos"] == "G" else "F")
        if grp == "G" or not p.get("birth"):
            continue
        hist = panel.get(pid, {})
        for j in range(1, 7):                       # seasons after the draft
            s = (y + j - 1) * 10000 + (y + j)
            if s not in pm.IDX or s > pm.LAST_FULL:
                continue
            if nhl_gp_before(hist, s) >= 82:
                break
            ml = main_league(p, s)
            if not ml or ml[1] < 10:
                continue
            i = pm.IDX[s]
            ys = []
            for k in range(1, K_MAX + 1):
                if i + k >= len(pm.SEASONS) or pm.SEASONS[i + k] > pm.LAST_FULL:
                    ys.append(np.nan)
                else:
                    r = hist.get(pm.SEASONS[i + k])
                    ys.append(r["ps82"] if r else 0.0)
            rows[grp].append(dict(age=pm.age_at(p["birth"], s), lp=math.log(min(pick, 234)), grp=ml[0],
                                  ppg=ml[2] / ml[1], nhl=nhl_gp_before(hist, s) + hist.get(s, {}).get("gp", 0),
                                  ys=ys, draft=y, pid=pid, season=s))
    return rows


def fit(rows, ridge=1e-4):
    models = {}
    for grp, rs in rows.items():
        X = design([r["age"] for r in rs], [r["lp"] for r in rs], [r["grp"] for r in rs],
                   [r["ppg"] for r in rs], [r["nhl"] for r in rs])
        Y = np.array([r["ys"] for r in rs])
        coefs = []
        for k in range(K_MAX):
            ok = ~np.isnan(Y[:, k])
            if ok.sum() < 300:
                coefs.append(coefs[-1] if coefs else np.zeros(X.shape[1]))
                continue
            Xk, yk = X[ok], Y[ok, k]
            A = Xk.T @ Xk + ridge * len(yk) * np.eye(X.shape[1])
            A[0, 0] -= ridge * len(yk)                 # don't shrink the intercept
            coefs.append(np.linalg.solve(A, Xk.T @ yk))
        models[grp] = np.array(coefs)
    return models


PEAK = 26


def predict(models, grp, age, lp, lgrp, ppg, nhl):
    """K_MAX seasons after the base season. For a prospect of 22 or older the path never rises from the season he turns 26:
    the fits stop at six seasons after a draft, and past that their age terms had a 26-year-old with 2 points in 25 AHL
    games becoming a regular at 32. Held out by draft year (Dec 31, 2026): the error for forwards 24 and older falls 9%, 45%
    for the low scorers among them, whose ten-years-out projections averaged 0.3 against 0.0. Under 22 the fits are right on
    average as they are, and capping them would take 5-10% off defencemen's late years."""
    X = design([age], [lp], [lgrp], [ppg], [nhl])
    v = np.clip(X @ models[grp].T, 0, None)[0]
    for k in range(1, len(v)):
        if age >= 22 and age + k + 1 > PEAK:
            v[k] = min(v[k], v[k - 1])
    return v


# ---------------------------------------------------------------------------
# Pre-draft model (for ranking draft-eligible players): the same idea using
# only what is known before the draft -- the player's draft-year season
# (league, points per game), age and position. No draft slot.
# ---------------------------------------------------------------------------
def predraft_design(age, grp, ppg, height):
    a = (np.asarray(age, float) - 18.0) / 1.0
    h = (np.asarray(height, float) - 72.0) / 2.0
    n = len(a)
    ppg = np.asarray(ppg, float)
    cols = [np.ones(n), a, a ** 2, h]
    for g in GROUPS:
        m = np.array([x == g for x in grp], float)
        cols += [m, m * ppg, m * ppg * a, m * ppg ** 2]
    return np.column_stack(cols)


def predraft_rows(players, panel, draft, years=DRAFTS):
    rows = {"F": [], "D": []}
    for d in draft:
        y, pid = d["draftYear"], d.get("playerId")
        if y not in years or not pid or str(pid) not in players:
            continue
        p = players[str(pid)]
        grp = "D" if p["pos"] == "D" else ("G" if p["pos"] == "G" else "F")
        if grp == "G" or not p.get("birth"):
            continue
        s = (y - 1) * 10000 + y                      # the season that ends in his draft year
        ml = main_league(p, s)
        if not ml or ml[1] < 10:
            continue
        hist = panel.get(pid, {})
        i = pm.IDX.get(s)
        if i is None:
            continue
        ys = []
        for k in range(1, K_MAX + 1):
            if i + k >= len(pm.SEASONS) or pm.SEASONS[i + k] > pm.LAST_FULL:
                ys.append(np.nan)
            else:
                r = hist.get(pm.SEASONS[i + k])
                ys.append(r["ps82"] if r else 0.0)
        rows[grp].append(dict(age=pm.age_at(p["birth"], s), grp=ml[0], ppg=ml[2] / ml[1],
                              height=p.get("height") or d.get("height") or 72, ys=ys, draft=y, pid=pid,
                              pick=d.get("overallPickNumber")))
    return rows


def fit_predraft(rows, ridge=1e-4):
    models = {}
    for grp, rs in rows.items():
        X = predraft_design([r["age"] for r in rs], [r["grp"] for r in rs], [r["ppg"] for r in rs], [r["height"] for r in rs])
        Y = np.array([r["ys"] for r in rs])
        coefs = []
        for k in range(K_MAX):
            ok = ~np.isnan(Y[:, k])
            if ok.sum() < 300:
                coefs.append(coefs[-1] if coefs else np.zeros(X.shape[1]))
                continue
            A = X[ok].T @ X[ok] + ridge * ok.sum() * np.eye(X.shape[1])
            A[0, 0] -= ridge * ok.sum()
            coefs.append(np.linalg.solve(A, X[ok].T @ Y[ok, k]))
        models[grp] = np.array(coefs)
    return models


def predict_predraft(models, grp, age, lgrp, ppg, height):
    X = predraft_design([age], [lgrp], [ppg], [height])
    return np.clip(X @ models[grp].T, 0, None)[0]
