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
THROUGH_RE = re.compile(r"(?:through|until|runs? to|expires? after) (?:the )?(?:end of the )?(20[0-3]\d)[–\-/](\d\d)\b", re.I)
BEGIN_RE = re.compile(r"(?:begin|start|commenc|kick)\w*(?: in| with)? (?:the )?(20[0-3]\d)[–\-/](\d\d)\b", re.I)


def season_hints(text):
    """(start, end) season start-years stated in a sentence, e.g. 'through the 2031-32 season'."""
    e = THROUGH_RE.search(text)
    b = BEGIN_RE.search(text)
    ok = lambda m: m and (int(m.group(1)) + 1) % 100 == int(m.group(2))
    return (int(b.group(1)) if ok(b) else None, int(e.group(1)) if ok(e) else None)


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
        if re.search(r"\b(brother|sister|father|son|cousin|uncle|nephew|wife)\b", low):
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
        date = last_date if i - last_i <= 6 else None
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
        src = "article"
        if elc and aav is None:
            aav = elc_max(*date) if date else ELC_CAP_HIT
            years = years or 3
            src = "elc-max"
        if not years or years > 8 or (aav is not None and (aav > 25 or aav < 0.4)):
            continue
        ext = "extension" in low or "extend" in low
        hs, he = season_hints(s)
        found.append({"years": years, "aav": round(aav, 3) if aav else None, "date": date, "elc": elc,
                      "ext_kw": ext, "pos": i, "text": s[:220], "src": src,
                      "hint": hs if hs else (he - years + 1 if he else None)})
    return found


# ---------------------------------------------------------------------------
# Second source: the "Signings" table in each team-season article (date, player,
# term, entry-level and starts-next-season marks, and a link to the team's own
# announcement). The announcement usually states the cap hit, so it is read for
# contracts still in force.
# ---------------------------------------------------------------------------
TEAMS = {"ANA": "Anaheim Ducks", "BOS": "Boston Bruins", "BUF": "Buffalo Sabres", "CAR": "Carolina Hurricanes",
         "CBJ": "Columbus Blue Jackets", "CGY": "Calgary Flames", "CHI": "Chicago Blackhawks",
         "COL": "Colorado Avalanche", "DAL": "Dallas Stars", "DET": "Detroit Red Wings", "EDM": "Edmonton Oilers",
         "FLA": "Florida Panthers", "LAK": "Los Angeles Kings", "MIN": "Minnesota Wild", "MTL": "Montreal Canadiens",
         "NJD": "New Jersey Devils", "NSH": "Nashville Predators", "NYI": "New York Islanders",
         "NYR": "New York Rangers", "OTT": "Ottawa Senators", "PHI": "Philadelphia Flyers",
         "PIT": "Pittsburgh Penguins", "SEA": "Seattle Kraken", "SJS": "San Jose Sharks", "STL": "St. Louis Blues",
         "TBL": "Tampa Bay Lightning", "TOR": "Toronto Maple Leafs", "UTA": None, "VAN": "Vancouver Canucks",
         "VGK": "Vegas Golden Knights", "WPG": "Winnipeg Jets", "WSH": "Washington Capitals"}
FIRST_SEASON = CUR_START - 8                 # an 8-year deal signed then can still be running
RELEASE_CACHE = ROOT / "data" / "derived" / "release_cache.json"
READER_VERSION = 3                            # bump when release_aav changes so cached figures are re-read
PAGE_UA = {"User-Agent": "Mozilla/5.0 (compatible; nhl-gm fan project; +https://github.com/DSH-nhl/nhl-gm)"}


def team_name(ab, y):
    if ab == "UTA":
        return "Arizona Coyotes" if y <= 2023 else ("Utah Hockey Club" if y == 2024 else "Utah Mammoth")
    if ab == "SEA" and y < 2021:
        return None
    return TEAMS[ab]


