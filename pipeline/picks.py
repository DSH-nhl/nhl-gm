"""Value every team's 2027, 2028 and 2029 NHL draft picks.

1. Team strength: each team's goal share this season (Pythagorean win
   share), pulled toward what its current roster is expected to do
   (players.py roster_strength: player projections made before the season
   plus 5-on-5 shot quality, weighted as the team backtest found; worth about
   80 games of results), or toward league average if that's missing. So a
   trade changes a team's strength. Strength becomes a win probability for
   every remaining game.
2. Simulate the rest of the 2026-27 season many times (points, regulation
   wins), the playoff field (top 3 per division + 2 wild cards per
   conference), the playoffs, and the 2027 draft lottery (rules in place
   since 2021). That gives each team's distribution of pick numbers.
3. 2028 and 2029: a team's quality carries over only partly from year to
   year, so each later season's ranking is a noisy copy of the previous
   one (correlation RHO), followed by a lottery.
4. A pick's career value is the expected career point shares above
   replacement of the player taken there: the log-quadratic form of "When
   Losing Pays" (Hymovitch 2026), re-fit by players.py on drafts 2000-16
   with point shares above a call-up's level (the paper's own curve, career
   point shares 114.2 - 40.76 ln(p) + 3.73 ln(p)^2, is kept for reference).
   Its trade value spreads that career over the seasons after the draft the
   way past draftees' careers actually unfolded (data/derived/pick_timing.json,
   from players.py) and counts each later season DISCOUNT less, the same rule
   used for player values. Future seasons have 84 games instead of 82.
5. Conditional picks (top-10 protection etc.) are settled inside every
   simulation, so each owner's value reflects the chance it gets the pick.

Writes docs/data/picks.json for the website.
"""
import datetime as dt
import collections
import json
import math
import pathlib

import numpy as np

import ownership as own_mod

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "docs" / "data"
OUT.mkdir(parents=True, exist_ok=True)

N_SIMS = 10000
SEED = 2027
K_REGRESS = 35.0        # games of league-average "prior" in team strength
PYTH_EXP = 2.05         # Pythagorean exponent for hockey
ERR_GD = 26.4           # goals per 82 a team's true strength is off its roster estimate, luck taken out (players.py roster_strength works it out)
HOME_EDGE = 0.18        # log-odds home advantage (~54.5% home win rate)
P_OT = 0.23             # share of games decided in overtime or a shootout
RHO = 0.55              # year-to-year carryover of team quality
DISCOUNT = 0.90         # value multiplier per year into the future
ODDS = np.array([18.5, 13.5, 11.5, 9.5, 8.5, 7.5, 6.5, 6.0,
                 5.0, 3.5, 3.0, 2.5, 2.0, 1.5, 0.5, 0.5]) / 100
PAPER = (114.2, -40.7558, 3.7342)       # When Losing Pays: career point shares by pick
_curve_file = ROOT / "data" / "derived" / "pick_curve.json"
# Trade values use career point shares ABOVE REPLACEMENT by pick, re-fit by
# players.py on drafts 2000-09 with the same log-quadratic form.
B0, B1, B2 = json.loads(_curve_file.read_text())["coef"] if _curve_file.exists() else PAPER
TRADE_DEADLINE = "2027-03-01"     # 2026-27 trade deadline (announced July 2026)
# Teams that moved up by winning a lottery draw (the 2-wins-in-5-years rule,
# in force since 2022, counts only draws that moved a team up).
# 2023 CHI 3->1; 2024 none (SJS and CHI won at their own spots);
# 2025 NYI 10->1, UTA 14->4; 2026 TOR 5->1, SJS 9->2.
LOTTERY_ADVANCES = {2023: {"CHI"}, 2024: set(), 2025: {"NYI", "UTA"}, 2026: {"TOR", "SJS"}}


TIMING = json.loads((ROOT / "data" / "derived" / "pick_timing.json").read_text())


def pv_factor(p, year, now=2027):
    """Trade value per point of career value for overall pick p in draft `year`:
    sum over seasons j after the draft of (share of career earned in j) x
    DISCOUNT^(seasons from now). Interpolated across pick ranges in log(pick)."""
    mids, facs = [], []
    for (a, b), sh in zip(TIMING["tiers"], TIMING["shares"]):
        mids.append(math.log(math.sqrt(a * min(b, 234))))
        facs.append(sum(x * DISCOUNT ** (j + 1 + year - now) for j, x in enumerate(sh)))
    scale = TIMING["season_games"] / 82.0
    return float(np.interp(math.log(min(p, 234)), mids, facs)) * scale


