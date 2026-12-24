"""Defence (and offence) from shot quality: expected goals and on-ice impact.

Point shares see offence well but defence poorly. This step measures what
happens to shot quality while each skater is on the ice at 5-on-5:

1. Downloads every game's play-by-play (shot locations, shot type, strength)
   and shift chart (who was on the ice) from the NHL's free feeds. Games are
   cached in data/raw/games (kept between runs by the Actions cache, not git).
2. Expected goals (xG): a logistic regression of goal / no goal on every
   unblocked shot attempt, from distance, angle, shot type, rebounds, rush
   chances and strength. Empty-net shots are left out.
3. On-ice impact (regularized adjusted plus-minus, "RAPM"): every stretch of
   5-on-5 play with the same ten skaters is one observation; a weighted ridge
   regression splits each team's expected goals per 60 minutes between the
   five attackers (offence) and the five defenders (defence), so a player
   isn't credited for his linemates or blamed for his opponents.

Writes data/derived/defense.json: the xG model, checks of it, and for each
season and skater: 5-on-5 minutes, on-ice xG for and against, and offensive
and defensive impact in expected goals per 60 minutes (defence: positive =
fewer expected goals against than average). Also, for each season, every
goalie's expected goals against in all situations (unblocked shots with him
in net, scaled so the league's expected goals add up to its real goals) next
to the goals he allowed, and each team's expected goals for and against, at
5-on-5 and in all situations.

Runs in GitHub Actions:  python pipeline/defense.py 20232024,20242025,...
"""
import bisect
import concurrent.futures as cf
import gzip
import json
import math
import pathlib
import sys
import time
import urllib.request

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent.parent
GAMES = ROOT / "data" / "raw" / "games"
OUT = ROOT / "data" / "derived" / "defense.json"
UA = {"User-Agent": "nhl-gm fan project (github.com/DSH-nhl/nhl-gm)"}
SHOT_TYPES = ["wrist", "snap", "slap", "backhand", "tip-in", "deflected", "wrap-around"]
ATTEMPTS = {"shot-on-goal", "missed-shot", "goal"}           # unblocked attempts (blocked shots have the blocker's spot)
LAMBDAS = (3000.0, 10000.0, 30000.0, 100000.0, 300000.0, 1000000.0)
NO_SHIFTS = []                                              # finished games whose shift chart isn't available
_MEM = {}                                                   # those games' play-by-play, kept for this run only (not cached: charts can come later)


def get(url, tries=4):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if i == tries - 1:
                raise
        except Exception:  # noqa: BLE001
            if i == tries - 1:
                raise
        time.sleep(2 * (i + 1))


def secs(mmss):
    m, s = mmss.split(":")
    return int(m) * 60 + int(s)


def fetch_game(gid):
    """Trimmed play-by-play + shifts for one finished game, cached on disk."""
    season = f"{gid // 1000000}{gid // 1000000 + 1}"
    f = GAMES / season / f"{gid}.json.gz"
    if f.exists():
        return json.loads(gzip.decompress(f.read_bytes()))
    if gid in _MEM:
        return _MEM[gid]
    pbp = get(f"https://api-web.nhle.com/v1/gamecenter/{gid}/play-by-play")
    if not pbp or pbp.get("gameState") not in ("OFF", "FINAL"):
        return None
    sh = get(f"https://api.nhle.com/stats/rest/en/shiftcharts?cayenneExp=gameId={gid}")
    shifts = [[s["playerId"], s["teamId"], s["period"], secs(s["startTime"]), secs(s["endTime"])]
              for s in (sh or {}).get("data", []) if s.get("typeCode") == 517 and s.get("startTime") and s.get("endTime")]
    plays = []
    for p in pbp.get("plays", []):
        d = p.get("details") or {}
        pd = p.get("periodDescriptor") or {}
        if pd.get("periodType") == "SO":
            continue
        plays.append([p.get("typeDescKey"), pd.get("number"), secs(p.get("timeInPeriod", "00:00")),
                      p.get("situationCode"), p.get("homeTeamDefendingSide"), d.get("eventOwnerTeamId"),
                      d.get("xCoord"), d.get("yCoord"), d.get("shotType"),
                      d.get("shootingPlayerId") or d.get("scoringPlayerId"), d.get("goalieInNetId")])
    rec = {"home": pbp["homeTeam"]["id"], "away": pbp["awayTeam"]["id"],
           "goalies": [r["playerId"] for r in pbp.get("rosterSpots", []) if r.get("positionCode") == "G"],
           "plays": plays, "shifts": shifts}
    if not shifts:
        # no shift chart (yet): the game still counts for goalies' and teams' expected goals, but not for
        # who was on the ice, and it isn't cached so the chart is tried again next run
        if gid not in NO_SHIFTS:
            NO_SHIFTS.append(gid)
        _MEM[gid] = rec
        return rec
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_bytes(gzip.compress(json.dumps(rec, separators=(",", ":")).encode()))
    return rec