# League minimum salary ($M) by season start year (2025 CBA: $850k in 2026-27
# rising $50k a year to $1M in 2029-30; assumed to grow 5% a year after that)
LEAGUE_MIN = {2022: 0.75, 2023: 0.775, 2024: 0.775, 2025: 0.775, 2026: 0.85, 2027: 0.90, 2028: 0.95, 2029: 1.0}


def min_for(y):
    if y in LEAGUE_MIN:
        return LEAGUE_MIN[y]
    return LEAGUE_MIN[2022] if y < 2022 else round(LEAGUE_MIN[2029] * 1.05 ** (y - 2029), 3)


def elc_max(y, m):
    """Entry-level maximum cap hit ($M) by signing date (the CBA sets it by draft
    year: $925k to 2021, $950k for 2022-23, $975k for 2024-25, $1M for 2026, then
    the league minimum plus $175k)."""
    d = (y, m or 7)
    if d < (2022, 7):
        return 0.925
    if d < (2024, 7):
        return 0.95
    if d < (2026, 7):
        return 0.975
    if d < (2027, 7):
        return 1.0
    return round(min_for(y if (m or 7) >= 7 else y - 1) + 0.175, 3)


def wikitext(title):
    d = get("https://en.wikipedia.org/w/api.php?action=parse&prop=wikitext&formatversion=2&redirects=1&format=json&page="
            + urllib.parse.quote(title))
    return (d.get("parse") or {}).get("wikitext") or ""


def norm_name(s):
    import unicodedata
    s = re.sub(r"\s*\(.*?\)", "", s)
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z]", "", s)


def signing_rows(wt, season):
    """Rows of a team-season Signings table: dicts with title, name, years,
    elc, start (season start year), date (y, m), url."""
    m = re.search(r"===\s*Signings\s*===(.*?)\n\|\}", wt, re.S)
    if not m:
        return []
    named = {}
    for nm, body in re.findall(r'<ref\s+name\s*=\s*"?([^">/]+?)"?\s*>(.*?)</ref>', wt, re.S):
        u = re.search(r"url\s*=\s*([^\s|}]+)", body)
        if u:
            named[nm.strip()] = u.group(1).strip()
    out, last_date, last_url = [], None, None
    for row in re.split(r"\n\|-[^\n]*", m.group(1)):
        row = row.strip()
        if not row or row.startswith("!") or row.startswith("{|"):
            continue
        dm = re.search(r"\{\{\s*(?:start date|dts|date)\s*\|\s*(\d{4})\s*\|\s*(\d{1,2})\s*\|\s*(\d{1,2})", row, re.I)
        if dm:
            last_date = (int(dm.group(1)), int(dm.group(2)))
        lk = re.search(r"\[\[(?!File:|Image:)([^\]|]+)(?:\|([^\]]+))?\]\]", row)
        ym = re.search(r"\b(\d)[-\s]year", row)
        if not lk or not ym or not last_date:
            continue
        url = None
        im = re.search(r"<ref[^>/]*>(.*?)</ref>", row, re.S)
        if im:
            u = re.search(r"url\s*=\s*([^\s|}]+)", im.group(1))
            url = u.group(1).strip() if u else None
        else:
            nm = re.search(r'<ref\s+name\s*=\s*"?([^">/]+?)"?\s*/>', row)
            if nm:
                url = named.get(nm.group(1).strip())
            elif not dm:
                url = last_url                                   # same announcement as the row above
        last_url = url
        nxt = "double-dagger" in row or "‡" in row
        elc = bool(re.search(r"\{\{\s*dagger\s*\}\}|†", row))
        if not nxt and not elc and int(ym.group(1)) >= 2 and last_date[0] == season + 1 and last_date[1] <= 6:
            nxt = True          # a multi-year deal signed in spring is for next season even if not marked
        title = lk.group(1).strip()
        out.append({"title": title, "name": (lk.group(2) or title).strip(), "years": int(ym.group(1)),
                    "elc": elc, "start": season + (1 if nxt else 0), "date": last_date, "url": url})
    return out


