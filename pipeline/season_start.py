"""The league as it stood on opening night of 2026-27, for GM mode.

GM mode can start today or at the start of the season. For the second choice
the site needs what was known then, not what has happened since: this script
copies the project to a scratch folder, takes this season's games out of every
input, puts every player back on his opening-night team and every pick back
with its owner that day, and runs the normal models (players.py, picks.py) on
that copy. Nothing from the 2026-27 season enters the projections.

  python pipeline/season_start.py fetch    opening-night lineups (needs the NHL API)
  python pipeline/season_start.py build    writes docs/data/start/{players,picks,teams,lines}.json

Opening-night rosters: everyone who dressed or was scratched in a team's first
game, plus regulars who were hurt that night. Others: the first team a player
appeared for, then trades since opening night undone (data/trades.json).
Run once (season_start.yml); the past doesn't change.
"""
import collections
import datetime as dt
import gzip
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OPEN = RAW / "opening.json"
CUR, LAST = 20262027, 20252026
OPENING = "2026-09-29"

# picks that changed hands after opening night (see the dates in ownership.py): owner on opening night
PICKS_BACK = {(2027, 2, "DET"): "ANA", (2027, 2, "VGK"): "NSH", (2027, 2, "MTL"): "MTL", (2027, 3, "DET"): "DET",
              (2027, 4, "FLA"): "PHI", (2027, 5, "LAK"): "LAK", (2027, 6, "NYR"): "NYR", (2027, 7, "NJD"): "NJD", (2027, 7, "WSH"): "WSH",
              (2028, 2, "DET"): "DET", (2028, 4, "MTL"): "MTL", (2029, 2, "NJD"): "NJD", (2029, 4, "NYR"): "NYR"}


def fetch():
    from fetch import get as api
    import lines as ln
    sched = json.loads((RAW / "schedules.json").read_text())["teams"]
    pos, names, box, shifts, out = ln.positions(), {}, {}, {}, {}
    for team, games in sched.items():
        first = sorted([g for g in games if g["type"] == 2 and g["state"] in ("OFF", "FINAL")], key=lambda g: (g["date"], g["id"]))[:3]
        gl = []
        for g in first:
            if g["id"] not in shifts:
                d = ln.get(f"https://api.nhle.com/stats/rest/en/shiftcharts?cayenneExp=gameId={g['id']}")
                shifts[g["id"]] = (d or {}).get("data", [])
                time.sleep(0.2)
            for s in shifts[g["id"]]:
                names[s["playerId"]] = f'{s["firstName"]} {s["lastName"]}'
            if shifts[g["id"]]:
                gl.append((g["id"], shifts[g["id"]]))
        gid = first[0]["id"]
        if gid not in box:
            b, r = api(f"gamecenter/{gid}/boxscore"), api(f"gamecenter/{gid}/right-rail")
            box[gid] = {}
            for side in ("homeTeam", "awayTeam"):
                ps = b["playerByGameStats"][side]
                box[gid][b[side]["abbrev"]] = {
                    "dressed": [p["playerId"] for k in ("forwards", "defense", "goalies") for p in ps.get(k, [])],
                    "scratched": [p["id"] for p in ((r.get("gameInfo") or {}).get(side) or {}).get("scratches", [])]}
            time.sleep(0.2)
        res = ln.team_lines(team, gl, pos, names) if gl else None
        if res:
            res["games"] = [{"id": g["id"], "date": g["date"], "opp": g["away"] if g["home"] == team else g["home"]} for g in first[:len(gl)]]
        out[team] = {**box[gid][team], "lines": res}
    used = {p for t in out.values() if t["lines"] for k in ("F", "D") for x in t["lines"][k] for p in x} | {t["lines"]["G"] for t in out.values() if t["lines"]}
    OPEN.write_text(json.dumps({"teams": out, "names": {str(p): names.get(p, "") for p in used if p}}, separators=(",", ":")))
    print("opening night:", len(out), "teams,", sum(len(t["dressed"]) for t in out.values()), "dressed,", sum(len(t["scratched"]) for t in out.values()), "scratched")


