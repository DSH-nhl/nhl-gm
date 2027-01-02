"""One board for the coming draft, from NHL Central Scouting's four lists.

Central Scouting ranks North American skaters, international skaters and the
two goalie groups separately. This puts them on one list by what players at
each midterm rank have gone on to do: for every player ranked in January in
2008-2016, his point shares above replacement in his first ten seasons after
the draft (zero if he never played). The fit is a Poisson-type regression on
log(rank) for each list, plus age and position; height and league were tried
and didn't help on drafts the fit hadn't seen.

Test (each draft left out in turn, 2009-2016): the 32 best players on this
board against the 32 players NHL teams actually took first, five months
later. Also writes last year's board next to where those players were picked.

Writes docs/data/draft.json; until the list is out its status is "waiting", and "watch" has the players Central Scouting graded A, B or C in
October (fetch_watch.py). Players with a Wikipedia article carry their last three seasons and tournaments ("st", draft_stats.py).
"""
import bisect
import collections
import datetime as dt
import json
import math
import pathlib
import re
import sys
import unicodedata

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import playermodel as pm  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "history"
OUT = ROOT / "docs" / "data" / "draft.json"
H = 10
CATS = {1: "NA", 2: "Int'l", 3: "NA goalie", 4: "Int'l goalie"}


def norm(s):
    return re.sub(r"[^a-z]", "", unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower())


def nice(s):
    """SAULT STE. MARIE -> Sault Ste. Marie (the lists are in capitals)."""
    keep = ("BC", "USA", "HC", "IF", "HK", "SKA", "CSKA", "MODO", "U18", "U20", "HIFK", "JYP", "TPS", "HPK", "IPK", "HV71", "AIK", "IK", "BK", "GCK", "AKM", "RB")
    odd = {"KALPA": "KalPa", "SAIPA": "SaiPa", "KOOKOO": "KooKoo", "VAL-D'OR": "Val-d'Or", "UMASS": "UMass"}
    return " ".join(w if w in keep else odd.get(w) or re.sub(r"(^|[-/])(\w)", lambda m: m.group(1) + m.group(2).upper(), w.lower()) for w in (s or "").split())


COLLEGE = {"MIC": "Michigan", "BU": "Boston University", "BC": "Boston College", "NDU": "Notre Dame", "NDK": "North Dakota", "MIN": "Minnesota", "PSU": "Penn State", "MSU": "Michigan State",
           "NEO": "Omaha", "HAR": "Harvard", "PRO": "Providence", "VER": "Vermont", "UNH": "New Hampshire", "MAS": "UMass", "WIS": "Wisconsin", "NE": "Northeastern", "COR": "Cornell",
           "DEN": "Denver", "UMD": "Minnesota Duluth", "PRI": "Princeton", "WMU": "Western Michigan",
           "STH": "St. Thomas", "MER": "Merrimack", "QUI": "Quinnipiac", "ASU": "Arizona State", "YAL": "Yale", "BRO": "Brown", "UCT": "UConn", "LSU": "Lake Superior State"}      # a code that isn't here (STC) isn't shown


def college(s):
    """BC (2027) -> Boston College, 2027: where he's going, and from which fall."""
    m = re.match(r"^(\w+) \((\d+)\)$", s or "")
    return f"{COLLEGE[m.group(1)]}, {m.group(2)}" if m and m.group(1) in COLLEGE else ""


def league(s):
    """RUSSIA-JR. -> Russia juniors, SWEDEN-2 -> Sweden 2nd, H-EAST -> NCAA, HIGH-MN -> high school, MN."""
    s = re.sub(r"^(SWE|FIN|RUS|CZREP|SVK|GER)(?=-|$)", lambda m: {"SWE": "SWEDEN", "FIN": "FINLAND", "RUS": "RUSSIA", "CZREP": "CZECHIA", "SVK": "SLOVAKIA", "GER": "GERMANY"}[m.group(1)], (s or "").strip())
    if "NCAA" in s or s in ("H-EAST", "NCHC", "ECAC", "BIG10", "CCHA", "AHA", "WCHA"):
        return "NCAA"
    if "NTDP" in s:
        return "USNTDP"
    m = re.match(r"^([A-Z]{4,})(?:-(JR\.? ?U?\d*|\d))?$", s)
    if s.startswith("HIGH-"):
        return f"high school, {s[5:]}"
    if not m or s in ("USHL", "BCHL", "NAHL", "GOHL", "LHJQ", "QMJHL", "GOJHL", "AJHL", "OJHL", "MJHL", "SJHL", "ECHL"):
        return "QMJHL" if s == "LHJQ" else s
    a, b = {"SWISS": "Switzerland"}.get(m.group(1), m.group(1).capitalize()), m.group(2)
    return a + ("" if not b else f" {b}{ {'2': 'nd', '3': 'rd'}.get(b, 'th') }" if b.isdigit() else " juniors")