def page_text(url):
    req = urllib.request.Request(url, headers=PAGE_UA)
    with urllib.request.urlopen(req, timeout=40) as r:
        html = r.read().decode("utf-8", "replace")
    html = re.sub(r"(?is)<(script|style|noscript)[^>]*>.*?</\1>", " ", html)
    import html as H
    return H.unescape(re.sub(r"(?s)<[^>]+>", " ", html))


AAV_PATTERNS = [
    re.compile(r"(?:average annual value|annual average value|AAV|cap hit|average of)[^$.]{0,40}" + MONEY_RE, re.I),
    re.compile(MONEY_RE + r"\s*(?:AAV|average annual value|per season|annually|per year|a season|a year)", re.I),
]
TOTAL_RE = re.compile(YEARS_RE + r"(?:(?!average|annual|AAV|cap hit|per season|per year)[^$.]){0,40}" + MONEY_RE, re.I)


def release_hint(text, last, all_lasts, years):
    """First season of the deal from 'through the 2031-32 season' / 'begins in the 2026-27 season'
    stated near the player's name in an announcement, or None."""
    text = re.sub(r"\s+", " ", text)
    for pat, kind in ((THROUGH_RE, "end"), (BEGIN_RE, "start")):
        for mm in pat.finditer(text):
            if (int(mm.group(1)) + 1) % 100 != int(mm.group(2)):
                continue
            if len(all_lasts) > 1:
                near = [(text.rfind(nm, max(0, mm.start() - 400), mm.start()), nm) for nm in all_lasts]
                near = [x for x in near if x[0] >= 0]
                if not near or max(near)[1] != last:
                    continue
            y = int(mm.group(1))
            return y - years + 1 if kind == "end" else y
    return None


def release_aav(text, last, all_lasts, years):
    """Cap hit for the player with last name `last` in an announcement, or None."""
    text = re.sub(r"\s+", " ", text)
    hits = []
    for pat in AAV_PATTERNS:
        for mm in pat.finditer(text):
            hits.append((mm.start(), money(mm), "aav"))
    for mm in TOTAL_RE.finditer(text):
        y = mm.group("years")
        y = int(y) if y.isdigit() else NUM.get(y.lower())
        v = money(mm)
        if y and v and (y == 1 or v / y >= 0.75):             # a total for the whole term
            hits.append((mm.start(), v / y, y))
    # a stated average beats a total worked out from the term
    if any(k == "aav" for _, _, k in hits):
        hits = [h for h in hits if h[2] == "aav"]
    good = []
    for pos, v, y in hits:
        if not v or not 0.75 <= v <= 21:
            continue
        if y not in (None, "aav") and y != years:
            continue
        if len(all_lasts) > 1:
            # attribute to the closest name mentioned before the figure
            best, bpos = None, -1
            for nm in all_lasts:
                i = text.rfind(nm, max(0, pos - 700), pos)
                if i > bpos:
                    best, bpos = nm, i
            if best is None:                                   # "...$X million to Name"
                after = [(text.find(nm, pos, pos + 80), nm) for nm in all_lasts]
                after = [a for a in after if a[0] >= 0]
                best = min(after)[1] if after else None
            if best != last:
                continue
        good.append((pos, round(v, 3)))
    if not good:
        return None
    return sorted(good)[0][1]


