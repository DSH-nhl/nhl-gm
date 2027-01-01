"""Player values in the same unit as pick values.

Trade value = point shares ABOVE REPLACEMENT (what a call-up from the minors
would earn in the same games) a player is expected to add from today on,
with each later season counted 10% less than the one before (this season
counts in full). Pick values use the same rule, so a player and a pick can
be compared directly.

Three parts:
  1. NHL players: playermodel.py projects each future season from the last
     three seasons (this one included, weighted by games so far) and age.
  2. Prospects (fewer than 82 NHL games): skaters by prospects.py (draft slot,
     age, league and scoring there); goalies, and skaters without a usable
     season, by what players taken in the same pick range went on to produce
     at the same stage. Young players with some NHL games get a
     games-weighted blend of 1 and 2.
  3. Pick timing: how a drafted player's career point shares are spread over
     the seasons after the draft. picks.py uses it to put picks in the same
     present-value unit.

Writes docs/data/players.json and data/derived/pick_timing.json.
"""
import collections
import datetime as dt
import json
import math
import os
import pathlib

import numpy as np

import careers
import playermodel as pm
import sq_backtest as sqb
from contracts import min_for, elc_max   # league minimum and entry-level maximum by season
import pointshares as psmod
import prospects as prmod
import rental_prices
import goalies as gmod

ROOT = pathlib.Path(__file__).resolve().parent.parent
HIST = ROOT / "data" / "raw" / "history"
DERIVED = ROOT / "data" / "derived"
DOCS = ROOT / "docs" / "data"
DISC = 0.90
SEASON_GAMES = 84            # 2026-27 onward
CUR = 20262027
AS_OF = dt.date.fromisoformat(os.environ["NHLGM_AS_OF"]) if os.environ.get("NHLGM_AS_OF") else dt.date.today()      # season_start.py sets opening night
LAST_FULL = 20252026
HORIZON = 19                 # future seasons after this one
MAX_AGE = 42                 # no projected value for seasons played older than this
TIERS = [(1, 3), (4, 10), (11, 20), (21, 32), (33, 64), (65, 100), (101, 150), (151, 300)]
COHORT = range(2005, 2011)   # drafts with long enough careers observed
GP_BUCKETS = [(0, 0), (1, 29), (30, 81)]
# How much a goalie's projected point shares count next to a skater's.
# Measured (2026-12-19) with the same no-peeking setup as sq_backtest.py: for
# each season from 2008-09 to 2025-26, both models refit on earlier seasons,
# next season's projections summed by the games each player really played for
# each team (554 team-seasons), team goal differential per 82 regressed on the
# skaters' sum and the goalies' sum. Per projected point share, goalies predict
# 0.23 as much goal differential as skaters (90% interval -0.08 to 0.55,
# resampling whole seasons); goalies new to the team, the case a trade creates
# and one the skaters' own point shares can't already contain, 0.34-0.38.
# Leave-one-season-out, weighting goalies 0.2-0.3 predicts best (R2 .307 at 1,
# .321 at 0.3). Part of the reason: point shares hand most of a goalie's saves
# to the skaters in front of him (pointshares.py: the goalie keeps 2/7), so the
# skaters' projections already carry them. Used for on-ice value and roster
# strength; the market price of a goalie (fair cap hit) is still what teams
# pay for his unscaled projection.
GOALIE_CREDIT = 0.3


def tier_of(p):
    for i, (a, b) in enumerate(TIERS):
        if a <= p <= b:
            return i
    return len(TIERS) - 1


# A goalie with fewer than 82 NHL games was forecast by draft slot and age alone. His AHL save percentage (last three
# seasons, weights 1, .7, .5, against the league's, pulled toward it by 3,000 shots) multiplies that part of his forecast:
# on 854 real AHL seasons the error over the next four years falls 5%, in 16 of 19 seasons (goalie_ahl_backtest.py).
AG = {"beta": 1.93, "c": 0.23, "k0": 3000, "lo": 0.35, "hi": 2.5, "w": (1.0, 0.7, 0.5), "min": 12}


def ahl_goalies(players):
    """{player id: (multiplier, his save percentage over those seasons, the league's)}"""
    seas = [CUR, LAST_FULL, LAST_FULL - 10001]
    own, tot = {}, {s: [0.0, 0.0] for s in seas}
    for k, p in players.items():
        if p.get("pos") != "G":
            continue
        for x in p["seasons"]:
            if x["league"] == "AHL" and x["type"] == 2 and x["season"] in tot and x.get("savePctg") and x.get("gamesPlayed"):
                n = 28.5 * x["gamesPlayed"]
                own.setdefault(int(k), []).append((x["season"], n, x["savePctg"]))
                tot[x["season"]][0] += n; tot[x["season"]][1] += n * x["savePctg"]
    lg = {s: v[1] / v[0] for s, v in tot.items() if v[0] > 28.5 * 200}      # too early in a season: no average yet
    out = {}
    for pid, l in own.items():
        r = [(AG["w"][seas.index(s)] * n, sv, lg[s]) for s, n, sv in l if s in lg]
        sh = sum(a for a, _, _ in r)
        if sh < 28.5 * AG["min"]:
            continue
        v = 100 * sum(a * (sv - m) for a, sv, m in r) / (sh + AG["k0"])
        out[pid] = (min(AG["hi"], max(AG["lo"], math.exp(AG["beta"] * v - AG["c"]))), sum(a * sv for a, sv, _ in r) / sh, sum(a * m for a, _, m in r) / sh)
    return out


# A goalie with no NHL games and no AHL record: his save percentage since his draft in junior, college, Europe or the ECHL, against the
# drafted goalies in the same league (a season either side), multiplies his forecast the same way. On 1,142 real seasons of 403 goalies
# the forecast's deviance falls 11%, in 21 of 23 drafts; none of the worst fifth played 40 NHL games in the next four years, and a
# quarter of the best tenth did. Once he has an AHL record it adds nothing (goalie_junior_backtest.py).
JG = {"beta": 1.94, "c": 0.19, "k0": 3000, "lo": 0.35, "hi": 2.5, "w": (1.0, 0.7, 0.5), "min": 15, "pool": 300}


def junior_goalies(players, draft, skip):
    """{player id: (multiplier, his save percentage in those seasons, the drafted goalies' in the same leagues)}"""
    from goalie_junior_backtest import SKIP
    seas = [CUR, LAST_FULL, LAST_FULL - 10001]
    year = {int(d["playerId"]): d["draftYear"] for d in draft if d.get("playerId")}
    own, tot = {}, {}
    for k, p in players.items():
        if p.get("pos") != "G" or int(k) not in year:
            continue
        for x in p["seasons"]:
            sv, gp = x.get("savePctg"), x.get("gamesPlayed") or 0
            if x["type"] != 2 or x["league"] in SKIP or not sv or not 0.8 < sv < 0.97 or gp < 3:
                continue
            n = 28.5 * gp
            if x["season"] in seas and x["season"] // 10000 + 1 > year[int(k)]:
                own.setdefault(int(k), []).append((x["league"], x["season"], n, sv))
            for d in (-10001, 0, 10001):
                t = tot.setdefault((x["league"], x["season"] + d), [0.0, 0.0])
                t[0] += n; t[1] += n * sv
    out = {}
    for pid, l in own.items():
        if pid in skip:
            continue
        r = [(JG["w"][seas.index(s)] * n, sv, tot[lg, s][1] / tot[lg, s][0]) for lg, s, n, sv in l if tot[lg, s][0] >= 28.5 * JG["pool"]]
        sh = sum(a for a, _, _ in r)
        if sh < 28.5 * JG["min"]:
            continue
        v = 100 * sum(a * (sv - m) for a, sv, m in r) / (sh + JG["k0"])
        out[pid] = (min(JG["hi"], max(JG["lo"], math.exp(JG["beta"] * v - JG["c"]))), sum(a * sv for a, sv, _ in r) / sh, sum(a * m for a, _, m in r) / sh)
    return out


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
                prof[t, j - 1] += max(0.0, r["ps82"])
    shares = prof / prof.sum(axis=1, keepdims=True)
    return shares


PAPER = (114.2, -40.7558, 3.7342)     # When Losing Pays, Table 2 (career point shares)
CURVE = list(PAPER)                    # replaced in main() by the above-replacement fit
CURVE_COHORT = range(2000, 2017)   # careers still under way are scaled up (see fit_pick_curve)


def curve(p):
    """Expected career value at overall pick p under CURVE (log-quadratic in
    the pick number, held flat past its low point)."""
    b0, b1, b2 = CURVE
    lp = math.log(min(p, 234))
    if b2 > 0:
        lp = min(lp, -b1 / (2 * b2))
    return b0 + b1 * lp + b2 * lp * lp


def fit_pick_curve(draft, panel, shares):
    """Career point shares above replacement by overall pick, same
    log-quadratic form as the paper, drafts 2000-16. Fit on 2000-09 alone it
    undershot what later picks from the 2005-16 drafts actually produced in
    their first ten seasons (by about a third for picks after #20), so newer
    drafts are in: a career still under way counts what he's produced so far,
    divided by the share of a career that past draftees from his pick range
    produced in that many seasons (pick timing)."""
    xs, ys = [], []
    last = LAST_FULL // 10000                           # 2025-26 ends in 2026
    for d in draft:
        if d["draftYear"] not in CURVE_COHORT or not d.get("overallPickNumber"):
            continue
        h = panel.get(d.get("playerId"), {}) if d.get("playerId") else {}
        seen = last - d["draftYear"]                    # seasons played since the draft
        done = float(shares[tier_of(d["overallPickNumber"])][:seen].sum())
        xs.append(math.log(min(d["overallPickNumber"], 234)))
        ys.append(max(0.0, sum(r["ps82"] for s, r in h.items() if s <= LAST_FULL)) / max(done, 0.3))
    x = np.array(xs)
    X = np.column_stack([np.ones_like(x), x, x * x])
    return np.linalg.lstsq(X, np.array(ys), rcond=None)[0].tolist(), len(ys)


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
        table[(t, c, b)] = (np.clip(vec / n, 0, None), n)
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


def minor_line(p):
    """A prospect's or minor-leaguer's main league this season (most games), from the NHL's own records."""
    import careers
    best = None
    for s in p.get("seasons", []):
        if s.get("season") != CUR or s.get("type") != 2 or s.get("league") in ("NHL",) or s.get("league") in careers.EVENTS:
            continue
        gp = s.get("gamesPlayed") or 0
        if gp and (best is None or gp > (best.get("gamesPlayed") or 0)):
            best = s
    if not best:
        return None
    if p.get("pos") == "G":
        return [best["league"], careers.clean(best.get("team") or ""), best.get("gamesPlayed") or 0, best.get("wins") or 0, round(1000 * (best.get("savePctg") or 0))]
    return [best["league"], careers.clean(best.get("team") or ""), best.get("gamesPlayed") or 0, best.get("goals") or 0, best.get("assists") or 0]


def nhl_stats(p, season=None):
    """Sum of NHL regular-season rows (one season, or the whole career)."""
    keys = ("gamesPlayed", "goals", "assists", "points", "plusMinus", "pim", "shots", "powerPlayPoints",
            "wins", "losses", "otLosses", "shutouts", "goalsAgainst", "shotsAgainst", "gamesStarted")
    t = dict.fromkeys(keys, 0)
    toi = 0.0
    for r in p["seasons"]:
        if r["league"] != "NHL" or r["type"] != 2 or (season and r["season"] != season):
            continue
        for k in keys:
            t[k] += r.get(k) or 0
        if r.get("avgToi"):
            m, sec = r["avgToi"].split(":")
            toi += (int(m) + int(sec) / 60) * (r.get("gamesPlayed") or 0)
    t["toi"] = toi
    return t


# Faceoffs in goals: Schuckers, Pasquali and Curro, "An Analysis of NHL Faceoffs"
# (2012, 211,372 faceoffs): the number of faceoffs won beyond those lost that is
# worth one goal of goal differential in the next 20 seconds. 76.5 over all
# situations; 101.6 at even strength, 40.9 when either team is on the power play.
FO_EV, FO_ST = 101.6, 40.9


