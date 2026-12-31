"""Player contracts from Wikipedia (free, CC BY-SA).

1. Wikidata links each NHL.com player id (property P3522) to the player's
   English Wikipedia article.
2. For every player on a team's roster, prospect list or minor-league list,
   the article's plain text is downloaded (MediaWiki API) and searched for
   the most recent contract sentence, e.g. "On July 1, 2025, he signed a
   four-year, $18 million contract", "...an average annual value of $4.5
   million", or "...a three-year, entry-level contract".
3. Cap hit (AAV) = total / years (or the stated AAV).
4. Mentions of the same deal are merged, then each deal gets its seasons from
   the CBA's rules: deals can't overlap; a new one can only be signed in the
   last season of the current one, so none starts more than a year after it is
   signed; an entry-level deal slides when an 18- or 19-year-old plays fewer
   than 10 NHL games, and starts at once when a college signing plays that
   spring.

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
PARSER_VERSION = 2                  # bump when the reading rules change: a record kept after a failed page load must be from the same rules

NUM = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8}
MONTHS = {m: i for i, m in enumerate(["january", "february", "march", "april", "may", "june", "july",
                                      "august", "september", "october", "november", "december"], start=1)}
YEARS_RE = r"(?<![\w-])(?P<years>\d|one|two|three|four|five|six|seven|eight)[- ]year(?![- ]old)"   # not the 6 in "16-year tenure"
MONEY_RE = r"\$\s?(?P<amt>[\d.,]+)\s*(?P<unit>million|thousand|m\b|k\b)?"
DATE_RE = re.compile(r"(?P<month>January|February|March|April|May|June|July|August|September|October|November|December)"
                     r"(?:\s+(?P<day>\d{1,2}))?,?\s+(?P<year>20\d\d)")
YEAR_RE = re.compile(r"\b(20[0-3]\d)\b")
MONTH_WORD = "(?P<month>January|February|March|April|May|June|July|August|September|October|November|December)"
DAY_RE = re.compile(MONTH_WORD + r" \d{1,2}(?!\d)|(?<!\d)\d{1,2} " + MONTH_WORD.replace("month", "month2"))       # "On August 30," with no year
SEASON_RE = re.compile(r"\b(20[0-3]\d)[–\-/](\d\d)\b")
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
        para = re.sub(r"\bSt\. (?=[A-Z])", "St.\u00a0", re.sub(r"\s+", " ", para).strip())     # don't split at "St. Louis"
        if para:
            out += [x.replace("\u00a0", " ") for x in re.split(r"(?<=[.!?]) +(?=[A-Z\"'])", para)]
    return out


PICK_RE = re.compile(r"\b20[0-3]\d(?:,? (?:and|or) 20[0-3]\d)?(?= (?:conditional |compensatory )*(?:first|second|third|fourth|fifth|sixth|seventh)[- ]round)"
                     r"|picks? \(20[0-3]\d(?: and 20[0-3]\d)?", re.I)


def said_years(text):
    """Years a sentence talks about, leaving out draft picks, the seasons a deal runs to, and the future."""
    text = PICK_RE.sub(" ", BEGIN_RE.sub(" ", THROUGH_RE.sub(" ", text)))
    ys = YEAR_RE.findall(re.sub(r"(?:through|until|up to|expir\w+ (?:in|after)) (?:the )?(?:end of )?(?:the )?20[0-3]\d(?:[–\-/]\d\d)?", " ", text))
    return [int(y) for y in ys if int(y) <= dt.date.today().year]


NHL_NICKS = (r"Ducks|Bruins|Sabres|Hurricanes|Blue Jackets|Flames|Blackhawks|Avalanche|Stars|Red Wings|Oilers|Panthers|"
             r"Kings|Wild|Canadiens|Devils|Predators|Islanders|Rangers|Senators|Flyers|Penguins|Kraken|Sharks|Blues|"
             r"Lightning|Maple Leafs|Utah|Canucks|Golden Knights|Jets|Capitals|Coyotes|Mammoth|NHL|National Hockey League")
OTHER_LEAGUE = (r"\bKHL|Kontinental|\bSHL\b|Swedish|HockeyAllsvenskan|National League \(NL\)|Swiss|Liiga|Finnish|\bDEL\b|"
                r"Extraliga|\bAHL|American Hockey League|\bECHL|\bSKA\b|CSKA|Dynamo|Ak Bars|Lokomotiv|Avangard|Metallurg|Spartak|"
                r"Salavat|Tappara|HV71|Färjestad|Frölunda|Skellefteå|Luleå|Örebro|Brynäs|Djurgården|Jokerit|\bHIFK|Kärpät|\bTPS\b|\bIlves")


def about_someone_else(s, last):
    """'the Rangers signed Artemi Panarin and Jacob Trouba to seven-year contracts' in another player's article."""
    if not last or re.search(r"\bhim\b", s):
        return False
    m = re.search(r"\b(?:re-)?sign(?:ed|ing) (?:(?:forward|defenceman|defenseman|goaltender|goalie|winger|centre|center|veteran|fellow|teammate|star|free agent) )*"
                  r"([A-Z][\w'’.\-]+ [A-Z][\w'’\-]+)(?:,[^,]*,)?(?: and [A-Z][\w'’.\-]+ [A-Z][\w'’\-]+)? to ", s)
    return bool(m) and last not in m.group(1)


