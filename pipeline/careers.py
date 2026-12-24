"""Season-by-season career tables, and how long a team holds a prospect's signing rights.

Run as a script (after players.py) it writes docs/data/careers.json: every NHL season a
player finished before this one, regular season and playoffs, from the NHL's own records;
for a man with no NHL seasons, his last four seasons elsewhere. The player pages load it
when they need it.

`rights(...)` gives the last year an unsigned draft pick can be signed:
- 2026 draft and later (2025 CBA): June 1 four years after the draft if he was picked in his
  first year of eligibility, three if later; a college player 30 days after he leaves school
  if that's later.
- Before that: two years for CHL players, four for players from US leagues, four from the
  year he was first eligible (at least two from the draft) for Europeans; a college player
  August 15 after he leaves school if that's later; Russians have no limit.
(FlamesNation, July 2026; Pro Hockey Rumors, March 2026.)
"""
import collections
import datetime as dt
import gzip
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
HIST = ROOT / "data" / "raw" / "history"
DOCS = ROOT / "docs" / "data"
ABBR = {
    "Anaheim Ducks": "ANA", "Boston Bruins": "BOS", "Buffalo Sabres": "BUF", "Calgary Flames": "CGY", "Carolina Hurricanes": "CAR",
    "Chicago Blackhawks": "CHI", "Colorado Avalanche": "COL", "Columbus Blue Jackets": "CBJ", "Dallas Stars": "DAL", "Detroit Red Wings": "DET",
    "Edmonton Oilers": "EDM", "Florida Panthers": "FLA", "Los Angeles Kings": "LAK", "Minnesota Wild": "MIN", "Montréal Canadiens": "MTL",
    "Nashville Predators": "NSH", "New Jersey Devils": "NJD", "New York Islanders": "NYI", "New York Rangers": "NYR", "Ottawa Senators": "OTT",
    "Philadelphia Flyers": "PHI", "Pittsburgh Penguins": "PIT", "San Jose Sharks": "SJS", "Seattle Kraken": "SEA", "St. Louis Blues": "STL",
    "Tampa Bay Lightning": "TBL", "Toronto Maple Leafs": "TOR", "Utah Hockey Club": "UTA", "Utah Mammoth": "UTA", "Vancouver Canucks": "VAN",
    "Vegas Golden Knights": "VGK", "Washington Capitals": "WSH", "Winnipeg Jets": "WPG", "Arizona Coyotes": "ARI", "Phoenix Coyotes": "PHX",
    "Atlanta Thrashers": "ATL", "Mighty Ducks of Anaheim": "ANA",
}
CHL = {"OHL", "WHL", "QMJHL", "LHJMQ"}
EVENTS = {"WC", "OG", "International", "WJC-20", "WJC-18", "WJ18-A", "WJC-A", "WCup", "M-Cup", "Champions HL", "4 Nations", "WHC-17", "Hlinka Gretzky Cup", "WJAC-19", "Memorial Cup"}
TRIES = {"USA", "Canada"}


def clean(name):
    """Some foreign club names come double-encoded ("GottÃ©ron")."""
    try:
        return name.encode("cp1252").decode("utf-8")
    except (UnicodeError, AttributeError):
        return name


