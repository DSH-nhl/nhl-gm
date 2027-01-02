"""Weekly accuracy check. Compares what the site shows with live NHL data and
lists what still needs checking by hand. Runs in GitHub Actions; writes
data/derived/validation.json and prints a readable report.

Facts are checked (standings, games, goals, rosters, pick bookkeeping, that
the site loads). Model values (trade value, projections) are estimates and
can't be "checked", so they are only sanity-checked (no missing or negative
values, sensible ranges).
"""
import datetime as dt
import json
import pathlib
import urllib.request

from fetch_history import stats_all

ROOT = pathlib.Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs" / "data"
OUT = ROOT / "data" / "derived" / "validation.json"
UA = {"User-Agent": "nhl-gm fan project (https://github.com/DSH-nhl/nhl-gm)"}
SITE = "https://dsh-nhl.github.io/nhl-gm/"
W = "https://api-web.nhle.com/v1"


def get(url, raw=False):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
        b = r.read()
    return b if raw else json.loads(b)


def main():
    now = dt.datetime.now(dt.timezone.utc)
    picks = json.loads((DOCS / "picks.json").read_text())
    PL = json.loads((DOCS / "players.json").read_text())
    players = PL["players"]
    checks = []

    def check(name, ok, detail="", hard=True):
        checks.append({"check": name, "ok": bool(ok), "hard": hard, "detail": detail})

    # 1. freshness
    for label, ts in (("players.json", PL["meta"]["generated_utc"]), ("standings", picks.get("standings_as_of"))):
        try:
            t = dt.datetime.fromisoformat(ts.replace("Z", "+00:00"))
            age_h = (now - t).total_seconds() / 3600
            check(f"{label} updated in the last 26 hours", age_h <= 26, f"{age_h:.1f} hours old")
        except Exception as e:  # noqa: BLE001
            check(f"{label} timestamp readable", False, repr(e))

    # 2. standings vs the NHL (the site updates twice a day, so allow one game)
    live = {t["teamAbbrev"]["default"]: t for t in get(f"{W}/standings/now")["standings"]}
    bad = []
    for t in picks["teams"]:
        L = live.get(t["team"])
        if not L:
            bad.append(f'{t["team"]}: not in NHL standings')
            continue
        if abs(L["gamesPlayed"] - (t["w"] + t["l"] + t["otl"])) > 1 or abs(L["points"] - t["pts"]) > 2:
            bad.append(f'{t["team"]}: site {t["w"]}-{t["l"]}-{t["otl"]} {t["pts"]} pts vs NHL {L["wins"]}-{L["losses"]}-{L["otLosses"]} {L["points"]} pts')
    check("Standings match the NHL (within one game)", not bad, "; ".join(bad[:10]) or "all 32 teams match")

    # 3. player stats vs the NHL, every skater and goalie with games
    season = PL["meta"]["season"]
    by = lambda rep: {r["playerId"]: r for r in stats_all(rep, season)}
    sk, go = by("skater/summary"), by("goalie/summary")
    bad, n = [], 0
    for p in sorted(players, key=lambda r: -r["value"]):
        if p["grp"] == "G":
            r = go.get(p["id"])
            if r and p["gp"]:
                n += 1
                if abs(r["gamesPlayed"] - p["gp"]) > 2 or abs(r["wins"] - p.get("w", 0)) > 2:
                    bad.append(f'{p["name"]}: site {p["gp"]} GP {p.get("w")} W vs NHL {r["gamesPlayed"]} GP {r["wins"]} W')
        else:
            r = sk.get(p["id"])
            if r and p["gp"]:
                n += 1
                if abs(r["gamesPlayed"] - p["gp"]) > 2 or abs(r["points"] - p.get("pts", 0)) > 4:
                    bad.append(f'{p["name"]}: site {p["gp"]} GP {p.get("pts")} P vs NHL {r["gamesPlayed"]} GP {r["points"]} P')
    check(f"Player stats match the NHL ({n} players compared, within two games)", not bad, "; ".join(bad[:12]) or "all match")
    check("The player-stats check covered the whole league", n >= 0.9 * (len(sk) + len(go)), f"{n} compared, the NHL lists {len(sk) + len(go)} with games")

    # 3b. faceoffs, hits, blocks, giveaways, takeaways, PP/PK time and shootouts vs the NHL
    rt, fo, ti, so, gso = by("skater/realtime"), by("skater/faceoffwins"), by("skater/timeonice"), by("skater/shootout"), by("goalie/shootout")
    bad, n = [], 0
    for p in players:
        if p["grp"] == "G":
            r = gso.get(p["id"])
            if r and r["shootoutShotsAgainst"] and p["gp"]:
                n += 1
                if abs(r["shootoutSaves"] - p.get("sos", 0)) > 8 or abs(r["shootoutWins"] - p.get("sow", 0)) > 1:
                    bad.append(f'{p["name"]}: shootouts site {p.get("sow")} W, {p.get("sos")} saves vs NHL {r["shootoutWins"]} W, {r["shootoutSaves"]} saves')
            continue
        a, b, c, d = (x.get(p["id"]) for x in (rt, fo, ti, so))
        if not (a and b and c and d and p["gp"]):
            continue
        n += 1
        if p.get("hit") is None:
            bad.append(f'{p["name"]}: no hits, blocks or ice time on the site')
            continue
        # allow about two games of play between the site's update and now
        pairs = [("hits", p["hit"], a["hits"], 14), ("blocks", p["blk"], a["blockedShots"], 12), ("giveaways", p["gv"], a["giveaways"], 10),
                 ("takeaways", p["tk"], a["takeaways"], 8), ("faceoffs won", p.get("fow", 0), b["totalFaceoffWins"], 40),
                 ("faceoffs taken", p.get("fot", 0), b["totalFaceoffs"], 70), ("shootout goals", p.get("sg", 0), d["shootoutGoals"], 2),
                 ("PP min/game", p["ppt"], c["ppTimeOnIcePerGame"] / 60, 8 / max(1, p["gp"])), ("PK min/game", p["pkt"], c["shTimeOnIcePerGame"] / 60, 8 / max(1, p["gp"]))]
        off = [f"{lab} site {x:g} vs NHL {y:g}" for lab, x, y, tol in pairs if abs(x - y) > tol]
        if off:
            bad.append(f'{p["name"]}: ' + ", ".join(off))
    check(f"Faceoffs, hits, blocks, puck battles, PP/PK time and shootouts match the NHL ({n} players)", not bad, "; ".join(bad[:10]) or "all match")
    tj = json.loads((DOCS / "teams.json").read_text())["teams"].values()
    fog, sw, sl = sum(t.get("fog", 0) for t in tj), sum(t.get("sow", 0) for t in tj), sum(t.get("sol", 0) for t in tj)
    won, taken = sum(t.get("fow", 0) for t in tj), sum(t.get("fot", 0) for t in tj)
    check("League faceoffs and shootouts balance (every win is someone's loss)", taken > 0 and abs(2 * won - taken) <= 80 and abs(fog) < 1 and abs(sw - sl) <= 1,
          f"{won} won of {taken} taken by all teams, estimated goals net {fog:+.2f}, shootouts {sw} won / {sl} lost")

    # 4. rosters: every NHL-roster player on the site is on that team's roster today
    bad = []
    on_team = {}
    for t in picks["teams"]:
        try:
            r = get(f'{W}/roster/{t["team"]}/current')
            for g in ("forwards", "defensemen", "goalies"):
                for x in r.get(g, []):
                    on_team[x["id"]] = t["team"]
        except Exception as e:  # noqa: BLE001
            bad.append(f'{t["team"]}: roster not readable ({e})')
    for p in players:
        if p["status"] == "roster" and on_team.get(p["id"]) != p["team"]:
            bad.append(f'{p["name"]}: site says {p["team"]}, NHL roster says {on_team.get(p["id"], "not on a roster")}')
    check("Rosters match the NHL", not bad, "; ".join(bad[:12]) or "all match", hard=False)

    # 5. unsigned free agents: still unsigned according to the NHL
    bad = []
    for p in players:
        if p["status"] == "fa":
            if p["id"] in on_team:
                bad.append(f'{p["name"]} is on the {on_team[p["id"]]} roster')
    check("Unsigned free agents are still unsigned", not bad, "; ".join(bad) or f'{sum(p["status"] == "fa" for p in players)} listed', hard=False)

    # 6. picks bookkeeping: each original pick's owner shares add up to 1, and
    # every team has its full set of 7 rounds x 3 years accounted for
    bad = []
    share = {}
    for pk in picks["picks"]:
        if not 0 <= pk["prob"] <= 1.0001:
            bad.append(f'{pk["original"]} {pk["year"]} R{pk["round"]}: share {pk["prob"]}')
        key = (pk["original"], pk["year"], pk["round"])
        share[key] = share.get(key, 0) + pk["prob"]
    for key, v in share.items():
        if abs(v - 1) > 0.001 and key[2] <= 7:
            bad.append(f"{key[0]} {key[1]} R{key[2]}: owner shares add to {v:.3f}")
    for t in picks["teams"]:
        for y in (2027, 2028, 2029):
            for rnd in range(1, 8):
                if (t["team"], y, rnd) not in share:
                    bad.append(f'{t["team"]} {y} R{rnd}: missing')
    check("Every pick has exactly one owner (shares add to 1)", not bad, "; ".join(bad[:8]) or f"{len(share)} picks ok")

    # 7. model sanity
    # trade value can be negative (a bad contract); on-ice value can't
    neg = [p["name"] for p in players if p.get("pvalue", p["value"]) < 0]
    miss = [p["name"] for p in players if p.get("value") is None]
    check("No negative on-ice values, no missing values", not neg and not miss, ", ".join((neg + miss)[:10]) or "ok")
    odd = [p["name"] for p in players if p["value"] < 0 and not (p.get("cval", 0) < 0 and p.get("aav") is not None)]
    check("Negative trade values come only from contracts", not odd, ", ".join(odd[:10]) or
          f'{sum(p["value"] < 0 for p in players)} players with contracts worth less than nothing')
    bl = (PL["meta"].get("shot_quality") or {}).get("blend") or {}
    if bl.get("used"):
        net = sum(p.get("sqv", 0) for p in players if p["status"] == "roster")
        big = [f'{p["name"]} {p["sqv"]:+.1f}' for p in players if abs(p.get("sqv", 0)) > 30]
        check("Shot-quality blend moves value between players without changing the total", abs(net) < 5 and not big,
              f"net {net:+.1f} over NHL rosters" + (f"; outsized: {', '.join(big[:5])}" if big else ""))
    ids = [p["id"] for p in players]
    check("No duplicate players", len(ids) == len(set(ids)), f"{len(ids) - len(set(ids))} duplicates")

    # 8. contracts: coverage and what to check by hand next
    ros = [p for p in players if p["status"] == "roster"]
    src = {}
    for p in ros:
        k = "none" if p.get("aav") is None else "estimate" if p.get("aav_est") else (p.get("csrc") or "article")
        src[k] = src.get(k, 0) + 1
    # players already read from a team's cap page (data/team_caps.json) go to the back of the list
    todo = [p for p in sorted(players, key=lambda r: (r.get("csrc") == "capsheet", -r["value"]))
            if p["status"] in ("roster", "other", "prospect") and p.get("csrc") != "verified"
            and (p.get("aav") is not None or p["status"] == "roster")][:40]
    check("Contract sources (NHL rosters)", True, ", ".join(f"{k}: {v}" for k, v in sorted(src.items(), key=lambda kv: -kv[1])), hard=False)

    # 8b. no contract starts later than the CBA allows for its signing date, and none overlap
    try:
        C = json.loads((ROOT / "data" / "derived" / "contracts.json").read_text())["contracts"]
        bad = []
        for c in C.values():
            for d in (c, c.get("ext")):
                if not d or d.get("elc") or not d.get("signed"):
                    continue                              # entry-level deals can slide
                y, m = (int(v) for v in d["signed"].split("-")[:2])
                if d["start"] > y + (1 if (m or 7) >= 7 else 0) or not 1 <= d["years"] <= 8:
                    bad.append(f'{c["wiki"]} signed {d["signed"]}, read as {d["start"]}-{d["end"] + 1}')
            if c.get("ext") and c["ext"]["start"] != c["end"] + 1:
                bad.append(f'{c["wiki"]}: extension does not follow his deal')
        for p in players:
            end = (p.get("ext") or [0, 0, 0])[2] or p.get("exp") or 0
            if end and p["age"] + end - now.year > 47:
                bad.append(f'{p["name"]} signed until he is {p["age"] + end - now.year:.0f}')
        check("Contract dates follow the CBA", not bad, "; ".join(bad[:10]) or f"{len(C)} contracts")
    except Exception as e:  # noqa: BLE001
        check("Contract dates follow the CBA", False, str(e))

    # every team's results add up to its record, and its last ten and streak are the NHL's own (games.json)
    try:
        gm, bad = json.loads((DOCS / "games.json").read_text()), []
        rec = {t["team"]: [0, 0, 0] for t in picks["teams"]}
        for x in gm["g"]:
            if len(x) == 6:
                w, l = (x[1], x[2]) if x[3] > x[4] else (x[2], x[1])
                rec[w][0] += 1
                rec[l][2 if x[5] else 1] += 1
        for t in picks["teams"]:
            if sum(abs(a - b) for a, b in zip(rec[t["team"]], (t["w"], t["l"], t["otl"]))) > 1:
                bad.append(f'{t["team"]} {"-".join(map(str, rec[t["team"]]))} by its games, {t["w"]}-{t["l"]}-{t["otl"]} in the standings')
        for a, t in live.items():
            nhl = (f'{t["l10Wins"]}-{t["l10Losses"]}-{t["l10OtLosses"]}', f'{t.get("streakCode", "")}{t.get("streakCount", "")}')
            if t["gamesPlayed"] == sum(rec[a]) and t["gamesPlayed"] and (gm["t"][a]["l10"], gm["t"][a]["st"]) != nhl:
                bad.append(f'{a}: {gm["t"][a]["l10"]} {gm["t"][a]["st"]}, the NHL has {nhl[0]} {nhl[1]}')
        check("Results add up to the standings, last ten and streaks match the NHL", not bad, "; ".join(bad[:10]) or f'{len(gm["g"])} games')
    except Exception as e:  # noqa: BLE001
        check("Results add up to the standings, last ten and streaks match the NHL", False, str(e))

    # 9. the site and its data files load
    bad = []
    for path in ("", "data/players.json", "data/picks.json", "data/games.json", "app.js"):
        try:
            b = get(SITE + path, raw=True)
            if len(b) < 500:
                bad.append(f"{path or 'home page'}: only {len(b)} bytes")
        except Exception as e:  # noqa: BLE001
            bad.append(f"{path or 'home page'}: {e}")
    check("Site and data files load", not bad, "; ".join(bad) or "ok")

    report = {
        "generated_utc": now.strftime("%Y-%m-%dT%H:%MZ"),
        "passed": sum(c["ok"] for c in checks), "failed": sum(not c["ok"] for c in checks),
        "checks": checks,
        "contracts_to_check": [{"id": p["id"], "name": p["name"], "team": p["team"], "value": p["value"],
                                "aav": p.get("aav"), "est": bool(p.get("aav_est")), "src": p.get("csrc"),
                                "exp": p.get("exp")} for p in todo],
    }
    OUT.write_text(json.dumps(report, indent=1))
    print(f'Accuracy check {report["generated_utc"]}: {report["passed"]} passed, {report["failed"]} failed')
    for c in checks:
        print(("PASS " if c["ok"] else ("FAIL " if c["hard"] else "WARN ")) + c["check"] + " | " + c["detail"])
    print("\nTop contracts not yet checked by hand:")
    for x in report["contracts_to_check"][:20]:
        print(f'  {x["name"]} ({x["team"]}) value {x["value"]}: {x["aav"]} {"(est)" if x["est"] else ""} from {x["src"]}')


if __name__ == "__main__":
    main()