def season_games(season):
    """Ids of the season's finished games (downloaded to the cache when they have a shift
    chart; read back one at a time later so thirteen seasons never sit in memory together)."""
    y = season // 10000
    out = []
    with cf.ThreadPoolExecutor(max_workers=8) as ex:
        n_games = 1230 if season < 20172018 else (1312 if season < 20262027 else 1344)   # 31 teams; 32 from 2021-22 ids still fit
        n_games = max(n_games, 1312) if season >= 20172018 else n_games
        ids = [y * 1000000 + 20000 + n for n in range(1, n_games + 1)]
        for n, (gid, ok) in enumerate(ex.map(lambda i: (i, fetch_game(i) is not None), ids)):
            if ok:
                out.append(gid)
            if n % 300 == 0:
                print(f"  {season}: {n}/{len(ids)} checked, {len(out)} games", flush=True)
    return out


def as_tuple(r):
    return (r["goal"], r["dist"], r["ang"], r["type"], r["reb"], r["rush"], r["own"], r["opp"])


def segments(g):
    """Stretches of play with the same skaters on the ice: (t0, t1, home_skaters, away_skaters)."""
    goalies = set(g["goalies"])
    ev = []
    for pid, tid, per, a, b in g["shifts"]:
        t0, t1 = (per - 1) * 1200 + a, (per - 1) * 1200 + b
        if t1 > t0:
            ev.append((t0, 1, pid, tid))
            ev.append((t1, -1, pid, tid))
    ev.sort()
    on = {g["home"]: set(), g["away"]: set()}
    gk = {g["home"]: set(), g["away"]: set()}
    segs, i = [], 0
    while i < len(ev):
        t = ev[i][0]
        while i < len(ev) and ev[i][0] == t:
            _, k, pid, tid = ev[i]
            if tid in on:
                tgt = gk[tid] if pid in goalies else on[tid]
                (tgt.add if k > 0 else tgt.discard)(pid)
            i += 1
        if i < len(ev):
            segs.append((t, ev[i][0], tuple(sorted(on[g["home"]])), tuple(sorted(on[g["away"]])),
                         bool(gk[g["home"]]), bool(gk[g["away"]])))
    return segs