def team_signings(titles, want, players):
    """{pid: [contract dicts]} from team-season tables and announcements."""
    by_title = {t.replace("_", " "): pid for pid, t in titles.items()}
    names = {}
    for pid in want:
        p = players.get(str(pid)) or {}
        nm = p.get("name") or ""
        if nm:
            names.setdefault(norm_name(nm), []).append(pid)
    pages = [(ab, y) for ab in TEAMS for y in range(FIRST_SEASON, CUR_START + 1) if team_name(ab, y)]

    def fetch(item):
        ab, y = item
        title = f"{y}–{str(y + 1)[2:]} {team_name(ab, y)} season"
        try:
            return ab, y, signing_rows(wikitext(title), y)
        except Exception:  # noqa: BLE001
            return ab, y, []

    rows = []
    with cf.ThreadPoolExecutor(max_workers=4) as ex:
        for ab, y, rs in ex.map(fetch, pages):
            for r in rs:
                pid = by_title.get(r["title"])
                if pid is None:
                    c = names.get(norm_name(r["name"])) or names.get(norm_name(r["title"]))
                    pid = c[0] if c and len(c) == 1 else None
                if pid is not None and pid in want:
                    rows.append(dict(r, pid=pid, team=ab))
    print("signing-table rows matched to players:", len(rows), "from", len(pages), "team-season pages", flush=True)

    # read announcements for deals still running (cached: each link read once)
    cache = json.loads(RELEASE_CACHE.read_text()) if RELEASE_CACHE.exists() else {}
    cache = {u: v for u, v in cache.items() if v.get("v") == READER_VERSION}
    by_url = {}
    for r in rows:
        if r["url"] and r["start"] + r["years"] - 1 >= CUR_START - 1 and not r["elc"]:   # -1: the table can be a season early
            by_url.setdefault(r["url"], []).append(r)
    todo = [u for u in by_url if u not in cache and re.match(r"https?://(www\.)?(nhl\.com|tsn\.ca|sportsnet\.ca)/", u)]
    print("announcements to read:", len(todo), "| cached:", sum(1 for u in by_url if u in cache), flush=True)

    def read(u):
        try:
            return u, page_text(u)
        except Exception as e:  # noqa: BLE001
            return u, None

    with cf.ThreadPoolExecutor(max_workers=3) as ex:
        for n, (u, text) in enumerate(ex.map(read, todo)):
            if text is None:
                cache[u] = {"ok": False, "v": READER_VERSION}
                continue
            found, hint = {}, {}
            for r in by_url[u]:
                last = r["name"].split()[-1]
                lasts = [x["name"].split()[-1] for x in by_url[u]]
                found[str(r["pid"])] = release_aav(text, last, lasts, r["years"])
                hint[str(r["pid"])] = release_hint(text, last, lasts, r["years"])
            cache[u] = {"ok": True, "aav": found, "start": hint, "v": READER_VERSION}
            if n % 100 == 0:
                print("  announcements", n, "/", len(todo), flush=True)
    RELEASE_CACHE.write_text(json.dumps(cache, indent=0, sort_keys=True))

    out = {}
    for i, r in enumerate(rows):
        aav, src, hint = None, "table", None
        c = cache.get(r["url"] or "")
        if c and c.get("ok"):
            aav = (c.get("aav") or {}).get(str(r["pid"]))
            hint = (c.get("start") or {}).get(str(r["pid"]))
            if aav:
                src = "release"
        if hint and not r["date"][0] - 1 <= hint <= r["date"][0] + 1:
            hint = None                                          # a season far from the signing date is about something else
        if r["elc"] and aav is None:
            aav, src = elc_max(*r["date"]), "elc-max"
        out.setdefault(r["pid"], []).append({
            "years": r["years"], "aav": aav, "date": r["date"], "elc": r["elc"], "ext_kw": False,
            "pos": 100000 + i, "start_fixed": r["start"], "hint": hint, "url": r["url"], "src": src,
            "text": f'{r["team"]} {r["start"] if r["start"] == r["date"][0] else r["date"][0]} signings table'})
    return out


def merge_found(article, table):
    """Combine article and table mentions of the same deal: the table fixes
    the first season, the announcement fixes the cap hit."""
    out = list(table)
    for a in article:
        same = None
        for t in table:
            if a["date"] and a["years"] == t["years"] and a["date"][0] in (t["date"][0], t["date"][0] - 1, t["date"][0] + 1):
                am = a["date"][1] or t["date"][1]
                if abs((a["date"][0] * 12 + am) - (t["date"][0] * 12 + t["date"][1])) <= 2:
                    same = t
                    break
        if same is None:
            out.append(a)
            continue
        if a.get("hint") and not same.get("hint"):
            same["hint"] = a["hint"]
        elif a.get("ext_kw") and same["start_fixed"] == same["date"][0] and same["date"][1] >= 10:
            same["start_fixed"] += 1
        if a["aav"] is not None and same["src"] in ("table", "elc-max"):
            same["aav"], same["src"] = a["aav"], a.get("src", "article")
        same["text"] = a["text"]
    return out


