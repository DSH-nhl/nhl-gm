"""Player values in the same unit as pick values.

Trade value = point shares a player is expected to add from today on, with
each later season counted 10% less than the one before (this season counts
in full). Pick values use the same rule, so a player and a pick can be
compared directly.

Three parts:
  1. NHL players: playermodel.py projects each future season from the last
     three seasons (this one included, weighted by games so far) and age.
  2. Prospects (drafted, fewer than 82 NHL games): what players taken in the
     same pick range went on to produce after the same number of seasons
     since their draft, given how many NHL games they had played by then.
     Young players with some NHL games get a games-weighted blend of 1 and 2.
  3. Pick timing: how a drafted player's career point shares are spread over
     the seasons after the draft. picks.py uses it to put picks in the same
     present-value unit.

Writes docs/data/players.json and data/derived/pick_timing.json.
"""
import collections
import datetime as dt
import json
import math
import pathlib

import numpy as np

import playermodel as pm
import pointshares as psmod

ROOT = pathlib.Path(__file__).resolve().parent.parent
HIST = ROOT / "data" / "raw" / "history"
DERIVED = ROOT / "data" / "derived"
DOCS = ROOT / "docs" / "data"
DISC = 0.90
SEASON_GAMES = 84            # 2026-27 onward
CUR = 20262027
LAST_FULL = 20252026
HORIZON = 19                 # future seasons after this one
TIERS = [(1, 3), (4, 10), (11, 20), (21, 32), (33, 64), (65, 100), (101, 150), (151, 300)]
COHORT = range(2005, 2011)   # drafts with long enough careers observed
GP_BUCKETS = [(0, 0), (1, 29), (30, 81)]


def tier_of(p):
    for i, (a, b) in enumerate(TIERS):
        if a <= p <= b:
            return i
    return len(TIERS) - 1


def gp_bucket(g):
    for i, (a, b) in enumerate(GP_BUCKETS):
        if a <= g <= b:
            return i
    return None


def pick_timing(draft, panel):
    """Share of career point shares earned in season j after the draft (j=1 is
    the season that starts right after the draft), by pick tier."""
    prof = np.zeros((len(TIERS), 25))
    for d in draft:
        if d["draftYear"] not in COHORT or not d.get("overallPickNumber"):
            continue
        pid = d.get("playerId")
        if not pid or pid not in panel:
            continue
        t = tier_of(d["overallPickNumber"])
        for s, r in panel[pid].items():
            j = s // 10000 - d["draftYear"] + 1
            if 1 <= j <= 25:
                prof[t, j - 1] += r["ps82"]
    shares = prof / prof.sum(axis=1, keepdims=True)
    return shares


def curve(p):
    """Expected career point shares at overall pick p (When Losing Pays, Table 2)."""
    lp = math.log(min(p, 234))
    return 114.2 - 40.7558 * lp + 3.7342 * lp * lp


def prospect_table(draft, panel):
    """Expected discounted future point shares for a drafted player, by pick
    tier, completed seasons since the draft (c = 0..10) and NHL games so far."""
    acc = collections.defaultdict(lambda: [np.zeros(HORIZON + 1), 0])   # key -> [season sums, n]
    career = collections.defaultdict(lambda: [0.0, 0])        # tier -> [career sum, n]
    for d in draft:
        y = d["draftYear"]
        if y not in COHORT or not d.get("overallPickNumber"):
            continue
        t = tier_of(d["overallPickNumber"])
        hist = panel.get(d.get("playerId"), {}) if d.get("playerId") else {}
        by_j = {}
        gp_by_j = {}
        for s, r in hist.items():
            j = s // 10000 - y + 1
            by_j[j] = by_j.get(j, 0) + r["ps82"]
            gp_by_j[j] = gp_by_j.get(j, 0) + r["gp"]
        career[t][0] += sum(by_j.values()); career[t][1] += 1
        for c in range(0, 11):
            gp_so_far = sum(v for j, v in gp_by_j.items() if j <= c)
            b = gp_bucket(gp_so_far)
            if b is None:
                continue
            a = acc[(t, c, b)]
            for j, v in by_j.items():
                off = j - c - 1                 # 0 = the season after checkpoint c
                if 0 <= off <= HORIZON:
                    a[0][off] += v
            a[1] += 1
    table = {}
    for (t, c, b), (vec, n) in acc.items():
        table[(t, c, b)] = (vec / n, n)
    mean_career = {t: v[0] / v[1] for t, v in career.items()}
    return table, mean_career


