"""The last three seasons and the tournaments of the players in the coming draft, from their Wikipedia articles (CC BY-SA).

The NHL's own records start when a player is drafted, and no free source has statistics for a whole class. Wikipedia has an article
with a career table for most names at the top of one. So: look for an article under the player's name, count it as his only when it
gives his birth date, and read its "Career statistics" tables. Everyone else stays blank.

Runs in GitHub Actions (draft.yml). Writes data/derived/draft_stats.json: {year, read, players: {"firstlast|birth date": {t: title,
o: [[start year, league, club, games, goals, assists], ...], i: [[year, tournament, country, games, goals, assists], ...],
c: letters and awards as in leaders.json}}}; goalies' lines are games, wins, losses, save pct x 1000 (or null).
`python pipeline/draft_stats.py test 2026` reads a past class instead and checks it against the NHL's records of the men drafted.
"""
import concurrent.futures as cf
import datetime as dt
import gzip
import json
import re
import sys
import urllib.parse
from html.parser import HTMLParser

from contracts import HIST, ROOT, article_text, get, norm_name

OUT = ROOT / "data" / "derived" / "draft_stats.json"
API = "https://en.wikipedia.org/w/api.php?format=json&formatversion=2&redirects=1&action="
EVENT = [(r"^(WJC|WJ|U20|WJC-?20|WJC ?U20)$", "World Juniors"), (r"^(WJC-?18|U18|WC-?18|WJC ?U18|U18 ?WC)$", "U18 Worlds"), (r"^(HG18|HGC|IH18|HG|HLINKA.*|IMH)$", "Hlinka Gretzky Cup"),
         (r"^(U17|WHC-?17|WJC-?17|U17HC)$", "World U17 Challenge"), (r"^(WJAC.*|WJ18)$", "World Junior A Challenge"), (r"^WC$", "World Championship"), (r"^(OG|OLY)$", "Olympics")]
LG = {"J20": "J20 Nationell", "J18 Allsv": "J18 Nationell", "QMAAA": "QM18AAA", "Allsv": "HockeyAllsvenskan", "HA": "HockeyAllsvenskan", "Jr. A SM-liiga": "U20 SM-sarja", "B1G": "NCAA", "HE": "NCAA", "NCHC": "NCAA", "CCHA": "NCAA",
      "ECAC": "NCAA", "AHA": "NCAA", "HEA": "NCAA", "Big Ten": "NCAA", "B10": "NCAA"}


class Page(HTMLParser):
    """The tables of a page as lists of rows of (rowspan, colspan, text), each with the heading it stands under."""

    def __init__(self):
        super().__init__()
        self.tables, self.stack, self.head, self.inh, self.skip, self.cell = [], [], "", None, 0, None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        n = lambda k: int(re.sub(r"\D", "", a.get(k) or "1") or 1)
        if tag in ("style", "script", "sup"):
            self.skip += 1
        elif tag in ("h2", "h3", "h4"):
            self.inh = ""
        elif tag == "table":
            self.stack.append((self.head, []))
        elif tag == "tr" and self.stack:
            self.stack[-1][1].append([])
        elif tag in ("td", "th") and self.stack and self.stack[-1][1]:
            self.cell = [n("rowspan"), n("colspan"), ""]
            self.stack[-1][1][-1].append(self.cell)

    def handle_endtag(self, tag):
        if tag in ("style", "script", "sup"):
            self.skip = max(0, self.skip - 1)
        elif tag in ("h2", "h3", "h4") and self.inh is not None:
            self.head, self.inh = self.inh.strip(), None
        elif tag in ("td", "th"):
            self.cell = None
        elif tag == "table" and self.stack:
            self.tables.append(self.stack.pop())

    def handle_data(self, d):
        if self.skip:
            return
        if self.inh is not None:
            self.inh += d
        elif self.cell:
            self.cell[2] += d


def grid(rows):
    """Rowspans and colspans filled in."""
    out, hang = [], {}
    for row in rows:
        line, cells, c = [], list(row), 0
        while cells or any(k >= c for k in hang):
            if c in hang:
                n, x = hang.pop(c)
                line.append(x)
                if n > 1:
                    hang[c] = (n - 1, x)
                c += 1
                continue
            if not cells:
                line.append("")
                c += 1
                continue
            r, w, x = cells.pop(0)
            x = re.sub(r"\s+", " ", x).strip()
            for _ in range(min(w, 40)):
                line.append(x)
                if r > 1:
                    hang[c] = (r - 1, x)
                c += 1
        # what hangs over this row was put back with one row less; anything set in this row starts with the next
        out.append(line)
    return out


num = lambda x: (lambda m: float(m.group(0)) if m else None)(re.search(r"\d*\.?\d+", (x or "").replace(",", "")))


