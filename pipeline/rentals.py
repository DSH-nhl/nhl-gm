"""What teams really paid at the last five trade deadlines, and which of the men traded were rentals (their contracts ended that summer).

From Wikipedia's "20xx–yy NHL transactions" pages (CC BY-SA): every trade from January 10 to deadline day, both sides. A man's contract
ended that summer when the next season's page has him signing somewhere as a free agent, or his own article has a new deal starting then
or none past it (the site's contract reader, contracts.py).

Runs in GitHub Actions (oneoff.yml, script rentals). Writes data/raw/history/deadline_trades.json:
[{date, teams: [A, B], got: {A: [items], B: [items]}}], an item is ["p", player id or 0, article title, share of his cap hit kept by the other
team, contract ends that summer: 1, 0 or null, how we know] or ["k", draft year, round, original team or null, conditional 0/1].
rental_check.py sets the game's trades against it.
"""
import concurrent.futures as cf
import datetime as dt
import gzip
import json
import re

from contracts import HIST, TEAMS, article_text, find_contracts, lay_out, merge_found, nhl_games, norm_name, wikidata_titles, wikitext

OUT = HIST / "deadline_trades.json"
DEADLINE = {2022: "2022-03-21", 2023: "2023-03-03", 2024: "2024-03-08", 2025: "2025-03-07", 2026: "2026-03-06"}
ABBR = {v: k for k, v in TEAMS.items()} | {"Arizona Coyotes": "UTA", "Utah Hockey Club": "UTA", "Utah Mammoth": "UTA", "Montréal Canadiens": "MTL"}


def page(y):
    w = wikitext(f"{y - 1}–{y % 100:02d} NHL transactions")
    return re.sub(r"<ref[^>/]*/>|<ref[^>]*>.*?</ref>|<!--.*?-->", "", w, flags=re.S)


def efn(s):
    """Take out footnote templates, and say whether one talks about salary kept (and how much)."""
    out, pct, i = "", 0, 0
    while i < len(s):
        if s[i:i + 5].lower() == "{{efn":
            d, j = 0, i
            while j < len(s):
                if s[j:j + 2] == "{{":
                    d += 1; j += 2; continue
                if s[j:j + 2] == "}}":
                    d -= 1; j += 2
                    if d == 0:
                        break
                    continue
                j += 1
            m = re.search(r"retain\w*[^.]*?(\d{1,2}(?:\.\d+)?)%|(\d{1,2}(?:\.\d+)?)%[^.]*?retain", s[i:j])
            if m:
                pct = float(m.group(1) or m.group(2))
            i = j
            continue
        out += s[i]; i += 1
    return out, pct


def items(cell):
    out = []
    for raw in re.split(r"<br ?/?>|\n", cell):
        if re.match(r"\s*\{\{in5[^}]*\}\}\s*or\b|\s*or\b", raw):
            continue                                          # the other way a conditional pick can come out
        cond = "conditional" in raw.lower()
        kept = re.search(r'title="(\d{1,2}(?:\.\d+)?)%', raw)
        s, pct = efn(raw)
        pct = pct or (float(kept.group(1)) if kept else 0)
        k = re.search(r"(\d)(?:st|nd|rd|th)[- ]round pick in (?:\[\[[^|\]]*\|)?(20\d\d)", s)
        if k:
            o = re.search(r"\[\[([^|\]]+)\|[A-Z]{3}\]\]\s*\d", s)
            out.append(["k", int(k.group(2)), int(k.group(1)), ABBR.get(o.group(1)) if o else None, int(cond)])
            continue
        p = re.search(r"\[\[([^|\]]+)(?:\|[^\]]*)?\]\]", s)
        name = p.group(1) if p else re.sub(r"<[^>]*>|'''.*?'''|\{\{.*?\}\}", "", s).strip(" *'")
        if name and not re.search(r"future considerations|cash", name, re.I):
            out.append(["p", 0, name, pct, None, ""])
    return out


def trades(w, y):
    t, out = w[w.index("==Trades=="):], []
    t = t[:t.index("== Waivers") if "== Waivers" in t else len(t)]
    for row in re.split(r"\n\|-[^\n]*", t):
        d = re.search(r"^\|[^\n]*?((?:January|February|March) \d{1,2}, %d)" % y, row, re.M)
        if not d:
            if re.search(r"To '*\[\[", row) and re.search(r"(?:January|February|March)", row):
                print("  no date read:", row[:200].replace("\n", " "))
            continue
        day = dt.datetime.strptime(d.group(1), "%B %d, %Y").date().isoformat()
        sides = re.findall(r"To '*\[\[([^|\]]+)(?:\|[^\]]*)?\]\]'*\s*(?:\{\{efn.*?\}\}\s*)?(?:<[^>]*>\s*)*?<hr ?/?>(.*?)(?=\n\|\s*(?:valign|align|style|$)|\n\|\s*To '*\[\[|\Z)", row, re.S)
        if len(sides) != 2 or not f"{y}-01-10" <= day <= DEADLINE[y]:
            if len(sides) != 2 and day >= f"{y}-01-10":
                print("  not two sides:", day, row[:160].replace("\n", " "))
            continue
        a, b = (ABBR.get(s[0]) for s in sides)
        if not a or not b:
            print("  which team?", day, sides[0][0], sides[1][0]); continue
        out.append({"date": day, "teams": [a, b], "got": {a: items(sides[0][1]), b: items(sides[1][1])}})
    return out


