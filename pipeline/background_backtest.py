"""Do a prospect's earlier seasons and his World Juniors say anything his last season doesn't?

The prospect forecast (prospects.py) read one season: his league, his points per game, his age, his draft slot. This
asks, on real careers, whether the two seasons before it, and having played at the World Juniors, belong in it too
(prospects.background is the answer it gave).

Each row is a drafted skater's season after his draft (drafts 2001 to 2021, fewer than 82 NHL games by then), with the
forecast m0 for the next five seasons from a model fit without his draft year. y = what he then did in the NHL (point
shares above a call-up, zero when he wasn't there).
  z     his points per game one and two seasons earlier against what his slot, age and league promise (spreads of that league)
  wj    he had played at the World Juniors by then;  wp  his points a game there against other drafted players'
Printed: what each adds to y on m0 alone, leaving out whole draft years; then the formula in use, by size of the background.

Usage: python3 pipeline/background_backtest.py  (prints; writes nothing)
"""
import json
import pathlib
import sys

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import playermodel as pm  # noqa: E402
import prospects as pr  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
H = 5
clip = lambda x, a, b: max(a, min(b, x))


def build():
    players, _teams, panel, _tgp, _ = pm.load_all()
    draft = json.loads((ROOT / "data" / "raw" / "history" / "draft.json").read_text())
    pr.DRAFTS = range(2001, 2022)
    bg, out = pr.fit_background(players, draft), []
    for g, rs in pr.training_rows(players, panel, draft).items():
        for fold in range(5):                              # the forecast from a model that hasn't seen his draft year
            m = pr.fit({g: [r for r in rs if r["draft"] % 5 != fold]})
            for r in (r for r in rs if r["draft"] % 5 == fold):
                n = sum(1 for k in range(H) if not np.isnan(r["ys"][k]))
                if n < 4:
                    continue
                v, p = pr.predict(m, g, r["age"], r["lp"], r["grp"], r["ppg"], r["nhl"]), players[str(r["pid"])]
                i, a = pm.IDX[r["season"]], r["age"]
                l = [x for x in p["seasons"] if x["league"] in pr.WJ and x["type"] == 2 and x.get("gamesPlayed") and x["season"] <= r["season"]]
                gp = sum(x["gamesPlayed"] for x in l)
                z1, z2 = (pr.surprise(bg, p, g, r["lp"], pm.SEASONS[i - k]) if i >= k else 0.0 for k in (1, 2))
                out.append(dict(draft=r["draft"], pid=r["pid"], g=g, age=a, m0=float(v[:n].sum()), y=float(np.nansum(r["ys"][:H])),
                                z1=z1 * clip(24 - a, 0, 1), z2=z2 * clip(24 - a, 0, 1), wj=bool(l) * clip((23 - a) / 3, 0, 1),
                                wp=((sum(x.get("points") or 0 for x in l) - bg["wj"][g] * gp) / (gp + 6) if l else 0.0) * clip(23.5 - a, 0, 1),
                                f=pr.background(bg, p, g, r["lp"], r["season"], v[:n])[0]))
    return out


def test(rows, cols, label):
    """y on m0 against y on m0 x (1 + the columns), leaving out whole draft years; the share each adds, with a 90% range from resampling drafts"""
    y, m, s = (np.array([r[k] for r in rows], float) for k in ("y", "m0", "draft"))
    X0, X1 = m[:, None], np.column_stack([m] + [m * np.array([r[c] for r in rows], float) for c in cols])
    fit, us, e = lambda X, i: np.linalg.lstsq(X[i], y[i], rcond=None)[0], np.unique(s), [np.zeros(len(y)), np.zeros(len(y))]
    for j, X in enumerate((X0, X1)):
        for u in us:
            e[j][s == u] = y[s == u] - X[s == u] @ fit(X, s != u)
    b, rng, boot = fit(X1, np.ones(len(y), bool)), np.random.default_rng(3), []
    for _ in range(300):
        i = np.concatenate([np.flatnonzero(s == u) for u in rng.choice(us, len(us))]); c = fit(X1, i); boot.append(c[1:] / c[0])
    boot, r = np.array(boot), lambda v: float(np.sqrt(np.mean(v ** 2)))
    win = sum(np.sum(e[1][s == u] ** 2) < np.sum(e[0][s == u] ** 2) for u in us)
    print(f"{label:34s} n={len(y):5d} error {r(e[0]):.3f} -> {r(e[1]):.3f} ({100 * (r(e[1]) / r(e[0]) - 1):+.1f}%), better in {win}/{len(us)} drafts | " +
          ", ".join(f"{c} {b[k + 1] / b[0]:+.2f} ({np.quantile(boot[:, k], .05):+.2f} to {np.quantile(boot[:, k], .95):+.2f})" for k, c in enumerate(cols)), flush=True)


if __name__ == "__main__":
    R = build()
    print(len(R), "seasons of", len({r["pid"] for r in R}), "drafted skaters")
    for lab, l in (("all", R), ("forwards", [r for r in R if r["g"] == "F"]), ("defencemen", [r for r in R if r["g"] == "D"])):
        test(l, ["z1"], lab + ": season before"); test(l, ["z1", "z2"], lab + ": two seasons before"); test(l, ["wj"], lab + ": at the World Juniors"); test(l, ["z1", "z2", "wj", "wp"], lab + ": all of it")
    y, m, f, s = (np.array([r[k] for r in R], float) for k in ("y", "m0", "f", "draft"))
    rm = lambda e: float(np.sqrt(np.mean(e ** 2)))
    print(f"\nthe formula in use: error {rm(y - m):.3f} -> {rm(y - m * f):.3f} ({100 * (rm(y - m * f) / rm(y - m) - 1):+.1f}%), better in {sum(rm((y - m * f)[s == u]) < rm((y - m)[s == u]) for u in np.unique(s))}/{len(np.unique(s))} drafts; average forecast {m.mean():.2f} -> {(m * f).mean():.2f}, real {y.mean():.2f}")
    q = np.quantile(f, np.linspace(0, 1, 9))
    for a, b in zip(q, q[1:]):
        i = (f >= a) & (f <= b); print(f"  factor {a:.2f} to {b:.2f}: last season alone {m[i].mean():5.2f}  with background {(m * f)[i].mean():5.2f}  real {y[i].mean():5.2f}  (n={i.sum()})")
    i = m >= 9; print(f"  forecasts of 9 and up: {m[i].mean():.2f} -> {(m * f)[i].mean():.2f}, real {y[i].mean():.2f} (n={i.sum()})")