# ---------------------------------------------------------------------------
# Unsigned free agents: played NHL games last season, no NHL team now, not
# playing in Europe this season. Their articles are checked for a retirement
# or a deal overseas that the NHL's data doesn't show yet.
# ---------------------------------------------------------------------------
FA_OUT = ROOT / "data" / "derived" / "free_agents.json"
ABROAD = r"KHL|Kontinental|SHL|Swedish Hockey League|HockeyAllsvenskan|National League|Swiss|Liiga|Finnish|DEL\b|Deutsche Eishockey|Extraliga|Czech|Slovak|ICE Hockey League|Austria|Russia|Sweden|Switzerland|Finland|Germany|Europe|Asia League|Japan"


def fa_candidates(players, owned, nhl_teams):
    out = []
    for k, p in players.items():
        pid = int(k)
        if pid in owned or p.get("team") in nhl_teams:
            continue
        nhl = [x for x in p["seasons"] if x["league"] == "NHL" and x["type"] == 2]
        if not any(x["season"] >= (CUR_START - 1) * 10001 + 1 for x in nhl):
            continue                                       # no NHL games last season or this one
        recent = sum(x.get("gamesPlayed") or 0 for x in nhl if x["season"] >= (CUR_START - 2) * 10001 + 1)
        if recent < 10:
            continue
        if any(x["season"] == CUR_START * 10001 + 1 and x["league"] not in ("NHL", "AHL", "ECHL") for x in p["seasons"]):
            continue                                       # already playing overseas
        out.append(pid)
    return out


def fa_status(text):
    """(retired, abroad, note) from an article's text."""
    retired = abroad = False
    note = None
    for sn in sentences(text):
        low = sn.lower()
        yrs = [int(y) for y in YEAR_RE.findall(sn)]
        recent = any(y >= CUR_START - 1 for y in yrs)
        if not recent:
            continue
        if re.search(r"announced (his|the end of his) (retirement|playing career)|retired from (professional|ice|the nhl)|"
                     r"his retirement from|decided to retire|officially retired|(would|will) be (his|the) (final|last) (nhl )?season|"
                     r"(final|last) season of his (nhl |playing )?career|farewell (season|tour)|\bhas retired\b|"
                     r"\bretired (after|following|at the end)|(would|will|to) retire (at|after|following|upon|from)|plans? to retire", low) and not re.search(r"un-?retire|came out of retirement|comeback", low):
            retired, note = True, sn[:200]
        elif re.search(r"sign|agree|join", low) and re.search(ABROAD, sn) and any(y >= CUR_START for y in yrs):
            abroad, note = True, sn[:200]
        elif "professional tryout" in low or "tryout" in low and CUR_START in yrs:
            note = note or sn[:200]
    return retired, abroad, note


def start_season(date, extension=False):
    """First season (start year) of a contract signed on `date`. An extension
    signed from July on starts the next July (the current deal still has a
    season to run); anything else signed from July on starts that season, and
    anything signed January-June starts that July."""
    if not date:
        return None
    y, m = date
    if m is not None and m >= 10 and extension:
        return y + 1                     # in-season extension: starts next season
    return y