def pick_value(p, coef=None):
    b0, b1, b2 = coef or (B0, B1, B2)
    p = np.asarray(p, dtype=float)
    lp = np.log(np.minimum(p, 234))
    if b2 > 0:
        lp = np.minimum(lp, -b1 / (2 * b2))  # hold flat past the curve's low point
    return b0 + b1 * lp + b2 * lp ** 2


def lottery(rng, blocked=()):
    """Pick numbers (1-16) for the 16 non-playoff teams, worst team first.
    blocked: seed indices that may not move up (two advances in five years);
    their combinations are treated as a redraw."""
    assigned = {}
    o1 = ODDS.copy()
    for b in blocked:
        if b >= 1:
            o1[b] = 0.0
    w1 = rng.choice(16, p=o1 / o1.sum())
    if w1 <= 10:
        assigned[w1] = 1
    else:
        assigned[w1] = w1 + 1 - 10
        assigned[0] = 1
    rem = [i for i in range(16) if i not in assigned]
    o2 = np.array([0.0 if (i in blocked and i >= 2) else ODDS[i] for i in rem])
    pr = o2 / o2.sum()
    w2 = rem[rng.choice(len(rem), p=pr)]
    target = max(2, w2 + 1 - 10)
    if target not in assigned.values():
        assigned[w2] = target
    free = [p for p in range(1, 17) if p not in assigned.values()]
    others = [i for i in range(16) if i not in assigned]
    for i, p in zip(others, free):
        assigned[i] = p
    return [assigned[i] for i in range(16)]


def series_win_prob(p):
    """Chance of winning a best-of-7 when each game is won with prob p."""
    return sum(math.comb(3 + k, k) * p ** 4 * (1 - p) ** k for k in range(4))


def load():
    st = json.loads((RAW / "standings.json").read_text())
    sc = json.loads((RAW / "schedules.json").read_text())
    teams = {}
    for t in st["standings"]:
        a = t["teamAbbrev"]["default"]
        teams[a] = dict(
            name=t["teamName"]["default"], div=t["divisionAbbrev"], conf=t["conferenceAbbrev"],
            gp=t["gamesPlayed"], w=t["wins"], l=t["losses"], otl=t["otLosses"],
            pts=t["points"], rw=t["regulationWins"], gf=t["goalFor"], ga=t["goalAgainst"])
    games = {}
    for a, lst in sc["teams"].items():
        for g in lst:
            if g["type"] == 2 and g["state"] not in ("OFF", "FINAL"):
                games[g["id"]] = (g["home"], g["away"], g["date"])
    rows = sorted(games.values())
    sc["left"] = [d for _, _, d in rows]                 # date of each remaining game, same order
    return st, teams, [(h, a) for h, a, _ in rows], sc


def roster_prior():
    """Expected goal differential per 82 games from each team's current roster,
    and how many games of results that estimate is worth (players.py)."""
    f = OUT / "teams.json"
    if not f.exists():
        return {}, K_REGRESS, ERR_GD
    d = json.loads(f.read_text())
    info = d.get("roster_model") or {}
    pr = {a: t["roster_gd82"] for a, t in d.get("teams", {}).items() if t.get("roster_gd82") is not None}
    return pr, float(info.get("k_games") or K_REGRESS), float(info.get("err_gd") or ERR_GD)


def strength(teams, prior=None, k_prior=K_REGRESS):
    pyth = lambda gf, ga: gf ** PYTH_EXP / (gf ** PYTH_EXP + ga ** PYTH_EXP)
    g = sum(t["gf"] for t in teams.values()) / max(1, sum(t["gp"] for t in teams.values())) or 3.1   # goals per team-game (about 3.1 before the first game)
    r = {}
    for a, t in teams.items():
        obs = pyth(max(t["gf"], 1), max(t["ga"], 1))
        if prior and a in prior:
            d = prior[a] / 82 / 2
            p0, k = pyth(g + d, g - d), k_prior
        else:
            p0, k = 0.5, K_REGRESS
        p = (t["gp"] * obs + k * p0) / (t["gp"] + k)
        r[a] = math.log(p / (1 - p))
    return r


