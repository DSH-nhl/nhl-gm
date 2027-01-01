"""Facts about a young player's character, from Wikipedia (CC BY-SA): the letters he has worn and the league awards given
for sportsmanship, leadership, community work and school.

Nobody publishes free, checked reports on what players are like, and the site doesn't make any up about real people. What can be
looked up is who was trusted with a letter and who won the junior leagues' character awards, so that's what this reads:
every sentence with "captain" or one of those awards in the English articles of prospects and players under 26.

Also his tournaments for his country from the article's own table: the NHL's records miss some (Gavin McKenna's 20 points at the 2024
U18 Worlds). careers.py adds those the NHL doesn't have.

Runs in GitHub Actions (leaders.yml, weekly). Writes data/derived/leaders.json:
{id: [[kind, where or what, start year of the season (a tournament: the year), the sentence, cut short], ...]}, kinds C (captain),
A (alternate), W (award); and "intl": {id: [[season's start year, tournament, country, his line], ...]}.
"""
import concurrent.futures as cf
import datetime as dt
import gzip
import json
import re

from contracts import HIST, ROOT, YEAR_RE, article_text, sentences, wikidata_titles

OUT = ROOT / "data" / "derived" / "leaders.json"
AWARDS = [
    (r"Mickey Renaud", "OHL's Mickey Renaud Captain's Trophy (leadership)"), (r"William Hanley", "OHL's most sportsmanlike player"),
    (r"Brad Hornung", "WHL's most sportsmanlike player"), (r"Dan Snyder Memorial", "OHL's humanitarian of the year"),
    (r"Doug Wickenheiser", "WHL's humanitarian of the year"), (r"Bobby Smith Trophy", "OHL's scholastic player of the year"),
    (r"Daryl K\.? ?\(?Doc\)? Seaman", "WHL's scholastic player of the year"), (r"Marcel Robert", "QMJHL's best student-athlete"),
    (r"Paul Dumont", "QMJHL's personality of the year"), (r"Karcher|Humanitarian of the Year", "humanitarian of the year"),
    (r"Scholastic Player of the Year", "scholastic player of the year"), (r"most sportsmanlike", "most sportsmanlike player in his league"),
    (r"Yanick Dupr", "AHL's Yanick Dupré award (community service)"), (r"Fred T\. Hunt", "AHL's Fred T. Hunt award (sportsmanship, determination)"),
]
CAP = re.compile(r"\b(?P<k>co-|alternate |assistant )?captain(?:cy|s)?\b(?!['’]s)", re.I)
DID = re.compile(r"\b(?:named|appointed|selected|announced|served|serving|serves|became|made|elected|voted|chosen|wore|captained|was|as)\b", re.I)
EVENTS = [(r"World Junior A|WJAC", "World Junior A Challenge"), (r"World Junior|WJC|World U20", "World Juniors"), (r"Hlinka", "Hlinka Gretzky Cup"), (r"U-?17|under-17", "World U17 Challenge"),
          (r"U-?18 (?:World )?Champ|World U-?18|under-18|Under-18|IIHF U18|U-?18 tournament", "U18 Worlds"), (r"Youth Olympic", "Youth Olympics"), (r"Winter Olympic|Olympic Games", "Olympics"),
          (r"World Championship", "World Championship"), (r"Top Prospects Game|Prospects Challenge|Canada/Russia|Canada Russia|CHL/NHL", "CHL Top Prospects Game or Prospects Challenge"), (r"Canada Winter Games", "Canada Winter Games")]
NOTC = re.compile(r"captain,? [A-Z][a-zé]+ [A-Z]|team captain [A-Z]")
SEASON = re.compile(r"\b(20[0-3]\d)[–\-/](\d\d)\b")


def year_of(s, before):
    """Start year of the season a sentence is about: a season it names, else its date (July on: that season), else None."""
    m = SEASON.search(s)
    if m and (int(m.group(1)) + 1) % 100 == int(m.group(2)):
        return int(m.group(1))
    m = re.search(r"(January|February|March|April|May|June|July|August|September|October|November|December)(?: \d{1,2})?,? (20[0-3]\d)", s)
    if m:
        return int(m.group(2)) - (1 if m.group(1) in ("January", "February", "March", "April", "May", "June") else 0)
    ys = [int(y) for y in YEAR_RE.findall(s)]
    return ys[0] if ys else before