def faceoff_goals(d):
    """Estimated goals from faceoffs (wins minus losses, by strength). Zero-sum:
    the two sides of every draw cancel out across the league."""
    return (d["evw"] - d["evl"]) / FO_EV + (d["ppw"] + d["shw"] - d["ppl"] - d["shl"]) / FO_ST


def load_stats():
    """data/raw/stats.json (fetch_stats.py), or empty if missing or from another season."""
    f = ROOT / "data" / "raw" / "stats.json"
    S = json.loads(f.read_text()) if f.exists() else {}
    if S.get("season") != CUR:
        return {"skaters": {}, "goalies": {}, "teams": {}}
    return S


def skater_extras(d):
    """Display stats for the site; none of them feed the value model."""
    if not d or not d.get("gp"):
        return {}
    r = {"hit": d["hit"], "blk": d["blk"], "gv": d["gv"], "tk": d["tk"],
         "ppt": round(d["pp_toi"] / 60 / d["gp"], 2), "pkt": round(d["sh_toi"] / 60 / d["gp"], 2)}
    taken = d["fow"] + d["fol"]
    if taken:
        r.update({"fow": d["fow"], "fot": taken, "fop": round(d["fow"] / taken, 4), "fog": round(faceoff_goals(d), 2)})
    if d["soa"]:
        r.update({"sg": d["sog"], "sa": d["soa"]})
    if d["csoa"]:
        r.update({"csg": d["csog"], "csa": d["csoa"]})
    return r


def goalie_extras(d):
    if not d:
        return {}
    r = {}
    if d["soa"]:
        r.update({"sow": d["sow"], "sol": d["sol"], "sos": d["sos"], "soa": d["soa"]})
    if d["ca"]:
        r.update({"csow": d["csow"], "csol": d["csol"], "csos": d["cs"], "csoa": d["ca"]})
    return r


def team_extras(d):
    gp = d["gp"]
    r = {"hitpg": round(d["hit"] / gp, 2), "blkpg": round(d["blk"] / gp, 2), "gvpg": round(d["gv"] / gp, 2), "tkpg": round(d["tk"] / gp, 2),
         "fow": d["fow"], "fot": d["fow"] + d["fol"], "fog": round(faceoff_goals(d), 2),
         "ppt": round(d["pp_toi"] / 60 / gp, 2), "pkt": round(d["sh_toi"] / 60 / gp, 2),
         "ppo": round(d["pp_opp"] / gp, 2), "pko": round(d["sh_opp"] / gp, 2),
         "sow": d["sow"], "sol": d["sol"], "sg": d["sog"], "sa": d["soa"], "sos": d["sos"], "sosa": d["sosa"]}
    return r


# Salary cap upper limit by season start year ($M). 2026-27 and 2027-28 were
# set by the NHL/NHLPA; 2028-29 is the league's reported projection; after
# that, +5% a year is assumed.
CAP = {2023: 83.5, 2024: 88.0, 2025: 95.5, 2026: 104.0, 2027: 113.5, 2028: 127.5}


MAX_SHARE = 0.20        # CBA: the most one player can be paid, as a share of the cap
MAX_TERM = {"re-sign": 7, "free agent": 6}   # 2025 CBA maximum contract lengths (years)
UFA_KEEP = 0.5          # fallback chance a team keeps a player who reaches unrestricted free agency
KEEP_MIN, KEEP_MAX = 0.3, 0.9   # the measured re-sign chance is kept inside these bounds
UFA_AGE = 27            # a player whose deal ends at this age or older is an unrestricted free agent
PICK_CONTROL_SEASONS = 9   # seasons after the draft until a draftee typically reaches UFA age
UNKNOWN_TERM = 2        # seasons assumed left on a contract that couldn't be found


def proj_from(r, n):
    """Projected value per season over the three seasons starting n seasons from now,
    in the units the market pays for (goalies before GOALIE_CREDIT)."""
    return mkt(r, float(np.mean((r["s"] + [0] * 40)[n + 1:n + 4])))


def mkt(r, v):
    """A projection in market units: goalie values count GOALIE_CREDIT on the ice,
    but fair cap hits were fit on what teams pay for the unscaled projection."""
    return v / GOALIE_CREDIT if r.get("grp") == "G" else v


def cap_for(y):
    if y in CAP:
        return CAP[y]
    return CAP[2028] * 1.05 ** (y - 2028)


def signed_ym(s):
    parts = (s.split("-") + ["7"])[:2]
    return f"{int(parts[0])}-{int(parts[1]):02d}"


def apply_overrides(C):
    """Hand-checked contracts (data/contract_overrides.json) replace parsed ones."""
    f = ROOT / "data" / "contract_overrides.json"
    if not f.exists():
        return
    for k, o in json.loads(f.read_text())["contracts"].items():
        if o.get("none"):                                # checked: no NHL contract now (e.g. unsigned RFA abroad)
            C.pop(k, None)
            continue
        c = dict(C.get(k) or {})
        if "aav" in o:
            c = {"aav": o["aav"], "years": o["years"], "start": o["start"], "end": o["start"] + o["years"] - 1,
                 "elc": bool(o.get("elc")), "signed": signed_ym(o["signed"]), "wiki": c.get("wiki"),
                 "src": "verified", "url": o["source"], "text": "checked " + o.get("checked", "")}
        if o.get("ext"):
            e = o["ext"]
            c["ext"] = {"aav": e["aav"], "years": e["years"], "start": e["start"], "end": e["start"] + e["years"] - 1,
                        "signed": signed_ym(e["signed"]), "src": "verified", "url": e["source"]}
        if c:
            C[k] = c


def apply_team_caps(C):
    """Cap hits and terms read from team cap pages (data/team_caps.json). They fill
    in deals no announcement or article gives, and correct the cap hit (salary
    another team keeps, deferred money). Returns the file, or None."""
    f = ROOT / "data" / "team_caps.json"
    if not f.exists():
        return None
    J = json.loads(f.read_text())
    cur = CUR // 10000
    for t, v in J["teams"].items():
        read = v.get("read", J["read"])
        for p in v["players"]:
            k, end = str(p["id"]), p["end"] - 1              # end: start year of his last season
            if p.get("slide"):                               # entry-level, under 20 with fewer than 10 NHL games: it starts next season, and the page shows the dates before the slide
                C[k] = {"aav": p["aav"], "src": "capsheet", "url": v["url"], "read": read, "years": end - cur + 1, "start": cur + 1, "end": end + 1,
                        "elc": True, "signed": None, "wiki": (C.get(k) or {}).get("wiki"), "text": ""}
                continue
            c = dict(C.get(k) or {})
            if end < cur or (c.get("signed") or "") > read[:7] and not c.get("future_only"):
                continue                                     # expired since, or he has signed something newer
            new = {"aav": p["aav"], "src": "capsheet", "url": v["url"], "read": read}
            if p.get("full"):
                new["full"], new["kept_by"] = p["full"], p["kept_by"]
            x = c.get("ext")
            if c.get("elc") and not c.get("future_only") and c["start"] > cur:
                c.update(new)                                # sliding this season: the page shows the dates before the slide
            elif c and not c.get("future_only") and c["end"] == end:
                c.update(new)
            elif x and x["end"] == end and not p.get("ext"):
                c.update(new)                                # an extension at the same cap hit, shown as one line
                c["ext"] = dict(x, aav=p["aav"])
            else:
                same = c and not c.get("future_only") and not c.get("elc") and not p.get("elc") and abs((c.get("aav") or 0) - p["aav"]) < 0.03
                start = c["start"] if same else cur
                c = dict(new, years=end - start + 1, start=start, end=end, elc=bool(p.get("elc")),
                         signed=c.get("signed") if same else None, wiki=c.get("wiki"), text="")
            if p.get("ext"):
                a, e = p["ext"][0], p["ext"][1] - 1
                old = c.get("ext") or {}
                c["ext"] = dict(old, aav=a, years=e - c["end"], start=c["end"] + 1, end=e)
            C[k] = c
    return J


def dead_cap(J):
    """Buyouts and salary kept on traded players, by team and season start year."""
    cur, out = CUR // 10000, {}
    for t, rows in (J or {}).get("dead", {}).items():
        for what, a, last, *first in rows:
            for y in range(max(cur, first[0] if first else cur), last):
                d = out.setdefault(t, {})
                d[str(y)] = round(d.get(str(y), 0) + a, 3)
    return out


def norm_team(t):
    import unicodedata
    t = unicodedata.normalize("NFKD", t or "").encode("ascii", "ignore").decode()
    return "Utah" if t in ("Arizona Coyotes", "Utah Hockey Club", "Utah Mammoth") else t


def measure_keep(C, players_raw, out):
    """How often a veteran (27+) re-signs with the team he was playing for, as a
    function of his value: logistic fit on every veteran deal signed since 2023.
    Players who left the NHL aren't in the data, so depth players' rates are if
    anything a little high."""
    by_id = {r["id"]: r for r in out}
    xs, ys = [], []
    for k, c in C.items():
        if c.get("elc") or c.get("aav") is None or c.get("future_only") or not c.get("signed"):
            continue
        y, m = (int(v) for v in (c["signed"] + "-0").split("-")[:2])
        p, r = players_raw.get(k), by_id.get(int(k))
        if y < 2023 or not p or not r or not p.get("birth"):
            continue
        if (dt.date(y, max(m, 1), 15) - dt.date.fromisoformat(p["birth"])).days / 365.25 < 27:
            continue
        prev_sid = y * 10001 + 1 if m >= 10 else (y - 1) * 10001 + 1

        def team_in(sid):
            recs = [x for x in p["seasons"] if x["league"] == "NHL" and x["season"] == sid and x["type"] == 2]
            return norm_team(max(recs, key=lambda x: x.get("seq", 0)).get("team")) if recs else None
        before, after = team_in(prev_sid), team_in(c["start"] * 10001 + 1)
        if before and after:
            xs.append(r["value"])
            ys.append(1.0 if before == after else 0.0)
    if len(xs) < 80:
        return None
    X = np.column_stack([np.ones(len(xs)), np.array(xs) / 10.0]); y = np.array(ys); b = np.zeros(2)
    for _ in range(25):                                      # Newton steps for a logistic fit
        pr = 1 / (1 + np.exp(-X @ b))
        H = X.T @ (X * (pr * (1 - pr))[:, None]) + 1e-6 * np.eye(2)
        b = b + np.linalg.solve(H, X.T @ (y - pr))
    return {"a": round(float(b[0]), 4), "b10": round(float(b[1]), 4), "n": len(xs), "rate": round(float(y.mean()), 3)}


def keep_prob(fit, v):
    if not fit:
        return UFA_KEEP
    return float(min(KEEP_MAX, max(KEEP_MIN, 1 / (1 + math.exp(-(fit["a"] + fit["b10"] * v / 10.0))))))


def fair_share(beta, proj, y, goalie=False):
    """Fair cap hit as a share of the cap in the season starting in y: the league
    minimum plus an amount that grows with the projected point shares above
    replacement a season. beta = [per point share, per square root of it, goalie
    discount per point share]."""
    v = max(0.0, proj)
    up = beta[0] * v + beta[1] * math.sqrt(v) + (beta[2] * v if goalie else 0.0)
    return min(MAX_SHARE, min_for(y) / cap_for(y) + max(0.0, up))


