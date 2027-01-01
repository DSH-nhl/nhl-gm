"""Do a goalie prospect's seasons outside the AHL (junior, college, Europe, the ECHL) say anything his draft slot, his age and his
AHL save percentage don't?

Each row is a drafted goalie after season t1, 18 to 24, fewer than 82 NHL games by then, with 15+ games in one of those leagues over his
last three seasons (weights 1, .7, .5). y = point shares above a call-up in the NHL over the next H seasons (zero when he wasn't there).
  u = his save percentage in those leagues against the average of the drafted goalies in the same league around the same season,
      in points of save percentage x 10 (1.0 = .010), pulled toward it by K shots
  v = the same for the AHL (goalie_ahl_backtest.py), 0 when he hasn't played there
  base   exp(slot, age, NHL games so far, AHL)              Poisson, leaving out the draft year
  +u     base x exp(BETA u - C), kept between LO and HI     BETA (three quarters of the fitted slope: a few stars carry it) and C from the other drafts

Answer (Jan 1 2027): yes for a goalie with no NHL games and no AHL record, and a lot; nothing more once he has an AHL record.

Usage: python3 pipeline/goalie_junior_backtest.py  (prints; writes nothing)
"""
import collections
import json
import math
import pathlib
import sys

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import playermodel as pm  # noqa: E402
from goalie_ahl_backtest import poisson  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
W, LO, HI, K, CUT = (1.0, 0.7, 0.5), 0.35, 2.5, 3000, 0.75
SKIP = {"NHL", "AHL", "WC", "OG", "International", "WJC-20", "WJC-18", "WJ18-A", "WJC-A", "WCup", "M-Cup", "Champions HL", "4 Nations", "WHC-17", "Hlinka Gretzky Cup", "WJAC-19", "Memorial Cup"}


def rows(H, K, since=None, ages=(18, 25), first=20032004):
    players, _t, panel, _g, _ = pm.load_all()
    draft = {int(d["playerId"]): (d["overallPickNumber"], d["draftYear"]) for d in json.loads((ROOT / "data/raw/history/draft.json").read_text()) if d.get("playerId")}
    own, tot, ahl, at = {}, collections.defaultdict(lambda: [0.0, 0.0]), {}, collections.defaultdict(lambda: [0.0, 0.0])
    for pid, p in players.items():
        if p["pos"] != "G" or not p.get("birth"):
            continue
        for x in p["seasons"]:
            sv, gp = x.get("savePctg"), x.get("gamesPlayed") or 0
            if x["type"] != 2 or not sv or not 0.8 < sv < 0.97 or gp < 3:
                continue
            n = 28.5 * gp
            if x["league"] == "AHL":
                ahl.setdefault(int(pid), []).append((x["season"], n, sv)); t = at[x["season"]]
                t[0] += n; t[1] += n * sv
            elif x["league"] not in SKIP and int(pid) in draft:
                own.setdefault(int(pid), []).append((x["season"], x["league"], n, sv))
                for d in (-1, 0, 1):
                    t = tot[x["league"], x["season"] + d * 10001]; t[0] += n; t[1] += n * sv
    ss, out = pm.SEASONS, []
    for i, t1 in enumerate(ss[:-1]):
        ahead = [s for s in ss[i + 1:i + 1 + H] if s <= pm.LAST_FULL]
        if t1 < first or len(ahead) < H - 1:
            continue
        for pid, l in own.items():
            pick, dy = draft[pid]
            if t1 // 10000 + 1 < dy or t1 // 10000 + 1 > dy + 6:
                continue
            age, hist = pm.age_at(players[str(pid)]["birth"] if str(pid) in players else players[pid]["birth"], t1), panel.get(pid, {})
            nhl = sum(h["gp"] for s, h in hist.items() if s <= t1)
            if age is None or not ages[0] <= age < ages[1] or nhl >= 82:
                continue
            back = list(reversed(ss[max(0, i - 2):i + 1]))
            sh = d = 0.0
            for s, lg, n, sv in l:
                if s in back and (since is None or since(s, dy)) and tot[lg, s][0] >= 28.5 * 300:
                    w = W[back.index(s)]; m = tot[lg, s][1] / tot[lg, s][0]
                    sh += w * n; d += w * n * (sv - m)
            if sh < 28.5 * 15:
                continue
            va = [(W[back.index(s)] * n, sv - at[s][1] / at[s][0]) for s, n, sv in ahl.get(pid, []) if s in back]
            a = sum(x for x, _ in va); v = 100 * sum(x * y for x, y in va) / (a + 3000) if a >= 28.5 * 12 else 0.0
            y = [hist[s]["ps82"] if s in hist else 0.0 for s in ahead]
            out.append(dict(pid=pid, name=players[str(pid) if str(pid) in players else pid]["last"], season=t1, dy=dy, pick=pick, age=age, nhl=nhl, u=100 * d / (sh + K), v=v, has=a >= 28.5 * 12,
                            y=max(0.0, float(sum(y))) * H / len(ahead), nx=sum(hist[s]["gp"] for s in ahead if s in hist)))
    return out