def strength_sd(teams, k_prior, err_gd):
    """How far off each team's strength may still be, as log odds a game: the roster
    estimate misses by err_gd goals per 82 (luck apart), and the games played so far
    count for as many games as they are against k_prior. Until December 28, 2026 the
    odds took the strength as known, so they were too sure of themselves: 26 goals is
    about 8 points in the standings over a season, as much as luck."""
    g = sum(t["gf"] for t in teams.values()) / max(1, sum(t["gp"] for t in teams.values())) or 3.1
    return {a: err_gd * math.sqrt(k_prior / (k_prior + t["gp"])) * PYTH_EXP / (82 * g) for a, t in teams.items()}


def simulate_season(teams, games, rating, rng, sd):
    names = sorted(teams)
    idx = {a: i for i, a in enumerate(names)}
    n = len(names)
    pts = np.tile(np.array([teams[a]["pts"] for a in names], float), (N_SIMS, 1))
    rw = np.tile(np.array([teams[a]["rw"] for a in names], float), (N_SIMS, 1))
    off = rng.standard_normal((N_SIMS, n)) * np.array([sd[a] for a in names])      # each team's strength against the estimate, one draw a simulated season
    for h, a in games:
        hi, ai = idx[h], idx[a]
        ph = 1 / (1 + np.exp(-(rating[h] - rating[a] + HOME_EDGE + off[:, hi] - off[:, ai])))
        home_win = rng.random(N_SIMS) < ph
        ot = rng.random(N_SIMS) < P_OT
        pts[:, hi] += np.where(home_win, 2, np.where(ot, 1, 0))
        pts[:, ai] += np.where(~home_win, 2, np.where(ot, 1, 0))
        rw[:, hi] += home_win & ~ot
        rw[:, ai] += ~home_win & ~ot
    # tiebreak: points, then regulation wins, then random
    key = pts + rw * 1e-3 + rng.random((N_SIMS, n)) * 1e-6
    return names, pts, key, off


def playoffs(names, key_row, teams, rating, rng):
    """Return (playoff_teams, round_eliminated dict, division winners)."""
    out_round = {}
    field_by_conf = {}
    div_winners = set()
    for conf in ("E", "W"):
        conf_teams = [a for a in names if teams[a]["conf"] == conf]
        divs = sorted({teams[a]["div"] for a in conf_teams})
        qualified, seeds = [], {}
        for d in divs:
            dt_ = sorted([a for a in conf_teams if teams[a]["div"] == d],
                         key=lambda a: -key_row[names.index(a)])
            seeds[d] = dt_[:3]
            qualified += dt_[:3]
            div_winners.add(dt_[0])
        rest = sorted([a for a in conf_teams if a not in qualified],
                      key=lambda a: -key_row[names.index(a)])
        wc = rest[:2]
        d1, d2 = divs
        better_div = d1 if key_row[names.index(seeds[d1][0])] > key_row[names.index(seeds[d2][0])] else d2
        other_div = d2 if better_div == d1 else d1
        brackets = {
            better_div: [(seeds[better_div][0], wc[1]), (seeds[better_div][1], seeds[better_div][2])],
            other_div: [(seeds[other_div][0], wc[0]), (seeds[other_div][1], seeds[other_div][2])],
        }
        field_by_conf[conf] = (brackets, qualified + wc)

    def play(a, b):
        p = 1 / (1 + math.exp(-(rating[a] - rating[b])))
        return a if rng.random() < series_win_prob(p) else b

    conf_champs = []
    for conf, (brackets, field) in field_by_conf.items():
        div_champs = []
        for d, pairs in brackets.items():
            r1 = []
            for a, b in pairs:
                w = play(a, b); r1.append(w); out_round[b if w == a else a] = 1
            w2 = play(*r1); out_round[r1[1] if w2 == r1[0] else r1[0]] = 2
            div_champs.append(w2)
        w3 = play(*div_champs); out_round[div_champs[1] if w3 == div_champs[0] else div_champs[0]] = 3
        conf_champs.append(w3)
    champ = play(*conf_champs)
    out_round[conf_champs[1] if champ == conf_champs[0] else conf_champs[0]] = 4
    out_round[champ] = 5
    playoff_teams = [t for _, (_, f) in field_by_conf.items() for t in f]
    return playoff_teams, out_round, div_winners