def build():
    sys.path.insert(0, str(ROOT / "pipeline"))
    import pointshares as psmod
    players, teams = psmod.load()
    op = json.loads(OPEN.read_text()) if OPEN.exists() else {"teams": {}, "names": {}}
    st = json.loads((RAW / "standings.json").read_text())
    abbr = {t["teamName"]["default"]: t["teamAbbrev"]["default"] for t in st["standings"]}
    today = {p["id"]: p for p in json.loads((ROOT / "docs" / "data" / "players.json").read_text())["players"]}
    contracts = json.loads((ROOT / "data" / "derived" / "contracts.json").read_text())
    trades = sorted([t for t in json.loads((ROOT / "data" / "trades.json").read_text()) if t["date"] >= OPENING], key=lambda t: t["date"], reverse=True)

    # who was where on opening night
    was = {}
    for k, p in players.items():
        rows = [s for s in p["seasons"] if s["season"] == CUR and s["league"] == "NHL" and s["type"] == 2]
        if rows:
            a = abbr.get(min(rows, key=lambda s: s.get("seq", 0))["team"])
            if a:
                was[int(k)] = a
    for t in trades:                                  # newest first, so the earliest trade wins; over the first team he played for, as he may not have played before it
        for a, side in t["sides"].items():
            for pid in side.get("players", []):
                was[pid] = [x for x in t["teams"] if x != a][0]
    there = {}
    for a, t in op["teams"].items():
        for pid in t["dressed"] + t["scratched"]:
            was[pid] = there[pid] = a

    late = {int(k) for k, c in contracts["contracts"].items() if str(c.get("signed") or "") >= "2026-10" and int(k) not in there}
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="start_"))
    shutil.copytree(ROOT / "pipeline", tmp / "pipeline", ignore=shutil.ignore_patterns("__pycache__"))
    shutil.copytree(ROOT / "data", tmp / "data")
    (tmp / "docs" / "data").mkdir(parents=True)
    (tmp / "docs" / "data" / "lines.json").write_text(json.dumps({"teams": {a: t["lines"] for a, t in op["teams"].items() if t.get("lines")}}))

    rosters = {a: {"roster": [], "prospects": [], "minors": [], "ahl": []} for a in sorted(abbr.values())}
    for k, p in players.items():
        pid = int(k)
        this = [s for s in p["seasons"] if s["season"] == CUR]
        ahl, cur = (sum(s.get("gamesPlayed") or 0 for s in this if s["league"] == lg and s["type"] == 2) for lg in ("AHL", "NHL"))
        p["seasons"] = [s for s in p["seasons"] if s["season"] != CUR]
        now = today.get(pid)
        if pid in late:
            p["team"] = None
            continue
        a = was.get(pid) or p.get("team")
        if a in rosters:
            p["team"] = a
            nhl = sum(s.get("gamesPlayed") or 0 for s in p["seasons"] if s["league"] == "NHL" and s["type"] == 2)
            recent = sum(s.get("gamesPlayed") or 0 for s in p["seasons"] if s["league"] == "NHL" and s["type"] == 2 and s["season"] == LAST)
            # a regular who was hurt that night: he's played in the NHL since, or hasn't played anywhere
            hurt = now and now["status"] in ("roster", "other") and nhl >= 40 and (cur >= max(1, 2 * ahl) or (ahl == 0 and nhl >= 82 and (recent >= 25 or now["status"] == "roster")))
            if pid in there or hurt \
                    or (not op["teams"] and now and now["status"] == "roster"):
                rosters[a]["roster"].append(pid)
            elif now and now["status"] == "prospect":
                rosters[a]["prospects"].append(pid)
                if ahl or (now.get("ml") or [""])[0] == "AHL":
                    rosters[a]["ahl"].append(pid)
            elif now and (now["status"] == "roster" or (now["status"] == "other" and (now.get("gp") or (now.get("ml") or [""])[0] in ("AHL", "ECHL")))):
                rosters[a]["minors"].append(pid)              # his team's, but not with it that night (Dec 31, 2026: a man with no NHL games yet was left out)
    H = tmp / "data" / "raw" / "history"
    (H / "players.json.gz").write_bytes(gzip.compress(json.dumps(players).encode()))
    for f in ("active.json.gz", "teams_current.json"):
        if (H / f).exists():
            (H / f).unlink()
    zero = [{**{k: (0 if isinstance(v, (int, float)) else v) for k, v in t.items()}, "seasonId": CUR, "teamId": t.get("teamId")} for t in teams if t["seasonId"] == CUR]
    (H / "teams.json").write_text(json.dumps([t for t in teams if t["seasonId"] != CUR] + zero))
    (H / "rosters.json").write_text(json.dumps({"season": CUR, "teams": rosters}))
    for t in st["standings"]:
        for k, v in list(t.items()):
            if isinstance(v, (int, float)) and k not in ("seasonId", "gameTypeId", "conferenceSequence", "divisionSequence", "leagueSequence"):
                t[k] = 0
    st["standingsDateTimeUtc"] = OPENING + "T12:00:00Z"
    (tmp / "data" / "raw" / "standings.json").write_text(json.dumps(st))
    sc = json.loads((RAW / "schedules.json").read_text())
    for l in sc["teams"].values():
        for g in l:
            g["state"] = "FUT"
    (tmp / "data" / "raw" / "schedules.json").write_text(json.dumps(sc))
    (tmp / "data" / "raw" / "stats.json").unlink(missing_ok=True)
    (tmp / "data" / "trades.json").write_text("[]")
    cf = tmp / "data" / "contract_overrides.json"
    ov = json.loads(cf.read_text())
    ov["contracts"].update(ov.pop("opening", {}))      # deals that have ended since (Ilya Lyubushkin's was terminated in December)
    ov.pop("away", None)                              # suspended since: he played on opening night
    # extensions signed since, out of all three places they come from (Dec 31, 2026: DeBrincat had his $13M x 7 of October on opening night)
    since = {k for k, c in ov["contracts"].items() if c.get("ext") and str(c["ext"].get("signed") or "") > OPENING} \
        | {k for k, c in contracts["contracts"].items() if c.get("ext") and str(c["ext"].get("signed") or "") >= "2026-10"}
    for k in since:
        (ov["contracts"].get(k) or {}).pop("ext", None)
    cf.write_text(json.dumps(ov))
    tf = tmp / "data" / "team_caps.json"
    caps = json.loads(tf.read_text())
    for t in caps["teams"].values():
        for x in t["players"]:
            if str(x["id"]) in since:
                x.pop("ext", None)
    tf.write_text(json.dumps(caps))
    D = json.loads((tmp / "data" / "derived" / "defense.json").read_text())
    D["seasons"].pop(str(CUR), None)
    (tmp / "data" / "derived" / "defense.json").write_text(json.dumps(D))
    for pid in late:
        contracts["contracts"].pop(str(pid), None)
    for c in contracts["contracts"].values():
        if c.get("ext") and str(c["ext"].get("signed") or "") >= "2026-10":
            del c["ext"]
    for k in since:
        (contracts["contracts"].get(k) or {}).pop("ext", None)
    (tmp / "data" / "derived" / "contracts.json").write_text(json.dumps(contracts))
    ff = tmp / "data" / "derived" / "free_agents.json"
    fa = json.loads(ff.read_text())
    for pid in late:
        fa["players"].setdefault(str(pid), {})
        for k in ("retired", "abroad"):
            fa["players"][str(pid)].pop(k, None)
    ff.write_text(json.dumps(fa))
    with (tmp / "pipeline" / "ownership.py").open("a") as f:
        f.write(f"\n\nAS_OF = {OPENING!r}\n_back = {PICKS_BACK!r}\nCONDITIONS = [c for c in CONDITIONS if 'Larkin' not in c['text'] and 'Mancini' not in c['text']]\n"
                "TRADED = [(y, r, o, _back.get((y, r, o), w), n) for y, r, o, w, n in TRADED if _back.get((y, r, o), w) != o]\nRULES = [x for x in RULES if x['if'].get('top', [0, ''])[1] != 'MTL' and x['if'].get('missed') != [2027, 'NYR']]\n_resolve = resolve\n\n\n"
                "def resolve(own, slot, later, rng):\n    o = _resolve(own, slot, later, rng)\n    for y in YEARS:\n        o[(y, 1, 'MTL')] = 'MTL'\n    for r in (5, 6):                              # Mancini trade, Dec 16\n        o[(2027, r, 'NYR')] = 'NYR'\n    return o\n")

    env = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1", "NHLGM_AS_OF": OPENING}
    for script in ("players.py", "picks.py"):
        subprocess.run([sys.executable, str(tmp / "pipeline" / script)], check=True, cwd=tmp, env=env)
    out = ROOT / "docs" / "data" / "start"
    out.mkdir(parents=True, exist_ok=True)
    finish(tmp / "docs" / "data", out, players, today, there, was, late, op, teams)
    shutil.rmtree(tmp)