def proper(s):
    """MCASLAN -> McAslan, L'ITALIEN -> L'Italien, SALEN FORSBERG -> Salen Forsberg."""
    s = re.sub(r"(^|[ \-'’])(\w)", lambda m: m.group(1) + m.group(2).upper(), (s or "").lower())
    return re.sub(r"\bMc(\w)", lambda m: "Mc" + m.group(1).upper(), s)


AFTER = {"World Juniors", "U18 Worlds", "World Championship", "Olympics"}      # played after New Year's: filed under the season, like everywhere on the site


def background(year):
    """{"firstlast|birth date": {n: his name as written, o: seasons, i: tournaments, c: letters and awards}} of the class, from draft_stats.py."""
    f = ROOT / "data" / "derived" / "draft_stats.json"
    d = json.loads(f.read_text()) if f.exists() else {}
    out = {}
    for k, v in (d.get("players") or {}).items() if d.get("year") == year else []:
        st = {"t": v["t"], "o": [r for r in v.get("o", []) if r[0] >= year - 4], "i": [[r[0] - (r[1] in AFTER)] + r[1:] for r in v.get("i", [])], "c": v.get("c", [])}
        if st["o"] or st["i"] or st["c"]:
            out[k] = {"n": re.sub(r" \(.*", "", v["t"]), "st": {a: b for a, b in st.items() if b}}
    return out


def watching(year, ST):
    """Central Scouting's October list: graded, not ranked."""
    f = RAW / "draft_watch.json"
    out, n = [], {}
    for last, first, pos, h, w, b, reg, club, lg, rate, col, hand in (json.loads(f.read_text()).get(str(year)) or []) if f.exists() else []:
        n[rate] = n.get(rate, 0) + 1
        if rate in "ABC":
            x = ST.get(f"{norm(first + last)}|{b}", {})
            out.append({"name": x.get("n") or f"{proper(first)} {proper(last)}", "pos": pos, "g": rate, "age": round(age({"y": year, "b": b}), 1), "h": round(h), "w": w, "reg": reg, "club": nice(club),
                        "lg": league(lg), **({"col": college(col)} if college(col) else {}), **({"hand": hand} if hand else {}), **({"st": x["st"]} if x else {})})
    return out, n


def age(r):
    try:
        return (dt.date(r["y"], 9, 15) - dt.date.fromisoformat(r["b"])).days / 365.25
    except (TypeError, ValueError):
        return 18.4


def feats(r):
    c, l = r["c"], math.log(r["rank"])
    a = min(21, max(17.9, age(r))) - 18.5
    return [float(v) for v in (c == 1, c == 2, c == 3, c == 4, l * (c == 1), l * (c == 2), l * (c > 2), l * l * (c <= 2), a, r["pos"] == "D")]


def fit(rows):
    X, y = np.array([feats(r) for r in rows]), np.array([r["out"] for r in rows])
    b = np.zeros(X.shape[1]); b[:4] = 2.5
    P = np.diag([0.05] * 8 + [2.0] * 2)
    for _ in range(80):
        m = np.exp(np.clip(X @ b, -8, 5))
        z = X @ b + (y - m) / m
        nb = np.linalg.solve(X.T @ (m[:, None] * X) / 10 + P, X.T @ (m * z) / 10)
        if np.abs(nb - b).max() < 1e-7:
            break
        b = 0.5 * b + 0.5 * nb
    return b