def blocked_for(year, adv):
    """Teams with two lottery advances in the five drafts before `year`."""
    cnt = {}
    for y in range(year - 4, year):
        for a in adv.get(y, ()):
            cnt[a] = cnt.get(a, 0) + 1
    return {a for a, c in cnt.items() if c >= 2}


def draft_order_2027(names, key_row, teams, rating, rng, blocked=frozenset()):
    """slot1: first-round pick number; later: order in rounds 2-7."""
    po, out_round, div_w = playoffs(names, key_row, teams, rating, rng)
    non = sorted([a for a in names if a not in po], key=lambda a: key_row[names.index(a)])
    lot = lottery(rng, [i for i, a in enumerate(non) if a in blocked])
    slot1, later = {}, {}
    for i, a in enumerate(non):
        slot1[a] = lot[i]
        later[a] = i + 1
    pts_of = lambda a: key_row[names.index(a)]
    grp_a = sorted([a for a in po if out_round[a] <= 2 and a not in div_w], key=pts_of)
    grp_b = sorted([a for a in po if out_round[a] <= 2 and a in div_w], key=pts_of)
    grp_c = sorted([a for a in po if out_round[a] == 3], key=pts_of)
    order = grp_a + grp_b + grp_c + [a for a in po if out_round[a] == 4] + [a for a in po if out_round[a] == 5]
    for i, a in enumerate(order):
        slot1[a] = 17 + i
        later[a] = 17 + i
    return slot1, later


def draft_order_future(names, z, rng, blocked=frozenset()):
    order = list(np.argsort(z))          # worst first
    non = [names[i] for i in order[:16]]
    po = [names[i] for i in order[16:]]
    lot = lottery(rng, [i for i, a in enumerate(non) if a in blocked])
    slot1, later = {}, {}
    for i, a in enumerate(non):
        slot1[a] = lot[i]; later[a] = i + 1
    for i, a in enumerate(po):
        slot1[a] = 17 + i; later[a] = 17 + i
    return slot1, later


