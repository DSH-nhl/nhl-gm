"""Projected lines from each team's most recent games.

For every team, downloads the NHL's shift charts for its last three completed
games, finds the seconds of 5-on-5 play, and measures how much 5-on-5 time
each pair of skaters spent on the ice together (the most recent game counts
most). Forward lines are the trios that played together the most, chosen one
at a time; defence pairs the same way. Only players who dressed in the most
recent game are used, so injuries and scratches drop out. The likely starting
goalie is the one who played most in the last game.

Runs in GitHub Actions. Writes docs/data/lines.json.
"""
import datetime as dt
import gzip
import json
import pathlib
import time
import urllib.request

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "docs" / "data" / "lines.json"
N_GAMES = 3
GAME_WEIGHTS = (1.0, 0.7, 0.5)
UA = {"User-Agent": "nhl-gm fan project (github.com/DSH-nhl/nhl-gm)"}


def get(url, tries=4):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40) as r:
                return json.load(r)
        except Exception:  # noqa: BLE001
            if i == tries - 1:
                raise
            time.sleep(2 * (i + 1))


def secs(mmss):
    m, s = mmss.split(":")
    return int(m) * 60 + int(s)


def positions():
    pos = {}
    for f in ("players.json.gz", "active.json.gz"):
        p = RAW / "history" / f
        if p.exists():
            for k, v in json.loads(gzip.decompress(p.read_bytes())).items():
                pos[int(k)] = v["pos"]
    return pos


def game_onice(shifts, team):
    """{player: boolean array over game seconds} for one team."""
    length = max((s["period"] - 1) * 1200 + secs(s["endTime"]) for s in shifts) + 1
    on = {}
    for s in shifts:
        if s.get("typeCode") != 517 or s["teamAbbrev"] != team or not s.get("endTime"):
            continue
        a = (s["period"] - 1) * 1200 + secs(s["startTime"])
        b = (s["period"] - 1) * 1200 + secs(s["endTime"])
        arr = on.setdefault(s["playerId"], np.zeros(length, bool))
        arr[a:b] = True
    return on, length


def team_lines(team, games, pos, names):
    pair = {}
    toi = {}
    dressed_last = None
    goalie_last = None
    for w, (gid, shifts) in zip(GAME_WEIGHTS, games):
        on, length = game_onice(shifts, team)
        opp = {x["teamAbbrev"] for x in shifts} - {team}
        opp_on, _ = game_onice(shifts, opp.pop()) if opp else ({}, length)
        sk = [p for p in on if pos.get(p) != "G"]
        gl = [p for p in on if pos.get(p) == "G"]
        n_us = sum(on[p][:length] for p in sk)
        n_them = sum(v[:length] for p, v in opp_on.items() if pos.get(p) != "G") if opp_on else n_us
        five = (n_us == 5) & (n_them == 5)
        if dressed_last is None:
            dressed_last = set(on)
            goalie_last = max(gl, key=lambda p: on[p].sum()) if gl else None
        for p in sk:
            toi[p] = toi.get(p, 0) + w * (on[p] & five).sum()
        for i, a in enumerate(sk):
            for b in sk[i + 1:]:
                v = w * (on[a] & on[b] & five).sum()
                pair[(a, b)] = pair.get((a, b), 0) + v
                pair[(b, a)] = pair.get((b, a), 0) + v
    fw = [p for p in dressed_last if pos.get(p) in ("C", "L", "R")]
    dm = [p for p in dressed_last if pos.get(p) == "D"]
    po = lambda a, b: pair.get((a, b), 0)

    lines, left = [], set(fw)
    while len(left) >= 3 and len(lines) < 4:
        best = None
        L = sorted(left)
        for i, a in enumerate(L):
            for j in range(i + 1, len(L)):
                b = L[j]
                for c in L[j + 1:]:
                    sc = po(a, b) + po(a, c) + po(b, c)
                    if best is None or sc > best[0]:
                        best = (sc, (a, b, c))
        trio = list(best[1])
        order = {"L": 0, "C": 1, "R": 2}
        trio.sort(key=lambda p: order.get(pos.get(p), 1))
        lines.append(trio)
        left -= set(trio)
    pairs, left = [], set(dm)
    while len(left) >= 2 and len(pairs) < 3:
        L = sorted(left)
        best = max(((po(a, b), (a, b)) for i, a in enumerate(L) for b in L[i + 1:]), default=None)
        pairs.append(list(best[1]))
        left -= set(best[1])
    lines.sort(key=lambda t: -sum(toi.get(p, 0) for p in t))
    pairs.sort(key=lambda t: -sum(toi.get(p, 0) for p in t))
    n_w = sum(GAME_WEIGHTS[:len(games)])
    return {
        "F": lines, "D": pairs, "G": goalie_last,
        "extra": sorted([p for p in fw + dm if not any(p in t for t in lines + pairs)]),
        "toi": {str(p): round(toi.get(p, 0) / 60 / n_w, 1) for p in fw + dm},
    }


def main():
    sched = json.loads((RAW / "schedules.json").read_text())["teams"]
    pos = positions()
    cache, names = {}, {}
    out = {}
    for team, games in sched.items():
        done = sorted([g for g in games if g["type"] == 2 and g["state"] in ("OFF", "FINAL")],
                      key=lambda g: g["date"], reverse=True)[:N_GAMES]
        gl = []
        for g in done:
            if g["id"] not in cache:
                d = get(f"https://api.nhle.com/stats/rest/en/shiftcharts?cayenneExp=gameId={g['id']}")
                cache[g["id"]] = d.get("data", []) if d else []
                time.sleep(0.2)
            shifts = cache[g["id"]]
            for s in shifts:
                names[s["playerId"]] = f'{s["firstName"]} {s["lastName"]}'
            if shifts:
                gl.append((g["id"], shifts))
        if not gl:
            continue
        res = team_lines(team, gl, pos, names)
        res["games"] = [{"id": g["id"], "date": g["date"], "opp": g["away"] if g["home"] == team else g["home"]}
                        for g in done[:len(gl)]]
        out[team] = res
    used = {p for t in out.values() for k in ("F", "D") for grp in t[k] for p in grp} | \
           {t["G"] for t in out.values() if t["G"]} | {p for t in out.values() for p in t["extra"]}
    OUT.write_text(json.dumps({
        "generated_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
        "games_used": N_GAMES, "teams": out,
        "names": {str(p): names.get(p, "") for p in used},
    }, separators=(",", ":")))
    print("lines for", len(out), "teams from", len(cache), "games")


if __name__ == "__main__":
    main()
