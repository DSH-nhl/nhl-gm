"""Every game of the season for the real team pages and Standings: results, what's next and each team's chance to win.

Reads data/raw/schedules.json and standings.json (fetch.py), and the same team strengths as the playoff odds (picks.py).
Nothing is fetched here. Writes docs/data/games.json:
  day0   the first day of the season; every "d" is days after it
  g      games played: [d, home, away, home goals, away goals, 0 regulation / 1 overtime / 2 shootout] (and 3 at the end for the playoffs)
  next   games to play: [d, home, away, the home team's chance to win in %] (and 3 at the end for the playoffs)
  t      a team: l10, st (streak), home, road (the NHL's own), left = [games left, at home, second nights of back-to-backs, rank of the schedule left, 1 the hardest]

    python3 pipeline/games.py          write the file
    python3 pipeline/games.py test     how good the chances are: every game so far, called with only what was known the day before
"""
import datetime as dt
import json
import math
import sys

import numpy as np

import picks as P

HALF = {"REG": 0, "OT": 1, "SO": 2}
GX, GW = np.polynomial.hermite_e.hermegauss(15)
GW = GW / GW.sum()


def chance(rating, sd, h, a):
    """The home team's chance to win: picks.py's formula, averaged over how far off the two strengths may be."""
    s = math.hypot(sd[h], sd[a])
    return float((GW / (1 + np.exp(-(rating[h] - rating[a] + P.HOME_EDGE + s * GX)))).sum())


def all_games(sc):
    """One row a game, regular season and playoffs, by date."""
    g = {x["id"]: x for l in sc["teams"].values() for x in l if x["type"] in (2, 3)}
    return sorted(g.values(), key=lambda x: (x["date"], x["home"]))


def done(x):
    return x["state"] in ("OFF", "FINAL") and x["home_score"] is not None and x["away_score"] is not None


def form(res):
    """Last ten and streak from a team's results in order (1 won, 0 lost, 2 lost past regulation)."""
    l = res[-10:]
    if not l:
        return "", ""
    n = 1
    while n < len(res) and res[-n - 1] == res[-1]:
        n += 1
    return f"{l.count(1)}-{l.count(0)}-{l.count(2)}", {1: "W", 0: "L", 2: "OT"}[res[-1]] + str(n)


def build():
    st, teams, _, sc = P.load()
    prior, k, err = P.roster_prior()
    rating, sd = P.strength(teams, prior, k), P.strength_sd(teams, k, err)
    G = all_games(sc)
    day0 = dt.date.fromisoformat(G[0]["date"])
    day = lambda x: (dt.date.fromisoformat(x["date"]) - day0).days
    post = lambda x: [3] if x["type"] == 3 else []
    played = [x for x in G if done(x)]
    left = [x for x in G if not done(x) and x["state"] not in ("OFF", "FINAL")]
    mean = sum(rating.values()) / len(rating)
    T, hard = {}, {}
    N = {t["teamAbbrev"]["default"]: t for t in st["standings"]}
    for a in teams:
        res = [(1 if (x["home_score"] > x["away_score"]) == (x["home"] == a) else 2 if x["last_period"] in ("OT", "SO") else 0)
               for x in played if x["type"] == 2 and a in (x["home"], x["away"])]
        l10, streak = form(res)
        n = N[a]
        mine = [x for x in left if x["type"] == 2 and a in (x["home"], x["away"])]
        days = {day(x) for x in G if a in (x["home"], x["away"])}
        if mine:                                     # what an average team would win of these games
            hard[a] = float(np.mean([1 / (1 + math.exp(-((mean - rating[x["away"]] + P.HOME_EDGE) if x["home"] == a else (mean - rating[x["home"]] - P.HOME_EDGE)))) for x in mine]))
        T[a] = dict(l10=l10, st=streak,
                    home=f'{n["homeWins"]}-{n["homeLosses"]}-{n["homeOtLosses"]}', road=f'{n["roadWins"]}-{n["roadLosses"]}-{n["roadOtLosses"]}',
                    left=[len(mine), sum(x["home"] == a for x in mine), sum(day(x) - 1 in days for x in mine)])
        nhl = f'{n["l10Wins"]}-{n["l10Losses"]}-{n["l10OtLosses"]}', f'{n.get("streakCode", "")}{n.get("streakCount", "")}'
        if (l10, streak) != nhl and res:             # the schedule can be a game ahead of the standings for a few minutes
            print(f"{a}: {l10} {streak} by the results, {nhl[0]} {nhl[1]} in the NHL's standings")
    for i, a in enumerate(sorted(hard, key=hard.get)):
        T[a]["left"].append(i + 1)
    out = dict(generated_utc=dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ"), season=sc["season"], day0=day0.isoformat(),
               g=[[day(x), x["home"], x["away"], x["home_score"], x["away_score"], HALF.get(x["last_period"], 0)] + post(x) for x in played],
               next=[[day(x), x["home"], x["away"], round(100 * chance(rating, sd, x["home"], x["away"]))] + post(x) for x in left if x["home"] in rating and x["away"] in rating], t=T)
    f = P.OUT / "games.json"
    f.write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False))
    print(f'{len(out["g"])} games played, {len(out["next"])} to play, {f.stat().st_size // 1024} KB')
    return out


def test():
    """Walk forward: opening-night rosters (docs/data/start/teams.json) and the results up to the day before."""
    st, teams, _, sc = P.load()
    o = json.loads((P.OUT / "start" / "teams.json").read_text())
    prior = {a: t["roster_gd82"] for a, t in o["teams"].items() if t.get("roster_gd82") is not None}
    k, err = float(o["roster_model"]["k_games"]), float(o["roster_model"]["err_gd"])
    T = {a: dict(t, gp=0, gf=0, ga=0) for a, t in teams.items()}
    rows, wait, now = [], [], None
    for x in [x for x in all_games(sc) if done(x) and x["type"] == 2]:
        if x["date"] != now:
            for y in wait:
                for a, f, g in ((y["home"], "home_score", "away_score"), (y["away"], "away_score", "home_score")):
                    T[a]["gp"] += 1; T[a]["gf"] += y[f]; T[a]["ga"] += y[g]
            wait, now = [], x["date"]
            rating, sd = P.strength(T, prior, k), P.strength_sd(T, k, err)
        wait.append(x)
        rows.append((chance(rating, sd, x["home"], x["away"]), x["home_score"] > x["away_score"]))
    p, w = np.array([r[0] for r in rows]), np.array([r[1] for r in rows], float)
    ll = lambda q: float(-np.mean(w * np.log(q) + (1 - w) * np.log(1 - q)))
    print(f"{len(p)} games. Home teams won {100 * w.mean():.1f}%, called {100 * p.mean():.1f}%. The likelier team won {100 * np.mean((p > 0.5) == (w > 0.5)):.1f}%.")
    print(f"log loss {ll(p):.4f}; a coin {math.log(2):.4f}; always the home team's share {ll(np.full(len(p), w.mean())):.4f}; Brier {np.mean((p - w) ** 2):.4f}")
    fav, won = np.maximum(p, 1 - p), np.where(p > 0.5, w, 1 - w)
    for lo, hi in ((0.5, 0.55), (0.55, 0.6), (0.6, 0.65), (0.65, 0.8)):
        m = (fav >= lo) & (fav < hi)
        if m.any():
            print(f"  called {100 * lo:.0f} to {100 * hi:.0f}%: {m.sum()} games, called {100 * fav[m].mean():.1f}%, won {100 * won[m].mean():.1f}%")


if __name__ == "__main__":
    test() if sys.argv[1:] == ["test"] else build()