def signed_after(w):
    """{title or name: date} of the free-agent signings on a season's page."""
    s = w[w.index("==Free agency=="):]
    m = re.search(r"\n===? ?(?:Offer sheets|Imports|Trades)", s)
    out = {}
    for row in re.split(r"\n\|-[^\n]*", s[:m.start()] if m else s):
        d, n = re.search(r"([A-Z][a-z]+ \d{1,2}, 20\d\d)", row), re.search(r"\{\{\s*sortname\s*\|([^|}]*)\|([^|}]*)(?:\|([^|}]*))?", row, re.I)
        if d and n:
            for k in (norm_name(f"{n.group(1)}{n.group(2)}"), norm_name(n.group(3) or "")):
                if k:
                    out.setdefault(k, d.group(1))
    return out


def main():
    P = json.loads(gzip.decompress((HIST / "players.json.gz").read_bytes()))
    act = HIST / "active.json.gz"
    if act.exists():
        P.update(json.loads(gzip.decompress(act.read_bytes())))
    ids = {t: i for i, t in wikidata_titles().items()}
    by_name = {}
    for k, p in P.items():
        by_name.setdefault(norm_name(p["first"] + p["last"]), []).append(int(k))
    pages = {y: page(y) for y in range(2022, 2028)}
    allt, people = [], {}
    for y in DEADLINE:
        fa = signed_after(pages[y + 1])
        l = trades(pages[y], y)
        print(y, "trades", len(l), "| free agents signed the next summer", len(fa))
        for t in l:
            for side in t["got"].values():
                for x in side:
                    if x[0] != "p":
                        continue
                    nm = norm_name(x[2])
                    c = [i for i in by_name.get(nm, []) if any(s["season"] in (y * 10000 - 10000 + y, y * 10000 - 20000 + y - 1) for s in P[str(i)]["seasons"])]
                    x[1] = ids.get(x[2]) or (c[0] if len(c) == 1 else 0)
                    if nm in fa:
                        x[4], x[5] = 1, "signed " + fa[nm]
                    elif x[1]:
                        people.setdefault(x[1], []).append((y, x))
        allt += l

    def deals(i):
        t = next((t for t, k in ids.items() if k == i), None) or people[i][0][1][2]
        try:
            p = P.get(str(i)) or {}
            return i, lay_out(merge_found(find_contracts(article_text(t)[0], p.get("last")), []), p.get("birth"), nhl_games(p))
        except Exception:  # noqa: BLE001
            return i, []
    with cf.ThreadPoolExecutor(4) as ex:
        for i, l in ex.map(deals, people):
            for y, x in people[i]:
                new = [c for c in l if c["start"] == y]
                on = [c for c in l if c["start"] < y and c["end"] >= y]
                last = [c for c in l if c["start"] < y]
                if new and (new[-1]["date"] or (0,))[0] == y:
                    x[4], x[5] = 1, f"new deal {new[-1]['date']} x{new[-1]['years']}"
                elif on:
                    x[4], x[5] = 0, f"deal to {on[-1]['end'] + 1}"
                elif last and last[-1]["end"] == y - 1 and not any(c["start"] > y for c in l):
                    x[4], x[5] = 1, "his last deal read ends then"
                elif new:
                    x[4], x[5] = 1, f"deal from {y}"
    n = [x for t in allt for s in t["got"].values() for x in s if x[0] == "p"]
    print("men traded", len(n), "| no id", sum(not x[1] for x in n), "| ended", sum(x[4] == 1 for x in n), "| didn't", sum(x[4] == 0 for x in n), "| unknown", sum(x[4] is None for x in n))
    for d in ("2023-02-17", "2024-03-06", "2025-03-05", "2023-02-23"):
        for t in allt:
            if t["date"] == d:
                print(json.dumps(t, ensure_ascii=False))
    OUT.write_text("[\n" + ",\n".join(json.dumps(t, ensure_ascii=False, separators=(",", ":")) for t in allt) + "\n]")


if __name__ == "__main__":
    main()
