"""What rentals (regular skaters 27 or older whose contracts ended that summer) brought back at the last five trade deadlines.

From data/raw/history/deadline_trades.json (Wikipedia's transactions pages, read by rentals.py) and the NHL's season records in players.json.gz.
A trade counts when it had one regular in it, he went for picks, prospects or players who weren't regulars, and he played for both teams that season:
a three-team trade is split into pairs there that don't add up, so those are left out.
`table()` goes into players.json's meta (the Insights tab); tools/play/rentals.py sets the game's trades against `real()`."""
import datetime as dt
import gzip
import json
import pathlib
import re

from contracts import TEAMS

ROOT = pathlib.Path(__file__).resolve().parent.parent
H = ROOT / "data/raw/history"
ABBR = {v: k for k, v in TEAMS.items()} | {"Arizona Coyotes": "UTA", "Utah Hockey Club": "UTA", "Utah Mammoth": "UTA", "Montréal Canadiens": "MTL"}
# traded in the last season of a deal with an extension already signed, so not a rental (the transactions pages don't say):
EXTENDED = {(8478856, 2026)}     # Conor Garland: six years signed with Vancouver on July 1, 2025 (NHL.com, March 6, 2026)
GROUPS = [("F", 55, 999), ("F", 35, 55), ("F", 25, 35), ("F", 0, 25), ("D", 30, 999), ("D", 20, 30), ("D", 0, 20)]   # points per 82 games


def real():
    """One dict a trade: id, name, pos (F/D), p82, age, y, d, buy, sell, kept (share of his cap hit), picks [[round, year, conditional]], men [names], with [names]."""
    T = json.loads((H / "deadline_trades.json").read_text())
    P = json.loads(gzip.decompress((H / "players.json.gz").read_bytes()))
    last = {y: max(t["date"] for t in T if t["date"][:4] == str(y)) for y in {int(t["date"][:4]) for t in T}}
    clean = lambda s: re.sub(r"\s*\(.*\)$", "", s)

    def line(i, y):
        p = P.get(str(i))
        if not p:
            return None
        a, b = (y - 1) * 10000 + y, (y - 2) * 10000 + y - 1
        rows = [x for x in p["seasons"] if x["league"] == "NHL" and x["type"] == 2]
        g = lambda s, k: sum(x.get(k) or 0 for x in rows if x["season"] == s)
        pts = lambda s: g(s, "goals") + g(s, "assists")
        return {"pos": "D" if p["pos"] == "D" else "G" if p["pos"] == "G" else "F", "age": (dt.date(y, 3, 7) - dt.date.fromisoformat(p["birth"])).days / 365.25,
                "gp": g(a, "gamesPlayed"), "p82": 82 * (pts(a) + .5 * pts(b)) / max(1, g(a, "gamesPlayed") + .5 * g(b, "gamesPlayed")),
                "cgp": sum(x.get("gamesPlayed") or 0 for x in rows if x["season"] <= a), "teams": {ABBR.get(x["team"]) for x in rows if x["season"] == a}}
    legs = {}
    for t in T:
        for s in t["got"].values():
            for x in s:
                if x[0] == "p" and x[1]:
                    legs.setdefault((x[1], t["date"][:4]), []).append(t)
    out = []
    for t in T:
        y = int(t["date"][:4])
        for buy, sell in (t["teams"], t["teams"][::-1]):
            got, back = t["got"][buy], t["got"][sell]
            men = [(x, line(x[1], y)) for x in got if x[0] == "p" and x[1]]
            reg = [(x, l) for x, l in men if l and l["gp"] >= 25 and l["cgp"] >= 100]
            if len(reg) != 1 or not back:
                continue
            x, l = reg[0]
            vet = [line(z[1], y) for z in back if z[0] == "p" and z[1]]
            if x[4] != 1 or (x[1], y) in EXTENDED or l["age"] < 26.7 or l["pos"] == "G" or not {sell, buy} <= l["teams"] or len(legs[x[1], str(y)]) > 1:
                continue
            if any(v and v["cgp"] >= 100 and v["gp"] >= 25 for v in vet) or (dt.date.fromisoformat(last[y]) - dt.date.fromisoformat(t["date"])).days > 45:
                continue
            out.append({"id": x[1], "name": clean(x[2]), "pos": l["pos"], "p82": l["p82"], "age": l["age"], "y": y, "d": t["date"], "buy": buy, "sell": sell, "kept": x[3] or 0,
                        "picks": sorted([z[2], z[1], z[4]] for z in back if z[0] == "k"), "men": [clean(z[2]) for z in back if z[0] == "p"],
                        "with": [clean(z[2]) for z in got if z[0] == "p" and z is not x] + [f"a {z[1]} {ORD[z[2]]}" for z in got if z[0] == "k"]})
    return out


ORD = {1: "1st", 2: "2nd", 3: "3rd", 4: "4th", 5: "5th", 6: "6th", 7: "7th"}


def table():
    """For the site: [{g, lo, hi, n, best: [share with a 1st, 2nd, 3rd, later or no pick], l: [[id, name, year, buyer, seller, points per 82, what came back, kept, with him]]}]"""
    if not (H / "deadline_trades.json").exists():
        return None
    R, out = real(), []
    for g, lo, hi in GROUPS:
        q = sorted((r for r in R if r["pos"] == g and lo <= r["p82"] < hi), key=lambda r: (-r["y"], -r["p82"]))
        best = [r["picks"][0][0] if r["picks"] else 9 for r in q]
        out.append({"g": g, "lo": lo, "hi": hi, "n": len(q), "best": [sum(b == 1 for b in best), sum(b == 2 for b in best), sum(b == 3 for b in best), sum(b > 3 for b in best)],
                    "l": [[r["id"], r["name"], r["y"], r["buy"], r["sell"], round(r["p82"]), [f"{'conditional ' if c else ''}{yr} {ORD[rd]}" for rd, yr, c in r["picks"]] + r["men"], round(r["kept"]), r["with"]] for r in q]})
    return out


if __name__ == "__main__":
    for b in table():
        print(b["g"], b["lo"], b["hi"], b["n"], b["best"])
        for x in b["l"]:
            print("   ", x)
