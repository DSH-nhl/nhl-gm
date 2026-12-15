"""Player contracts from Wikipedia (free, CC BY-SA).

1. Wikidata links each NHL.com player id (property P3522) to the player's
   English Wikipedia article.
2. For every player on a team's roster, prospect list or minor-league list,
   the article's plain text is downloaded (MediaWiki API) and searched for
   the most recent contract sentence, e.g. "On July 1, 2025, he signed a
   four-year, $18 million contract", "...an average annual value of $4.5
   million", or "...a three-year, entry-level contract".
3. Cap hit (AAV) = total / years (or the stated AAV). The contract's first
   season comes from the signing date (July-September: that season; October-
   December: the next one; January-June: the season starting that July), so
   its last season and the years left follow.

Contracts that would already have expired are dropped as out of date.
Entry-level deals without a dollar figure get the standard maximum cap hit.

Runs in GitHub Actions (weekly). Writes data/derived/contracts.json.
"""
import concurrent.futures as cf
import datetime as dt
import gzip
import json
import pathlib
import re
import time
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
HIST = ROOT / "data" / "raw" / "history"
OUT = ROOT / "data" / "derived" / "contracts.json"
UA = {"User-Agent": "nhl-gm fan project (https://github.com/DSH-nhl/nhl-gm; non-commercial)"}
CUR_START = 2026                    # the 2026-27 season
ELC_CAP_HIT = 0.975                 # $M: entry-level maximum, used when no figure is given
DEBUG = False

NUM = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8}
MONTHS = {m: i for i, m in enumerate(["january", "february", "march", "april", "may", "june", "july",
                                      "august", "september", "october", "november", "december"], start=1)}
YEARS_RE = r"(?P<years>\d|one|two|three|four|five|six|seven|eight)[- ]year"
MONEY_RE = r"\$\s?(?P<amt>[\d.,]+)\s*(?P<unit>million|thousand|m\b|k\b)?"
DATE_RE = re.compile(r"(?P<month>January|February|March|April|May|June|July|August|September|October|November|December)"
                     r"(?:\s+(?P<day>\d{1,2}))?,?\s+(?P<year>20\d\d)")
YEAR_RE = re.compile(r"\b(20[0-3]\d)\b")


def get(url, tries=4):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                return json.load(r)
        except Exception:  # noqa: BLE001
            if i == tries - 1:
                raise
            time.sleep(3 * (i + 1))


def wikidata_titles():
    q = """SELECT ?nhl ?title WHERE { ?item wdt:P3522 ?nhl .
      ?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> ; schema:name ?title . }"""
    d = get("https://query.wikidata.org/sparql?format=json&query=" + urllib.parse.quote(q))
    out = {}
    for b in d["results"]["bindings"]:
        try:
            out[int(b["nhl"]["value"])] = b["title"]["value"]
        except ValueError:
            pass
    return out


def article_text(title):
    d = get("https://en.wikipedia.org/w/api.php?action=query&prop=extracts|revisions&rvprop=timestamp"
            "&explaintext=1&exsectionformat=plain&redirects=1&format=json&titles=" + urllib.parse.quote(title))
    pages = d.get("query", {}).get("pages", {})
    for p in pages.values():
        rev = (p.get("revisions") or [{}])[0].get("timestamp")
        return p.get("extract") or "", rev
    return "", None


def money(m):
    amt = float(m.group("amt").replace(",", "").rstrip("."))
    unit = (m.group("unit") or "").lower()
    if unit in ("million", "m"):
        return amt
    if unit in ("thousand", "k"):
        return amt / 1000
    return amt / 1e6 if amt > 1000 else amt          # "$775,000" -> 0.775


def sentences(text):
    out = []
    for para in text.split("\n"):
        para = re.sub(r"\s+", " ", para).strip()
        if para:
            out += re.split(r"(?<=[.!?])\s+(?=[A-Z\"'])", para)
    return out


def find_contracts(text):
    """All contract mentions as dicts, in article order."""
    sents = sentences(text)
    found = []
    last_date, last_i = None, -9
    for i, s in enumerate(sents):
        dm = DATE_RE.search(s)
        if dm:
            last_date, last_i = (int(dm.group("year")), MONTHS[dm.group("month").lower()]), i
        else:
            ym = YEAR_RE.findall(s)
            if ym and ("contract" not in s.lower()):
                last_date, last_i = (int(ym[-1]), None), i
        low = s.lower()
        # sentences about relatives, teammates or someone else's deal
        if re.search(r"\b(brother|sister|father|son|cousin|uncle|nephew|teammate|agent|coach|wife)\b", low):
            continue
        if "contract" not in low and "extension" not in low and " deal" not in low and " pact" not in low:
            continue
        if not re.search(r"sign|agree|re-sign|extension|inked", low):
            continue
        ym = re.search(YEARS_RE, low)
        years = None
        if ym:
            y = ym.group("years")
            years = int(y) if y.isdigit() else NUM.get(y)
        aav = None
        am = re.search(r"(?:average annual (?:value|salary)|annual average|AAV|cap hit|cap charge)[^$]{0,30}" + MONEY_RE, s, re.I) \
            or re.search(MONEY_RE + r"\s*(?:per (?:season|year)|annually|a (?:season|year)|AAV|average annual)", s, re.I)
        if am:
            aav = money(am)
        total = None
        for mm in re.finditer(MONEY_RE, s, re.I):
            if am and am.start("amt") - 3 <= mm.start() <= am.start("amt"):
                continue
            v = money(mm)
            if v and (total is None):
                total = v
        elc = "entry-level" in low or "entry level" in low
        if not years and not elc:
            continue
        date = last_date if i - last_i <= 2 else None
        if dm:
            date = (int(dm.group("year")), MONTHS[dm.group("month").lower()])
        else:
            ys = YEAR_RE.findall(s)
            if ys:
                guess = 7 if re.search(r"off-?season|summer|free agen|july", low) else None
                date = (int(ys[0]), guess)
        if years and total and not aav:
            # a stated total is for the whole term unless it's clearly per year
            per_year = re.search(r"per (season|year)|annually|a year", low)
            aav = total if per_year or total <= 1.5 and years == 1 else total / years
        if elc and aav is None:
            aav = ELC_CAP_HIT
            years = years or 3
        if not years or years > 8 or (aav is not None and (aav > 25 or aav < 0.4)):
            continue
        ext = "extension" in low or "extend" in low
        found.append({"years": years, "aav": round(aav, 3) if aav else None, "date": date, "elc": elc,
                      "ext_kw": ext, "pos": i, "text": s[:220]})
    return found