def best_contract(found):
    """The contract in force this season (latest signed one covering it), plus
    a later extension if one has been signed. None if nothing current."""
    good = []
    dated = sorted([c for c in found if c["date"]], key=lambda c: (c["date"][0], c["date"][1] or 6, c["pos"]))
    prev_end, prev_elc = None, False
    for c in dated:
        st = c.get("hint") or c.get("start_fixed") or start_season(c["date"], c.get("ext_kw"))
        if not c.get("hint") and not c.get("start_fixed") and c.get("ext_kw") and prev_end is not None:
            # an extension starts when the current deal ends; if that deal had
            # already run out, the "extension" is really a new deal for now
            st = max(prev_end + 1, start_season(c["date"], False))
        elif not c.get("hint") and prev_end is not None and st <= prev_end and not prev_elc:
            st = prev_end + 1                        # NHL contracts can't overlap: this one starts after the last ends
        end = st + c["years"] - 1                    # start year of the last season
        prev_end = end
        prev_elc = c.get("elc")                      # an entry-level deal can burn a season, so its end is uncertain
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
    table = team_signings(titles, want, players)

    out = {}
    todo = [(pid, titles.get(pid)) for pid in sorted(want) if pid in titles or pid in table]

    misses = []
    texts = {}

    def work(item):
        pid, title = item
        text, rev = "", None
        if title:
            try:
                text, rev = article_text(title)
            except Exception:  # noqa: BLE001
                text, rev = "", None
        found = merge_found(find_contracts(text) if text else [], [dict(t) for t in table.get(pid, [])])
        c = best_contract(found)
        if DEBUG and not c:
            texts[pid] = [x[:200] for x in sentences(text) if re.search(r"contract|extension|deal", x, re.I)][-4:]
        return pid, title, c, rev

    with cf.ThreadPoolExecutor(max_workers=4) as ex:
        for n, (pid, title, c, rev) in enumerate(ex.map(work, todo)):
            if c:
                rec = {"aav": c["aav"], "years": c["years"], "start": c["start"], "end": c["end"],
                       "elc": c["elc"], "signed": f'{c["date"][0]}-{c["date"][1] or 0:02d}',
                       "wiki": title, "text": c["text"][:200], "src": c.get("src", "article")}
                if c.get("url"):
                    rec["url"] = c["url"]
                if c.get("future_only"):
                    rec["future_only"] = True        # only a deal starting later was found
                if c.get("ext"):
                    e = c["ext"]
                    rec["ext"] = {"aav": e["aav"], "years": e["years"], "start": e["start"], "end": e["end"],
                                  "signed": f'{e["date"][0]}-{e["date"][1] or 0:02d}', "src": e.get("src", "article")}
                    if e.get("url"):
                        rec["ext"]["url"] = e["url"]
                out[str(pid)] = rec
            elif DEBUG and len(misses) < 60 and rev is not None:
                misses.append(pid)
            if n % 200 == 0:
                print(" ", n, "/", len(todo), flush=True)
    # unsigned free agents: drop anyone whose article says he retired or signed overseas
    nhl_teams = set(rosters)
    cands = fa_candidates(players, want, nhl_teams)
    fa = {}

    def fa_work(pid):
        title = titles.get(pid)
        if not title:
            return pid, {"wiki": None, "retired": False, "abroad": False}
        try:
            text, _ = article_text(title)
        except Exception:  # noqa: BLE001
            return pid, None
        r, a, note = fa_status(text)
        return pid, {"wiki": title, "retired": r, "abroad": a, "note": note}

    with cf.ThreadPoolExecutor(max_workers=4) as ex:
        for pid, rec in ex.map(fa_work, cands):
            if rec is not None:
                fa[str(pid)] = rec
    FA_OUT.write_text(json.dumps({
        "generated_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
        "players": fa}, indent=0))
    print("free-agent candidates", len(cands), "| retired", sum(v["retired"] for v in fa.values()),
          "| overseas", sum(v["abroad"] for v in fa.values()))
    if DEBUG:
        for pid in misses[:40]:
            print("MISS", pid, titles.get(pid), texts.get(pid))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({
        "generated_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
        "source": "English Wikipedia player and team-season articles (CC BY-SA 4.0), linked via Wikidata P3522; "
                  "cap hits from the team announcements those articles cite",
        "players_wanted": len(want), "with_article": len(todo), "contracts": out}, indent=0))
    print("contracts found", len(out), "of", len(want), "players")


if __name__ == "__main__":
    import sys
    DEBUG = "--debug" in sys.argv
    main()