def main():
    rng = np.random.default_rng(SEED)
    st, teams, games, sc = load()
    prior, k_prior, err_gd = roster_prior()
    rating = strength(teams, prior, k_prior)
    names, pts, key, off = simulate_season(teams, games, rating, rng, strength_sd(teams, k_prior, err_gd))
    n = len(names)

    own_mod.check_rules()                       # the conditions as data must match resolve()
    base = own_mod.base_owner()
    note = own_mod.notes()
    years = own_mod.YEARS
    pvf = {(y, q): pv_factor(q, y) for y in (2027, 2028, 2029) for q in range(1, 225)}

    # accumulators
    pick_keys = sorted(base)
    k_index = {k: i for i, k in enumerate(pick_keys)}
    owners_seen = {}                     # (pick, owner) -> [count, value_sum, slot_sum]
    slot_hist = {a: np.zeros(33) for a in names}   # 2027 first-round slot distribution
    playoff_count = {a: 0 for a in names}
    lottery_win = {a: 0 for a in names}
    proj_pts = pts.mean(axis=0)

    for s in range(N_SIMS):
        row = key[s]
        slot, later = {}, {}
        adv = {y: set(v) for y, v in LOTTERY_ADVANCES.items()}
        s1, l1 = draft_order_2027(names, row, teams, {a: rating[a] + off[s, i] for i, a in enumerate(names)}, rng, blocked_for(2027, adv))
        adv[2027] = {a for a in names if l1[a] <= 16 and s1[a] < l1[a]}
        for a in names:
            slot[(2027, a)] = s1[a]; later[(2027, a)] = l1[a]
            slot_hist[a][s1[a]] += 1
            if l1[a] > 16:
                playoff_count[a] += 1
            if s1[a] == 1:
                lottery_win[a] += 1
        z = (row - row.mean()) / (row.std() + 1e-9)
        for y in (2028, 2029):
            z = RHO * z + math.sqrt(1 - RHO ** 2) * rng.standard_normal(n)
            s_y, l_y = draft_order_future(names, z, rng, blocked_for(y, adv))
            adv[y] = {a for a in names if l_y[a] <= 16 and s_y[a] < l_y[a]}
            for a in names:
                slot[(y, a)] = s_y[a]; later[(y, a)] = l_y[a]
        o = own_mod.resolve(base, slot, later, rng)
        for (y, r, orig) in pick_keys:
            pos = slot[(y, orig)] if r == 1 else later[(y, orig)]
            overall = 32 * (r - 1) + pos
            v = float(pick_value(overall)) * pvf[(y, overall)]
            k = ((y, r, orig), o[(y, r, orig)])
            acc = owners_seen.setdefault(k, [0, 0.0, 0.0])
            acc[0] += 1; acc[1] += v; acc[2] += overall

    picks = []
    for ((y, r, orig), owner), (cnt, vsum, osum) in owners_seen.items():
        picks.append(dict(
            year=y, round=r, original=orig, owner=owner,
            prob=round(cnt / N_SIMS, 3),
            value=round(vsum / N_SIMS, 2),                 # expected value to this owner
            value_if_owned=round(vsum / cnt, 2),
            avg_overall=round(osum / cnt, 1),
            traded=owner != orig,
            note=note.get((y, r, orig), ""),
        ))
    # rounding each owner's share to 3 decimals can leave a split pick at
    # 0.999 or 1.001; give the difference to the likeliest owner so it adds to 1
    groups = collections.defaultdict(list)
    for p in picks:
        groups[(p["year"], p["round"], p["original"])].append(p)
    for g in groups.values():
        diff = round(1 - sum(p["prob"] for p in g), 3)
        if diff:
            top = max(g, key=lambda p: p["prob"])
            top["prob"] = round(top["prob"] + diff, 3)
    picks.sort(key=lambda p: (p["owner"], p["year"], p["round"], -p["value"]))

    team_rows = []
    for a in names:
        t = teams[a]
        hist = slot_hist[a][1:] / N_SIMS
        exp_slot = float((np.arange(1, 33) * hist).sum())
        totals = {str(y): round(sum(p["value"] for p in picks if p["owner"] == a and p["year"] == y), 1) for y in years}
        team_rows.append(dict(
            team=a, name=t["name"], div=t["div"], conf=t["conf"],
            gp=t["gp"], w=t["w"], l=t["l"], otl=t["otl"], pts=t["pts"],
            gf=t["gf"], ga=t["ga"],
            proj_pts=round(float(proj_pts[names.index(a)]), 1),
            playoff_prob=round(playoff_count[a] / N_SIMS, 3),
            first_pick_prob=round(lottery_win[a] / N_SIMS, 3),
            exp_slot_2027=round(exp_slot, 1),
            slot_dist_2027=[round(float(x), 4) for x in hist],
            pick_value_totals=totals,
        ))

    curve = [dict(pick=p, value=round(float(pick_value(p, PAPER)), 1), career=round(float(pick_value(p)), 1),
                  trade=[round(float(pick_value(p)) * pvf[(y, p)], 2) for y in (2027, 2028, 2029)])
             for p in range(1, 225)]
    out = dict(
        generated_utc=dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
        standings_as_of=st.get("standingsDateTimeUtc"),
        ownership_as_of=own_mod.AS_OF,
        season=sc["season"],
        sims=N_SIMS,
        # for the trade builder's in-browser re-simulation of this season
        # (dates: GM mode plays the games in order, with other teams' trades along the way)
        sim=dict(games=[list(g) for g in games], rw={a: teams[a]["rw"] for a in teams},
                 day0=min(sc["left"], default=None), days=[(dt.date.fromisoformat(d) - dt.date.fromisoformat(min(sc["left"]))).days for d in sc["left"]],
                 deadline=TRADE_DEADLINE),
        settings=dict(err_gd=round(err_gd, 1), k_regress=K_REGRESS, k_roster=round(k_prior, 1), roster_prior=bool(prior), pyth_exp=PYTH_EXP, home_edge=HOME_EDGE, p_ot=P_OT,
                      rho=RHO, discount=DISCOUNT, remaining_games=len(games)),
        conditions=[c["text"] for c in own_mod.CONDITIONS],
        rules=own_mod.rules_json(),             # the same conditions as data, settled by GM mode on its own draft order
        teams=team_rows,
        picks=picks,
        curve=curve,
        timing=dict(tiers=TIMING["tiers"], shares=TIMING["shares"], raw=TIMING["shares_raw"], season_games=TIMING["season_games"],
                    first_draft=2027),
    )
    (OUT / "picks.json").write_text(json.dumps(out, separators=(",", ":")))
    print(f"{len(games)} remaining games, {N_SIMS} sims, {len(picks)} pick-owner rows")


if __name__ == "__main__":
    main()
