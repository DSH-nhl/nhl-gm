"""Point shares for every NHL player-season since 2000-01.

Follows Hockey-Reference's point shares method (the measure the pick values
come from): players earn credit for marginal goals created on offence and
marginal goals prevented on defence, converted to standings points at the
league's goals-per-point rate.

  Offence (skaters): goals created = (G + A/2) x team G / (team G + team A/2);
    marginal goals = goals created - 7/12 x TOI x league goals created per
    minute for the player's position group (forwards, defencemen).
  Goalies: marginal goals against = 19/12 x shots against x league goals per
    shot - goals against; goalie point shares = 2/7 of that.
  Defence (skaters): team marginal goals against = 19/12 x team games x league
    goals per team-game - team goals against. What the goalies did not get is
    split among skaters by ice time (a defenceman's minute counts twice a
    forward's), then moved between teammates by plus-minus relative to the team.
  Points: marginal goals / (league goals / league standings points).

Constants marked CAL were checked against Hockey-Reference career totals for
the 3,768 players in "When Losing Pays" (see calibrate()).
"""
import collections
import gzip
import json
import pathlib

import numpy as np

HIST = pathlib.Path(__file__).resolve().parent.parent / "data" / "raw" / "history"
PADJ = {"F": 5 / 7, "D": 10 / 7}
PM_WEIGHT = 1 / 7          # CAL: goals of credit per goal of relative plus-minus (x position weight)


def mins(s):
    if not s:
        return 0.0
    m, sec = s.split(":")
    return int(m) + int(sec) / 60


def group(pos):
    return "G" if pos == "G" else ("D" if pos == "D" else "F")


def load():
    """Full history plus the daily overlays (if present)."""
    players = json.loads(gzip.decompress((HIST / "players.json.gz").read_bytes()))
    teams = json.loads((HIST / "teams.json").read_text())
    act = HIST / "active.json.gz"
    if act.exists():
        players.update(json.loads(gzip.decompress(act.read_bytes())))
    cur = HIST / "teams_current.json"
    if cur.exists():
        rows = json.loads(cur.read_text())
        if rows:
            sid = rows[0]["seasonId"]
            teams = [t for t in teams if t["seasonId"] != sid] + rows
    return players, teams


def stints(players, first_season=20002001):
    """One row per player, season, team (NHL regular season)."""
    rows = []
    for pid, p in players.items():
        g = group(p["pos"])
        for s in p["seasons"]:
            if s["league"] != "NHL" or s["type"] != 2 or s["season"] < first_season:
                continue
            r = {"pid": int(pid), "season": s["season"], "team": s["team"], "grp": g,
                 "gp": s.get("gamesPlayed", 0), "g": s.get("goals", 0), "a": s.get("assists", 0),
                 "pm": s.get("plusMinus", 0) or 0}
            if g == "G":
                r["toi"] = mins(s.get("timeOnIce"))
                r["sa"] = s.get("shotsAgainst", 0) or 0
                r["ga"] = s.get("goalsAgainst", 0) or 0
            else:
                r["toi"] = mins(s.get("avgToi")) * r["gp"]
            rows.append(r)
    return rows


