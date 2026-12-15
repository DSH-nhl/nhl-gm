"""This season's extra stats from the NHL's free stats API: faceoffs, hits,
blocked shots, giveaways, takeaways, power-play and penalty-kill ice time and
shootouts, for every player and team.

Runs in GitHub Actions after fetch_history.py (which refreshes the player list
and team totals). Writes data/raw/stats.json, which players.py merges into the
site's player and team files. If the NHL's feed changes or a report comes back
short, it stops without writing, so the last good file stays in place.
"""
import datetime as dt
import json
import pathlib

from fetch_history import current_season, stats_all

OUT = pathlib.Path(__file__).resolve().parent.parent / "data" / "raw" / "stats.json"

# our key -> (report, NHL field)
SKATER = {
    "hit": ("realtime", "hits"), "blk": ("realtime", "blockedShots"),
    "gv": ("realtime", "giveaways"), "tk": ("realtime", "takeaways"),
    "evw": ("faceoffwins", "evFaceoffsWon"), "evl": ("faceoffwins", "evFaceoffsLost"),
    "ppw": ("faceoffwins", "ppFaceoffsWon"), "ppl": ("faceoffwins", "ppFaceoffsLost"),
    "shw": ("faceoffwins", "shFaceoffsWon"), "shl": ("faceoffwins", "shFaceoffsLost"),
    "fow": ("faceoffwins", "totalFaceoffWins"), "fol": ("faceoffwins", "totalFaceoffLosses"),
    "toi": ("timeonice", "timeOnIce"), "pp_toi": ("timeonice", "ppTimeOnIce"), "sh_toi": ("timeonice", "shTimeOnIce"),
    "gp": ("timeonice", "gamesPlayed"),
    "sog": ("shootout", "shootoutGoals"), "soa": ("shootout", "shootoutShots"), "sow": ("shootout", "shootoutGameDecidingGoals"),
    "csog": ("shootout", "careerShootoutGoals"), "csoa": ("shootout", "careerShootoutShots"),
}
GOALIE = {
    "sow": ("shootout", "shootoutWins"), "sol": ("shootout", "shootoutLosses"),
    "sos": ("shootout", "shootoutSaves"), "soa": ("shootout", "shootoutShotsAgainst"),
    "cs": ("shootout", "careerShootoutSaves"), "ca": ("shootout", "careerShootoutShotsAgainst"),
    "csow": ("shootout", "careerShootoutWins"), "csol": ("shootout", "careerShootoutLosses"),
}
TEAM = {
    "hit": ("realtime", "hits"), "blk": ("realtime", "blockedShots"),
    "gv": ("realtime", "giveaways"), "tk": ("realtime", "takeaways"), "gp": ("realtime", "gamesPlayed"),
    "evw": ("faceoffwins", "evFaceoffsWon"), "evl": ("faceoffwins", "evFaceoffsLost"),
    "ppw": ("faceoffwins", "ppFaceoffsWon"), "ppl": ("faceoffwins", "ppFaceoffsLost"),
    "shw": ("faceoffwins", "shFaceoffsWon"), "shl": ("faceoffwins", "shFaceoffsLost"),
    "fow": ("faceoffwins", "faceoffsWon"), "fol": ("faceoffwins", "faceoffsLost"),
    "pp_toi": ("powerplaytime", "timeOnIcePp"), "pp_opp": ("powerplaytime", "ppOpportunities"), "ppg": ("powerplaytime", "powerPlayGoalsFor"),
    "sh_toi": ("penaltykilltime", "timeOnIceShorthanded"), "sh_opp": ("penaltykilltime", "timesShorthanded"),
    "sow": ("shootout", "shootoutWins"), "sol": ("shootout", "shootoutLosses"),
    "sog": ("shootout", "shootoutGoals"), "soa": ("shootout", "shootoutShots"),
    "sos": ("shootout", "shootoutSaves"), "sosa": ("shootout", "shootoutShotsAgainst"),
}


def collect(kind, fields, season, key):
    """One dict per player or team, joined across the reports it needs."""
    out = {}
    for rep in sorted({r for r, _ in fields.values()}):
        rows = stats_all(f"{kind}/{rep}", season)
        seen = set()
        for r in rows:
            k = str(r[key])
            if k in seen:
                raise SystemExit(f"{kind}/{rep}: {k} appears twice")
            seen.add(k)
            d = out.setdefault(k, {})
            if kind == "team":
                d["name"] = r["teamFullName"]
            for ours, (rr, theirs) in fields.items():
                if rr == rep:
                    if theirs not in r:
                        raise SystemExit(f"{kind}/{rep}: field {theirs} is missing")
                    d[ours] = r[theirs] or 0
        print(f"{kind}/{rep}: {len(rows)} rows")
    return out


def main():
    season, teams = current_season()
    sk = collect("skater", SKATER, season, "playerId")
    go = collect("goalie", GOALIE, season, "playerId")
    tm = collect("team", TEAM, season, "teamId")
    if len(tm) != len(teams) or len(sk) < 500:
        raise SystemExit(f"short download: {len(tm)} teams, {len(sk)} skaters")
    # every draw has a winner and a loser, and every shootout too, so the league must balance
    tot = lambda d, k: sum(r.get(k, 0) for r in d.values())
    print("league faceoffs won/lost:", tot(tm, "fow"), tot(tm, "fol"), "| by players:", tot(sk, "fow"), tot(sk, "fol"))
    print("league shootouts won/lost:", tot(tm, "sow"), tot(tm, "sol"), "| hits, teams vs players:", tot(tm, "hit"), tot(sk, "hit"),
          "| blocks:", tot(tm, "blk"), tot(sk, "blk"))
    if tot(tm, "fow") != tot(tm, "fol"):
        print("warning: team faceoffs don't balance (the feed may be mid-update)")
    OUT.write_text(json.dumps({"season": season, "fetched_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
                               "skaters": sk, "goalies": go, "teams": tm}, separators=(",", ":")))
    print("saved", len(sk), "skaters,", len(go), "goalies,", len(tm), "teams")


if __name__ == "__main__":
    main()