def rights(rec, pick, season):
    """(year, college) of the deadline, (0, False) for no limit, or None when he's signed, undrafted or we can't tell."""
    if not pick or not rec or not rec.get("birth"):
        return None
    reg = [s for s in rec["seasons"] if s["type"] == 2 and (s.get("gamesPlayed") or 0) > 0]
    pro = sum(s.get("gamesPlayed") or 0 for s in reg if s["league"] in ("NHL", "AHL", "ECHL"))
    if pro >= 10:                                         # playing in the team's system: under contract
        return None
    drafted, league = pick["draftYear"], (pick.get("amateurLeague") or "").upper()
    b = dt.date.fromisoformat(rec["birth"])
    first = b.year + 18 + (0 if (b.month, b.day) <= (9, 15) else 1)      # first draft he could be picked in
    last = max((s["season"] for s in reg), default=0)
    now = {s["league"] for s in reg if s["season"] == last}
    school = sorted(s["season"] // 10000 for s in reg if s["league"] == "NCAA")
    college = "NCAA" in now or (school and last == season)
    russian = league.startswith("RUSSIA") or bool(now & {"KHL", "VHL", "MHL"})
    if drafted >= 2026:
        year = drafted + (4 if drafted <= first else 3)
    elif russian:
        return 0, False
    elif league in CHL and not school:
        year = drafted + 2
    elif any(league.startswith(x) for x in ("SWEDEN", "FINLAND", "CZECH", "SLOVAK", "GERMAN", "AUSTRIA", "NORWAY", "DENMARK", "SWISS", "LATVIA", "BELARUS")):
        if league.startswith("SWISS"):
            return 0, False
        year = max(first + 4, drafted + 2)
    else:
        year = drafted + 4
    if college and school:
        year = max(year, drafted + 4 if drafted < 2026 else year, school[0] + 4)
    return (year, bool(college)) if year > season // 10000 else None


def add_rights(out, players, draft, season):
    """Put `rt` (last year he can be signed, 0 = no limit) and `rc` (college: after he leaves school) on unsigned prospects."""
    picks = {d["playerId"]: d for d in draft if d.get("playerId")}
    n = collections.Counter()
    for r in out:
        if r["status"] != "prospect" or r.get("aav") is not None:
            continue
        x = rights(players.get(str(r["id"])), picks.get(r["id"]), season)
        if x is None:
            continue
        r["rt"] = x[0]
        if x[1]:
            r["rc"] = 1
        n[x[0]] += 1
    return n


def add_junior(out, draft, since=2024):
    """Put `jc` on players drafted out of the OHL, WHL or QMJHL in recent drafts: under the NHL-CHL agreement they
    go back to junior, not the AHL, until they're 20 by December 31 (GM mode; the draft lists his amateur league)."""
    picks = {d["playerId"]: d for d in draft if d.get("playerId") and d.get("draftYear", 0) >= since}
    n = 0
    for r in out:
        d = picks.get(r["id"])
        if d and (d.get("amateurLeague") or "").upper() in CHL:
            r["jc"] = 1
            n += 1
    return n


def goalie_row(s):
    return [s.get("gamesPlayed") or 0, s.get("wins") or 0, s.get("losses") or 0, s.get("otLosses") or 0, s.get("goalsAgainst") or 0, s.get("shotsAgainst") or 0, s.get("shutouts") or 0]


def skater_row(s):
    return [s.get("gamesPlayed") or 0, s.get("goals") or 0, s.get("assists") or 0, s.get("plusMinus") or 0]


def career(rec, season):
    """{"n": NHL rows, "o": rows from other leagues, "s": team-by-team regular-season rows for NHL seasons
    (this one included) in which he played for more than one team}; a row is [start year, team, regular..., playoffs...]"""
    f, nothing = (goalie_row, [0] * 7) if rec["pos"] == "G" else (skater_row, [0] * 4)
    rows = collections.OrderedDict()
    for s in sorted(rec["seasons"], key=lambda s: (s["season"], s["type"], s.get("seq") or 0)):
        if s["league"] != "NHL" or s["type"] not in (2, 3) or s["season"] >= season or not s.get("gamesPlayed"):
            continue
        r = rows.setdefault(s["season"], [[], list(nothing), list(nothing)])
        a = ABBR.get(s["team"], s["team"])
        if a not in r[0]:
            r[0].append(a)
        r[s["type"] - 1] = [x + y for x, y in zip(r[s["type"] - 1], f(s))]
    out = {}
    split = collections.OrderedDict()                     # (season, team) -> regular-season line, in the order he played there
    for s in sorted(rec["seasons"], key=lambda s: (s["season"], s.get("seq") or 0)):
        if s["league"] != "NHL" or s["type"] != 2 or s["season"] > season or not s.get("gamesPlayed"):
            continue
        k = (s["season"], ABBR.get(s["team"], s["team"]))
        split[k] = [x + y for x, y in zip(split.get(k, list(nothing)), f(s))]
    many = {y for y, _ in split if sum(1 for z, _ in split if z == y) > 1}
    if many:
        out["s"] = [[y // 10000, t] + v for (y, t), v in split.items() if y in many]
    trim = lambda r: r[1] + (r[2] if r[2][0] else [])
    if rows:
        out["n"] = [[y // 10000, "/".join(r[0])] + trim(r) for y, r in rows.items()]
    elif rec["pos"] != "G":                               # no NHL seasons yet: where he's been playing
        best = {}
        for s in rec["seasons"]:
            if s["league"] in EVENTS or s["type"] not in (2, 3) or s["season"] > season or not s.get("gamesPlayed") or s["league"] == "NHL":
                continue
            k = (s["season"], s["league"], s["team"])
            r = best.setdefault(k, [list(nothing), list(nothing)])
            r[s["type"] - 2] = [x + y for x, y in zip(r[s["type"] - 2], f(s))]
        rows2 = []
        for y in sorted({k[0] for k in best})[-4:]:
            k = max((k for k in best if k[0] == y), key=lambda k: best[k][0][0])
            if best[k][0][0] >= 5:
                rows2.append([y // 10000, f"{k[1]}, {clean(k[2])}"] + trim([0] + best[k]))
        if rows2:
            out["o"] = rows2
    return out


def main():
    P = json.load(gzip.open(HIST / "players.json.gz"))
    act = HIST / "active.json.gz"                         # the daily refresh of current players and prospects, when there is one
    if act.exists():
        P.update(json.load(gzip.open(act)))
    cur = json.loads((DOCS / "players.json").read_text())
    season = cur["meta"]["season"]
    out = {}
    for p in cur["players"]:
        rec = P.get(str(p["id"]))
        c = career(rec, season) if rec else {}
        if c:
            out[p["id"]] = c
    (DOCS / "careers.json").write_text(json.dumps({"season": season, "players": out}, separators=(",", ":"), ensure_ascii=False))
    print("careers:", len(out), "players,", (DOCS / "careers.json").stat().st_size, "bytes")


if __name__ == "__main__":
    main()