def finish(src, out, raw, today, there, was, late, op, teams):
    P = json.loads((src / "players.json").read_text())
    T = json.loads((src / "teams.json").read_text())
    K = json.loads((src / "picks.json").read_text())
    lg = [t for t in teams if t["seasonId"] == LAST]
    rate = sum(t["goalsFor"] for t in lg) / sum(t["gamesPlayed"] for t in lg)
    RP0, RP1 = {"F": -0.75, "D": -1.13, "G": 0.41}, {"F": 2.16, "D": 2.08, "G": 1.62}   # app.js: strength of a player with no NHL record yet, from his projected value
    PTS = {"F": (20.5, 8.8, 0.425), "D": (15.2, 6.2, 0.228)}                               # app.js PTS82
    secs = lambda t: int(t.split(":")[0]) + int(t.split(":")[1]) / 60 if t and ":" in str(t) else 0.0
    dead = P["meta"]["contracts"]["dead"]
    moved = collections.Counter()
    for p in P["players"]:
        pid, now = p["id"], today.get(p["id"])
        if pid in there:
            p["op"] = 1                                           # on the active roster that night (cap room counts them first)
        if p["status"] == "fa":
            for k in ("aav", "aav_est", "yl", "exp", "ext", "elc", "csrc", "curl", "cs", "surplus", "cgrade", "cval", "next_aav"):
                p.pop(k, None)
            p["value"] = p.get("pvalue", p["value"])
        if p.get("kept") and p["kept"][1] == p["team"]:          # his team kept part of his salary in a trade made later
            p["aav"] = round(p["aav"] + p["kept"][0], 3)
            for y in range(2026, p.get("exp") or 2027):
                if p["team"] in dead and str(y) in dead[p["team"]]:
                    dead[p["team"]][str(y)] = round(max(0.0, dead[p["team"]][str(y)] - p["kept"][0]), 3)
            del p["kept"]
        if p["status"] == "roster" and p["cgp"] < 82:             # rookies: strength from their forecast, as later seasons do
            new = round(max(p.get("rp") if p.get("rp") is not None else -4.0, RP0[p["grp"]] + RP1[p["grp"]] * (p["s"][0] if p["s"] else 0)), 2)
            moved[p["team"]] += new - (p.get("rp") or 0)
            p["rp"] = new
        rows = {s: [x for x in raw[str(pid)]["seasons"] if x["league"] == "NHL" and x["type"] == 2 and x["season"] == s] for s in (LAST, 20242025, 20232024)}
        gp = {s: sum(x.get("gamesPlayed") or 0 for x in r) for s, r in rows.items()}
        if p["grp"] != "G" and p["status"] != "prospect" or (p["grp"] != "G" and pid in there):
            a, b, share = PTS[p["grp"]]
            pts = a + b * max(0.0, p["s"][0] if p["s"] else 0.0)
            g0, a0, n, g, s = pts * share, pts * (1 - share), 0.0, 0.0, 0.0
            for w, y in ((1.0, LAST), (0.8, 20242025), (0.6, 20232024)):
                n += w * gp[y]
                g += w * sum(x.get("goals") or 0 for x in rows[y])
                s += w * sum(x.get("assists") or 0 for x in rows[y])
            k = 30
            G, A = 82 * (g + k * g0 / 82) / (n + k), 82 * (s + k * a0 / 82) / (n + k)
            role = now if now and (now.get("gp") or 0) >= 8 else {}
            p["gx"] = [round(G, 1), round(A, 1), role.get("ppt") if role.get("ppt") is not None else round((G + A) / 22, 1), role.get("pkt") if role.get("pkt") is not None else (1.2 if p["grp"] == "D" else 0.6)]
        if p["pos"] in "LRC" and now and "C" not in p.get("alt", "") and "C" in now.get("alt", ""):
            p["alt"] = p.get("alt", "") + "C"                    # no faceoffs yet: he's taken them since
        if p["pos"] == "C" and now and now.get("alt") and not p.get("alt"):
            p["alt"] = now["alt"]
        for k in ("rt", "rc"):                                           # signing deadlines, as they are today
            p.pop(k, None)
            if p["status"] == "prospect" and now and k in now:
                p[k] = now[k]
        if p["grp"] != "G" and gp[LAST] >= 20:
            p["mins"] = round(sum(secs(x.get("avgToi")) * (x.get("gamesPlayed") or 0) for x in rows[LAST]) / gp[LAST], 1)
    tm = T.get("teams", {})
    mean = sum(moved.values()) / 32
    for a, t in tm.items():
        if t.get("roster_gd82") is not None:
            t["roster_gd82"] = round(t["roster_gd82"] + moved[a] - mean, 1)
    K.update(start=1, lgGoals=round(rate, 3), standings_as_of=OPENING + "T12:00:00Z")
    P["meta"]["start"] = OPENING
    L = {"generated_utc": K["generated_utc"], "games_used": 3, "teams": {a: t["lines"] for a, t in op["teams"].items() if t.get("lines")}, "names": op["names"]}
    for name, x in (("players", P), ("picks", K), ("teams", T), ("lines", L)):
        (out / f"{name}.json").write_text(json.dumps(x, separators=(",", ":")))
        print(name, (out / f"{name}.json").stat().st_size)
    n = collections.Counter(p["status"] for p in P["players"])
    print("players", dict(n), "| changed teams since:", sum(1 for p in P["players"] if today.get(p["id"]) and today[p["id"]]["team"] != p["team"]), "| unsigned then:", len(late))


if __name__ == "__main__":
    {"fetch": fetch, "build": build}[sys.argv[1]]()