def prospect_lookup(table, t, c, b):
    """Nearest cell with enough players (widen the gp bucket, then c)."""
    c = min(max(c, 0), 10)
    for bb in [b, max(0, b - 1), 0]:
        for cc in [c, c - 1, c + 1, c - 2]:
            v = table.get((t, cc, bb))
            if v and v[1] >= 12:
                return v
    return (np.zeros(HORIZON + 1), 0)


def trim(v):
    while v and v[-1] == 0:
        v.pop()
    return v


def main():
    players, teams = psmod.load()
    panel, tgp, rows = pm.build_panel(players, teams)
    draft = json.loads((HIST / "draft.json").read_text())
    rosters = json.loads((HIST / "rosters.json").read_text())["teams"]

    models = pm.fit(pm.training_rows(players, panel))
    shares = pick_timing(draft, panel)
    ptab, mean_career = prospect_table(draft, panel)

    # pick timing -> present-value factor for a pick in draft year Y
    timing = {"tiers": TIERS, "shares": shares.round(5).tolist(), "discount": DISC,
              "season_games": SEASON_GAMES, "cohort": [COHORT.start, COHORT.stop - 1]}
    DERIVED.mkdir(parents=True, exist_ok=True)
    (DERIVED / "pick_timing.json").write_text(json.dumps(timing))

    f = tgp[CUR] / SEASON_GAMES                     # share of this season played
    scale = SEASON_GAMES / 82.0
    nxt_models = pm.fit_next_if_active(pm.training_rows(players, panel))
    ROOKIE_RATE = {"F": 0.030, "D": 0.040, "G": 0.050}  # PS per game prior for players new to the NHL
    R_GAMES = 25

    owner = {}
    for t, d in rosters.items():
        for pid in d["roster"]:
            owner[pid] = (t, "roster")
        for pid in d["prospects"]:
            owner.setdefault(pid, (t, "prospect"))

    # others under team control but not on the published lists: injured
    # reserve, the minors, and recent draft picks whose rights the team holds
    nhl_teams = set(rosters)
    for k, pl in players.items():
        pid = int(k)
        if pid in owner or pl.get("team") not in nhl_teams or not pl.get("active"):
            continue
        recent_nhl = any(x["league"] == "NHL" and x["season"] >= LAST_FULL for x in pl["seasons"])
        recent_pick = (pl.get("draft") or {}).get("year", 0) >= LAST_FULL // 10000 - 3
        if recent_pick and not recent_nhl:
            owner[pid] = (pl["team"], "prospect")        # unsigned or junior-age draft pick
        elif recent_nhl or recent_pick:
            owner[pid] = (pl["team"], "other")           # minors, injured reserve

    trades_file = ROOT / "data" / "trades.json"
    if trades_file.exists():
        for tr in json.loads(trades_file.read_text()):
            for side in tr["sides"].values():
                for pid in side.get("players", []):
                    if pid not in owner and str(pid) in players:
                        owner[pid] = (players[str(pid)].get("team") or "", "other")

    out = []
    for pid, (team, status) in owner.items():
        p = players.get(str(pid))
        if not p or not p.get("birth"):
            continue
        grp = psmod.group(p["pos"])
        hist = panel.get(pid, {})
        age_now = pm.age_at(p["birth"], LAST_FULL) + f
        cur_r = hist.get(CUR)
        gp_cur = cur_r["gp"] if cur_r else 0
        ps_cur = cur_r["ps"] if cur_r else 0.0
        gpf_cur = min(1.0, gp_cur / tgp[CUR])

        # expected rate for the rest of this season (82-game scale)
        had_recent = any(hist.get(s, {}).get("gp", 0) > 0 for s in (LAST_FULL, 20242025, 20232024))
        if had_recent:
            w0, g0, _ = pm.features(hist, LAST_FULL, pm.age_at(p["birth"], LAST_FULL))
            e1 = float(pm.predict(nxt_models, grp, w0, g0, pm.age_at(p["birth"], LAST_FULL))[0, 0])
            # update with this season's games (each game counts like 1/R_GAMES of the prior)
            if gp_cur:
                pg = (ps_cur + R_GAMES * e1 / 82) / (gp_cur + R_GAMES)
                e_rest = pg * 82 * max(gpf_cur, 0.5)
            else:
                e_rest = e1 if status == "roster" else e1 * 0.5
        elif gp_cur:
            pg = (ps_cur + R_GAMES * ROOKIE_RATE[grp]) / (gp_cur + R_GAMES)
            e_rest = pg * 82 * max(gpf_cur, 0.5)
        else:
            e_rest = 0.0
        e_rest = max(e_rest, 0.0)      # a player can always be sent down, so no negative expectation
        # this season on an 82-game scale: games so far as played, the rest as expected
        ps82_t = ps_cur * 82 / SEASON_GAMES + e_rest * (1 - f)
        if gp_cur:
            avail_rest = gpf_cur
        elif had_recent and status == "roster":
            avail_rest = 0.8                                # out so far, expected back
        else:
            avail_rest = 0.0
        gpf_t = gpf_cur * f + avail_rest * (1 - f)
        h2 = dict(hist)
        h2[CUR] = {"ps82": ps82_t, "gpf": gpf_t, "gp": gp_cur}
        wps, wgp, _ = pm.features(h2, CUR, pm.age_at(p["birth"], CUR))
        P = pm.predict(models, grp, wps, wgp, pm.age_at(p["birth"], CUR))[0]   # 2027-28 onward
        rest = (1 - f) * e_rest * scale
        fut = [float(P[n]) * scale for n in range(HORIZON)]
        seasons_nhl = np.array([rest] + fut)                         # index 0 = rest of this season

        career_gp = sum(r["gp"] for r in hist.values())
        dd = p.get("draft") or {}
        seasons, how = seasons_nhl, "nhl"
        if career_gp < 82:
            b = gp_bucket(career_gp) or 0
            if dd.get("overallPick"):
                t = tier_of(dd["overallPick"])
                c = LAST_FULL // 10000 - dd["year"]                 # completed seasons since draft
                vec, n = prospect_lookup(ptab, t, c, b)
                # anchor to this exact pick's expected career, keep the tier's path
                vec = vec * curve(dd["overallPick"]) / mean_career[t] * scale
            else:
                t, c = len(TIERS) - 1, max(0, int(age_now) - 19)    # undrafted: lowest tier
                vec, n = prospect_lookup(ptab, t, c, b)
                vec = vec * scale
            w = career_gp / 82
            seasons = w * seasons_nhl + (1 - w) * vec
            how = "prospect" if career_gp == 0 else "blend"
        val_pv = float(sum(v * DISC ** n for n, v in enumerate(seasons)))
        val_tot = float(seasons.sum())

        cur = hist.get(CUR, {})
        last = hist.get(LAST_FULL, {})
        out.append({
            "id": pid, "name": f'{p["first"]} {p["last"]}', "team": team, "status": status,
            "pos": p["pos"], "grp": grp, "age": round(age_now, 1), "num": p.get("number"),
            "draft": [dd.get("year"), dd.get("round"), dd.get("overallPick"), dd.get("teamAbbrev")] if dd else None,
            "gp": cur.get("gp", 0), "g": cur.get("g", 0), "a": cur.get("a", 0),
            "ps": round(cur.get("ps", 0.0), 2),
            "toi": round(cur["toi"] / cur["gp"], 1) if cur.get("gp") and grp != "G" else None,
            "ps_last": round(last.get("ps", 0.0), 2), "gp_last": last.get("gp", 0),
            "career_gp": career_gp,
            "s": trim([round(float(v), 2) for v in seasons]),
            "value": round(val_pv, 2), "total": round(val_tot, 2), "basis": how,
        })

    out.sort(key=lambda r: -r["value"])
    i = 0
    for r in out:
        if r["status"] != "other":
            i += 1
            r["rank"] = i
    meta = {
        "generated_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
        "season": CUR, "season_share_played": round(f, 3), "discount": DISC,
        "season_games": SEASON_GAMES, "fit_seasons": [pm.FIT_FIRST, pm.FIT_LAST],
        "players": len(out),
    }
    DOCS.mkdir(parents=True, exist_ok=True)
    if trades_file.exists():
        (DOCS / "trades.json").write_text(trades_file.read_text())
    (DOCS / "players.json").write_text(json.dumps({"meta": meta, "players": out}, separators=(",", ":")))
    print(f"{len(out)} players valued; season {f:.0%} played")
    for r in out[:15]:
        print(r["rank"], r["name"], r["team"], r["pos"], r["age"], r["value"], r["total"], r["basis"])


if __name__ == "__main__":
    main()