def main():
    C = json.loads((RAW / "cs_rankings.json").read_text())
    D = json.loads((RAW / "draft.json").read_text())
    _, _, panel, _, _ = pm.load_all()
    by_birth, by_name = collections.defaultdict(list), collections.defaultdict(list)
    for d in D:
        by_birth[(norm(d["lastName"]), d["birthDate"])].append(d)
        by_name[norm(d["lastName"]) + norm(d["firstName"])].append(d)

    def drafted(r, y):
        c = by_birth.get((norm(r[0]), r[5])) or [d for d in by_name.get(norm(r[0]) + norm(r[1]), [])
                                                if not r[5] or not d["birthDate"] or abs(int(r[5][:4]) - int(d["birthDate"][:4])) <= 1]
        c = [d for d in c if y <= d["draftYear"] <= y + 3]
        return min(c, key=lambda d: d["draftYear"]) if c else None

    def career(pid, y):
        i, t = pm.IDX.get((y - 1) * 10000 + y), 0.0
        for k in range(1, H + 1):
            if i is None or i + k >= len(pm.SEASONS) or pm.SEASONS[i + k] > pm.LAST_FULL:
                return None
            r = panel.get(pid, {}).get(pm.SEASONS[i + k])
            t += max(0.0, r["ps82"]) if r else 0.0
        return t

    def rows_of(y, which):                             # which: 9 = midterm rank, 10 = final rank
        out = []
        for c, l in C.get(str(y), {}).items():
            for r in l:
                if not r[which]:
                    continue
                m = drafted(r, y)
                done = career(m["playerId"], y) if m and m.get("playerId") else (0.0 if career(0, y) is not None else None)
                out.append(dict(y=y, c=int(c), rank=int(r[which]), name=f"{r[1]} {r[0]}", last=r[0], pos="G" if c in "34" else r[2] or "F", h=r[3], w=r[4], b=r[5],
                                nat=r[6], club=nice(r[7]), lg=r[8], out=done, hand=r[11] if len(r) > 11 and r[11] in ("L", "R") else None,
                                pick=m["overallPickNumber"] if m and m["draftYear"] == y else None, by=m["triCode"] if m and m["draftYear"] == y else None))
        return out

    years = [int(y) for y in C]
    past = {y: rows_of(y, 9) for y in years}
    train = [r for y in years for r in past[y] if r["out"] is not None]
    tested = sorted({r["y"] for r in train if r["y"] > 2008})
    res, pool = [], []
    for y in tested:
        te = [r for r in past[y]]
        b = fit([r for r in train if r["y"] != y])
        for r in te:
            r["v"] = float(np.exp(np.array(feats(r)) @ b))
        te.sort(key=lambda r: -r["v"])
        pool += [(k + 1, r) for k, r in enumerate(te)]
        real = [career(d["playerId"], y) or 0.0 for d in D if d["draftYear"] == y and d["overallPickNumber"] <= 32 and d.get("playerId")]
        res.append((sum(r["out"] for r in te[:32]), sum(r["v"] for r in te[:32]), sum(real)))
    b = fit(train)
    # ten-season value by actual pick (same seasons, same measure), to say which pick a player is worth
    dr = [(d["overallPickNumber"], career(d["playerId"], d["draftYear"]) or 0.0) for d in D if 2005 <= d["draftYear"] <= 2016 and d.get("playerId") and d["overallPickNumber"] <= 224]
    lp = np.log([p for p, _ in dr])
    q = np.linalg.lstsq(np.column_stack([np.ones(len(lp)), lp, lp * lp]), np.array([v for _, v in dr]), rcond=None)[0]
    worth = [float(q @ [1, math.log(p), math.log(p) ** 2]) for p in range(1, 225)]
    best = len(worth)
    for i in range(1, len(worth)):                     # the curve only falls
        worth[i] = min(worth[i], worth[i - 1])
    as_pick = lambda v: next((i + 1 for i, x in enumerate(worth) if x <= v), best)
    # what became of players at about each place on the past boards (more drafts are in for where they were picked than for careers)
    for y in years:
        if y not in tested and past[y]:
            for r in past[y]:
                r["v"] = float(np.exp(np.array(feats(r)) @ b))
            pool += [(k + 1, r) for k, r in enumerate(sorted(past[y], key=lambda r: -r["v"]))]
    pool.sort(key=lambda x: x[0])
    ks = [k for k, _ in pool]

    def near(k):
        w = max(1, round(0.22 * k))
        q = [r for _, r in pool[bisect.bisect_left(ks, k - w):bisect.bisect_right(ks, k + w)]]
        done, picks = [r["out"] for r in q if r["out"] is not None], sorted(r["pick"] or 999 for r in q)
        at = lambda f: picks[min(len(picks) - 1, int(f * len(picks)))]
        return {"reg": round(sum(v >= 10 for v in done) / len(done), 3), "star": round(sum(v >= 50 for v in done) / len(done), 3),
                "lo": at(0.2), "hi": at(0.8), "drafted": round(sum(p < 999 for p in picks) / len(picks), 2)}

    now = dt.datetime.now(dt.timezone.utc)
    coming = now.year + (1 if now.month >= 8 else 0)
    ST = background(coming)
    wf = RAW / "draft_watch.json"                       # the grade he had in October, next to where he's ranked now
    OCT = {(norm(r[0]), r[5]): (r[9], r[10]) for r in (json.loads(wf.read_text()).get(str(coming)) or [])} if wf.exists() else {}      # and the college he'd picked by then

    def board(y, which, n):
        l = rows_of(y, which)
        for r in l:
            r["v"] = float(np.exp(np.array(feats(r)) @ b))
        l.sort(key=lambda r: -r["v"])
        return [dict(n=k + 1, name=r["name"], pos=r["pos"], list=CATS[r["c"]], rank=r["rank"], age=round(age(r), 1), h=r["h"], w=r["w"], nat=r["nat"],
                     club=r["club"], lg=league(r["lg"]), v=round(r["v"], 1), eq=as_pick(r["v"]), **near(k + 1), pick=r["pick"], by=r["by"],
                     **({"hand": r["hand"]} if r["hand"] else {}), **({"g": OCT[w][0], **({"col": q} if (q := college(OCT[w][1])) else {})} if (w := (norm(r["last"]), r["b"])) in OCT else {}), **({"st": ST[q]["st"]} if (q := f"{norm(r['name'])}|{r['b']}") in ST else {})) for k, r in enumerate(l[:n])]      # shoots/catches, when Central Scouting gives it

    # a list counts once both groups of skaters are ranked on it: one published hours before the others, or an empty one put up early, isn't a board
    have = lambda k: all(sum(1 for r in C.get(str(coming), {}).get(c, []) if r[k]) >= 30 for c in "12")
    which = 10 if have(10) else 9
    cur = C[str(coming)] if have(which) else {}
    if not cur and C.get(str(coming)):
        print("only part of the list is out:", {c: sum(1 for r in l if r[9] or r[10]) for c, l in C[str(coming)].items()})
    watch, graded = ([], {}) if cur else watching(coming, ST)
    out = {"generated_utc": now.strftime("%Y-%m-%dT%H:%MZ"), "year": coming,
           "status": "waiting" if not cur else "final" if which == 10 else "midterm",
           "test": {"years": [tested[0], tested[-1]], "board32": round(float(np.mean([x[0] for x in res]))), "said32": round(float(np.mean([x[1] for x in res]))),
                    "teams32": round(float(np.mean([x[2] for x in res]))), "beat": sum(x[0] > x[2] for x in res), "players": len(train)},
           "board": board(coming, which, 256) if cur else [], "watch": watch, "graded": graded,
           "last": {"year": coming - 1, "board": board(coming - 1, 9, 64)}}
    OUT.write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False))
    print("to watch", len(watch), graded, "| with a background", sum("st" in x for x in watch + out["board"]))
    print(out["status"], out["test"], [round(worth[i - 1], 1) for i in (1, 2, 5, 10, 32, 100)])
    for r in (out["board"] or out["last"]["board"])[:32]:
        print(r["n"], r["name"], r["pos"], r["list"], r["rank"], r["v"], r["eq"], r["reg"], r["star"], (r["lo"], r["hi"]), r["pick"], r["by"])


if __name__ == "__main__":
    main()