# Trade protection stated with a contract (David, Dec 24): "includes a full no-movement clause", "a 15-team
# modified no-trade clause". Looked for in the contract's own sentence and the two after it, stopping at the next deal.
CLAUSE_RE = re.compile(r"no[- ]movement|no[- ]trade", re.I)
MNTC_RE = re.compile(r"(modified|limited|partial)\s+no[- ]trade|(\d+)[- ]team|no[- ]trade list|list of \d+", re.I)


def clause_of(sents, pos):
    """{"k": "NMC" | "NTC" | "M-NTC", "n": teams on a modified list or None, "t": the sentence} or None."""
    if pos is None:
        return None
    for k, s in enumerate(sents[pos:pos + 3]):
        if k and DATE_RE.search(s) and re.search(r"\b(signed|re-signed|extension|contract)\b", s, re.I):
            break                                          # the next deal
        if not CLAUSE_RE.search(s):
            continue
        low = s.lower()
        m = MNTC_RE.search(s)
        n = None
        if m:
            nm = re.search(r"(\d+)[- ]team", s)
            n = int(nm.group(1)) if nm and 1 <= int(nm.group(1)) <= 31 else None
        if re.search(r"no[- ]movement", low):
            kind = "NMC"
        elif m:
            kind = "M-NTC"
        else:
            kind = "NTC"
        return {"k": kind, "n": n, "t": s[:180]}
    return None


