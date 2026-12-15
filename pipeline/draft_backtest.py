"""How good is an analytics-only draft ranking? Re-draft past drafts.

For each draft from 2005 to 2016 (ten seasons of results since), the pre-draft
model (prospects.py: draft-year league, points per game, age, height and
position; no scouting, no draft slot) is fit on every OTHER draft and ranks
that draft's skaters. Three rankings are compared on the same players:
  order  - where NHL teams actually picked them
  model  - the analytics-only model
  blend  - both together, weighted by a fit on the other drafts
Outcome: point shares above replacement in the first ten seasons after the
draft (each season floored at zero, as in the pick-value curve).

Measures, per draft and averaged:
  rank correlation with the outcome (Spearman), and
  re-draft value: take the top 32 skaters by each ranking and add up what they
  actually produced (the teams' own top 32 skaters is the baseline).
Only drafted players can be checked (undrafted players' junior stats aren't in
the data), so this asks whether the model orders the players teams chose
better than the teams did; it can't credit the model for players teams missed.

Writes data/derived/draft_backtest.json.
"""
import json
import math
import pathlib
import sys

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import playermodel as pm  # noqa: E402
import prospects as pr  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "derived" / "draft_backtest.json"
EVAL = range(2005, 2017)
H = 10                                   # seasons of outcome
TOP = 32


def spearman(a, b):
    ra = np.argsort(np.argsort(a)); rb = np.argsort(np.argsort(b))
    return float(np.corrcoef(ra, rb)[0, 1])


def main():
    players, teams, panel, tgp, _ = pm.load_all()
    draft = json.loads((ROOT / "data" / "raw" / "history" / "draft.json").read_text())
    rows = pr.predraft_rows(players, panel, draft)
    allr = [dict(r, pos=g) for g, rs in rows.items() for r in rs]
    for r in allr:
        ys = np.array(r["ys"][:H], float)
        r["out"] = float(np.nansum(np.clip(ys, 0, None))) if not np.isnan(ys).any() else None
    per, pooled = [], {"order": [], "model": [], "blend": [], "out": []}
    for y in EVAL:
        train = {g: [r for r in rs if r["draft"] != y] for g, rs in rows.items()}
        models = pr.fit_predraft(train)
        test = [r for r in allr if r["draft"] == y and r["out"] is not None and r["pick"]]
        if len(test) < 60:
            continue
        # draft-order baseline: outcome vs log pick on the other drafts
        tr = [r for r in allr if r["draft"] != y and r["draft"] in EVAL and r["out"] is not None and r["pick"]]
        lp = np.array([math.log(min(r["pick"], 234)) for r in tr])
        bo = np.linalg.lstsq(np.column_stack([np.ones(len(lp)), lp, lp * lp]), [r["out"] for r in tr], rcond=None)[0]
        order = lambda r: float(bo @ [1, math.log(min(r["pick"], 234)), math.log(min(r["pick"], 234)) ** 2])
        model = lambda r: float(pr.predict_predraft(models, r["pos"], r["age"], r["grp"], r["ppg"], r["height"])[:H].sum())
        # blend weights from the other drafts (their model predictions are in-sample there: shrink toward order)
        Xb = np.array([[1.0, order(r), model(r)] for r in tr])
        bb = np.linalg.lstsq(Xb, [r["out"] for r in tr], rcond=None)[0]
        o = np.array([order(r) for r in test]); m = np.array([model(r) for r in test])
        b = bb[0] + bb[1] * o + bb[2] * m
        out = np.array([r["out"] for r in test])
        top = lambda pred: float(out[np.argsort(-pred)[:TOP]].sum())
        per.append({"draft": y, "skaters": len(test),
                    "spearman": {"order": round(spearman(-np.array([r["pick"] for r in test]), out), 3),
                                 "model": round(spearman(m, out), 3), "blend": round(spearman(b, out), 3)},
                    "top32_value": {"order": round(top(-np.array([r["pick"] for r in test], float)), 1),
                                    "model": round(top(m), 1), "blend": round(top(b), 1)},
                    "blend_weights": [round(float(x), 3) for x in bb[1:]]})
        for k, v in (("order", o), ("model", m), ("blend", b), ("out", out)):
            pooled[k] += list(v)
    avg = lambda f, k: round(float(np.mean([d[f][k] for d in per])), 3)
    wins = lambda f, k: int(sum(d[f][k] > d[f]["order"] for d in per))
    res = {"drafts": [per[0]["draft"], per[-1]["draft"]], "n_drafts": len(per), "horizon_seasons": H,
           "mean_spearman": {k: avg("spearman", k) for k in ("order", "model", "blend")},
           "mean_top32_value": {k: avg("top32_value", k) for k in ("order", "model", "blend")},
           "drafts_beating_order": {"model": {"spearman": wins("spearman", "model"), "top32": wins("top32_value", "model")},
                                    "blend": {"spearman": wins("spearman", "blend"), "top32": wins("top32_value", "blend")}},
           "per_draft": per}
    print(json.dumps({k: v for k, v in res.items() if k != "per_draft"}, indent=1))
    for d in per:
        print(d["draft"], d["skaters"], d["spearman"], d["top32_value"], d["blend_weights"])
    OUT.write_text(json.dumps(res, indent=1))


if __name__ == "__main__":
    main()