def shots(g):
    """Unblocked attempts with xG features and who was on the ice."""
    segs = segments(g)
    starts = [s[0] for s in segs]
    out = []
    # Games before 2019-20 don't say which net each team attacks; a team's
    # unblocked attempts in a period sit at its attacking end, so the sign of
    # their summed x gives the direction.
    guess = {}
    for typ, per, t, sit, hdef, team, x, *_ in g["plays"]:
        if typ in ATTEMPTS and x is not None and team:
            guess[(per, team)] = guess.get((per, team), 0) + x
    last_att = {}                                # team -> time of its last attempt (incl. blocked)
    prev = None                                  # (time, x normalized to the later shooter's direction)
    for typ, per, t, sit, hdef, team, x, y, stype, shooter, goalie in g["plays"]:
        if per is None:
            continue
        tt = (per - 1) * 1200 + t
        if typ in ATTEMPTS and x is not None and y is not None and team and sit and len(sit) == 4:
            home = team == g["home"]
            if hdef:
                right = (hdef == "left") if home else (hdef == "right")     # attacking the net at x = +89
            else:
                right = guess.get((per, team), 0) > 0
            xa, ya = (x, y) if right else (-x, -y)
            dist = math.hypot(89 - xa, ya)
            ang = math.degrees(math.atan2(abs(ya), 89 - xa))
            ag, as_, hs, hg = (int(c) for c in sit)
            own_s, opp_s = (hs, as_) if home else (as_, hs)
            opp_goalie = ag if home else hg
            reb = team in last_att and 0 <= tt - last_att[team] <= 3
            rush = prev is not None and 0 <= tt - prev[0] <= 4 and prev[1] is not None and (prev[1] if right else -prev[1]) < 25
            k = bisect.bisect_left(starts, tt) - 1                          # segment with start < t <= end
            seg = segs[k] if 0 <= k < len(segs) and segs[k][0] < tt <= segs[k][1] else None
            out.append({"goal": typ == "goal", "dist": dist, "ang": ang, "type": stype, "reb": reb, "rush": rush,
                        "own": own_s, "opp": opp_s, "en": opp_goalie == 0, "t": tt, "home": home,
                        "seg": k if seg else None, "shooter": shooter, "goalie": goalie})
        if typ in ATTEMPTS or typ == "blocked-shot":
            if team:
                last_att[team] = tt
        if x is not None:
            prev = (tt, x)                       # last event with a location (raw x; normalized at the next shot)
    return out, segs


def design(rows):
    """rows: tuples (goal, dist, ang, type, rebound, rush, own skaters, opp skaters, ...)."""
    _, d, a, t, reb, rush, own, opp = list(zip(*rows))[:8]
    d, a = np.array(d, float), np.array(a, float)
    own, opp, t = np.array(own), np.array(opp), np.array(t, dtype=object)
    cols = [np.ones_like(d), d / 10, (d / 10) ** 2, np.log1p(d), a / 30, (a / 30) ** 2, (d / 10) * (a / 30),
            np.array(reb, float), np.array(rush, float), (own > opp).astype(float), (own < opp).astype(float)]
    cols += [(t == st).astype(float) for st in SHOT_TYPES]
    return np.column_stack(cols)


def fit_logit(X, y, ridge=1e-3, iters=30):
    b = np.zeros(X.shape[1])
    for _ in range(iters):
        p = 1 / (1 + np.exp(-np.clip(X @ b, -30, 30)))
        H = X.T @ (X * (p * (1 - p))[:, None]) + ridge * len(y) * np.eye(X.shape[1])
        b = b + np.linalg.solve(H, X.T @ (y - p) - ridge * len(y) * b)
    return b


def auc(p, y):
    order = np.argsort(p)
    r = np.empty(len(p)); r[order] = np.arange(1, len(p) + 1)
    pos = y == 1
    return (r[pos].sum() - pos.sum() * (pos.sum() + 1) / 2) / (pos.sum() * (~pos).sum())


def rapm(stints, lams):
    """stints: list of (offence skaters, defence skaters, xG, seconds, home attacking).
    Returns {lambda: {pid: (off, def)}} in xG per 60 above average (def positive = fewer against)."""
    from scipy import sparse
    players = sorted({p for s in stints for p in s[0] + s[1]})
    idx = {p: i for i, p in enumerate(players)}
    n = len(players)
    rows, cols, vals, y, w = [], [], [], [], []
    for k, (off, dfn, xg, sec, home) in enumerate(stints):
        for p in off:
            rows.append(k); cols.append(idx[p]); vals.append(1.0)
        for p in dfn:
            rows.append(k); cols.append(n + idx[p]); vals.append(1.0)
        rows.append(k); cols.append(2 * n); vals.append(1.0 if home else 0.0)
        y.append(xg / sec * 3600); w.append(sec)
    X = sparse.csr_matrix((vals, (rows, cols)), shape=(len(stints), 2 * n + 1))
    y, w = np.array(y), np.array(w)
    mu = np.average(y, weights=w)
    Xw = X.multiply(w[:, None]).tocsr()
    A0 = (X.T @ Xw).toarray()
    rhs = Xw.T @ (y - mu)
    res = {}
    for lam in lams:
        A = A0.copy()
        A[np.arange(2 * n), np.arange(2 * n)] += lam
        beta = np.linalg.solve(A, rhs)
        res[lam] = {p: (round(float(beta[idx[p]]), 4), round(float(-beta[n + idx[p]]), 4)) for p in players}
    return res