def club_of(rec, y, s):
    """The club a sentence is about, from the NHL's records of where he played: the one whose name is in the sentence (nearest in time),
    or else the only one he played for in the season that started in y. None when neither is clear."""
    import careers
    l = [(x["season"] // 10000, careers.clean(x["team"]), x.get("gamesPlayed") or 0) for x in (rec or {}).get("seasons", [])
         if x["type"] == 2 and x["league"] not in careers.EVENTS and x["league"] != "NHL" and (x.get("gamesPlayed") or 0) >= 3]
    words = lambda t: [w for w in re.split(r"[ .]+", t) if len(w) > 3 and w not in ("Univ", "State", "North", "South", "Jr", "Academy", "Hockey", "National", "Team", "City", "Saint")]
    hit = [x for x in l if any(re.search(rf"\b{re.escape(w)}\b", s) for w in words(x[1])) and abs(x[0] - y) <= 2]
    if len({x[1] for x in hit}) > 1:
        return None, y                                   # traded that season: which of the two isn't clear
    if hit:
        x = min(hit, key=lambda x: (abs(x[0] - y), -x[2]))
        return x[1], x[0]
    here = {x[1] for x in l if x[0] == y}
    return (here.pop(), y) if len(here) == 1 and not re.search(r"tournament|roster|national|country|Canadian|U\.S\.|\b(?:[4-8]|four|five|six|seven|eight) games", s) else (None, y)


def tidy(raw, rec):
    """One line a letter: where he wore it, by the tournament the sentence names or the club he played for that season. NHL letters
    (data/letters.json has this season's) and sentences that fit neither are left out; C wins over A for the same place and year."""
    b, out = int((rec or {}).get("birth", "2000")[:4]), {}
    for k, what, y, s in raw:
        if k == "W":
            if not any(x[0] == "W" and (x[1] == what or x[2] == y and ("sportsmanlike" in x[1] and "sportsmanlike" in what or "scholastic" in x[1] and "scholastic" in what or "humanitarian" in x[1] and "humanitarian" in what)) for x in out.values()):
                out["W", what, y] = [k, what, y, s]
            continue
        if y is None or y < b + 14 or y > dt.date.today().year or re.search(r"(?i)replaced as|NHL history|franchise history", s):
            continue
        ev = next((n for rx, n in EVENTS if re.search(rx, s)), None)
        what, y = (ev, y) if ev else club_of(rec, y, s)
        if not what or not ev and re.search(r"\bNHL\b|national team|Team (?:Canada|USA|Russia|Sweden|Finland)", s) and "captain" in s and not re.search(r"OHL|WHL|QMJHL|NCAA|season", s):
            continue
        key = ("L", what, y)
        if key not in out or out[key][0] == "A" and k == "C":
            out[key] = [k, what, y, s]
    return sorted(out.values(), key=lambda x: (x[2] or 0))


def facts(text, last):
    out, year = [], None
    for s in sentences(text):
        y = year_of(s, None)
        year = y if y is not None else year
        for rx, what in AWARDS:
            if re.search(rx, s) and not any(f[1] == what for f in out) and not re.search(r"nominee|finalist|nominated", s):
                out.append(["W", what, year, s])
        for m in CAP.finditer(s):
            if NOTC.search(s[m.start():]) or re.search(r"(?i)\b(?:his|whose) (?:\w+ )?(?:father|brother|grandfather|uncle|sister|mother)", s) or not DID.search(s[:m.start()]) and "captained" not in s.lower():
                continue
            out.append(["A" if (m.group("k") or "").strip().lower() in ("alternate", "assistant") else "C", "", year, s])
    return out


def played(title):
    """His tournaments from the article's table, filed like the NHL's: by the season's start year, the country's name the NHL's way."""
    import urllib.parse

    from contracts import get
    from draft_stats import API, career
    c = career(get(API + "parse&prop=text&page=" + urllib.parse.quote(title))["parse"]["text"])
    name = {"United States": "USA", "Czech Republic": "Czechia"}
    return [[y - (ev != "Hlinka Gretzky Cup"), ev, name.get(t, t)] + line for y, ev, t, *line in (c[1] if c else []) if ev in ("World Juniors", "U18 Worlds", "Hlinka Gretzky Cup", "World Championship", "Olympics")]


def main():
    P = json.loads(gzip.decompress((HIST / "players.json.gz").read_bytes()))
    act = HIST / "active.json.gz"
    if act.exists():
        P.update(json.loads(gzip.decompress(act.read_bytes())))
    cur = json.loads((ROOT / "docs" / "data" / "players.json").read_text())["players"]
    want = [p["id"] for p in cur if p["status"] == "prospect" or p["age"] < 26]
    titles = wikidata_titles()
    todo = [(i, titles[i]) for i in want if i in titles]
    old = json.loads(OUT.read_text())["players"] if OUT.exists() else {}
    was = json.loads(OUT.read_text()).get("intl", {}) if OUT.exists() else {}
    out, intl, failed = {}, {}, 0

    def work(x):
        got = []
        for f in (lambda t: article_text(t)[0], played):
            try:
                got.append(f(x[1]))
            except Exception:  # noqa: BLE001
                got.append(None)
        return x[0], got[0], got[1]
    with cf.ThreadPoolExecutor(4) as ex:
        for i, text, ev in ex.map(work, todo):
            if ev or str(i) in was and ev is None:
                intl[str(i)] = ev or was[str(i)]
            if text is None:
                failed += 1
                if str(i) in old:
                    out[str(i)] = old[str(i)]
                continue
            rec = P.get(str(i))
            f = [x[:3] + [x[3][:240]] for x in tidy(facts(text, (rec or {}).get("last")), rec)]
            if f:
                out[str(i)] = f
    OUT.write_text(json.dumps({"read": dt.date.today().isoformat(), "source": "English Wikipedia (CC BY-SA)", "articles": len(todo), "players": out, "intl": intl}, ensure_ascii=False, indent=0))
    print("articles", len(todo), "| failed", failed, "| with a fact", len(out), "| with tournaments", len(intl), flush=True)


if __name__ == "__main__":
    main()