def fit_fair(C, signing_value):
    """What a player's projected value costs on the open market: every
    non-entry-level deal signed since 2023 with a known cap hit, against what he
    was projected to be worth over the next three seasons ON THE DAY HE SIGNED.
    (Using today's projection instead makes faded veterans on old deals look
    like proof that a player worth nothing costs $2M+.) The curve starts at the
    league minimum: that's where most depth deals are, and the deals whose
    figures are never published are mostly depth deals too. Returns the
    coefficients, the number of deals, and how far off it is on deals left out
    of the fit (10 folds by player)."""
    rows = []
    for k, c in C.items():
        for d, ok in ((c, not c.get("elc") and not c.get("future_only")), (c.get("ext"), True)):
            if not d or not ok or d.get("aav") is None or not d.get("signed") or d.get("src") == "elc-max":
                continue
            y, m = (int(x) for x in (d["signed"] + "-7").split("-")[:2])
            if y < 2023 or not 2023 <= d["start"] <= CUR // 10000 + 3:
                continue
            v = signing_value(int(k), y, m or 7)
            if v is None:
                continue
            mn = min_for(d["start"]) / cap_for(d["start"])
            rows.append((int(k), v[0], v[1] == "G", (d.get("full") or d["aav"]) / cap_for(d["start"]) - mn, mn))
    if len(rows) < 100:
        return None
    v = np.array([r[1] for r in rows]); g = np.array([float(r[2]) for r in rows]); y = np.array([r[3] for r in rows])
    X = np.column_stack([v, np.sqrt(v), g * v])
    solve = lambda X, y: np.linalg.lstsq(X, y, rcond=None)[0]
    fold = np.array([r[0] % 10 for r in rows]); err = np.zeros(len(rows))
    for f in range(10):
        t = fold != f
        if t.all():
            continue
        err[~t] = np.maximum(X[~t] @ solve(X[t], y[t]), 0) - y[~t]
    cap = cap_for(CUR // 10000)
    return solve(X, y), len(rows), {"mae": round(float(np.abs(err).mean() * cap), 2), "bias": round(float(err.mean() * cap), 2),
                                    "spread": round(float(1 - (err ** 2).sum() / ((y - y.mean()) ** 2).sum()), 2)}


def accrued(p):
    """NHL seasons before this one that count towards free agency: 40 games (30 for a goalie), fewer in the 56-game 2020-21."""
    by = {}
    for s in p.get("seasons") or []:
        if s.get("league") == "NHL" and s.get("type") == 2:
            by[s["season"] // 10000] = by.get(s["season"] // 10000, 0) + (s.get("gamesPlayed") or 0)
    need = 30 if p.get("pos") == "G" else 40
    return sum(1 for y, g in by.items() if y < CUR // 10000 and g >= (need * 56 / 82 if y == 2020 else need))


HERE = set()                                                 # men in their team's minors this season (main)
AHLP = set()                                                 # prospects playing in the AHL this season (main)
ELC_TYP = 0.94                                               # the median cap hit of an AHL prospect's entry-level deal (102 read, Dec 31, 2026)


def elc_guess(raw, cur):
    """The summer a pro's entry-level deal ends when nothing says: from his first season as a pro at 19 or older (September 15), three
    seasons if he was under 22 then, two at 22 or 23, one after that (CBA 9.1). On 273 AHL players whose deals were read (Dec 31, 2026) it
    knew entry-level from not for 261, and the last season for 74% of the entry-level deals, within a year for the rest."""
    b, pro = dt.date.fromisoformat(raw["birth"]), collections.Counter()
    age = lambda y: (dt.date(y, 9, 15) - b).days / 365.25
    for s in raw["seasons"]:
        if s["type"] == 2 and s["league"] in ("AHL", "NHL", "ECHL"):
            pro[s["season"] // 10000] += s.get("gamesPlayed") or 0
    y = min([y for y, g in pro.items() if (g >= 10 or y == cur) and age(y) >= 19] or [cur])
    return y + (3 if age(y) < 22 else 2 if age(y) < 24 else 1)


def add_contracts(out, players_raw, played=0.0, signing_value=None):
    """Merge Wikipedia contracts, fit a fair-salary model, grade contracts and
    predict the next contract for players whose deals expire this summer."""
    f = DERIVED / "contracts.json"
    if not f.exists():
        return None
    C = json.loads(f.read_text())["contracts"]
    cur = CUR // 10000                                   # 2026
    caps = apply_team_caps(C)
    apply_overrides(C)
    for r in out:
        c = C.get(str(r["id"]))
        if not c or c.get("future_only"):
            continue
        r["aav"] = c["aav"]                              # None: term known, cap hit not stated
        r["csrc"] = c.get("src", "article")              # verified / release / article / table / elc-max
        if c.get("url"):
            r["curl"] = c["url"]
        if c.get("full") and c["full"] > c["aav"]:
            r["kept"] = [round(c["full"] - c["aav"], 3), c["kept_by"]]     # another team keeps part of his salary
        if r["csrc"] == "elc-max":
            r["aav_est"] = True                          # entry-level deal, figure not stated: league maximum used
        r["yl"] = c["end"] - cur + 1                     # seasons left including this one
        r["exp"] = c["end"] + 1                          # summer it expires
        r["elc"] = c["elc"]
        birth = players_raw[str(r["id"])].get("birth")
        age_fa = (dt.date(c["end"] + 1, 6, 30) - dt.date.fromisoformat(birth)).days / 365.25 if birth else 30
        # unrestricted at 27, or after seven accrued seasons (40 games on the roster, 30 for a goalie) if that comes first:
        # Connor Bedard's deal ends at 25, after his eighth season (Dec 29, 2026: the label looked at age only)
        r["fa"] = "RFA" if (c["elc"] or age_fa < 27) and accrued(players_raw[str(r["id"])]) + c["end"] + 1 - cur < 7 else "UFA"
        r["wiki"] = c["wiki"]
        if c.get("cl"):                                  # trade protection stated with this deal: kind, teams on a modified list, the summer the deal ends
            r["cl"] = [c["cl"]["k"], c["cl"].get("n"), c["end"] + 1]
            r["clt"] = c["cl"].get("t", "")[:180]
        if c.get("ext"):
            e = c["ext"]
            r["ext"] = [e["aav"], e["years"], e["end"] + 1]
            if e.get("cl"):
                r["clx"] = [e["cl"]["k"], e["cl"].get("n"), e["end"] + 1]
            if e.get("src") == "verified":
                r["extv"] = e.get("url")
    # In the minors for his NHL team and no contract found: nearly all of them are on one- or two-season two-way deals at or just
    # above the minimum, so that's what he's taken to have ("guess": the page says so). A man checked by hand to have none keeps none.
    OV = json.loads((ROOT / "data" / "contract_overrides.json").read_text())["contracts"]
    n = 0
    for r in out:
        if r["status"] == "other" and r["id"] in HERE and "aav" not in r and not (OV.get(str(r["id"])) or {}).get("none"):
            b = players_raw[str(r["id"])].get("birth")
            age_fa = (dt.date(cur + 1, 6, 30) - dt.date.fromisoformat(b)).days / 365.25 if b else 30
            r.update(aav=min_for(cur), aav_est=True, csrc="guess", yl=1, exp=cur + 1, elc=False,
                     fa="RFA" if age_fa < 27 and accrued(players_raw[str(r["id"])]) + 1 < 7 else "UFA")
            n += 1
    # A prospect in the AHL is signed: a man on his entry-level deal, or on a short one at the minimum once that has run out. Without a
    # contract the game had him unsigned, with a deadline to sign him by.
    # The same for a man on an NHL roster whose deal wasn't found (two or three at a time): without one he cost his team nothing.
    m = collections.Counter()
    for r in out:
        if (r["status"] == "roster" or (r["status"] == "prospect" and r["id"] in AHLP)) and "aav" not in r and players_raw[str(r["id"])].get("birth") and not (OV.get(str(r["id"])) or {}).get("none"):
            end = elc_guess(players_raw[str(r["id"])], cur)
            elc = end > cur
            r.update(aav=ELC_TYP if elc else min_for(cur), aav_est=True, csrc="guess", yl=max(1, end - cur), exp=max(end, cur + 1), elc=elc, fa="RFA")
            m["entry-level" if elc else "minimum"] += 1
    print("in the minors, contract taken to be the minimum:", n, "| AHL prospects:", dict(m))
    # trade protection read from the team cap pages' Clauses column (wins over a clause found in a Wikipedia sentence)
    if caps:
        tcl = {}
        for t, v in caps["teams"].items():
            for x in v["players"] + v.get("clauses", []):
                if x.get("cl"):
                    tcl[x["id"]] = (x["cl"], v["url"])
        for r in out:
            if r["id"] in tcl and r.get("exp"):
                r["cl"], r["clsrc"], r["clurl"] = [tcl[r["id"]][0], None, r["exp"]], "capsheet", tcl[r["id"]][1]
                r.pop("clt", None)
    # fair salary: share of the cap as a function of projected value per
    # season over the next three seasons
    fitted = fit_fair(C, signing_value)
    if not fitted:
        return None
    beta, n_deals, fit_test = fitted
    for r in out:
        proj = mkt(r, float(np.mean((r["s"] + [0, 0, 0, 0])[1:4])))
        isg = r["grp"] == "G"
        pct = fair_share(beta, proj, cur, isg)
        r["fair"] = round(pct * cap_for(cur), 2)                 # fair cap hit today ($M)
        if "aav" in r and r["aav"] is None:
            r["aav"] = r["fair"]                                 # cap hit not found: estimate it
            r["aav_est"] = True
        if r.get("aav") is not None and not r.get("elc") and not r.get("aav_est"):
            # surplus over the rest of the deal, discounted like everything else
            sur = 0.0
            for n in range(r["yl"]):
                pn = mkt(r, float(np.mean((r["s"] + [0] * 30)[n + 1:n + 4]))) if n else proj
                pctn = fair_share(beta, pn, cur + n, isg)
                sur += (pctn * cap_for(cur + n) - r["aav"]) * DISC ** n * ((1 - played) if n == 0 else 1.0)
            r["surplus"] = round(sur, 1)
            ratio = sur / max(1.0, r["aav"] * r["yl"])
            r["cgrade"] = next(g for t, g in ((0.4, "A+"), (0.2, "A"), (0.05, "B+"), (-0.05, "B"),
                                                (-0.2, "C"), (-0.4, "D"), (-9e9, "F")) if ratio >= t)
        if r.get("exp") == cur + 1 and not r.get("ext"):
            # expiring this summer: what he should get next, at next season's cap
            pn = mkt(r, float(np.mean((r["s"] + [0] * 30)[1:4])))
            r["next_aav"] = round(fair_share(beta, pn, cur + 1, isg) * cap_for(cur + 1), 2)
    # ---- contracts in trade value ----
    # Market price of value: what each point share above replacement costs,
    # beyond the league minimum, for the typical signed NHL player.
    projs = sorted(mkt(r, float(np.mean((r["s"] + [0] * 4)[1:4]))) for r in out
                   if r["status"] == "roster" and r.get("aav") is not None and not r.get("elc") and not r.get("aav_est"))
    p_med = max(projs[len(projs) // 2], 0.5) if projs else 2.0
    k_share = max((fair_share(beta, p_med, cur) - min_for(cur) / cap_for(cur)) / p_med, 0.004)
    keep_fit = measure_keep(C, players_raw, out)
    # draft picks: share of production at UFA age that teams keep (production-weighted)
    vets = [r["value"] for r in out if 26 <= r["age"] < 31 and r["value"] > 0 and r["status"] == "roster"]
    pick_keep = sum(v * keep_prob(keep_fit, v) for v in vets) / sum(vets) if vets else UFA_KEEP
    for r in out:
        s_vec = list(r["s"])
        fair_pct = lambda n: fair_share(beta, proj_from(r, n), cur + n, r["grp"] == "G")
        cs = []
        # first season he's old enough to be a UFA: 27 by the June 30 before it
        born = players_raw[str(r["id"])].get("birth")
        n27 = next(n for n in range(30) if (dt.date(cur + n, 6, 30) - dt.date.fromisoformat(born)).days / 365.25 >= UFA_AGE) if born else 0
        if r.get("exp"):
            terms = [r["aav"]] * r["yl"]
            if r.get("ext"):
                terms += [r["ext"][0]] * r["ext"][1]
            # a fair-value stand-in for an unknown cap hit adds nothing either way
            usable = r.get("aav") is not None and (not r.get("aav_est") or r.get("elc"))
            for n, a in enumerate(terms):
                if a is None or (n < r["yl"] and not usable):
                    cs.append(0.0)
                    continue
                capn = cap_for(cur + n)
                sur = (fair_pct(n) * capn - a) * ((1 - played) if n == 0 else 1.0)
                if r.get("elc") and n < r["yl"]:
                    sur = max(0.0, sur)          # two-way: a player sent down stops counting against the cap
                cs.append(sur / (k_share * capn))
            # under contract, then restricted until he's 27 or has seven NHL seasons behind him (Dec 29: only age was looked at,
            # so Connor Bedard's team "controlled" him for two seasons after a deal that ends with him unrestricted)
            n7 = max(0, 7 - accrued(players_raw[str(r["id"])])) if r["status"] == "roster" else 99
            ctlf = len(terms) if r.get("fa") == "UFA" and not r.get("ext") else max(len(terms), min(n27, n7))
        elif r["status"] in ("roster", "other", "fa"):
            ctlf = max(UNKNOWN_TERM, n27)                        # contract length unknown: assume two seasons
        else:
            ctlf = n27                                           # unsigned prospect: team holds his rights until UFA age
        ctlw = keep_prob(keep_fit, r["value"])                   # better players re-sign more often
        n_max = max(len(s_vec), len(cs))
        s_vec += [0.0] * (n_max - len(s_vec))
        cs += [0.0] * (n_max - len(cs))
        new = sum(DISC ** n * (s_vec[n] * (ctlw if n >= ctlf else 1.0) + cs[n]) for n in range(n_max))
        r["pvalue"] = r["value"]
        r["cval"] = round(new - r["value"], 2)                  # what the contract (and term) adds or takes away
        r["value"] = round(new, 2)
        if any(abs(x) >= 0.005 for x in cs):
            r["cs"] = trim([round(x, 2) for x in cs])
        r["ctlf"], r["ctlw"] = ctlf, round(ctlw, 3)
    add_waivers(out, players_raw, C)
    return {"coef": [round(float(b), 5) for b in beta], "form": "min+sqrt", "n": n_deals, "fit_test": fit_test, "p_med": round(p_med, 2), "cap": {str(k): cap_for(k) for k in range(cur, cur + 4)},
            "k_share": round(k_share, 5), "price": round(k_share * cap_for(cur), 3), "ufa_keep": UFA_KEEP,
            "keep_fit": keep_fit, "pick_keep": round(pick_keep, 3), "dead": dead_cap(caps)}


def elc_tables(draft, players_raw, panel, beta, k_share):
    """What entry-level deals have been worth to the teams that drafted the
    players, from the 2005-10 drafts (the same cohort as pick timing).

    A player's entry-level deal starts with his first pro season after the draft
    (10+ NHL games, any NHL games at 20 or older, or any AHL/ECHL games; deals of
    teenagers who stay in junior slide) and runs 3 seasons if he was 21 or
    younger that September, 2 if 22-23, 1 if 24. In each of those seasons in the
    NHL, the surplus is what his play would cost at the fair-salary model's young
    player's rate minus the entry-level maximum, for the share of the season he
    was up (sent down, he doesn't count against the cap, so never below zero),
    in point shares at the market price. Valued at 2027-28 terms: the league
    minimum $900k and the entry-level maximum $1.075M (minimum + $175k).

    Returns, by pick tier: surplus in season j after the draft as a share of
    the tier's career value (added to pick timing), surplus per unit of value
    in entry-level seasons, and the median season an entry-level deal starts."""
    y = 2027
    elc = (min_for(y) + 0.175) / cap_for(y)
    fair = lambda p: fair_share(beta, p, y)
    rel = np.zeros((len(TIERS), 25))
    car = np.zeros(len(TIERS))
    wv, ws = np.zeros(len(TIERS)), np.zeros(len(TIERS))
    starts = [[] for _ in TIERS]
    for d in draft:
        if d["draftYear"] not in COHORT or not d.get("overallPickNumber") or not d.get("playerId"):
            continue
        pid = d["playerId"]
        p = players_raw.get(str(pid))
        if not p or not p.get("birth"):
            continue
        t = tier_of(d["overallPickNumber"])
        h = panel.get(pid, {})
        car[t] += sum(max(0.0, r["ps82"]) for s, r in h.items() if 1 <= s // 10000 - d["draftYear"] + 1 <= 25)
        birth = dt.date.fromisoformat(p["birth"])
        gp = collections.defaultdict(collections.Counter)
        for x in p["seasons"]:
            if x.get("type", 2) == 2:
                gp[x["season"]][x["league"]] += x.get("gamesPlayed") or 0
        start = a0 = None
        for sn in sorted(gp):
            if sn // 10000 - d["draftYear"] + 1 < 1:
                continue
            age = (dt.date(sn // 10000, 9, 15) - birth).days / 365.25
            g = gp[sn]
            if g["NHL"] >= 10 or (g["NHL"] > 0 and age >= 20) or g["AHL"] + g["ECHL"] > 0:
                start, a0 = sn, age
                break
        if start is None or start not in pm.IDX:
            continue
        starts[t].append(start // 10000 - d["draftYear"] + 1)
        L = 3 if a0 < 22 else 2 if a0 < 24 else 1
        for k in range(L):
            i = pm.IDX[start] + k
            if i >= len(pm.SEASONS):
                break
            r = h.get(pm.SEASONS[i])
            if not r or r["gpf"] <= 0:
                continue
            rate = min(max(r["ps82"] / r["gpf"], -5.0), 15.0)
            sur = r["gpf"] * max(0.0, fair(rate) - elc) / k_share
            j = pm.SEASONS[i] // 10000 - d["draftYear"] + 1
            if j <= 25:
                rel[t, j - 1] += sur
            wv[t] += max(0.0, r["ps82"])
            ws[t] += sur
    return {"rel": (rel / car[:, None]).round(5).tolist(),
            "ratio": [round(float(a / max(v, 1e-9)), 3) for a, v in zip(ws, wv)],
            "start_j": [int(np.median(x)) if x else 3 for x in starts],
            "share_of_career": [round(float(r.sum() / c), 3) for r, c in zip(rel, car)],
            "terms": {"season": "2027-28", "league_min": min_for(y), "elc_max": round(min_for(y) + 0.175, 3)}}


def add_elc_bonus(out, T, played):
    """Unsigned prospects: the entry-level deal they'll sign is worth the same
    surplus per unit of value as past draftees' deals, over the seasons it's
    likely to cover (from the tier's usual start, or next season if that has
    passed; length by age)."""
    n_bonus = 0
    for r in out:
        if r["status"] != "prospect" or r.get("exp") or not r["s"]:
            continue
        dd = r.get("draft") or []
        t = tier_of(dd[2]) if len(dd) > 2 and dd[2] else len(TIERS) - 1
        j_cur = CUR // 10000 - dd[0] + 1 if dd and dd[0] else 99
        n0 = max(1, T["start_j"][t] - j_cur)
        a_sep = r["age"] - played + 0.6 + n0              # his age that September
        L = 3 if a_sep < 22 else 2 if a_sep < 24 else 1 if a_sep < 25 else 0
        cs = [0.0] * len(r["s"])
        for n in range(n0, min(n0 + L, len(r["s"]))):
            cs[n] = T["ratio"][t] * r["s"][n]
        bonus = sum(DISC ** n * v for n, v in enumerate(cs))
        if bonus < 0.005:
            continue
        r["cs"] = trim([round(v, 2) for v in cs])
        r["elcb"] = round(bonus, 2)
        r["value"] = round(r["value"] + bonus, 2)
        r["cval"] = round(r.get("cval", 0.0) + bonus, 2)
        n_bonus += 1
    return n_bonus


# CBA 13.4 waiver exemption by "waiver age" (age in the calendar year his first
# contract's first season starts): (seasons, NHL games); exempt until either is used up.
WAIVER_SKATER = {18: (5, 160), 19: (4, 160), 20: (3, 160), 21: (3, 80), 22: (3, 70), 23: (3, 60), 24: (2, 60)}
WAIVER_GOALIE = {18: (6, 80), 19: (5, 80), 20: (4, 80), 21: (4, 80), 22: (4, 60), 23: (3, 60), 24: (2, 60)}


def add_waivers(out, players_raw, C):
    """Waiver exemption estimate for players under contract. First contract's
    first season: the start of a known entry-level deal, otherwise his first pro
    season (10+ NHL games, any NHL games at 20 or older, or AHL/ECHL games).
    An 18- or 19-year-old who plays 11+ NHL games in that first season gets 3
    seasons (goalies 4). Seasons count from that first season through this one;
    games are regular-season NHL games. Players 25 and older get one season.
    Doesn't track the 30-day / 10-game rule after clearing waivers."""
    cur = CUR // 10000
    for r in out:
        if r.get("aav") is None or r["status"] not in ("roster", "other", "prospect"):
            continue
        p = players_raw[str(r["id"])]
        if not p.get("birth"):
            continue
        by = int(p["birth"][:4])
        gp = collections.defaultdict(collections.Counter)
        for x in p["seasons"]:
            if x.get("type", 2) == 2:
                gp[x["season"] // 10000][x["league"]] += x.get("gamesPlayed") or 0
        c = C.get(str(r["id"])) or {}
        y0 = c.get("start") if c.get("elc") and c.get("start") else None
        if y0 is None:
            for y in sorted(gp):
                g = gp[y]
                if g["NHL"] >= 10 or (g["NHL"] > 0 and y - by >= 20) or g["AHL"] + g["ECHL"] > 0:
                    y0 = y
                    break
        if y0 is None:
            y0 = cur
        wage = y0 - by
        nhl = sum(g["NHL"] for y, g in gp.items() if y >= y0)
        yrs = cur - y0 + 1
        if wage >= 25:
            lim = (1, 9999)
        else:
            lim = (WAIVER_GOALIE if r["grp"] == "G" else WAIVER_SKATER).get(max(wage, 18), (2, 60))
            if wage <= 19 and gp[y0]["NHL"] >= 11:
                lim = (4 if r["grp"] == "G" else 3, lim[1])
        r["wv"] = [int(yrs <= lim[0] and nhl < lim[1]), wage, nhl, lim[1] if lim[1] < 9999 else None, yrs, lim[0]]


def add_buyouts(out, k_share, played):
    """Summer 2027 buyout check (the CBA's buyout window is after the season).
    Cost: two-thirds of the remaining salary (one-third if he's under 26), paid
    over twice the remaining years; with salary flat at the cap hit, the cap
    charge is that share x cap hit / 2 every season for twice the years left.
    Gain: what the buyout's cap charges cost in value (at the market price of a
    point share) against what keeping him is worth over the rest of the deal
    (his on-ice value plus what the contract saves or costs, from 2027-28 on).
    Deals with an extension already signed, entry-level deals and unknown cap
    hits are skipped."""
    cur = CUR // 10000
    for r in out:
        if r.get("aav") is None or r.get("aav_est") or r.get("elc") or r.get("ext") or (r.get("yl") or 0) < 2:
            continue
        N = r["yl"] - 1                                   # seasons left after this one
        f = 1 / 3 if r["age"] - played + 0.75 < 26 else 2 / 3
        hit = f * r["aav"] / 2
        cs = r.get("cs") or []
        keep = sum(DISC ** n * ((r["s"][n] if n < len(r["s"]) else 0.0) + (cs[n] if n < len(cs) else 0.0)) for n in range(1, N + 1))
        cost = sum(DISC ** n * hit / (k_share * cap_for(cur + n)) for n in range(1, 2 * N + 1))
        r["bo"] = [round(hit, 2), 2 * N, round(-cost - keep, 2), round(r["aav"] - hit, 2)]   # charge, seasons, value gain, cap saved per season now


def perfect_team(out):
    """The best lineup that fits under this season's cap: 12 forwards, 6
    defencemen, a starting goalie and a backup (counted 40%), maximising
    expected goal impact this season ("rp", goals per 82 above an average
    contribution), using only players whose cap hit is known (not
    estimated), with 3 more roster spots kept at the league minimum. Exact
    knapsack by position group in $50k steps."""
    cur = CUR // 10000
    unit = 0.05
    C = int((cap_for(cur) - 3 * min_for(cur)) / unit)
    pool = [r for r in out if r["status"] in ("roster", "other") and r.get("rp") is not None
            and r.get("aav") is not None and not r.get("aav_est")]

    def best(group, k):
        rs = [r for r in pool if (r["grp"] == group)]
        cost = [max(1, int(round(r["aav"] / unit))) for r in rs]
        dp = np.full((k + 1, C + 1), -1e9)
        dp[0, :] = 0.0
        take = np.zeros((len(rs), k + 1, C + 1), bool)
        for i, (r, c) in enumerate(zip(rs, cost)):
            if c > C:
                continue
            cand = np.full_like(dp, -1e9)
            cand[1:, c:] = dp[:-1, :C + 1 - c] + r["rp"]
            better = cand > dp
            take[i] = better
            dp = np.where(better, cand, dp)
        return rs, cost, dp[k], take

    def pick(rs, cost, take, k, c):
        chosen = []
        for i in range(len(rs) - 1, -1, -1):
            if k > 0 and take[i, k, c]:
                chosen.append(rs[i]); k -= 1; c -= cost[i]
        return chosen

    Fr, Fc, Fv, Ft = best("F", 12)
    Dr, Dc, Dv, Dt = best("D", 6)
    goalies = sorted([r for r in pool if r["grp"] == "G"], key=lambda r: -r["rp"])
    Fpre = np.maximum.accumulate(Fv)
    bestv, bestsel = -1e9, None
    for gs in goalies[:40]:
        for gb in goalies:
            if gb is gs or gb["rp"] > gs["rp"]:
                continue
            cg = int(round(gs["aav"] / unit)) + int(round(gb["aav"] / unit))
            if cg >= C:
                continue
            rem = C - cg
            tot = Dv[:rem + 1] + Fpre[rem::-1][:rem + 1]
            j = int(np.argmax(tot))
            v = tot[j] + gs["rp"] + 0.4 * gb["rp"]
            if v > bestv:
                bestv, bestsel = v, (gs, gb, j, rem - j)
    if not bestsel:
        return None
    gs, gb, cd, cf = bestsel
    cf = int(np.argmax(Fv[:cf + 1] == Fpre[cf])) if Fpre[cf] > -1e8 else cf
    F = pick(Fr, Fc, Ft, 12, cf)
    D = pick(Dr, Dc, Dt, 6, cd)
    team = F + D + [gs, gb]
    cap_used = sum(r["aav"] for r in team) + 3 * min_for(cur)
    return {"F": [r["id"] for r in sorted(F, key=lambda r: -r["rp"])], "D": [r["id"] for r in sorted(D, key=lambda r: -r["rp"])],
            "G": [gs["id"], gb["id"]], "cap_used": round(cap_used, 2), "cap": cap_for(cur), "extras_at_min": 3,
            "rp_sum": round(sum(r["rp"] for r in F + D) + gs["rp"] + 0.4 * gb["rp"], 1), "pool": len(pool)}


def box_score_gaps(out, players_raw):
    """Who the box score over- and underrates: points per 82 games over this
    season and last against expected goal impact (rp), ranked separately for
    forwards and defencemen among regulars (40+ games over the two seasons)."""
    res = {}
    for grp in ("F", "D"):
        rows = []
        for r in out:
            if r["grp"] != grp or r["status"] != "roster" or r.get("rp") is None:
                continue
            gp = pts = 0
            for x in players_raw[str(r["id"])]["seasons"]:
                if x["league"] == "NHL" and x.get("type") == 2 and x["season"] in (CUR, LAST_FULL):
                    gp += x.get("gamesPlayed") or 0
                    pts += x.get("points") or 0
            if gp >= 40:
                r["p82"] = round(pts / gp * 82, 1)
                rows.append(r)
        by_pts = {r["id"]: i + 1 for i, r in enumerate(sorted(rows, key=lambda r: -r["p82"]))}
        by_val = {r["id"]: i + 1 for i, r in enumerate(sorted(rows, key=lambda r: -r["rp"]))}
        gaps = [(by_val[r["id"]] - by_pts[r["id"]], r) for r in rows]
        over = [(g, r) for g, r in gaps if by_pts[r["id"]] <= 120]          # well known by points
        under = [(g, r) for g, r in gaps if by_val[r["id"]] <= 120]          # actually good
        res[grp] = {"n": len(rows),
                    "over": [[r["id"], by_pts[r["id"]], by_val[r["id"]]] for g, r in sorted(over, key=lambda x: -x[0])[:12]],
                    "under": [[r["id"], by_pts[r["id"]], by_val[r["id"]]] for g, r in sorted(under, key=lambda x: x[0])[:12]]}
    return res


def mins_toi(r):
    t = r.get("timeOnIce")
    if not t:
        return 0.0
    m, sec = t.split(":")
    return int(m) + int(sec) / 60


def trim(v):
    while v and v[-1] == 0:
        v.pop()
    return v


def add_special_teams(out):
    """Power-play and penalty-kill impact (David, Dec 24), from pipeline/defense.py's 5-on-4 stretches over the last
    three seasons: on-ice expected goals for on the power play (against on the penalty kill) per 60 minutes, minus
    what his team did in those situations without him, shrunk toward zero by 60 minutes (a player with 60 minutes
    keeps half his difference). Individual PP and PK results swing with deployment and goaltending, so three seasons
    and the team-relative comparison; on the penalty kill the men used most face the best power plays (in 2024-27
    each 10% more of his team's PK time went with about 0.36 more xGA/60 against his team), so the PK figure is also
    measured against what his share of the time predicts. r["st"] = [pp minutes, pp xGF/60 vs team, pk minutes,
    pk xGA/60 vs team and deployment (positive = fewer against)]."""
    f = DERIVED / "defense.json"
    if not f.exists():
        return 0
    D = json.loads(f.read_text())
    seasons = sorted(int(x) for x in D["seasons"] if "st_players" in D["seasons"][x])[-3:]
    if not seasons:
        return 0
    K = 3600.0
    acc = {}
    for sn in seasons:
        S = D["seasons"][str(sn)]
        T = S["st_teams"]
        for pid, rows in S["st_players"].items():
            a = acc.setdefault(pid, [0.0, 0.0, 0.0, 0.0, 0.0])
            for tm, pps, ppx, _ppg, pks, pkx, _pkg in rows:
                t = T.get(str(tm))
                if not t:
                    continue
                if pps and t[0] - pps > 600:
                    a[0] += pps
                    a[1] += ppx - pps * (t[1] - ppx) / (t[0] - pps)     # xGF above his team's rate without him
                if pks and t[3] - pks > 600:
                    a[2] += pks
                    a[3] += pks * (t[4] - pkx) / (t[3] - pks) - pkx     # xGA saved against his team's rate without him
                    a[4] += t[3]                                            # his team's PK time, for his share of it
    # deployment on the PK: weighted line of his rate against his share of his team's PK time (60+ minutes)
    fit = [(a[2] / a[4], 3600 * a[3] / a[2], a[2]) for a in acc.values() if a[2] >= 3600 and a[4] > 0]
    sw = sum(w for _, _, w in fit) or 1.0
    mx = sum(x * w for x, _, w in fit) / sw
    my = sum(y * w for _, y, w in fit) / sw
    vx = sum(w * (x - mx) ** 2 for x, _, w in fit) or 1.0
    slope = sum(w * (x - mx) * (y - my) for x, y, w in fit) / vx
    print("special teams: PK rate vs share of PK time, slope", round(slope, 2), "over", len(fit), "skaters")
    n = 0
    for r in out:
        a = acc.get(str(r["id"]))
        if r["grp"] == "G" or not a or (a[0] < 1800 and a[2] < 1800):
            continue
        pk = 3600 * a[3] / a[2] - (my + slope * (a[2] / a[4] - mx)) if a[2] and a[4] else 0.0
        r["st"] = [round(a[0] / 60), round(3600 * a[1] / (a[0] + K), 2), round(a[2] / 60), round(pk * a[2] / (a[2] + K), 2)]
        n += 1
    return n


def blend_shot_quality(out, played):
    """Blend 5-on-5 shot quality into each skater's season values, with weights
    from data/derived/sq_weights.json (pipeline/sq_backtest.py: the site's own
    projections, refit without peeking, plus shot quality, predicting team goal
    differential). In that test goal differential = a*projection + b*offense xG
    + c*defense xG, versus A*projection alone. Expressed in the projection-only
    model's units (divide by A), each season becomes
        a/A * value + b/A * offense xG + c/A * defense xG + K * 5v5 minutes,
    where K keeps the total over NHL skaters unchanged, so value only moves
    between players (toward those whose shot results beat what their point
    shares suggest) and stays on the same scale as picks and prospects."""
    f = DERIVED / "sq_weights.json"
    D = DERIVED / "defense.json"
    if not f.exists() or not D.exists():
        return None
    W = json.loads(f.read_text())
    if W.get("share_better", 0) < 0.95:                 # only if the backtest says it helps
        return {"used": False, **W}
    A = W["coef_projection_only"]
    keep, go, gd = W["coef"]["projection"] / A, W["coef"]["off"] / A, W["coef"]["def"] / A
    dj = json.loads(D.read_text())
    seasons = sorted(dj["seasons"], reverse=True)[:3]
    rated = []
    for r in out:
        if r["grp"] == "G" or r.get("xoff") is None:
            continue
        mw = sum(w * (dj["seasons"][sn]["players"].get(str(r["id"])) or [0.0])[0] for w, sn in zip((5, 4, 3), seasons)) / 12.0
        if mw < 100:
            continue
        s1 = r["s"][1] if len(r["s"]) > 1 else 0.0
        mins = [mw * ((1 - played) if n == 0 else min(1.3, max(0.0, (r["s"][n] + 1) / (s1 + 1)))) for n in range(len(r["s"]))]
        rated.append((r, mins))
    if not rated:
        return None
    # K: per-minute credit that keeps next season's total over NHL skaters unchanged
    ros = [(r, m) for r, m in rated if r["status"] == "roster" and len(r["s"]) > 1]
    tot_s = sum(r["s"][1] for r, m in ros)
    tot_new = sum(keep * r["s"][1] + go * r["xoff"] * m[1] / 60 + gd * r["xdef"] * m[1] / 60 for r, m in ros)
    K = (tot_s - tot_new) / sum(m[1] for r, m in ros)
    for r, mins in rated:
        old = list(r["s"])
        r["s"] = [max(0.0, keep * v + (go * r["xoff"] + gd * r["xdef"]) * mins[n] / 60 + K * mins[n]) for n, v in enumerate(old)]
        r["s"] = trim([round(v, 3) for v in r["s"]])
        before = r["value"]
        r["value"] = round(sum(v * DISC ** n for n, v in enumerate(r["s"])), 2)
        r["total"] = round(sum(r["s"]), 2)
        r["sqv"] = round(r["value"] - before, 2)            # what shot quality added or took away
    return {"used": True, "keep": round(keep, 3), "w_off": round(go, 3), "w_def": round(gd, 3), "k_per_min": round(K, 5),
            "rated": len(rated), **{k: W[k] for k in ("team_seasons", "cv_r2", "share_better", "w_off_90ci", "w_def_90ci")}}


def roster_strength(out, players_raw, panel, models):
    """Each team's expected goal differential per 82 games from the players on
    its NHL roster right now, using the model and weights from the shot-quality
    backtest one season ahead (sq_weights.json): each player's projection made
    before this season (so picks.py can blend in this season's results without
    counting them twice) and his 5-on-5 shot quality through last season.
    Centered on the league average. Also how many games of this season's
    results the roster estimate is worth, from the same backtest: the gap
    between its error and the noise in an 82-game goal differential."""
    f = DERIVED / "sq_weights.json"
    d = DERIVED / "defense.json"
    if not f.exists() or not d.exists():
        return {}, None
    h = json.loads(f.read_text())["horizons"]["1"]
    a, b, c = h["coef"]["projection"], h["coef"]["off"], h["coef"]["def"]
    D = json.loads(d.read_text())
    R = D["ratings"][str(int(D["lambda"]))]
    M = sqb.minutes_per82(D)
    deb = sqb.debuts(M)
    seasons = sorted(int(x) for x in D["seasons"])
    prev = pm.SEASONS[pm.IDX[LAST_FULL] - 1]
    tot = collections.defaultdict(lambda: [0.0, 0.0, 0.0, 0])
    for r in out:
        if not (r["status"] == "roster" and r["team"]) and r["status"] != "fa":
            continue
        p = players_raw[str(r["id"])]
        hist = panel.get(r["id"], {})
        t = tot[r["team"]] if r["status"] == "roster" else [0.0, 0.0, 0.0, 0]
        t[3] += 1
        pre = xo_g = xd_g = 0.0
        if LAST_FULL in hist or prev in hist:
            age = pm.age_at(p["birth"], LAST_FULL)
            wps, wgp, hr = pm.features(hist, LAST_FULL, age)
            pre = float(pm.predict(models, psmod.group(p["pos"]), wps, wgp, age, hr)[0, 0])
            if r["grp"] == "G":
                pre *= GOALIE_CREDIT                 # see GOALIE_CREDIT: weighting goalies 0.3 predicts team results best
        if r["grp"] != "G":
            xo, xd, m = sqb.sq_inputs(M, R, r["id"], LAST_FULL, seasons, deb)
            xo_g, xd_g = xo * m / 60, xd * m / 60
        t[0] += pre
        t[1] += xo_g
        t[2] += xd_g
        r["rp"] = round(a * pre + b * xo_g + c * xd_g, 2)      # his part of the team's roster strength (goals per 82)
    tot.pop("", None)
    raw = {k: a * v[0] + b * v[1] + c * v[2] for k, v in tot.items()}
    mean = float(np.mean(list(raw.values())))
    prior = {k: round(v - mean, 1) for k, v in raw.items()}
    # games of evidence the roster estimate is worth: 82 x (noise in an 82-game
    # goal differential) / (the roster estimate's own error). The noise share
    # comes from the standard 35-games-of-average regression for goal share.
    mse = h["cv_rmse"]["projection+off+def"] ** 2
    var = mse / (1 - h["cv_r2"]["projection+off+def"])
    k0 = 35.0
    noise = var * k0 / (82 + k0)
    err = max(mse - noise, 1e-6)
    k = float(min(max(82 * noise / err, k0), 120.0))
    return prior, {"k_games": round(k, 1), "err_gd": round(math.sqrt(82 * noise / k), 1), "coef": [a, b, c], "team_seasons": h["team_seasons"],
                   "cv_r2": h["cv_r2"]["projection+off+def"], "sd": round(float(np.std(list(prior.values()))), 1)}


def write_team_stats(teams, prior=None, prior_info=None):
    """This season's team stats (for ranks on the site): docs/data/teams.json."""
    import unicodedata
    norm = lambda n: unicodedata.normalize("NFKD", n or "").encode("ascii", "ignore").decode().lower()
    st = json.loads((ROOT / "data" / "raw" / "standings.json").read_text())
    st = st.get("standings", st)
    abbr = {norm(t["teamName"]["default"]): t["teamAbbrev"]["default"] for t in st}
    extras = {abbr.get(norm(d["name"])): d for d in load_stats()["teams"].values()}
    f = DERIVED / "defense.json"
    xg = json.loads(f.read_text())["seasons"].get(str(CUR), {}).get("teams", {}) if f.exists() else {}
    luck = points_from_gd(teams)
    out = {}
    for t in teams:
        if t.get("seasonId") != CUR or not (t.get("gamesPlayed") or prior):
            continue
        a = abbr.get(norm(t["teamFullName"]))
        if not a:
            continue
        gp = t["gamesPlayed"]
        out[a] = {"gp": gp, "w": t.get("wins"), "pts": t.get("points"), "ptpct": t.get("pointPct"),
                  "gf": t.get("goalsFor"), "ga": t.get("goalsAgainst"), "gd": (t.get("goalsFor") or 0) - (t.get("goalsAgainst") or 0),
                  "gfpg": t.get("goalsForPerGame"), "gapg": t.get("goalsAgainstPerGame"),
                  "pp": t.get("powerPlayPct"), "pk": t.get("penaltyKillPct"),
                  "sfpg": t.get("shotsForPerGame"), "sapg": t.get("shotsAgainstPerGame"), "fo": t.get("faceoffWinPct"),
                  "so": t.get("teamShutouts")}
        if a in extras:
            out[a].update(team_extras(extras[a]))
        if prior and a in prior:
            out[a]["roster_gd82"] = prior[a]
        x = xg.get(str(t.get("teamId")))
        if x:
            out[a]["xg"] = x                     # [xGF 5v5, xGA 5v5, xGF all, xGA all, GF, GA] on unblocked shots (pipeline/defense.py)
        if luck and gp:
            out[a]["xpts"] = round(gp * (luck["a"] + luck["b"] * out[a]["gd"] / gp), 1)
    (ROOT / "docs" / "data" / "teams.json").write_text(json.dumps({"season": CUR, "teams": out, "roster_model": prior_info, "luck": luck}, separators=(",", ":")))
    return len(out)


def points_from_gd(teams):
    """Standings points a team usually gets for its goal differential: points
    per game = a + b x goal differential per game, fit on every full season
    since 2005-06 (shootouts, so no ties). The gap between a team's points and
    this is the usual measure of luck in close games."""
    rows = [t for t in teams if 20052006 <= t.get("seasonId", 0) <= LAST_FULL and (t.get("gamesPlayed") or 0) >= 48 and t.get("points") is not None]
    if len(rows) < 100:
        return None
    x = np.array([(t["goalsFor"] - t["goalsAgainst"]) / t["gamesPlayed"] for t in rows])
    y = np.array([t["points"] / t["gamesPlayed"] for t in rows])
    b, a = np.polyfit(x, y, 1)
    res = y - (a + b * x)
    return {"a": round(float(a), 4), "b": round(float(b), 4), "n": len(rows), "sd82": round(float(res.std() * 82), 1),
            "seasons": [min(t["seasonId"] for t in rows), max(t["seasonId"] for t in rows)]}


def add_shot_quality(out, played):
    """5-on-5 offensive and defensive impact (expected goals per 60, from
    pipeline/defense.py), minutes-weighted over the last three seasons 5:4:3,
    and the 5-on-5 minutes per 82 games they're based on."""
    f = DERIVED / "defense.json"
    if not f.exists():
        return None
    D = json.loads(f.read_text())
    R = D["ratings"][str(int(D["lambda"]))]
    M = sqb.minutes_per82(D)
    deb = sqb.debuts(M)
    seasons = sorted(int(x) for x in D["seasons"])
    t0 = seasons[-1]
    for r in out:
        if r["grp"] == "G":
            for key, sn in (("xga", CUR), ("xgal", LAST_FULL)):
                v = (D["seasons"].get(str(sn), {}).get("goalies") or {}).get(str(r["id"]))
                if v:
                    r[key] = v                   # [expected goals against (all situations), goals allowed, unblocked shots]
            continue
        xo, xd, m82 = sqb.sq_inputs(M, R, r["id"], t0, seasons, deb, partial={CUR: played} if t0 == CUR else None)
        raw = sum((D["seasons"][str(x)]["players"].get(str(r["id"])) or [0])[0] for x in seasons[-3:])
        if raw > 0:
            r["xoff"], r["xdef"], r["xmin"], r["xm82"] = round(xo, 3), round(xd, 3), round(raw), round(m82)
    bt = DERIVED / "defense_backtest.json"
    return {"lambda": D["lambda"], "seasons": [str(x) for x in seasons[-3:]][::-1], "xg_check": D.get("xg_check"),
            "backtest": json.loads(bt.read_text()) if bt.exists() else None}


def blend_shot_quality(out, played):
    """Blend 5-on-5 shot quality into skaters' season values.

    Weights come from data/derived/sq_weights.json (pipeline/sq_backtest.py):
    the site's own projection model, refit each time on earlier seasons only,
    predicting team goal differential one to four seasons ahead, with and
    without the players' shot-quality ratings. With them, the projection's
    weight falls to `keep` of what it was alone, and each expected goal a
    player adds (offense) or prevents (defense) is worth w_off / w_def point
    shares. So each season of a skater's NHL projection becomes
        keep * value + (w_off * offense + w_def * defense) * minutes / 60 + K * minutes,
    where minutes = his 5v5 minutes per 82 games times the chance he's still
    playing that season (by age), and K, set season by season, keeps the total
    over NHL skaters unchanged. So value moves between players, the scale stays
    the same as for picks, prospects and goalies, and nothing is counted twice.
    Prospect-model value (players with under 82 games) is untouched; their
    NHL part is blended in proportion to games played, as before."""
    f = DERIVED / "sq_weights.json"
    if not f.exists():
        return None
    W = json.loads(f.read_text())
    P = W.get("pooled") or {}
    if not P or P.get("share_better_h1", 0) < 0.95:          # only if the backtest says it helps
        return {"used": False}
    keep, go, gd = P["keep"], P["w_off"], P["w_def"]
    surv = {int(a): v for a, v in W["survival"].items()}
    lo, hi = min(surv), max(surv)
    r1 = lambda a: surv[min(max(int(round(a)), lo), hi)] if int(round(a)) <= hi else max(0.3, surv[hi] - 0.05 * (int(round(a)) - hi))
    rated = []
    for r in out:
        parts = r.pop("_sq", None)
        if parts is None or r.get("xm82", 0) < 100:
            continue
        w, snhl, vec = parts
        age_cur = r["age"] - played + 1               # age in this season's terms
        mins, pr = [], 1.0
        for n in range(len(snhl)):
            if n >= 1:
                pr *= r1(age_cur + n - 1)
            mins.append(0.0 if age_cur + n > MAX_AGE + 0.5 else r["xm82"] * (1 - played if n == 0 else pr))
        sq = [(go * r["xoff"] + gd * r["xdef"]) * m / 60 for m in mins]
        rated.append((r, w, snhl, vec, np.array(mins), np.array(sq)))
    for r in out:
        r.pop("_sq", None)
    if not rated:
        return None
    L = max(len(x[2]) for x in rated)
    K = np.zeros(L)
    ros = [x for x in rated if x[0]["status"] == "roster"]
    for _ in range(6):                    # a value can't go below zero, so solve K with that floor in place
        for n in range(L):
            rows_n = [(w, sn[n], m[n], q[n]) for r, w, sn, vec, m, q in ros if n < len(sn)]
            want = sum(w * sn for w, sn, m, q in rows_n)
            got = sum(w * max(0.0, keep * sn + q + K[n] * m) for w, sn, m, q in rows_n)
            den = sum(w * m for w, sn, m, q in rows_n if keep * sn + q + K[n] * m > 0)
            if den > 0:
                K[n] += (want - got) / den
    moved = []
    for r, w, snhl, vec, mins, sq in rated:
        nhl_new = np.clip(keep * snhl + sq + K[:len(snhl)] * mins, 0, None)
        seasons = w * nhl_new + ((1 - w) * vec if vec is not None else 0.0)
        before = r["value"]
        r["s"] = trim([round(float(v), 2) for v in seasons])
        r["value"] = round(float(sum(v * DISC ** n for n, v in enumerate(seasons))), 2)
        r["total"] = round(float(np.sum(seasons)), 2)
        r["sqv"] = round(r["value"] - before, 2)               # what shot quality added or took away
        moved.append(abs(r["sqv"]))
    return {"used": True, "keep": keep, "w_off": go, "w_def": gd, "k_per_min": [round(float(k), 5) for k in K[:6]],
            "rated": len(rated), "median_move": round(float(np.median(moved)), 2),
            "test": {h: {k: v.get(k) for k in ("team_seasons", "cv_r2", "share_better", "keep", "w_off", "w_def", "aged_ratings", "keep_by_age")} for h, v in W["horizons"].items()},
            "aging_curve": W.get("aging_curve")}


def signing_values(players, panel, models, gmodel, mgpp, blend, now16):
    """value(pid, year, month) -> (projected point shares above replacement a
    season over the three seasons after a deal was signed, position group), from
    what was known then: seasons through the last one finished. Same models and
    shot-quality blend as today's values. None for players with fewer than 82
    NHL games by then (prospects are priced differently) or no recent season.
    now16: average projection of today's 16 best goalies (see today())."""
    f = DERIVED / "defense.json"
    D = json.loads(f.read_text()) if f.exists() and (blend or {}).get("used") else None
    if D:
        R, M = D["ratings"][str(int(D["lambda"]))], sqb.minutes_per82(D)
        deb, ss = sqb.debuts(M), sorted(int(x) for x in D["seasons"])
        surv = {int(a): v for a, v in json.loads((DERIVED / "sq_weights.json").read_text())["survival"].items()}
    scale = SEASON_GAMES / 82.0

    def value(pid, y, m):
        base = (y - 1) * 10000 + y if m >= 4 else (y - 2) * 10000 + y - 1
        p = players.get(str(pid))
        if not p or not p.get("birth") or base not in pm.IDX:
            return None
        h = {s: r for s, r in panel.get(pid, {}).items() if s <= base}
        prev = pm.SEASONS[pm.IDX[base] - 1]
        if sum(r["gp"] for r in h.values()) < 82 or not (base in h or prev in h):
            return None
        grp, age = psmod.group(p["pos"]), pm.age_at(p["birth"], base)
        if grp == "G":
            G = gmodel.G.get(pid, {})
            if sum(G.get(x, (0,))[0] for x in (base, prev)) < 300:
                return None
            shots, rel, _ = gmodel.project(pid, base, age, G.get(base, (0,))[0], G.get(prev, (0,))[0])
            return float((np.clip(shots * (rel - gmodel.rep_rel) / mgpp, 0, None) * gmodel.cal)[:3].mean() * scale), grp
        w, gp, hr = pm.features(h, base, age)
        v = pm.predict(models, grp, w, gp, age, hr)[0][:3] * scale
        if D and base in ss:
            xo, xd, mins = sqb.sq_inputs(M, R, pid, base, ss, deb)
            if mins > 0:
                pr, out = 1.0, []
                for n in range(3):
                    if n:
                        pr *= surv[min(max(int(round(age + n)), min(surv)), max(surv))]
                    q = (blend["w_off"] * xo + blend["w_def"] * xd) * mins * pr / 60
                    out.append(max(0.0, blend["keep"] * v[n] + q + blend["k_per_min"][n + 1] * mins * pr))
                v = np.array(out)
        return float(np.mean(v)), grp
    top16 = {}

    def today(v, y, m):
        """A goalie's projection on today's scale: goalie projections have shrunk
        league-wide (fewer shots, less spread in save %), and teams pay for how
        good he is next to the other goalies of his time. Scaled by the average
        of the 16 best goalies now over the 16 best then."""
        base = (y - 1) * 10000 + y if m >= 4 else (y - 2) * 10000 + y - 1
        if base not in top16:
            vs = sorted((x[0] for x in (value(g, y, m) for g in list(gmodel.G)) if x), reverse=True)[:16]
            top16[base] = float(np.mean(vs)) if vs else 1.0
        return v * now16 / max(top16[base], 0.1)

    def signed(pid, y, m):
        r = value(pid, y, m)
        return (today(r[0], y, m), "G") if r and r[1] == "G" else r
    return signed


def world_juniors(players):
    """World Juniors lines the NHL's records lack, from the players' Wikipedia articles (leaders.py "intl"): having been there counts in a
    prospect's forecast (prospects.background)."""
    import careers
    f = ROOT / "data" / "derived" / "leaders.json"
    for k, l in (json.loads(f.read_text()).get("intl", {}) if f.exists() else {}).items():
        rec = players.get(k)
        if rec and rec["pos"] != "G":
            have = careers.tournaments(rec, CUR)
            for y, ev, t, gp, g, a, _ in [r for r in careers.missing(rec, have, [x for x in l if x[1] == "World Juniors"]) if r not in have]:
                rec["seasons"].append({"season": y * 10001 + 1, "type": 2, "league": "WJC-20", "team": f"{t} U20", "seq": 0, "gamesPlayed": gp, "goals": g, "assists": a, "points": g + a})


def main():
    players, teams = psmod.load()
    world_juniors(players)
    panel, tgp, rows = pm.build_panel(players, teams)
    draft = json.loads((HIST / "draft.json").read_text())
    rosters = json.loads((HIST / "rosters.json").read_text())["teams"]

    models = pm.fit(pm.training_rows(players, panel))
    shares = pick_timing(draft, panel)
    coefs, n_curve = fit_pick_curve(draft, panel, shares)
    CURVE[:] = coefs
    (DERIVED).mkdir(parents=True, exist_ok=True)
    (DERIVED / "pick_curve.json").write_text(json.dumps({
        "coef": coefs, "cohort": [CURVE_COHORT.start, CURVE_COHORT.stop - 1], "players": n_curve,
        "unit": "career point shares above replacement", "paper": PAPER,
        "replacement": {g: round(panel.rep[(LAST_FULL, g)], 2) for g in ("F", "D", "G")}}))
    pmodels = prmod.fit(prmod.training_rows(players, panel, draft))
    bgm = prmod.fit_background(players, draft)
    gmodel = gmod.GoalieModel(players, panel)
    lgt = [t for t in teams if t["seasonId"] == LAST_FULL]
    mgpp = sum(t["goalsFor"] for t in lgt) / sum(t["points"] for t in lgt)   # league goals per standings point
    ptab, mean_career = prospect_table(draft, panel)

    # pick timing -> present-value factor for a pick in draft year Y
    # a draftee is under team control (entry-level deal, then restricted free
    # agency) until about 27, roughly 9 seasons after the draft; after that he
    # can leave, so those seasons count at UFA_KEEP like everyone else's
    ctl = np.array([1.0 if j < PICK_CONTROL_SEASONS else UFA_KEEP for j in range(1, shares.shape[1] + 1)])
    timing = {"tiers": TIERS, "shares": (shares * ctl).round(5).tolist(), "shares_raw": shares.round(5).tolist(),
              "control_seasons": PICK_CONTROL_SEASONS, "ufa_keep": UFA_KEEP, "discount": DISC,
              "season_games": SEASON_GAMES, "cohort": [COHORT.start, COHORT.stop - 1]}
    DERIVED.mkdir(parents=True, exist_ok=True)
    (DERIVED / "pick_timing.json").write_text(json.dumps(timing))

    f = tgp[CUR] / SEASON_GAMES                     # share of this season played
    scale = SEASON_GAMES / 82.0
    nxt_models = pm.fit_next_if_active(pm.training_rows(players, panel))
    ROOKIE_RATE = {"F": 0.020, "D": 0.012, "G": 0.0}   # above-replacement PS per game prior for NHL newcomers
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

    # and everyone else the NHL lists as active with a team, if he plays over here: signed for the minors, on neither list, and
    # without a recent NHL game (Dec 31, 2026: about a hundred men had no page). "minors": as season_start.py found them.
    # Not a man checked by hand to have no NHL contract ("none"): he plays in the minors on their own deal, and nobody owns more than old draft rights to him.
    n0 = len(owner)
    nodeal = {int(k) for k, c in json.loads((ROOT / "data" / "contract_overrides.json").read_text())["contracts"].items() if c.get("none")}
    for t, d in rosters.items():
        for pid in d.get("minors", []):
            owner.setdefault(pid, (t, "other"))
        for pid in d.get("others", []):
            pl = players.get(str(pid))
            if pid not in owner and pid not in nodeal and pl and any(x["season"] == CUR and x["league"] in ("NHL", "AHL", "ECHL") for x in pl["seasons"]):
                owner[pid] = (t, "other")
    # checked by hand to have no NHL contract (an RFA who went to Europe): his team holds his rights, as with an unsigned draft pick
    for pid in nodeal:
        if owner.get(pid, (0, 0))[1] == "other":
            b = (players.get(str(pid)) or {}).get("birth")
            if b and dt.date(CUR // 10000, 7, 1).year - int(b[:4]) >= 28:
                del owner[pid]                              # 27 and up nobody holds his rights: on a minor-league deal, he's off the lists (John Hayden)
            else:
                owner[pid] = (owner[pid][0], "prospect")
    # who plays over here for his team this season, as far as the records show: only for them is a contract taken for granted (add_contracts)
    HERE.update(i for d in rosters.values() for i in d.get("minors", []))
    HERE.update(i for i, (t, s) in owner.items() if s == "other" and str(i) in players and any(
        x["season"] == CUR and x["league"] in ("NHL", "AHL", "ECHL") for x in players[str(i)]["seasons"]))
    AHLP.update(i for d in rosters.values() for i in d.get("ahl", []))
    AHLP.update(i for i, (t, s) in owner.items() if s == "prospect" and str(i) in players and any(
        x["season"] == CUR and x["type"] == 2 and x["league"] == "AHL" and (x.get("gamesPlayed") or 0) > 0 for x in players[str(i)]["seasons"]))
    print("in the minors, on no list:", len(owner) - n0)

    # unsigned free agents (checked against Wikipedia for retirements and
    # deals overseas by the weekly contracts job)
    ovf = ROOT / "data" / "contract_overrides.json"
    _ov = json.loads(ovf.read_text()) if ovf.exists() else {}
    # retired, or signed somewhere the NHL's data doesn't show yet (an NHL deal
    # while in the AHL, a deal overseas before he has played there)
    RETIRED = {**_ov.get("retired", {}), **_ov.get("signed_elsewhere", {})}
    AWAY = _ov.get("away", {})
    AGK = ahl_goalies(players)
    JGK = junior_goalies(players, draft, AGK)
    lf = ROOT / "data" / "letters.json"
    LT = json.loads(lf.read_text())["teams"] if lf.exists() else {}
    LETTER = {i: k for t, v in LT.items() for k, l in (("A", v["a"]), ("C", [v["c"]])) for i in l if i and owner.get(i, ("",))[0] == t}
    fa_file = DERIVED / "free_agents.json"
    fa_info = json.loads(fa_file.read_text())["players"] if fa_file.exists() else {}
    from contracts import fa_candidates
    for pid in fa_candidates(players, set(owner), nhl_teams):
        info = fa_info.get(str(pid))
        if info is not None and not info.get("retired") and not info.get("abroad") and str(pid) not in RETIRED:
            owner[pid] = ("", "fa")

    trades_file = ROOT / "data" / "trades.json"
    if trades_file.exists():
        for tr in json.loads(trades_file.read_text()):
            for side in tr["sides"].values():
                for pid in side.get("players", []):
                    if pid not in owner and str(pid) in players:
                        owner[pid] = (players[str(pid)].get("team") or "", "other")
        # A man in the minors is on no NHL list, and his page can name the old team for weeks after a trade (Vincent Iorio,
        # traded to Vancouver on Dec 16, was still a Ranger on Dec 31): he belongs to the team that got him.
        for tr in sorted(json.loads(trades_file.read_text()), key=lambda t: t["date"]):
            for a, side in tr["sides"].items():
                for pid in side.get("players", []):
                    if owner.get(pid, ("", ""))[1] == "other" and owner[pid][0] in tr["teams"] and owner[pid][0] != a:
                        print("traded, still listed by his old team:", players[str(pid)].get("first"), players[str(pid)].get("last"), owner[pid][0], "->", a)
                        owner[pid] = (a, "other")

    X = load_stats()                                 # faceoffs, hits, special-teams time, shootouts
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
        rep_pg = panel.rep.get((CUR, grp), panel.rep[(LAST_FULL, grp)]) / 82                       # replacement PS per game
        ps_cur = (cur_r["ps"] - rep_pg * gp_cur) if cur_r else 0.0   # above replacement, so far
        gpf_cur = min(1.0, gp_cur / max(tgp[CUR], 1))        # (no games yet: season_start.py)

        # expected rate for the rest of this season (82-game scale)
        had_recent = any(hist.get(s, {}).get("gp", 0) > 0 for s in (LAST_FULL, 20242025, 20232024))
        if had_recent:
            w0, g0, h0 = pm.features(hist, LAST_FULL, pm.age_at(p["birth"], LAST_FULL))
            e1 = float(pm.predict(nxt_models, grp, w0, g0, pm.age_at(p["birth"], LAST_FULL), h0)[0, 0])
            # update with this season's games (each game counts like 1/R_GAMES of the prior)
            if gp_cur:
                pg = (ps_cur + R_GAMES * e1 / 82) / (gp_cur + R_GAMES)
                e_rest = pg * 82 * max(gpf_cur, 0.5)
            else:
                e_rest = e1 if status in ("roster", "fa") else e1 * 0.5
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
        elif had_recent and status in ("roster", "fa"):
            avail_rest = 0.8                                # out so far, expected back (or once signed)
        else:
            avail_rest = 0.0
        gpf_t = gpf_cur * f + avail_rest * (1 - f)
        h2 = dict(hist)
        h2[CUR] = {"ps82": ps82_t, "gpf": gpf_t, "gp": gp_cur}
        wps, wgp, hr = pm.features(h2, CUR, pm.age_at(p["birth"], CUR))
        P = pm.predict(models, grp, wps, wgp, pm.age_at(p["birth"], CUR), hr)[0]   # 2027-28 onward
        rest = (1 - f) * e_rest * scale
        a_cur = pm.age_at(p["birth"], CUR)
        # the fitted age terms drift upward far past the ages in the data; nobody plays past about 42
        fut = [float(P[n]) * scale if a_cur + n + 1 <= MAX_AGE else 0.0 for n in range(HORIZON)]
        seasons_nhl = np.array([rest] + fut)                         # index 0 = rest of this season
        g_extra = {}
        if grp == "G":
            gsh = gmodel.G.get(pid, {})
            recent_shots = sum(gsh.get(x, (0,))[0] for x in (CUR, LAST_FULL, 20242025, 20232024))
            if recent_shots >= 300:
                # goalie model: shots he'll face x save % above a call-up
                a0 = pm.age_at(p["birth"], LAST_FULL)
                shots, rel, tal = gmodel.project(pid, LAST_FULL, a0, gsh.get(LAST_FULL, (0,))[0],
                                                 gsh.get(20242025, (0,))[0], talent_season=CUR)
                pts = np.clip(shots * (rel - gmodel.rep_rel) / mgpp, 0, None) * gmodel.cal
                active = gp_cur > 0 or status in ("roster", "fa")
                rest_g = (1 - f) * pts[0] * (1.0 if active else 0.5)
                seasons_nhl = np.array([rest_g] + [float(v) * scale for v in pts[1:HORIZON + 1]])
                g_extra = {"gt": round(tal * 1000, 1), "gsh": int(round(shots[1] * scale)),
                           "grep": round(-gmodel.rep_rel * 1000, 1)}

        career_gp = sum(r["gp"] for r in hist.values())
        dd = p.get("draft") or {}
        seasons, how = seasons_nhl, "nhl"
        sq_parts = (1.0, seasons_nhl * 1.0, None)
        if career_gp < 82 and age_now < 27:            # prospect models were fit on players up to about 26
            b = gp_bucket(career_gp) or 0
            vec = None
            if grp != "G":
                # production model: his scoring in his league this season (or last)
                base = None
                ml = prmod.main_league(p, CUR)
                if ml and ml[1] >= 8:
                    base = CUR
                else:
                    ml = prmod.main_league(p, LAST_FULL)
                    if ml and ml[1] >= 10:
                        base = LAST_FULL
                if base:
                    lp = math.log(min(dd.get("overallPick") or 234, 234))
                    pred = prmod.predict(pmodels, grp, pm.age_at(p["birth"], base), lp, ml[0], ml[2] / ml[1], career_gp)
                    bf, bu, bz, bn = prmod.background(bgm, p, grp, lp, base, pred)      # the two seasons before that one, and the World Juniors
                    pred = pred * bf
                    g_extra["bg"] = [round(bu, 2), round(bz, 1), bn]
                    if base == CUR:
                        vec = np.concatenate([[0.0], pred[:HORIZON]])
                    else:
                        vec = np.concatenate([[pred[0] * (1 - f)], pred[1:HORIZON + 1]])
                    vec = vec * scale
                    how_p = "scoring"
            if vec is None:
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
                how_p = "draft"
                if pid in AGK:
                    vec = vec * AGK[pid][0]
                    g_extra["ak"] = [round(AGK[pid][0], 2), round(1000 * AGK[pid][1]), round(1000 * AGK[pid][2])]
                elif pid in JGK and career_gp == 0:
                    vec = vec * JGK[pid][0]
                    g_extra["jk"] = [round(JGK[pid][0], 2), round(1000 * JGK[pid][1]), round(1000 * JGK[pid][2])]
            w = career_gp / 82
            seasons = w * seasons_nhl + (1 - w) * vec
            sq_parts = (w, seasons_nhl * 1.0, vec * 1.0)
            how = ("prospect-" if career_gp == 0 else "blend-") + how_p
        if grp == "G":
            seasons = seasons * GOALIE_CREDIT
        val_pv = float(sum(v * DISC ** n for n, v in enumerate(seasons)))
        val_tot = float(seasons.sum())

        cur = hist.get(CUR, {})
        last = hist.get(LAST_FULL, {})
        st = nhl_stats(p, CUR)
        car = nhl_stats(p)
        gp = st["gamesPlayed"]
        rec = {
            "id": pid, "name": f'{p["first"]} {p["last"]}', "team": team, "status": status,
            "pos": p["pos"], "grp": grp, "age": round(age_now, 1), "num": p.get("number"),
            "draft": [dd.get("year"), dd.get("round"), dd.get("overallPick"), dd.get("teamAbbrev")] if dd else None,
            "gp": gp, "ps": round(cur.get("ps", 0.0), 2),
            "ps_last": round(last.get("ps", 0.0), 2), "gp_last": last.get("gp", 0),
            "cgp": car["gamesPlayed"], "cps": round(sum(r["ps"] for r in hist.values()), 1),
            "s": trim([round(float(v), 2) for v in seasons]),
            "value": round(val_pv, 2), "total": round(val_tot, 2), "basis": how,
        }
        rec.update(g_extra)
        if pid in LETTER:
            rec["ltr"] = LETTER[pid]                     # "C" or "A" in the real NHL this season (data/letters.json)
        if status == "other" and str(pid) in AWAY:       # not hurt, not in the minors: suspended until he's traded (hand-kept)
            rec["aw"] = {k: AWAY[str(pid)][k] for k in ("k", "d", "u") if AWAY[str(pid)].get(k)}
        if grp != "G":
            rec["_sq"] = sq_parts
        if status == "fa":
            lastnhl = max((x for x in p["seasons"] if x["league"] == "NHL" and x["type"] == 2), key=lambda x: (x["season"], x.get("seq", 0)))
            rec["last_team"] = lastnhl.get("team")
            rec["last_season"] = lastnhl["season"]
            info = fa_info.get(str(pid)) or {}
            if info.get("note"):
                rec["fa_note"] = info["note"]
            if info.get("wiki") and not rec.get("wiki"):
                rec["wiki"] = info["wiki"]
        if grp == "G":
            sa = st["shotsAgainst"]
            rec.update({"w": st["wins"], "l": st["losses"], "otl": st["otLosses"], "so": st["shutouts"],
                        "sv": round(1 - st["goalsAgainst"] / sa, 3) if sa else None,
                        "gaa": round(st["goalsAgainst"] * 60 / (sum(mins_toi(r) for r in p["seasons"] if r["league"] == "NHL" and r["type"] == 2 and r["season"] == CUR) or 1), 2) if gp else None,
                        "cw": car["wins"]})
            rec.update(goalie_extras(X["goalies"].get(str(pid))))
        else:
            rec.update({"g": st["goals"], "a": st["assists"], "pts": st["points"], "pm": st["plusMinus"],
                        "pim": st["pim"], "sog": st["shots"], "ppp": st["powerPlayPoints"],
                        "toi": round(st["toi"] / gp, 1) if gp else None,
                        "cg": car["goals"], "ca": car["assists"], "cp": car["points"], "csog": car["shots"]})
            rec.update(skater_extras(X["skaters"].get(str(pid))))
        if (status == "prospect" or gp < 10) and (age_now < 27 or status == "other"):
            try:
                ml = minor_line(p)
            except Exception:
                ml = None
            if ml:
                rec["ml"] = ml                   # this season outside the NHL: [league, team, games, goals or wins, assists or save % x 1000]
        out.append(rec)

    shot_quality = add_shot_quality(out, f)
    sq_blend = blend_shot_quality(out, f)
    if shot_quality is not None:
        shot_quality["blend"] = sq_blend
    prior, prior_info = roster_strength(out, players, panel, models)
    print("team stats for", write_team_stats(teams, prior, prior_info), "teams", prior_info)
    contract_model = add_contracts(out, players, f, signing_values(
        players, panel, models, gmodel, mgpp, sq_blend,
        float(np.mean(sorted((proj_from(r, 0) for r in out if r["grp"] == "G" and r["status"] == "roster"), reverse=True)[:16]))))
    if contract_model:
        add_buyouts(out, contract_model["k_share"], f)
    perfect = perfect_team(out)
    gaps = box_score_gaps(out, players)
    if contract_model and contract_model.get("pick_keep"):
        pk = contract_model["pick_keep"]
        ctl = np.array([1.0 if j < PICK_CONTROL_SEASONS else pk for j in range(1, shares.shape[1] + 1)])
        # entry-level deals: a drafted player's first pro seasons come at the
        # entry-level maximum, which a team values like any other cheap contract
        T = elc_tables(draft, players, panel, contract_model["coef"], contract_model["k_share"])
        timing["shares"] = (shares * ctl + np.array(T["rel"])).round(5).tolist()
        timing["elc"] = T["rel"]
        timing["ufa_keep"] = pk
        (DERIVED / "pick_timing.json").write_text(json.dumps(timing))
        T["prospects"] = add_elc_bonus(out, T, f)
        contract_model["elc"] = {k: T[k] for k in ("ratio", "start_j", "share_of_career", "terms", "prospects")}
    # the models count age in their own way (February 1 of last season plus the share of this one
    # played); the site shows his real age today
    LN = DOCS / "lines.json"
    pairs = [x for t in (json.loads(LN.read_text())["teams"] if LN.exists() else {}).values() for x in t["D"] if len(x) == 2 and all(x)]
    shot = lambda i: (players.get(str(i)) or {}).get("shoots")
    both_sides = {i for x in pairs if shot(x[0]) and shot(x[0]) == shot(x[1]) for i in x}
    for r in out:
        raw = players[str(r["id"])]
        r["age"] = round((AS_OF - dt.date.fromisoformat(raw["birth"])).days / 365.25, 1)
        # hand (a goalie's catching hand), and where else he plays: a winger who takes four or more
        # faceoffs a game plays centre too, a centre who takes fewer plays the wing, a winger on his
        # off side can play either wing, and a defenceman paired with a man of the same hand plays both sides
        hand, alt = raw.get("shoots"), []
        if hand:
            r["hand"] = hand
        # size and birthplace for the player pages (inches, pounds, three-letter country code)
        for k, src in (("ht", "height"), ("wt", "weight"), ("bc", "country")):
            if raw.get(src):
                r[k] = raw[src]
        per = (r.get("fot") or 0) / r["gp"] if r.get("gp", 0) >= 10 else None
        if r["pos"] in "LR":
            if hand and hand != r["pos"]:
                alt.append(hand)
            if per is not None and per >= 4:
                alt.append("C")
        elif r["pos"] == "C" and per is not None and per < 4 and hand:
            alt.append(hand)
        elif r["pos"] == "D" and r["id"] in both_sides:
            alt.append("D")
        if alt:
            r["alt"] = "".join(alt)
    print("signing deadlines:", sorted(careers.add_rights(out, players, draft, CUR).items()))
    print("drafted out of Canadian junior since 2024:", careers.add_junior(out, draft))
    print("special teams (PP/PK impact) for", add_special_teams(out), "skaters")
    out.sort(key=lambda r: -r["value"])
    i = 0
    for r in out:
        if r["status"] not in ("other", "fa"):
            i += 1
            r["rank"] = i
    meta = {
        "generated_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
        "season": CUR, "season_share_played": round(f, 3), "discount": DISC,
        "season_games": SEASON_GAMES, "fit_seasons": [pm.FIT_FIRST, pm.FIT_LAST],
        "goalie_credit": GOALIE_CREDIT,
        "contracts": contract_model,
        "shot_quality": shot_quality,
        "perfect_team": perfect, "box_score": gaps, "rentals": rental_prices.table(), "max_share": MAX_SHARE, "max_term": MAX_TERM,
        "replacement": {g: round(panel.rep[(LAST_FULL, g)], 2) for g in ("F", "D", "G")},
        "players": len(out), "stats_utc": X.get("fetched_utc"), "faceoff_goal": [FO_EV, FO_ST],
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