def career(page):
    """([season rows], [tournament rows]) of an article's html, or None when it has no career table."""
    p = Page()
    p.feed(page)
    seasons, events = [], []
    for head, rows in p.tables:
        g = grid(rows)
        h = next((i for i, r in enumerate(g[:4]) if "GP" in r and any(re.match(r"(Season|Year)$", x) for x in r[:3])), None)
        if h is None:
            continue
        H = g[h]
        at = lambda *names: next((i for i, x in enumerate(H) if x in names), None)
        gp, intl = H.index("GP"), at("Event", "Comp", "Comp.", "Competition") is not None
        goalie = at("SV%", "SV %", "Sv%") is not None or "GAA" in H
        cut = next((i for i in range(gp + 1, len(H)) if H[i] in ("GP", "")), len(H))          # the regular season's columns
        col = lambda *names: next((i for i in range(gp, cut) if H[i] in names), None)
        cols = [gp, col("W"), col("L"), col("SV%", "SV %", "Sv%")] if goalie else [gp, col("G"), col("A")]
        when, team, lg = at("Season", "Year"), at("Team", "Club"), at("League", "Event", "Comp", "Comp.", "Competition")
        if None in (when, team, lg) or None in cols[:3]:
            continue
        for r in g[h + 1:]:
            m = re.match(r"(20[012]\d)(?:[–\-/](\d\d(?:\d\d)?))?", r[when] if len(r) > when else "")
            if not m or len(r) <= max(c for c in cols if c is not None):
                continue
            v = [num(r[c]) if c is not None else None for c in cols]
            if not v[0]:
                continue
            line = [int(v[0])] + [int(x or 0) for x in v[1:3]]
            if goalie:
                line.append(None if v[3] is None else round(v[3] * 1000) if v[3] <= 1 else round(v[3] * 10) if v[3] <= 100 else round(v[3]))
            if intl:
                ev = next((n for rx, n in EVENT if re.match(rx, r[lg].upper().replace("–", "-").strip())), None)
                if ev:
                    events.append([int(m.group(1)), ev, r[team]] + line)
            else:
                seasons.append([int(m.group(1)), LG.get(r[lg], r[lg]), r[team]] + line)
    return (seasons, events) if seasons or events else None


def born(wt):
    m = re.search(r"birth[ _-]date(?: and age)?[^{}\n]{0,40}?\|\s*(?:[dm]f\s*=\s*\w+\s*\|\s*)?(\d{4})\s*\|\s*(\d{1,2})\s*\|\s*(\d{1,2})", wt, re.I)
    return f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}" if m else None


def titles(people):
    """{key: article title} for (key, first, last, birth date). An article is his only when its birth date is his."""
    ask = {}
    for k, f, l, b in people:
        for t in (f"{f} {l}", f"{f} {l} (ice hockey)", f"{f} {l} (ice hockey, born {b[:4]})"):
            ask.setdefault(t, []).append((k, b))
    out, T = {}, list(ask)

    def read(ts):
        d = get(API + "query&prop=revisions&rvprop=content&rvslots=main&titles=" + urllib.parse.quote("|".join(ts)))["query"]
        back = {}
        for m in (d.get("normalized") or []) + (d.get("redirects") or []):
            back.setdefault(m["to"], []).append(m["from"])
        res = []
        for pg in d.get("pages") or []:
            if pg.get("missing"):
                continue
            b = born(pg["revisions"][0]["slots"]["main"]["content"])
            names, todo = [], [pg["title"]]
            while todo:
                n = todo.pop()
                names.append(n)
                todo += back.get(n, [])
            res.append((pg["title"], b, names))
        return res
    for i in range(0, len(T), 45):
        for title, b, names in read(T[i:i + 45]):
            for n in names:
                for k, want in ask.get(n, []):
                    if b and b == want:
                        out[k] = title
    # the lists are in capitals ("DUPONT"), so a name with a capital inside or an accent needs a search
    left = [x for x in people if x[0] not in out]

    def search(x):
        k, f, l, b = x
        q = " ".join(f"intitle:{w}" for w in re.split(r"[ \-']", f"{f} {l}") if len(w) > 1)
        try:
            hits = [h["title"] for h in get(API + "query&list=search&srlimit=5&srsearch=" + urllib.parse.quote(q + " hockey"))["query"]["search"]]
            return k, next((t for t, bb, _ in (read(hits) if hits else []) if bb == b), None)
        except Exception:  # noqa: BLE001
            return k, None
    with cf.ThreadPoolExecutor(3) as ex:
        for k, t in ex.map(search, left):
            if t:
                out[k] = t
    return out


def read_class(people):
    """{key: {t, o, i, c}} for [(key, first, last, birth date)]."""
    import leaders
    found, out = titles(people), {}
    births = {k: b for k, _, _, b in people}

    def one(x):
        k, t = x
        try:
            page = get(API + "parse&prop=text&page=" + urllib.parse.quote(t))["parse"]["text"]
            c = career(page)
            text = article_text(t)[0]
        except Exception as e:  # noqa: BLE001
            print("  failed", t, type(e).__name__, flush=True)
            return k, None
        s, ev = c or ([], [])
        rec = {"birth": births[k], "seasons": [dict(season=y * 10001 + 1, team=tm, gamesPlayed=l[0], type=2, league=lg) for y, lg, tm, *l in s]}
        ch = [f[:3] for f in leaders.tidy(leaders.facts(text, None), rec)]
        return k, {"t": t, **({"o": s} if s else {}), **({"i": ev} if ev else {}), **({"c": ch} if ch else {})}
    with cf.ThreadPoolExecutor(3) as ex:
        for k, v in ex.map(one, found.items()):
            if v:
                out[k] = v
    return out