def main():
    seasons = [int(s) for s in (sys.argv[1] if len(sys.argv) > 1 else "20242025,20252026,20262027").split(",")]
    games = {s: season_games(s) for s in seasons}
    print({s: len(v) for s, v in games.items()}, flush=True)

    # pass 1: compact shot rows for the expected-goals fit (+ a 5-on-5 flag for calibration)
    shots_by = {}
    for s in seasons:
        rows = []
        for gid in games[s]:
            g = fetch_game(gid)
            if not g["shifts"]:
                continue                         # the xG fit and its checks use the same games as always
            sh, _ = shots(g)
            rows += [as_tuple(r) + (r["seg"] is not None and r["own"] == 5 and r["opp"] == 5,) for r in sh if not r["en"]]
        shots_by[s] = rows
        print(f"  {s}: {len(rows)} shots", flush=True)
    empty = [s for s in seasons if not shots_by[s]]
    if empty:
        print("no usable shots, skipped:", empty, flush=True)
    seasons = [s for s in seasons if shots_by[s]]
    # expected goals: fit on every season but the last full one, checked on it
    test_season = seasons[-2] if len(seasons) > 1 else seasons[-1]
    tr = [r for s in seasons if s != test_season for r in shots_by[s]]
    te = shots_by[test_season]
    b = fit_logit(design(tr), np.array([float(r[0]) for r in tr]))
    pt = 1 / (1 + np.exp(-design(te) @ b)); yt = np.array([float(r[0]) for r in te])
    check = {"test_season": test_season, "shots": len(te), "goals": int(yt.sum()), "xg": round(float(pt.sum()), 1),
             "auc": round(float(auc(pt, yt)), 4),
             "log_loss": round(float(-np.mean(yt * np.log(pt) + (1 - yt) * np.log(1 - pt))), 4),
             "log_loss_constant": round(float(-np.mean(yt * np.log(yt.mean()) + (1 - yt) * np.log(1 - yt.mean()))), 4)}
    print("xG check:", check, flush=True)
    allr = tr + te
    b = fit_logit(design(allr), np.array([float(r[0]) for r in allr]))   # final fit on all
    del tr, te, allr

    out = {"model": {"features": ["const", "dist10", "dist10^2", "log1p dist", "angle30", "angle30^2", "dist x angle",
                                  "rebound", "rush", "power play", "shorthanded"] + SHOT_TYPES,
                     "coef": [round(float(v), 5) for v in b]},
           "xg_check": check, "seasons": {}, "repeatability": {}}
    ratings = {}
    out["calibration"] = {}
    for s in seasons:
        # scale each season's 5-on-5 xG so it adds up to the goals actually scored
        five_all = [r for r in shots_by.pop(s) if r[8]]
        scale = sum(r[0] for r in five_all) / max(1e-9, float((1 / (1 + np.exp(-design(five_all) @ b))).sum()))
        del five_all
        out["calibration"][str(s)] = round(scale, 4)
        stints, onice, n_sh = [], {}, 0
        stp, stt = {}, {}                    # special teams: (skater, team) / team -> [pp sec, pp on-ice xGF, pp GF, pk sec, pk on-ice xGA, pk GA]
        gx, tx = {}, {}                      # goalie -> [raw xG faced, goals, unblocked shots]; team -> [xgf5, xga5, raw xgf, raw xga, gf, ga]
        for gid in games[s]:
            g = fetch_game(gid)
            n_sh += 1 if g["shifts"] else 0
            sh, segs = shots(g)
            home, away = g["home"], g["away"]
            # every unblocked shot with a goalie in net, credited to the goalie (the last one seen
            # in net for that team when the feed leaves it out)
            inn = [r for r in sh if not r["en"]]
            if inn:
                pa = 1 / (1 + np.exp(-design([as_tuple(r) for r in inn]) @ b))
                last = {}
                for r, v in zip(inn, pa):
                    dfn = away if r["home"] else home
                    gk = r["goalie"] or last.get(dfn)
                    if r["goalie"]:
                        last[dfn] = r["goalie"]
                    if gk:
                        o = gx.setdefault(gk, [0.0, 0, 0]); o[0] += float(v); o[1] += int(r["goal"]); o[2] += 1
                    for tm, k in ((home if r["home"] else away, 0), (dfn, 1)):
                        o = tx.setdefault(tm, [0.0, 0.0, 0.0, 0.0, 0, 0]); o[2 + k] += float(v); o[4 + k] += int(r["goal"])
                        if r["own"] == 5 and r["opp"] == 5:
                            o[k] += float(v) * scale                 # 5-on-5 by the strength on the play, calibrated like the ratings
            xg_seg = {}
            five = [r for r in sh if r["seg"] is not None and r["own"] == 5 and r["opp"] == 5 and not r["en"]]
            if five:
                px = scale / (1 + np.exp(-design([as_tuple(r) for r in five]) @ b))
                for r, v in zip(five, px):
                    key = (r["seg"], r["home"])
                    xg_seg[key] = xg_seg.get(key, 0.0) + float(v)
            # special teams (David, Dec 24): every stretch at 5-on-4 with both goalies in, with the power play's
            # unblocked attempts in it (the model's xG, not calibrated: only compared within special teams)
            stx = [r for r in sh if r["seg"] is not None and not r["en"] and r["own"] == 5 and r["opp"] == 4]
            st_seg = {}
            if stx:
                pv = 1 / (1 + np.exp(-design([as_tuple(r) for r in stx]) @ b))
                for r, v in zip(stx, pv):
                    a = st_seg.setdefault((r["seg"], r["home"]), [0.0, 0]); a[0] += float(v); a[1] += int(r["goal"])
            for k, (t0, t1, hs, as_, hg, ag) in enumerate(segs):
                sec = t1 - t0
                if sec <= 0 or not hg or not ag or sorted((len(hs), len(as_))) != [4, 5]:
                    continue
                pph = len(hs) == 5
                (ppt, ppl), (pkt, pkl) = ((home, hs), (away, as_)) if pph else ((away, as_), (home, hs))
                xf, gf = st_seg.get((k, pph), [0.0, 0])
                for p in ppl:
                    o = stp.setdefault((p, ppt), [0, 0.0, 0, 0, 0.0, 0]); o[0] += sec; o[1] += xf; o[2] += gf
                for p in pkl:
                    o = stp.setdefault((p, pkt), [0, 0.0, 0, 0, 0.0, 0]); o[3] += sec; o[4] += xf; o[5] += gf
                o = stt.setdefault(ppt, [0, 0.0, 0, 0, 0.0, 0]); o[0] += sec; o[1] += xf; o[2] += gf
                o = stt.setdefault(pkt, [0, 0.0, 0, 0, 0.0, 0]); o[3] += sec; o[4] += xf; o[5] += gf
            for k, (t0, t1, hs, as_, hg, ag) in enumerate(segs):
                sec = t1 - t0
                if sec <= 0 or len(hs) != 5 or len(as_) != 5 or not hg or not ag:
                    continue
                xh, xa = xg_seg.get((k, True), 0.0), xg_seg.get((k, False), 0.0)
                stints.append((hs, as_, xh, sec, True))
                stints.append((as_, hs, xa, sec, False))
                for p in hs:
                    o = onice.setdefault(p, [0.0, 0.0, 0.0, {}]); o[0] += sec; o[1] += xh; o[2] += xa
                    o[3][home] = o[3].get(home, 0) + sec
                for p in as_:
                    o = onice.setdefault(p, [0.0, 0.0, 0.0, {}]); o[0] += sec; o[1] += xa; o[2] += xh
                    o[3][away] = o[3].get(away, 0) + sec
        ratings[s] = rapm(stints, LAMBDAS)
        out["seasons"][str(s)] = {"games": n_sh, "games_all": len(games[s]), "players": {}}
        sc_all = sum(v[1] for v in gx.values()) / max(1e-9, sum(v[0] for v in gx.values()))   # all situations: league xG = league goals
        out["seasons"][str(s)]["goalies"] = {str(k): [round(v[0] * sc_all, 2), v[1], v[2]] for k, v in gx.items()}
        out["seasons"][str(s)]["teams"] = {str(k): [round(v[0], 1), round(v[1], 1), round(v[2] * sc_all, 1), round(v[3] * sc_all, 1), v[4], v[5]] for k, v in tx.items()}
        rnd = lambda v: [v[0], round(v[1], 2), v[2], v[3], round(v[4], 2), v[5]]
        sp = {}
        for (p, tm), v in stp.items():
            sp.setdefault(str(p), []).append([tm] + rnd(v))
        out["seasons"][str(s)]["st_players"] = sp
        out["seasons"][str(s)]["st_teams"] = {str(k): rnd(v) for k, v in stt.items()}
        print(s, "stints", len(stints), "players", len(onice), "games with shifts", n_sh, "of", len(games[s]), "| special-teams skaters", len(sp), flush=True)
        ratings[s]["onice"] = onice
    # Pick the ridge strength whose defensive ratings repeat best from one season
    # to the next AMONG PLAYERS WHO CHANGED TEAMS: for them a rating can't repeat
    # just because the team around them stayed the same.
    main_team = {s: {p: max(v[3], key=v[3].get) for p, v in ratings[s]["onice"].items()} for s in seasons}
    best, best_r = LAMBDAS[1], -9
    for lam in LAMBDAS:
        rs = []
        for a, c in zip(seasons, seasons[1:]):
            A, C, oa, oc = ratings[a][lam], ratings[c][lam], ratings[a]["onice"], ratings[c]["onice"]
            both = [p for p in A if p in C and oa[p][0] >= 30000 and oc[p][0] >= 30000]     # 500+ minutes both years
            moved = [p for p in both if main_team[a][p] != main_team[c][p]]
            if len(both) > 50 and len(moved) > 20:
                r = lambda ps, i, X=A, Y=C: float(np.corrcoef([X[p][i] for p in ps], [Y[p][i] for p in ps])[0, 1])
                rs.append({"from": a, "pairs": len(both), "off_r": round(r(both, 0), 3), "def_r": round(r(both, 1), 3),
                           "moved": len(moved), "moved_off_r": round(r(moved, 0), 3), "moved_def_r": round(r(moved, 1), 3)})
        out["repeatability"][str(int(lam))] = rs
        score = float(np.mean([x["moved_def_r"] for x in rs])) if rs else -9
        if score > best_r:
            best, best_r = lam, score
    out["lambda"] = best
    print("repeatability:", json.dumps(out["repeatability"]), "chosen lambda", best, flush=True)
    for s in seasons:
        oi = ratings[s]["onice"]
        out["seasons"][str(s)]["players"] = {str(p): [round(v[0] / 60, 1), round(v[1], 2), round(v[2], 2), main_team[s][p]]
                                             for p, v in oi.items()}
    out["ratings"] = {str(int(lam)): {str(s): {str(p): list(v) for p, v in ratings[s][lam].items() if p in ratings[s]["onice"]}
                                      for s in seasons} for lam in LAMBDAS}
    out["columns"] = ["toi5_min", "onice_xgf", "onice_xga", "team_id"]
    out["goalie_columns"] = ["xga_all", "ga", "unblocked_shots"]
    out["team_columns"] = ["xgf_5v5", "xga_5v5", "xgf_all", "xga_all", "gf_unblocked", "ga_unblocked"]
    out["rating_columns"] = ["off_xg60", "def_xg60"]
    out["st_columns"] = ["team_id", "pp_sec", "pp_onice_xgf", "pp_onice_gf", "pk_sec", "pk_onice_xga", "pk_onice_ga"]
    out["no_shift_games"] = sorted(NO_SHIFTS)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, separators=(",", ":")))
    print("wrote", OUT, round(OUT.stat().st_size / 1e6, 2), "MB")


if __name__ == "__main__":
    main()