def find_contracts(text, last=None):
    """All contract mentions as dicts, in article order. `last`: the player's last name."""
    sents = sentences(text)
    found = []
    last_date, last_i = None, -9
    for i, s in enumerate(sents):
        dm = DATE_RE.search(s)
        md = None if dm else DAY_RE.search(s)
        approx = False
        if md and last_date and i - last_i <= 12:
            # "On August 30, he signed": the year comes from the sentences before
            mo = MONTHS[(md.group("month") or md.group("month2")).lower()]
            yy, m0 = last_date
            ss = SEASON_RE.findall(BEGIN_RE.sub(" ", THROUGH_RE.sub(" ", s)))
            if ss:                                        # "for the 2023-24 season on June 30"
                x = int(ss[0][0])
                yy = yy if yy in (x - 1, x) else x
            elif m0 is not None and mo < m0:
                yy += 1
            approx = True
            md_date = (yy, mo)
        else:
            md = None
        if dm:
            last_date, last_i = (int(dm.group("year")), MONTHS[dm.group("month").lower()]), i
        else:
            ym = said_years(s)
            if ym and ("contract" not in s.lower()):
                last_date, last_i = (ym[-1], None), i
        low = s.lower()
        # sentences about relatives, teammates or someone else's deal
        if re.search(r"\b(brother|sister|father|son|cousin|uncle|nephew|wife)\b", low):
            continue
        if "contract" not in low and "extension" not in low and " deal" not in low and " pact" not in low:
            continue
        if not re.search(r"sign|agree|extension|inked|secured|earned|landed|(?:joined|returned|rejoined)[^.]* on an? ", low):
            continue
        if re.search(OTHER_LEAGUE, s) and not re.search(NHL_NICKS, s) and "$" not in s:
            continue                                      # a deal in another league
        if about_someone_else(s, last):
            continue
        if re.search(r"sponsor|endorse|declin\w+ to (?:offer|sign)|turned down|reject|contract talks|negotiat\w+ (?:broke|stalled)|rumou?r|seeking a|\bnot (?:yet )?signed|would have kept", low):
            continue                                      # talk about a deal, not a deal
        yms = [x for x in re.finditer(YEARS_RE, low)]
        if yms and "$" not in s and re.search(
                r"\b(?:his|the) (?:\w+ )?" + YEARS_RE.replace("?P<years>", "?:") + r"[^,.]{0,40}(?:contract|deal|extension)[^.]{0,30}(?:was ending|expir|ended|ran out|came to)"
                r"|(?:first|second|third|fourth|fifth|final|last|remaining) (?:year|season)s? (?:of|on|left|remaining)[^.]{0,25}" + YEARS_RE.replace("?P<years>", "?:"), low):
            continue                                      # an old deal mentioned in passing
        # with several terms in a sentence, the one closest to the contract itself
        key = [x.start() for x in re.finditer(r"contract|extension|\bdeal|\bpact|\$", low)]
        ym = min(yms, key=lambda x: min(abs(k - x.end()) + (60 if k < x.start() else 0) for k in key)) if yms and key else None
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
        elc = bool(re.search(r"entry[- ]level|entry contract", low)) and not re.search(r"extension|entry[- ]level status|(?:after|following|completed|from) his entry[- ]level", low)
        if not years and not elc:
            continue
        date = last_date if i - last_i <= 12 else None
        if dm:
            date = (int(dm.group("year")), MONTHS[dm.group("month").lower()])
        elif md:
            date = md_date
        else:
            approx = True
            ys = said_years(s)
            if ys:
                guess = 7 if re.search(r"off-?season|summer|free agen|july", low) else None
                date = (ys[0], guess)
        if years and total and not aav:
            # a stated total is for the whole term unless it's clearly per year
            per_year = re.search(r"per (season|year)|annually|a year", low)
            aav = total if per_year or total <= 1.5 and years == 1 else total / years
        src = "article"
        if aav is not None and 0.4 <= aav < 0.7 and date and date[0] >= 2022:
            aav = None                                    # under the league minimum: that figure isn't the cap hit
        if elc and aav is None:
            aav = elc_max(*date) if date else ELC_CAP_HIT
            years = years or 3
            src = "elc-max"
        if not years or years > 8 or (aav is not None and (aav > 25 or aav < 0.4)):
            continue
        ext = "extension" in low or "extend" in low
        hs, he = season_hints(s)
        h0 = hs if hs else (he - years + 1 if he else None)
        if h0 and approx and not (date and h0 - 1 <= date[0] <= h0 + 1):
            date = (h0, date[1] if date else None)        # the seasons it covers are stated: they date it better
        found.append({"years": years, "aav": round(aav, 3) if aav else None, "date": date, "elc": elc,
                      "ext_kw": ext, "pos": i, "text": s[:220], "src": src, "approx": approx,
                      "fresh": bool(re.search(r"free agen|buyout|bought out|terminat|unconditional waivers|tryout|one-year",
                                              " ".join(sents[max(0, i - 2):i] + [s]).lower())) and not ext,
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
            if last_date < (season, 6):                  # a season's page can't list a deal from the season before: typed year is off by one
                last_date = (last_date[0] + 1, last_date[1])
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


def months(d):
    return d[0] * 12 + (d[1] or 7)


def same_deal(a, b):
    """Are two mentions about one contract? Same length, no conflict on the cap
    hit, and signed closer together than two deals of that length could be."""
    if not a["date"] or not b["date"] or a["years"] != b["years"]:
        return False
    if bool(a["elc"]) != bool(b["elc"]):                 # signings tables don't always mark entry-level deals
        z = b if a["elc"] else a
        return z.get("start_fixed") is not None and (z["aav"] or 0) <= 1.0 and abs(months(a["date"]) - months(b["date"])) <= 3
    x, y = a["aav"], b["aav"]
    if x and y and abs(x - y) > max(0.06, 0.02 * x) and "elc-max" not in (a["src"], b["src"]):
        return False
    gap = abs(months(a["date"]) - months(b["date"]))
    loose = a.get("approx") or b.get("approx") or not a["date"][1] or not b["date"][1]
    if a["years"] == 1:
        return gap <= (7 if loose else 2)
    return gap <= (14 if loose or (x and y) else 4)


def merge_found(article, table):
    """One entry per contract, from every mention of it. A signings table gives
    the best date and first season, a team announcement the best cap hit."""
    out = []
    for a in list(table) + sorted(article, key=lambda a: bool(a.get("approx"))):
        s = next((o for o in out if same_deal(a, o)), None)
        if s is None and a["aav"] and not a["elc"] and a["date"]:
            # signed the same month as a table row with no price and another length: the sentence
            # with the money ("four-year, $23.2 million") is the better reading of one deal
            s = next((o for o in out if o["src"] == "table" and not o["elc"] and o["date"][1]
                      and abs(months(o["date"]) - months(a["date"])) <= 1), None)
            if s:
                s["years"] = a["years"]
        if s is None:
            out.append(dict(a))
            continue
        if a.get("hint") and not s.get("hint"):
            s["hint"] = a["hint"]
        if a.get("ext_kw") and s.get("start_fixed") == s["date"][0] and (s["date"][1] or 7) >= 10:
            s["start_fixed"] += 1
        s["ext_kw"] = s.get("ext_kw") or a.get("ext_kw")
        s["elc"] = s["elc"] or a["elc"]
        if a["aav"] is not None and (s["aav"] is None or s["src"] in ("table", "elc-max") and a["src"] != "elc-max"):
            s["aav"], s["src"] = a["aav"], a.get("src", "article")
        if "fresh" in a:
            s["fresh"] = s.get("fresh") or (a["fresh"] and not s["ext_kw"])
        if a["src"] not in ("table", "release"):
            s["text"] = a["text"]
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


def nhl_games(p):
    """{season start year: NHL games, regular season and playoffs} for a player's history."""
    gp = {}
    for x in p.get("seasons") or []:
        if x["league"] == "NHL":
            y = x["season"] // 10000
            gp[y] = gp.get(y, 0) + (x.get("gamesPlayed") or 0)
    return gp


def elc_start(date, birth, gp, fixed=None):
    """First season of an entry-level deal. A college or European player who
    signs in spring and plays right away uses up that season. A deal signed at
    18 or 19 (age on September 15 of that year) slides a year when he plays
    fewer than 10 NHL games: up to two years if signed at 18, one at 19, none
    if he turns 20 between September 16 and December 31 (CBA Article 9)."""
    y, m = date[0], date[1] or 7
    st = y - 1 if m <= 6 and gp.get(y - 1, 0) > 0 else max(y, fixed or y)
    if not birth:
        return st
    b = dt.date.fromisoformat(birth)
    age = y - b.year - ((9, 15) < (b.month, b.day))
    slides = 2 if age <= 18 else 1 if age == 19 and (b.month, b.day) <= (9, 15) else 0
    while slides and st <= CUR_START and gp.get(st, 0) < 10:
        st, slides = st + 1, slides - 1
    return st


def latest_start(date):
    """A new deal can only be signed in the last season of the current one, which
    begins July 1. So a deal signed January-June starts that July at the latest,
    and one signed July-December the July after."""
    return date[0] + (1 if (date[1] or 7) >= 7 else 0)


def age_at(date, birth):
    """Age on September 15 of the year of signing, as the CBA counts it."""
    b = dt.date.fromisoformat(birth)
    return date[0] - b.year - ((9, 15) < (b.month, b.day))


def mark_entry_level(deals, birth):
    """A player's first NHL contract is entry-level if he signs before 25: three
    seasons at 18-21, two at 22-23, one at 24. Signings tables don't always mark it."""
    if not birth:
        return deals
    ok = []
    for c in deals:
        if c["elc"] and c["date"] and not 17 <= age_at(c["date"], birth) <= 28:
            continue                                     # the date came from something else in the text
        ok.append(c)
    first = next((c for c in sorted((c for c in ok if c["date"]), key=lambda c: months(c["date"]))), None)
    if first and not any(c["elc"] for c in ok):
        a = age_at(first["date"], birth)
        if first["years"] == (3 if a <= 21 else 2 if a <= 23 else 1 if a == 24 else 0) and (first["aav"] or 0) <= 1.0 and "AHL" not in first["text"]:
            first["elc"] = True
            if first["aav"] is None:
                first["aav"], first["src"] = elc_max(*first["date"]), "elc-max"
    return ok


def lay_out(found, birth=None, gp=None):
    """Put a player's deals in order and give each its seasons. No deal starts
    later than the CBA allows for its signing date; when the deal before it
    seems to run past that, the older one was bought out, ended early or misread."""
    gp = gp or {}
    found = mark_entry_level(found, birth)
    dated = sorted([c for c in found if c["date"]],
                   key=lambda c: (c["date"][0], c["date"][1] or 6, c.get("hint") or c["date"][0], c["pos"]))
    elcs = [i for i, c in enumerate(dated) if c["elc"]]
    if elcs:
        dated = dated[elcs[0]:]                          # anything before an entry-level deal wasn't an NHL contract
    out, prev_end = [], None
    for c in dated:
        y, m = c["date"][0], c["date"][1] or 7
        lim, hint = latest_start(c["date"]), c.get("hint")
        if c["elc"]:
            st = elc_start(c["date"], birth, gp, c.get("start_fixed"))
        elif hint and y - (m <= 6) <= hint <= lim:
            st = hint
        else:
            fx = c.get("start_fixed")
            if fx == y - 1 and m in (5, 6):
                fx = y                                   # signed after the season: for next season, marked or not
            st = fx or (y - 1 if m <= 4 and c["years"] == 1 and not c.get("ext_kw") else y)
            if m >= 10 and st == y and (c.get("ext_kw") and not c.get("start_fixed")
                                        or prev_end is None and c["years"] > 1 and birth and age_at(c["date"], birth) >= 27):
                st = y + 1                               # in-season extension: starts next season
            if prev_end is not None and st <= prev_end < lim and not c.get("fresh"):
                st = prev_end + 1                        # signed while the last season of the old deal runs
            elif prev_end is not None and st <= prev_end <= lim + 1 and c.get("ext_kw") and not c.get("fresh") and m >= 7:
                st = lim                                 # the old deal (often an entry-level one) ends a season sooner than it seemed
            elif prev_end is not None and st <= prev_end and c.get("approx") and c["aav"] is None:
                continue                                 # no date or price of its own, and it can't follow the deal before it
        for o in out:
            o["end"] = min(o["end"], st - 1)             # deals can't overlap
        prev_end = st + c["years"] - 1
        out.append(dict(c, start=st, end=prev_end))
    return [c for c in out if c["end"] >= c["start"]]


def best_contract(found, birth=None, gp=None):
    """The contract in force this season, plus a later extension if one has been
    signed. None if nothing current."""
    good = [c for c in lay_out(found, birth, gp) if c["end"] >= CUR_START]
    now = [c for c in good if c["start"] <= CUR_START]
    later = [c for c in good if c["start"] > CUR_START]
    cur, nxt = (now[-1] if now else None), (later[-1] if later else None)
    if nxt and not cur and nxt["elc"]:
        return nxt                                       # signed, and sliding this season in junior or Europe
    if cur and nxt and nxt["start"] > cur["end"] + 1:    # an extension follows on directly
        nxt = dict(nxt, start=cur["end"] + 1, end=cur["end"] + nxt["years"])
    if cur and nxt:
        return dict(cur, ext=nxt)
    return cur or (dict(nxt, future_only=True) if nxt else None)


def main():
    players = json.loads(gzip.decompress((HIST / "players.json.gz").read_bytes()))
    act = HIST / "active.json.gz"
    if act.exists():
        players.update(json.loads(gzip.decompress(act.read_bytes())))
    rosters = json.loads((HIST / "rosters.json").read_text())["teams"]
    want = {i for t in rosters.values() for i in t["roster"] + t["prospects"] + t.get("others", [])}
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
    last = json.loads(OUT.read_text()) if OUT.exists() else {}
    last = last.get("contracts", {}) if last.get("parser") == PARSER_VERSION else {}
    failed = []

    def work(item):
        pid, title = item
        text, rev = "", None
        if title:
            try:
                text, rev = article_text(title)
            except Exception:  # noqa: BLE001
                text, rev = "", None
            if not text:
                failed.append(pid)
                if str(pid) in last and last[str(pid)]["end"] >= CUR_START:
                    return pid, title, None, "kept"      # page didn't load: keep last week's reading
        p = players.get(str(pid)) or {}
        found = merge_found(find_contracts(text, p.get("last")) if text else [], [dict(t) for t in table.get(pid, [])])
        c = best_contract(found, p.get("birth"), nhl_games(p))
        if c and text:
            sents = sentences(text)
            cl = clause_of(sents, c.get("pos") if c.get("src", "article") == "article" else None)
            if cl:
                c = dict(c, cl=cl)
            if c.get("ext") and c["ext"].get("src", "article") == "article":
                clx = clause_of(sents, c["ext"].get("pos"))
                if clx:
                    c = dict(c, ext=dict(c["ext"], cl=clx))
        if DEBUG and not c:
            texts[pid] = [x[:200] for x in sentences(text) if re.search(r"contract|extension|deal", x, re.I)][-4:]
        return pid, title, c, rev

    def record(pid, title, c):
        rec = {"aav": c["aav"], "years": c["years"], "start": c["start"], "end": c["end"],
               "elc": c["elc"], "signed": f'{c["date"][0]}-{c["date"][1] or 0:02d}',
               "wiki": title, "text": c["text"][:200], "src": c.get("src", "article")}
        if c.get("url"):
            rec["url"] = c["url"]
        if c.get("future_only"):
            rec["future_only"] = True        # only a deal starting later was found
        if c.get("cl"):
            rec["cl"] = c["cl"]
        if c.get("ext"):
            e = c["ext"]
            rec["ext"] = {"aav": e["aav"], "years": e["years"], "start": e["start"], "end": e["end"],
                          "signed": f'{e["date"][0]}-{e["date"][1] or 0:02d}', "src": e.get("src", "article"),
                          "text": e["text"][:200]}
            if e.get("cl"):
                rec["ext"]["cl"] = e["cl"]
            if e.get("url"):
                rec["ext"]["url"] = e["url"]
        out[str(pid)] = rec

    with cf.ThreadPoolExecutor(max_workers=4) as ex:
        for n, (pid, title, c, rev) in enumerate(ex.map(work, todo)):
            if rev == "kept":
                out[str(pid)] = last[str(pid)]
            elif c:
                record(pid, title, c)
            elif DEBUG and len(misses) < 60 and rev is not None:
                misses.append(pid)
            if n % 200 == 0:
                print(" ", n, "/", len(todo), flush=True)
    again, failed[:] = list(failed), []
    for pid in again:                                    # pages that didn't load, once more and slowly
        time.sleep(2)
        _, title, c, rev = work((pid, titles.get(pid)))
        if c:
            record(pid, title, c)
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
        "parser": PARSER_VERSION,
        "source": "English Wikipedia player and team-season articles (CC BY-SA 4.0), linked via Wikidata P3522; "
                  "cap hits from the team announcements those articles cite",
        "players_wanted": len(want), "with_article": len(todo), "contracts": out}, indent=0))
    print("contracts found", len(out), "of", len(want), "players | pages that didn't load", len(failed))


if __name__ == "__main__":
    import sys
    DEBUG = "--debug" in sys.argv
    main()
