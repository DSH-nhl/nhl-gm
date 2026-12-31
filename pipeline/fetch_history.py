"""Download player and team history from the NHL's free public APIs.

Runs in GitHub Actions (these hosts need no key). Writes to data/raw/history/:
  teams.json        team regular-season totals, every season since 2000-01
  draft.json        every NHL draft pick 2000 to the latest draft
  players.json.gz   one trimmed record per player: bio, draft details and
                    year-by-year stats in every league (NHL rows keep all fields)
  rosters.json      each team's current roster and prospect list, and "others":
                    everyone else the NHL lists as active with that team

Usage: python pipeline/fetch_history.py [--active-only]
  --active-only refreshes just the players on current rosters and prospect
  lists, plus this season's team totals, into overlay files (fast; for the
  daily run). The full run takes about 6 minutes.
"""
import concurrent.futures as cf
import gzip
import json
import pathlib
import sys
import time
import urllib.parse
import urllib.request

WEB = "https://api-web.nhle.com/v1"
STATS = "https://api.nhle.com/stats/rest/en"
RECORDS = "https://records.nhl.com/site/api"
SEARCH = "https://search.d3.nhle.com/api/v1/search/player"
OUT = pathlib.Path(__file__).resolve().parent.parent / "data" / "raw" / "history"
OUT.mkdir(parents=True, exist_ok=True)
UA = {"User-Agent": "nhl-gm fan project (github.com/DSH-nhl/nhl-gm)"}
FIRST_SEASON = 2000          # 2000-01
FIRST_DRAFT = 2000


def get(url, tries=5):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=40) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if i == tries - 1:
                raise
        except Exception:  # noqa: BLE001
            if i == tries - 1:
                raise
        time.sleep(1.5 * (i + 1))


def stats_all(report, season):
    """Every row of a stats-API report for one regular season.

    The API gives at most 100 rows a request (even when asked for all) and,
    without a sort, can change the order between pages, which repeats some
    players and skips others. So: sorted by id, page by page, repeats dropped,
    and checked against the total it reports."""
    key = "teamId" if report.startswith("team/") else "playerId"
    # Since 2026-12-17 the API only accepts the exact form NHL.com's own stats
    # pages send: compact sort JSON and "gameTypeId=2 and seasonId<=S and
    # seasonId>=S" in that order ("seasonId=S" gets 400 "Unsupported request").
    sort = urllib.parse.quote(json.dumps([{"property": key, "direction": "ASC"}], separators=(",", ":")))
    exp = urllib.parse.quote(f"gameTypeId=2 and seasonId<={season} and seasonId>={season}")
    found, start, total = {}, 0, 1
    while start < total:
        d = get(f"{STATS}/{report}?isAggregate=false&isGame=false&sort={sort}&start={start}&limit=100&cayenneExp={exp}") or {}
        total = d.get("total") or 0
        for r in d.get("data", []):
            found[r[key]] = r
        start += 100
    if len(found) < total:
        print(f"warning: {report} {season}: {len(found)} of {total} rows")
    return list(found.values())


def current_season():
    st = get(f"{WEB}/standings/now")
    return int(st["standings"][0]["seasonId"]), sorted(t["teamAbbrev"]["default"] for t in st["standings"])


NHL_KEEP_DROP = {"teamName", "teamCommonName", "teamPlaceNameWithPreposition"}


def trim_player(d):
    if not d:
        return None
    seasons = []
    for s in d.get("seasonTotals", []):
        row = {
            "season": s.get("season"),
            "type": s.get("gameTypeId"),
            "league": s.get("leagueAbbrev"),
            "team": (s.get("teamName") or {}).get("default"),
            "seq": s.get("sequence"),
        }
        if s.get("leagueAbbrev") == "NHL":
            row.update({k: v for k, v in s.items() if k not in NHL_KEEP_DROP and k not in row})
        else:
            for k in ("gamesPlayed", "goals", "assists", "points", "pim", "plusMinus",
                      "goalsAgainstAvg", "savePctg", "wins", "losses", "shutouts"):
                if k in s:
                    row[k] = s[k]
        seasons.append(row)
    nm = lambda k: (d.get(k) or {}).get("default")
    return {
        "id": d.get("playerId"),
        "first": nm("firstName"),
        "last": nm("lastName"),
        "pos": d.get("position"),
        "birth": d.get("birthDate"),
        "country": d.get("birthCountry"),
        "shoots": d.get("shootsCatches"),
        "height": d.get("heightInInches"),
        "weight": d.get("weightInPounds"),
        "active": d.get("isActive"),
        "team": d.get("currentTeamAbbrev"),
        "number": d.get("sweaterNumber"),
        "headshot": d.get("headshot"),
        "draft": d.get("draftDetails"),
        "seasons": seasons,
    }


