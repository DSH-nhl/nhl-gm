"""Season-by-season career tables, and how long a team holds a prospect's signing rights.

Run as a script (after players.py) it writes docs/data/careers.json: every NHL season a
player finished before this one, regular season and playoffs, from the NHL's own records;
for prospects and young players also this season and the three before it in every other league ("o"), the World Juniors
and other tournaments ("i"), how his scoring compared with drafted players his age in the same league ("v"), and letters and character awards ("c"). The player pages load it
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
import bisect
import collections
import datetime as dt
import gzip
import json
import pathlib
import re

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


TOURN = {"WJC-20": "World Juniors", "WJC-A": "World Juniors", "WJC-18": "U18 Worlds", "WJ18-A": "U18 Worlds", "Hlinka Gretzky Cup": "Hlinka Gretzky Cup", "WC": "World Championship", "OG": "Olympics", "Memorial Cup": "Memorial Cup"}
YOUNG_GP, YOUNG_AGE = 82, 25


def other_row(rec, s):
    """One line outside the NHL: skaters as skater_row; goalies [games, wins, losses, save % x 1000, shutouts]."""
    if rec["pos"] == "G":
        return [s.get("gamesPlayed") or 0, s.get("wins"), s.get("losses"), round(1000 * s["savePctg"]) if s.get("savePctg") else None, s.get("shutouts")]
    return [s.get("gamesPlayed") or 0, s.get("goals") or 0, s.get("assists") or 0, s.get("plusMinus")]


def add_up(rec, a, b):
    """Two lines for the same team put together (a goalie's save percentage by games)."""
    if not a:
        return b
    o = [x if y is None else y if x is None else x + y for x, y in zip(a, b)]
    if rec["pos"] == "G" and a[3] is not None and b[3] is not None:
        o[3] = round((a[3] * a[0] + b[3] * b[0]) / max(1, a[0] + b[0]))
    return o


def elsewhere(rec, season, back=3):
    """This season and the three before it outside the NHL, every league and team he had 3 games with, oldest first."""
    rows = collections.OrderedDict()
    for s in sorted(rec["seasons"], key=lambda s: (s["season"], s.get("seq") or 0)):
        if s["league"] in EVENTS or s["league"] == "NHL" or s["type"] not in (2, 3) or not season - back * 10001 <= s["season"] <= season or not s.get("gamesPlayed"):
            continue
        r = rows.setdefault((s["season"], s["league"], s["team"]), [None, None])
        r[s["type"] - 2] = add_up(rec, r[s["type"] - 2], other_row(rec, s))
    return [[y // 10000, f"{lg}, {clean(t)}"] + (r[0] or [0] * len(r[1])) + (r[1] or []) for (y, lg, t), r in rows.items() if (r[0] or [0])[0] >= 3 or (r[1] or [0])[0] >= 3]


def tournaments(rec, season):
    """World Juniors, U18 Worlds and the like: [start year, tournament, country or club, his line]."""
    out = []
    for s in sorted(rec["seasons"], key=lambda s: (s["season"], s.get("seq") or 0)):
        if s["league"] in TOURN and s["type"] in (2, 3) and s["season"] <= season and s.get("gamesPlayed"):
            t = re.sub(r" (U20|U18|Jr\.?|JR|Juniors|20|18)$", "", clean(s["team"]))
            if out and out[-1][:3] == [s["season"] // 10000, TOURN[s["league"]], t]:
                out[-1] = out[-1][:3] + add_up(rec, out[-1][3:], other_row(rec, s))
            else:
                out.append([s["season"] // 10000, TOURN[s["league"]], t] + other_row(rec, s))
    return out


def missing(rec, have, more):
    """Tournaments his Wikipedia article has and the NHL's records don't (leaders.py "intl"). One the NHL files a year apart with the
    same line is the same one."""
    add = []
    for y, ev, t, *line in more:
        if not 1 <= (line or [0])[0] <= 12 or len(line) != (4 if rec["pos"] == "G" else 3) or y < int((rec.get("birth") or "1900")[:4]) + 15:
            continue
        if any(h[1] == ev and (h[0] == y or abs(h[0] - y) == 1 and h[3:3 + len(line)] == line) for h in have + add):
            continue
        add.append([y, ev, t] + line + [None])
    return sorted(have + add, key=lambda r: (r[0], {"Hlinka Gretzky Cup": 0, "World Juniors": 2, "Olympics": 3, "U18 Worlds": 4, "World Championship": 5}.get(r[1], 1))) if add else have


def peers(P, draft):
    """Points per game of every drafted skater by position, league and age (drafts since 2001, seasons to last year), sorted."""
    import playermodel as pm
    import prospects as pr
    ids = {str(d["playerId"]) for d in draft if d.get("playerId") and d["draftYear"] >= 2001}
    out = collections.defaultdict(list)
    for k in ids:
        p = P.get(k)
        if not p or p["pos"] == "G" or not p.get("birth"):
            continue
        for s in pm.SEASONS:
            x = pr.season_line(p, s) if s <= pm.LAST_FULL else None
            if x and x[1] >= 10 and 16 <= x[3] < 27:
                out["D" if p["pos"] == "D" else "F", x[0], int(x[3])].append(x[2])
    return {k: sorted(v) for k, v in out.items()}


def path(rec, pool, season, back=3):
    """How he's scored against drafted players of his position and age in the same league, season by season:
    [start year, league, games, points per game x 100, share of them he beat (None: too few to say)]"""
    import playermodel as pm
    import prospects as pr
    out = []
    if rec["pos"] == "G" or not rec.get("birth"):
        return out
    for n in range(back, -1, -1):
        s = season - n * 10001
        x = pr.season_line(rec, s) if s in pm.IDX else None
        if not x:
            continue
        g = "D" if rec["pos"] == "D" else "F"
        l = [v for a in (-1, 0, 1) for v in pool.get((g, x[0], int(x[3]) + a), [])] if len(pool.get((g, x[0], int(x[3])), [])) < 40 else pool[g, x[0], int(x[3])]
        out.append([s // 10000, x[0], x[1], round(100 * x[2]), round(100 * bisect.bisect_left(l, x[2] + 1e-9) / len(l)) if len(l) >= 40 else None])
    return out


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
    pool = peers(P, json.loads((HIST / "draft.json").read_text()))
    lf = ROOT / "data" / "derived" / "leaders.json"       # letters and character awards (leaders.py)
    LJ = json.loads(lf.read_text()) if lf.exists() else {}
    LD, INT = LJ.get("players", {}), LJ.get("intl", {})
    out = {}
    for p in cur["players"]:
        rec = P.get(str(p["id"]))
        c = career(rec, season) if rec else {}
        if rec and p["age"] < 28 and (p["status"] == "prospect" or (p.get("cgp") or 0) < YOUNG_GP or p["age"] < YOUNG_AGE):      # a prospect, or young: where he comes from
            c["o"] = elsewhere(rec, season)
            c["i"] = missing(rec, tournaments(rec, season), INT.get(str(p["id"]), []))
            c["v"] = path(rec, pool, season) if p["status"] == "prospect" or (p.get("cgp") or 0) < YOUNG_GP else []
            c["c"] = [x[:3] for x in LD.get(str(p["id"]), []) if x[1]]
            c = {k: v for k, v in c.items() if v}
        if c:
            out[p["id"]] = c
    (DOCS / "careers.json").write_text(json.dumps({"season": season, "players": out}, separators=(",", ":"), ensure_ascii=False))
    print("careers:", len(out), "players,", (DOCS / "careers.json").stat().st_size, "bytes")


if __name__ == "__main__":
    main()