def test(R, label, say=False):
    """What the forecast misses by without and with u, each draft left out in turn, and with only earlier seasons to learn from."""
    A = lambda c: np.array([r[c] for r in R], float)
    y, s, u, v, t = A("y"), A("dy"), A("u"), A("v"), A("season")
    lp = np.array([math.log(max(20, min(r["pick"], 234))) for r in R]) - 4.5
    B = np.column_stack([np.ones(len(R)), lp, A("age") - 20] + ([v] if A("has").any() else []) + ([np.sqrt(A("nhl")) / 3] if A("nhl").any() else [])); Z = np.column_stack([B, u])
    mu = lambda X, b: np.exp(np.clip(X @ b, -12, 6))

    def fitted(tr, te):
        b0, b1 = poisson(B[tr], y[tr], 1.0), CUT * poisson(Z[tr], y[tr], 1.0)[-1]
        f = lambda q: np.clip(np.exp(b1 * q), LO, HI); c = np.sum(mu(B[tr], b0) * f(u[tr])) / np.sum(y[tr])
        return mu(B[te], b0), mu(B[te], b0) * f(u[te]) / c, b1, math.log(c)
    us, p0, p1, f0, f1 = np.unique(s), np.zeros(len(y)), np.zeros(len(y)), np.full(len(y), np.nan), np.full(len(y), np.nan)
    for d in us:
        p0[s == d], p1[s == d] = fitted(s != d, s == d)[:2]
    for z in np.unique(t):
        if (t <= z - H * 10001).sum() >= 250:
            f0[t == z], f1[t == z] = fitted(t <= z - H * 10001, t == z)[:2]
    k = ~np.isnan(f0)
    r = lambda p, m=slice(None): float(np.sqrt(np.mean((y - p)[m] ** 2)))
    dev = lambda p, m=slice(None): float(2 * np.sum((np.where(y > 0, y * np.log(np.maximum(y, 1e-9) / p), 0) - (y - p))[m]))
    made = A("nx") >= 40; auc = lambda p: float(np.mean([(p[made] > q).mean() + .5 * (p[made] == q).mean() for q in p[~made]])) if made.any() else float("nan")
    _, _, b1, c = fitted(np.ones(len(y), bool), np.zeros(len(y), bool))
    print(f"{label:34s} n={len(y):4d}, {len({r['pid'] for r in R}):3d} goalies | error {r(p0):.3f} -> {r(p1):.3f}, better in {sum(r(p1, s == d) < r(p0, s == d) for d in us)}/{len(us)} drafts | deviance {dev(p0):.0f} -> {dev(p1):.0f}, {sum(dev(p1, s == d) < dev(p0, s == d) for d in us)}/{len(us)}"
          f" | who plays 40+: {auc(p0):.3f} -> {auc(p1):.3f} | earlier seasons only: {r(f0, k):.3f} -> {r(f1, k):.3f}, deviance {dev(f0, k):.0f} -> {dev(f1, k):.0f} | BETA {b1:.2f}, C {c:.2f}")
    if say:
        q = np.quantile(u, [0, .2, .4, .6, .8, .9, 1])
        for a, b in zip(q[:-1], q[1:]):
            m = (u >= a) & (u <= b); print(f"    {10 * a:+6.1f} to {10 * b:+6.1f}: n={m.sum():3d}  without {p0[m].mean():5.2f}  with {p1[m].mean():5.2f}  did {y[m].mean():5.2f}   40+ NHL games {100 * np.mean(A('nx')[m] >= 40):.0f}%")


if __name__ == "__main__":
    after = lambda s, dy: s // 10000 + 1 > dy
    for H in (4, 6):
        print(f"\nthe next {H} seasons, {K} shots, {CUT:.0%} of the fitted slope")
        R, Q = rows(H, K), rows(H, K, since=after)
        test([r for r in Q if not r["has"] and r["nhl"] == 0], "no NHL or AHL yet, since his draft", H == 4)        # what players.py uses
        test([r for r in R if not r["has"] and r["nhl"] == 0], "the same, his draft season too")
        test([r for r in R if r["has"]], "with an AHL record too"); test([r for r in R if not r["has"] and r["nhl"] > 0], "in the NHL already, no AHL")