def start_season(date, extension=False):
    """First season (start year) of a contract signed on `date`. An extension
    signed from July on starts the next July (the current deal still has a
    season to run); anything else signed from July on starts that season, and
    anything signed January-June starts that July."""
    if not date:
        return None
    y, m = date
    if m is not None and m >= 7 and extension:
        return y + 1
    return y


def best_contract(found):
    """The contract in force this season (latest signed one covering it), plus
    a later extension if one has been signed. None if nothing current."""
    good = []
    dated = sorted([c for c in found if c["date"]], key=lambda c: (c["date"][0], c["date"][1] or 6, c["pos"]))
    prev_end = None
    for c in dated:
        base = c["date"][0]
        if prev_end is not None and c.get("ext_kw") and prev_end >= base:
            st = prev_end + 1                        # an extension starts when the current deal ends
        elif prev_end is not None and prev_end < base:
            st = base
        else:
            st = start_season(c["date"], c.get("ext_kw"))
        end = st + c["years"] - 1                    # start year of the last season
        prev_end = end
        if end < CUR_START:
            continue
        good.append(dict(c, start=st, end=end))
    if not good:
        return None
    key = lambda c: (c["date"][0], c["date"][1] or 6, c["pos"])
    good.sort(key=key)
    now = [c for c in good if c["start"] <= CUR_START <= c["end"]]
    cur = now[-1] if now else None
    later = [c for c in good if c["start"] > CUR_START]
    nxt = later[-1] if later else None
    if cur and nxt:
        return dict(cur, ext=nxt)
    return cur or dict(nxt, future_only=True)


def main():
    players = json.loads(gzip.decompress((HIST / "players.json.gz").read_bytes()))
    act = HIST / "active.json.gz"
    if act.exists():
        players.update(json.loads(gzip.decompress(act.read_bytes())))
    rosters = json.loads((HIST / "rosters.json").read_text())["teams"]
    want = {i for t in rosters.values() for i in t["roster"] + t["prospects"]}
    for k, p in players.items():
        if p.get("team") in rosters and p.get("active") and any(
                s["league"] == "NHL" and s["season"] >= 20252026 for s in p["seasons"]):
            want.add(int(k))
    titles = wikidata_titles()
    print("wikidata links", len(titles), "| players wanted", len(want),
          "| with article", sum(1 for i in want if i in titles), flush=True)

    out = {}
    todo = [(pid, titles[pid]) for pid in sorted(want) if pid in titles]

    misses = []
    texts = {}

    def work(item):
        pid, title = item
        try:
            text, rev = article_text(title)
        except Exception as e:  # noqa: BLE001
            return pid, title, None, None
        c = best_contract(find_contracts(text))
        if DEBUG and not c:
            texts[pid] = [x[:200] for x in sentences(text) if re.search(r"contract|extension|deal", x, re.I)][-4:]
        return pid, title, c, rev

    with cf.ThreadPoolExecutor(max_workers=4) as ex:
        for n, (pid, title, c, rev) in enumerate(ex.map(work, todo)):
            if c:
                rec = {"aav": c["aav"], "years": c["years"], "start": c["start"], "end": c["end"],
                       "elc": c["elc"], "signed": f'{c["date"][0]}-{c["date"][1] or 0:02d}',
                       "wiki": title, "text": c["text"][:200]}
                if c.get("future_only"):
                    rec["future_only"] = True        # only a deal starting later was found
                if c.get("ext"):
                    e = c["ext"]
                    rec["ext"] = {"aav": e["aav"], "years": e["years"], "start": e["start"], "end": e["end"],
                                  "signed": f'{e["date"][0]}-{e["date"][1] or 0:02d}'}
                out[str(pid)] = rec
            elif DEBUG and len(misses) < 60 and rev is not None:
                misses.append(pid)
            if n % 200 == 0:
                print(" ", n, "/", len(todo), flush=True)
    if DEBUG:
        for pid in misses[:40]:
            print("MISS", pid, titles.get(pid), texts.get(pid))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({
        "generated_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
        "source": "English Wikipedia articles (CC BY-SA 4.0), linked via Wikidata P3522",
        "players_wanted": len(want), "with_article": len(todo), "contracts": out}, indent=0))
    print("contracts found", len(out), "of", len(want), "players")


if __name__ == "__main__":
    import sys
    DEBUG = "--debug" in sys.argv
    main()