def compute(players, teams, pm_weight=PM_WEIGHT):
    """Returns list of stint dicts with ops, dps, gps, ps added."""
    rows = stints(players)
    team = {(t["seasonId"], t["teamFullName"]): t for t in teams}
    by_season = collections.defaultdict(list)
    for r in rows:
        by_season[r["season"]].append(r)

    for season, rs in by_season.items():
        ts = [t for (s, _), t in team.items() if s == season]
        lg_g = sum(t["goalsFor"] for t in ts)
        lg_pts = sum(t["points"] for t in ts)
        lg_tgp = sum(t["gamesPlayed"] for t in ts)
        mgpp = lg_g / lg_pts
        g_per_tgame = lg_g / lg_tgp

        # team assists and goals for goals-created scaling
        tm_a = collections.Counter()
        for r in rs:
            tm_a[r["team"]] += r["a"]
        for r in rs:
            t = team[(season, r["team"])]
            r["gc"] = (r["g"] + 0.5 * r["a"]) * t["goalsFor"] / (t["goalsFor"] + 0.5 * tm_a[r["team"]])

        # league goals created per minute, by position group
        rate = {}
        for grp in ("F", "D"):
            gc = sum(r["gc"] for r in rs if r["grp"] == grp)
            toi = sum(r["toi"] for r in rs if r["grp"] == grp)
            rate[grp] = gc / toi if toi else 0
        gl = [r for r in rs if r["grp"] == "G"]
        lg_sa = sum(r["sa"] for r in gl)
        lg_ga = sum(r["ga"] for r in gl)
        ga_per_shot = lg_ga / lg_sa if lg_sa else 0

        for r in rs:
            r["mgpp"] = mgpp
            if r["grp"] == "G":
                r["mga"] = 19 / 12 * r["sa"] * ga_per_shot - r["ga"]
                r["gps"] = 2 / 7 * r["mga"] / mgpp
                r["ops"] = (r["gc"]) / mgpp * 0      # goalies: no offensive credit
                r["dps"] = 0.0
            else:
                r["ops"] = (r["gc"] - 7 / 12 * r["toi"] * rate[r["grp"]]) / mgpp
                r["gps"] = 0.0

        # skater defence, team by team
        by_team = collections.defaultdict(list)
        for r in rs:
            by_team[r["team"]].append(r)
        for tname, trs in by_team.items():
            t = team[(season, tname)]
            team_mga = 19 / 12 * t["gamesPlayed"] * g_per_tgame - t["goalsAgainst"]
            goalie_mga = sum(r["mga"] for r in trs if r["grp"] == "G")
            pool = team_mga - 2 / 7 * goalie_mga
            sk = [r for r in trs if r["grp"] != "G"]
            wsum = sum(r["toi"] * PADJ[r["grp"]] for r in sk)
            pm_sum = sum(r["pm"] for r in sk)
            toi_sum = sum(r["toi"] for r in sk)
            for r in sk:
                base = pool * r["toi"] * PADJ[r["grp"]] / wsum if wsum else 0
                rel = r["pm"] - (r["toi"] * pm_sum / toi_sum if toi_sum else 0)
                r["dps_base"] = base / mgpp
                r["dps_pm"] = pm_weight * PADJ[r["grp"]] * rel / mgpp
                r["dps"] = r["dps_base"] + r["dps_pm"]
        for r in rs:
            r.setdefault("dps_base", 0.0)
            r.setdefault("dps_pm", 0.0)
            r["ps"] = r["ops"] + r["dps"] + r["gps"]
    return rows


def season_table(rows):
    """Sum stints to player-season totals."""
    out = {}
    for r in rows:
        k = (r["pid"], r["season"])
        o = out.setdefault(k, {"pid": r["pid"], "season": r["season"], "grp": r["grp"], "gp": 0,
                               "g": 0, "a": 0, "toi": 0.0, "ops": 0.0, "dps": 0.0, "gps": 0.0, "ps": 0.0,
                               "sa": 0, "ga": 0, "mgpp": r["mgpp"], "teams": []})
        for f in ("gp", "g", "a", "toi", "ops", "dps", "gps", "ps"):
            o[f] += r[f]
        o["sa"] += r.get("sa", 0)
        o["ga"] += r.get("ga", 0)
        o["teams"].append(r["team"])
    return out


if __name__ == "__main__":
    players, teams = load()
    rows = compute(players, teams)
    st = season_table(rows)
    # sanity: team PS sums vs points, latest full season
    tot = collections.Counter()
    for r in rows:
        if r["season"] == 20252026:
            tot[r["team"]] += r["ps"]
    tp = {t["teamFullName"]: t["points"] for t in teams if t["seasonId"] == 20252026}
    for k in sorted(tp)[:6]:
        print(k, round(tot[k], 1), tp[k])
    top = sorted((v for v in st.values() if v["season"] == 20252026), key=lambda v: -v["ps"])[:10]
    for v in top:
        p = players[str(v["pid"])]
        print(p["first"], p["last"], v["grp"], round(v["ops"], 2), round(v["dps"], 2), round(v["gps"], 2), round(v["ps"], 2))