def fetch_players(ids):
    out = {}
    with cf.ThreadPoolExecutor(max_workers=8) as ex:
        futs = {ex.submit(get, f"{WEB}/player/{pid}/landing"): pid for pid in ids}
        for i, f in enumerate(cf.as_completed(futs)):
            pid = futs[f]
            try:
                rec = trim_player(f.result())
            except Exception as e:  # noqa: BLE001
                print("failed", pid, e)
                rec = None
            if rec:
                out[pid] = rec
            if i % 500 == 0:
                print(f"  players {i}/{len(ids)}", flush=True)
    return out


def rosters_and_prospects(teams):
    res = {}
    for t in teams:
        ro = get(f"{WEB}/roster/{t}/current") or {}
        pr = get(f"{WEB}/prospects/{t}") or {}
        ids = lambda grp: [p["id"] for k in ("forwards", "defensemen", "goalies") for p in grp.get(k, [])]
        res[t] = {"roster": ids(ro), "prospects": ids(pr)}
        time.sleep(0.2)
    return res


def add_others(rosters):
    """Every other man the NHL lists as active with a team.

    A roster holds the men on the NHL club and the prospects page a team's own draft picks and signings for a few years; a
    man signed to play in the minors who hasn't been in the NHL lately is on neither (Alex Gagne, Colorado; David, Dec 31,
    2026). NHL.com's player search knows them all. If it can't be read, the last list stands."""
    have = {i for t in rosters.values() for i in t["roster"] + t["prospects"]}
    try:
        rows = get(f"{SEARCH}?culture=en-us&limit=10000&q=%2A&active=true") or []
    except Exception as e:  # noqa: BLE001
        print("player search failed:", e)
        rows = []
    if len(rows) > 1000:
        for t in rosters.values():
            t["others"] = []
        for x in rows:
            pid = int(x["playerId"])
            if x.get("teamAbbrev") in rosters and pid not in have:
                rosters[x["teamAbbrev"]]["others"].append(pid)
    else:
        f = OUT / "rosters.json"
        old = json.loads(f.read_text())["teams"] if f.exists() else {}
        for a, t in rosters.items():
            t["others"] = [i for i in old.get(a, {}).get("others", []) if i not in have]
    print("active with a team, on neither list:", sum(len(t["others"]) for t in rosters.values()))


def main():
    active_only = "--active-only" in sys.argv
    season, teams = current_season()
    print("current season", season)
    rosters = rosters_and_prospects(teams)
    add_others(rosters)
    (OUT / "rosters.json").write_text(json.dumps({"season": season, "teams": rosters}))
    pfile = OUT / "players.json.gz"

    if active_only and pfile.exists():
        # Daily: refresh only players who are on a roster or prospect list or
        # have played this season, plus this season's team totals. Written as
        # small overlay files that are not committed (see .gitignore); the
        # full history file is refreshed monthly.
        ids = {i for t in rosters.values() for i in t["roster"] + t["prospects"] + t["others"]}
        for r in stats_all("skater/summary", season) + stats_all("goalie/summary", season):
            ids.add(r["playerId"])
        print("refreshing", len(ids), "active players")
        active = fetch_players(sorted(ids))
        (OUT / "active.json.gz").write_bytes(gzip.compress(json.dumps(active, separators=(",", ":")).encode(), 6))
        cur = stats_all("team/summary", season)
        for r in cur:
            r["seasonId"] = season
        (OUT / "teams_current.json").write_text(json.dumps(cur))
        print("active players saved", len(active))
        return
    else:
        team_rows, ids = [], set()
        last = season // 10000
        for y in range(FIRST_SEASON, last + 1):
            sid = y * 10000 + y + 1
            if y == 2004:
                continue          # lockout, no season
            tr = stats_all("team/summary", sid)
            for r in tr:
                r["seasonId"] = sid
            team_rows += tr
            for r in stats_all("skater/summary", sid) + stats_all("goalie/summary", sid):
                ids.add(r["playerId"])
            print(f"season {sid}: {len(tr)} teams, {len(ids)} players so far", flush=True)
        (OUT / "teams.json").write_text(json.dumps(team_rows))

        draft = []
        for y in range(FIRST_DRAFT, last + 1):
            d = get(f"{RECORDS}/draft?cayenneExp=" + urllib.parse.quote(f"draftYear={y}") + "&limit=-1") or {}
            draft += d.get("data", [])
        (OUT / "draft.json").write_text(json.dumps(draft))
        for r in draft:
            if r.get("playerId"):
                ids.add(r["playerId"])
        for t in rosters.values():
            ids.update(t["roster"] + t["prospects"] + t["others"])
        print("draft picks", len(draft), "| players to fetch", len(ids), flush=True)
        players = fetch_players(sorted(ids))

    pfile.write_bytes(gzip.compress(json.dumps(players, separators=(",", ":")).encode(), 9))
    for f in ("active.json.gz", "teams_current.json"):     # the full file supersedes overlays
        (OUT / f).unlink(missing_ok=True)
    print("players saved", len(players), "| file MB", round(pfile.stat().st_size / 1e6, 1))


if __name__ == "__main__":
    main()
