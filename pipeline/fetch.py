"""Download current NHL standings and every team's season schedule.

Runs inside GitHub Actions (the NHL's public web API, api-web.nhle.com,
needs no key). Writes raw JSON to data/raw/.
"""
import json
import pathlib
import time
import urllib.request

BASE = "https://api-web.nhle.com/v1"
RAW = pathlib.Path(__file__).resolve().parent.parent / "data" / "raw"
RAW.mkdir(parents=True, exist_ok=True)


def get(path, tries=4):
    url = f"{BASE}/{path}"
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "nhl-gm (github.com/DSH-nhl/nhl-gm)"})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except Exception as e:  # noqa: BLE001
            if i == tries - 1:
                raise
            time.sleep(2 * (i + 1))


def main():
    standings = get("standings/now")
    (RAW / "standings.json").write_text(json.dumps(standings, indent=1))
    teams = sorted(t["teamAbbrev"]["default"] for t in standings["standings"])
    season = standings["standings"][0].get("seasonId")
    schedules = {}
    for abbr in teams:
        sched = get(f"club-schedule-season/{abbr}/{season}")
        schedules[abbr] = [
            {
                "id": g["id"],
                "date": g["gameDate"],
                "type": g["gameType"],
                "state": g["gameState"],
                "home": g["homeTeam"]["abbrev"],
                "away": g["awayTeam"]["abbrev"],
                "home_score": g["homeTeam"].get("score"),
                "away_score": g["awayTeam"].get("score"),
                "last_period": (g.get("gameOutcome") or {}).get("lastPeriodType"),
            }
            for g in sched["games"]
        ]
        time.sleep(0.3)
    (RAW / "schedules.json").write_text(json.dumps({"season": season, "teams": schedules}, indent=1))
    print(f"season {season}: {len(teams)} teams, standings date {standings.get('standingsDateTimeUtc')}")


if __name__ == "__main__":
    main()