def key(first, last, birth):
    return f"{norm_name(first + last)}|{birth}"


def people_of(year, top):
    """The class: Central Scouting's ranked lists when they're out (the first `top` of each list), else its October watch list (A, B and C)."""
    C = json.loads((HIST / "cs_rankings.json").read_text()).get(str(year)) or {}
    nice = lambda s: re.sub(r"(^|[ \-'])(\w)", lambda m: m.group(1) + m.group(2).upper(), s.lower())
    out = []
    for c, l in C.items():
        for r in l:
            n = r[9] or r[10]
            if n and int(n) <= top[c in "34"] and r[5]:
                out.append((key(r[1], r[0], r[5]), nice(r[1]), nice(r[0]), r[5]))
    wf = HIST / "draft_watch.json"
    if not out and wf.exists():
        for r in json.loads(wf.read_text()).get(str(year)) or []:
            if r[9] in ("A", "B", "C"):
                out.append((key(r[1], r[0], r[5]), nice(r[1]), nice(r[0]), r[5]))
    return out


def test(year):
    P = json.loads(gzip.decompress((HIST / "players.json.gz").read_bytes()))
    D = [d for d in json.loads((HIST / "draft.json").read_text()) if d["draftYear"] == year and d.get("playerId")]
    people = [(key(d["firstName"], d["lastName"], d["birthDate"]), d["firstName"], d["lastName"], d["birthDate"]) for d in D]
    got = read_class(people)
    bands, same, off, miss, none = {}, 0, [], [], []
    TL = {"WJC-20": "World Juniors", "WJC-18": "U18 Worlds", "Hlinka Gretzky Cup": "Hlinka Gretzky Cup", "WHC-17": "World U17 Challenge"}
    for d, x in zip(D, people):
        b = bands.setdefault((d["overallPickNumber"] - 1) // 32 + 1, [0, 0, 0])
        b[0] += 1
        g = got.get(x[0])
        b[1] += bool(g)
        b[2] += bool(g and g.get("o"))
        if not g or not g.get("o"):
            if d["overallPickNumber"] <= 32:
                none.append(f"{d['overallPickNumber']} {d['firstName']} {d['lastName']}{' (article, no table)' if g else ''}")
            continue
        rec = P.get(str(d["playerId"])) or {"seasons": []}
        for y, lg, tm, *l in g["o"] + g.get("i", []):
            if y < year - 4:
                continue
            want = [s for s in rec["seasons"] if s["type"] in (2,) and (s["season"] // 10000 == y if lg not in TL.values() else TL.get(s["league"]) == lg and s["season"] // 10000 in (y, y - 1))]
            hit = any((s.get("gamesPlayed") or 0) == l[0] and ((s.get("goals") or 0) == l[1] and (s.get("assists") or 0) == l[2] if rec.get("pos") != "G" else True) for s in want)
            if hit:
                same += 1
            elif any(abs((s.get("gamesPlayed") or 0) - l[0]) <= 2 for s in want):
                off.append(f"{d['lastName']} {y} {lg} {tm} {l}")
            else:
                miss.append(f"{d['lastName']} {y} {lg} {tm} {l}")
    print("drafted", len(D), "| by round [drafted, article, career table]:", bands)
    print("lines the same as the NHL's", same, "| a little off", len(off), "| not in the NHL's", len(miss))
    print("off:", "; ".join(off[:25]))
    print("not there:", "; ".join(miss[:25]))
    print("first-rounders without:", "; ".join(none))


def main():
    if len(sys.argv) > 2 and sys.argv[1] == "test":
        return test(int(sys.argv[2]))
    now = dt.date.today()
    year = now.year + (1 if now.month >= 8 else 0)
    people = people_of(year, {False: 224, True: 40})
    if not people:
        print("nobody to look up yet")
        return
    got = read_class(people)
    old = json.loads(OUT.read_text()) if OUT.exists() else {}
    if old.get("year") == year:                          # an article that couldn't be read today keeps what was read before
        for k, v in old["players"].items():
            if k not in got and k in {x[0] for x in people}:
                got[k] = v
    print("class of", year, "| looked up", len(people), "| articles", len(got), "| with seasons", sum(1 for v in got.values() if v.get("o")), "| with a tournament", sum(1 for v in got.values() if v.get("i")))
    for k, v in list(got.items())[:40]:
        print("  ", v["t"], "|", v.get("o", [])[-4:], "|", v.get("i", []), "|", v.get("c", []))
    OUT.write_text(json.dumps({"year": year, "read": now.isoformat(), "source": "English Wikipedia (CC BY-SA)", "players": dict(sorted(got.items()))}, ensure_ascii=False, indent=0))


if __name__ == "__main__":
    main()
