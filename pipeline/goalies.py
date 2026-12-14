"""Goalie projections: talent x workload, not one blended number.

A goalie's value in a season = shots he faces x (his save % - a replacement
call-up's save %), i.e. goals saved above replacement, converted to standings
points at the league's goals per point. Projected in two separate parts,
because they behave differently:

  Talent: save % relative to the league, averaged over his last four seasons
    (recent seasons weigh more) and pulled toward average by an amount fit to
    how well past save % predicted the next season's. Then aged with the
    league-wide average change in relative save % at each age.
  Workload: shots faced in each future season (zero if out of the NHL),
    projected from his recent shots, games and age, fit on 2002-03 to 2024-25.

All fits use only NHL data from the NHL's public API.
"""
import collections

import numpy as np

import playermodel as pm

W_TALENT = (1.0, 0.85, 0.7, 0.55)      # this season back to 3 seasons ago
K_MAX = 20


def goalie_seasons(players, panel):
    """pid -> {season: (sa, ga, gp, rel)}; rel = save % minus league save %."""
    out = collections.defaultdict(dict)
    for pid, h in panel.items():
        if players[str(pid)]["pos"] != "G":
            continue
        for s, r in h.items():
            sa, ga = r.get("sa", 0), r.get("ga", 0)
            if sa:
                lg = panel.rep_sv[s]["lg"]
                out[pid][s] = (sa, ga, r["gp"], (1 - ga / sa) - lg)
    return out


def talent(gs, season, k_shots, weights=W_TALENT, prior=0.0):
    i = pm.IDX[season]
    num = den = 0.0
    for wt, s in zip(weights, pm.SEASONS[max(0, i - 3): i + 1][::-1]):
        if s in gs:
            sa, ga, gp, rel = gs[s]
            num += wt * sa * rel
            den += wt * sa
    return (num + k_shots * prior) / (den + k_shots), den


def fit_shrinkage(G, players):
    """Pick the prior weight (in shots) that best predicts next season's
    relative save %, weighted by next season's shots."""
    best = None
    for k in (500, 1000, 1500, 2000, 3000, 4000, 6000, 8000):
        err = wsum = 0.0
        for pid, gs in G.items():
            for s in gs:
                if not (pm.FIT_FIRST <= s <= pm.FIT_LAST):
                    continue
                i = pm.IDX[s]
                nxt = pm.SEASONS[i + 1] if i + 1 < len(pm.SEASONS) else None
                if nxt not in gs:
                    continue
                t, _ = talent(gs, s, k)
                sa1, _, _, rel1 = gs[nxt]
                err += sa1 * (rel1 - t) ** 2
                wsum += sa1
        e = err / wsum
        if best is None or e < best[1]:
            best = (k, e)
    return best[0]


def fit_aging(G, players):
    """Average change in relative save % from one season to the next, by
    age (weighted by the smaller of the two seasons' shots), smoothed."""
    acc = collections.defaultdict(lambda: [0.0, 0.0])
    for pid, gs in G.items():
        b = players[str(pid)].get("birth")
        if not b:
            continue
        for s in gs:
            i = pm.IDX[s]
            if i + 1 >= len(pm.SEASONS) or pm.SEASONS[i + 1] not in gs or s > pm.FIT_LAST:
                continue
            a = int(round(pm.age_at(b, s)))
            sa0, _, _, r0 = gs[s]
            sa1, _, _, r1 = gs[pm.SEASONS[i + 1]]
            w = min(sa0, sa1)
            acc[a][0] += w * (r1 - r0); acc[a][1] += w
    ages = np.arange(18, 46)
    raw = np.array([acc[a][0] / acc[a][1] if acc[a][1] > 2000 else np.nan for a in ages])
    # smooth: quadratic in age fit to the well-measured ages, weighted by shots
    ok = ~np.isnan(raw)
    wts = np.array([acc[a][1] for a in ages])[ok]
    c = np.polyfit(ages[ok], raw[ok], 2, w=np.sqrt(wts))
    # Raw year-to-year changes are negative at every age because good seasons
    # are followed by average ones (regression to the mean, which the talent
    # estimate already handles). Keep only the age pattern: changes relative
    # to a prime-age (27-29) goalie.
    ref = float(np.mean([np.polyval(c, a) for a in (27, 28, 29)]))
    return {int(a): min(0.0, float(np.polyval(c, a)) - ref) for a in ages}


def workload_rows(G, players):
    rows = []
    for pid, gs in G.items():
        b = players[str(pid)].get("birth")
        if not b:
            continue
        for s in gs:
            if not (pm.FIT_FIRST <= s <= pm.FIT_LAST):
                continue
            i = pm.IDX[s]
            prev = pm.SEASONS[i - 1] if i > 0 else None
            sa0 = gs[s][0]
            sa_1 = gs[prev][0] if prev in gs else 0
            ys = []
            for k in range(1, K_MAX + 1):
                if i + k >= len(pm.SEASONS) or pm.SEASONS[i + k] > pm.LAST_FULL:
                    ys.append(np.nan)
                else:
                    ys.append(gs.get(pm.SEASONS[i + k], (0,))[0])
            rows.append((sa0, sa_1, pm.age_at(b, s), ys))
    return rows


