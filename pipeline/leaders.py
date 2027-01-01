"""Facts about a young player's character, from Wikipedia (CC BY-SA): the letters he has worn and the league awards given
for sportsmanship, leadership, community work and school.

Nobody publishes free, checked reports on what players are like, and the site doesn't make any up about real people. What can be
looked up is who was trusted with a letter and who won the junior leagues' character awards, so that's what this reads:
every sentence with "captain" or one of those awards in the English articles of prospects and players under 26.

Runs in GitHub Actions (leaders.yml, weekly). Writes data/derived/leaders.json:
{id: [[kind, what, start year of the season or null, the sentence, cut short], ...]}, kinds C (captain), A (alternate), W (award).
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
OF = re.compile(r"captain(?:cy)? (?:of|for|with|by) (?:both )?(?:the |their |his |its )?(?P<t>(?:University of |U\.?S\.? |Team )?[A-Z][\w.'’\-]*(?: (?:[A-Z][\w.'’\-]*|de|of|[uU]\d\d|under-\d\d))*)")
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


def facts(text, last):
    out, year = [], None
    for s in sentences(text):
        y = year_of(s, None)
        year = y if y is not None else year
        for rx, what in AWARDS:
            if re.search(rx, s) and not any(f[1] == what for f in out) and not re.search(r"nominee|finalist|nominated", s):
                out.append(["W", what, year, s[:220]])
        for m in CAP.finditer(s):
            if NOTC.search(s[m.start():]) or re.search(r"(?i)\b(?:his|whose) (?:\w+ )?(?:father|brother|grandfather|uncle|sister|mother)", s) or not DID.search(s[:m.start()]) and "captained" not in s.lower():
                continue
            t = OF.search(s[m.start():])
            out.append(["A" if (m.group("k") or "").strip().lower() in ("alternate", "assistant") else "C", t.group("t").strip(" .,") if t else "", year, s[:260]])
    return out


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
    out, failed = {}, 0

    def work(x):
        try:
            return x[0], article_text(x[1])[0]
        except Exception:  # noqa: BLE001
            return x[0], None
    with cf.ThreadPoolExecutor(4) as ex:
        for i, text in ex.map(work, todo):
            if text is None:
                failed += 1
                if str(i) in old:
                    out[str(i)] = old[str(i)]
                continue
            f = facts(text, (P.get(str(i)) or {}).get("last"))
            if f:
                out[str(i)] = f
    OUT.write_text(json.dumps({"read": dt.date.today().isoformat(), "source": "English Wikipedia (CC BY-SA)", "articles": len(todo), "players": out}, ensure_ascii=False, indent=0))
    print("articles", len(todo), "| failed", failed, "| with a fact", len(out), flush=True)


if __name__ == "__main__":
    main()