def wl_design(sa0, sa_1, age, tal):
    a = (np.asarray(age, float) - 28) / 5
    x0 = np.asarray(sa0, float) / 1000; x1 = np.asarray(sa_1, float) / 1000
    t = np.asarray(tal, float) * 100
    return np.column_stack([np.ones_like(a), a, a ** 2, a ** 3, x0, x0 * a, x0 * a ** 2, x1, x1 * a, t, t * x0])


def fit_workload(G, players, k_shots):
    rows = []
    for pid, gs in G.items():
        b = players[str(pid)].get("birth")
        if not b:
            continue
        for s in gs:
            if not (pm.FIT_FIRST <= s <= pm.FIT_LAST):
                continue
            i = pm.IDX[s]
            prev = pm.SEASONS[i - 1] if i > 0 else None
            t, _ = talent(gs, s, k_shots)
            ys = []
            for k in range(1, K_MAX + 1):
                if i + k >= len(pm.SEASONS) or pm.SEASONS[i + k] > pm.LAST_FULL:
                    ys.append(np.nan)
                else:
                    ys.append(gs.get(pm.SEASONS[i + k], (0,))[0] * 82 / 82)
            rows.append((gs[s][0], gs[prev][0] if prev in gs else 0, pm.age_at(b, s), t, ys))
    X = wl_design([r[0] for r in rows], [r[1] for r in rows], [r[2] for r in rows], [r[3] for r in rows])
    Y = np.array([r[4] for r in rows])
    coefs = []
    for k in range(K_MAX):
        ok = ~np.isnan(Y[:, k])
        if ok.sum() < 150:
            coefs.append(coefs[-1] * 0.8 if coefs else np.zeros(X.shape[1]))
            continue
        A = X[ok].T @ X[ok] + 1e-3 * ok.sum() * np.eye(X.shape[1])
        coefs.append(np.linalg.solve(A, X[ok].T @ Y[ok, k]))
    return np.array(coefs)


class GoalieModel:
    def __init__(self, players, panel):
        self.players, self.panel = players, panel
        self.G = goalie_seasons(players, panel)
        self.k = fit_shrinkage(self.G, players)
        self.aging = fit_aging(self.G, players)
        self.wl = fit_workload(self.G, players, self.k)
        # replacement relative to league, recent seasons
        recent = [s for s in pm.SEASONS if pm.LAST_FULL - 40004 <= s <= pm.LAST_FULL]
        self.rep_rel = float(np.mean([panel.rep_sv[s]["rep"] - panel.rep_sv[s]["lg"] for s in recent]))
        self.cal = self.calibrate()

    def calibrate(self, mgpp=2.9):
        """Expected points use expected shots x expected save %, but busier
        goalies are also better ones, so the product runs low. One factor per
        horizon, fit on 2005-06 to 2015-16 starts, can only lower it."""
        P = np.zeros(K_MAX); A = np.zeros(K_MAX)
        for pid, gs in self.G.items():
            b = self.players[str(pid)].get("birth")
            for s in gs:
                if not (20052006 <= s <= 20152016) or gs[s][0] < 300 or not b:
                    continue
                i = pm.IDX[s]
                prev = pm.SEASONS[i - 1]
                shots, rel, t = self.project(pid, s, pm.age_at(b, s), gs[s][0], gs.get(prev, (0,))[0])
                pts = np.clip(shots * (rel - self.rep_rel) / mgpp, 0, None)
                for k in range(K_MAX):
                    if i + k + 1 < len(pm.SEASONS) and pm.SEASONS[i + k + 1] <= pm.LAST_FULL:
                        P[k] += pts[k]
                        A[k] += self.panel[pid].get(pm.SEASONS[i + k + 1], {}).get("ps82", 0.0)
        cal = np.where(P > 0, A / np.maximum(P, 1e-9), 1.0)
        last = 1.0
        for k in range(K_MAX):                       # thin data at long horizons: carry the last good value
            if P[k] < 50:
                cal[k] = last
            last = cal[k]
        return np.clip(cal, 0.8, 1.0)          # only ever pull down: no boost for far-off seasons

    def project(self, pid, base, age, sa_base, sa_prev, talent_season=None):
        """Expected (shots, relative save %) for the K_MAX seasons after base."""
        gs = self.G.get(pid, {})
        t, _ = talent(gs, talent_season or base, self.k)
        shots = np.clip(wl_design([sa_base], [sa_prev], [age], [t]) @ self.wl.T, 0, None)[0]
        rel, cur = [], t
        for k in range(1, K_MAX + 1):
            cur += self.aging.get(int(round(age + k - 1)), self.aging[45])
            rel.append(cur)
        return shots, np.array(rel), t

    def season_points(self, shots, rel, mgpp):
        """Goals saved above replacement -> standings points (floored at 0)."""
        return np.clip(shots * (rel - self.rep_rel) / mgpp, 0, None)
