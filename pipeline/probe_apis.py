"""One-off probe: what do the PuckPedia and Elite Prospects keys return?

Prints status codes and a short, key-redacted sample of each response so the
data layout can be checked. Keys come only from environment variables
(GitHub Actions secrets) and are never printed or saved.
"""
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

PP = os.environ.get("PUCKPEDIA_API_KEY", "")
EP = os.environ.get("EP_API_KEY", "")
UA = {"User-Agent": "nhl-gm fan project (github.com/DSH-nhl/nhl-gm)"}


def redact(text):
    for k in (PP, EP):
        if k:
            text = text.replace(k, "***").replace(urllib.parse.quote(k), "***")
    return text


def get(url, headers=None, cap=3500):
    req = urllib.request.Request(url, headers={**UA, **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            status, body = r.status, r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        status, body = e.code, e.read().decode("utf-8", "replace")
    except Exception as e:  # network problems
        status, body = "ERR", repr(e)
    shown = redact(url)
    print("=" * 100)
    print(f"{status}  {shown}")
    try:
        d = json.loads(body)
        if isinstance(d, dict):
            print("top-level keys:", list(d.keys()))
            for k in ("_meta", "meta", "pagination", "total", "count"):
                if k in d:
                    print(k, "=", redact(json.dumps(d[k]))[:600])
            for k in ("data", "players", "teams", "results", "items"):
                if isinstance(d.get(k), list):
                    print(f"{k}: list of {len(d[k])}")
                    if d[k]:
                        print(redact(json.dumps(d[k][0], indent=1))[:cap])
                    break
            else:
                print(redact(json.dumps(d, indent=1))[:cap])
        elif isinstance(d, list):
            print(f"list of {len(d)}")
            if d:
                print(redact(json.dumps(d[0], indent=1))[:cap])
    except json.JSONDecodeError:
        print(redact(body)[:800])


def main():
    groups = (sys.argv[1] if len(sys.argv) > 1 else "pp,ep").split(",")
    print("PuckPedia key present:", bool(PP), "| Elite Prospects key present:", bool(EP))
    if "nhl" in groups:
        w = "https://api-web.nhle.com/v1"
        get(f"{w}/draft/rankings/now", cap=1500)
        get(f"{w}/player/8484801/landing", cap=6000)
        get("https://records.nhl.com/site/api/draft?cayenneExp=draftYear=2015&limit=2", cap=2500)
        get(f"{w}/draft/picks/2015/all", cap=1500)
        get("https://api.nhle.com/stats/rest/en/skater/summary?limit=2&cayenneExp=seasonId=20262027%20and%20gameTypeId=2", cap=2000)
        get("https://api.nhle.com/stats/rest/en/goalie/summary?limit=1&cayenneExp=seasonId=20262027%20and%20gameTypeId=2", cap=1500)
    if "stats400" in groups:
        Q = urllib.parse.quote
        e = Q("gameTypeId=2 and seasonId<=20262027 and seasonId>=20262027")
        f = Q("gamesPlayed>=1")
        s1 = Q(json.dumps([{"property": "playerId", "direction": "ASC"}], separators=(",", ":")))
        s2 = Q(json.dumps([{"property": "points", "direction": "DESC"}, {"property": "goals", "direction": "DESC"}, {"property": "assists", "direction": "DESC"}, {"property": "playerId", "direction": "ASC"}], separators=(",", ":")))
        for rep in ("skater/summary",):
            base = f"https://api.nhle.com/stats/rest/en/{rep}"
            for q in (f"isAggregate=false&isGame=false&sort={s1}&start=0&limit=2&cayenneExp={e}",
                      f"isAggregate=false&isGame=false&sort={s1}&start=0&limit=2&factCayenneExp={f}&cayenneExp={e}",
                      f"isAggregate=false&isGame=false&sort={s2}&start=0&limit=2&factCayenneExp={f}&cayenneExp={e}",
                      f"isAggregate=false&isGame=false&sort={s2}&start=0&limit=2&cayenneExp={e}",
                      f"isAggregate=false&isGame=false&start=0&limit=2&factCayenneExp={f}&cayenneExp={e}",
                      f"start=0&limit=2&cayenneExp={e}",
                      f"isAggregate=false&isGame=false&sort={s1}&start=100&limit=100&factCayenneExp={f}&cayenneExp={e}"):
                get(f"{base}?{q}", cap=250)
        for rep in ("goalie/summary", "team/summary", "skater/realtime", "skater/faceoffwins", "skater/timeonice"):
            get(f"https://api.nhle.com/stats/rest/en/{rep}?isAggregate=false&isGame=false&sort={s2 if rep.startswith('skater') else s1}&start=0&limit=2&factCayenneExp={f}&cayenneExp={e}", cap=150)
    if "shifts" in groups:
        # shift charts after the stats API change (2026-12-17): which query form still returns shifts?
        Q = urllib.parse.quote
        for gid in (2026020100, 2026020160, 2026020481):
            for q in (f"cayenneExp=gameId={gid}",
                      f"cayenneExp={Q(f'gameId={gid}')}",
                      "cayenneExp=" + Q(f"gameId={gid} and ((duration != '00:00' and typeCode = 517) or typeCode != 517 )") + "&exclude=eventDetails",
                      "cayenneExp=" + Q(f"gameId={gid} and ((duration != '00:00' and typeCode = 517) or typeCode != 517 )"),
                      f"isAggregate=false&isGame=false&start=0&limit=100&cayenneExp={Q(f'gameId={gid}')}"):
                get(f"https://api.nhle.com/stats/rest/en/shiftcharts?{q}", cap=220)
    if "nhl2" in groups:
        get("https://api.nhle.com/stats/rest/en/shiftcharts?cayenneExp=gameId=2026020513", cap=1500)
        get("https://api-web.nhle.com/v1/gamecenter/2026020513/boxscore", cap=1200)
        get("https://search.d3.nhle.com/api/v1/search/player?culture=en-us&limit=5&q=dupont&active=true", cap=2500)
        get("https://api-web.nhle.com/v1/draft/rankings/2027/1", cap=1500)
        get("https://api-web.nhle.com/v1/draft/rankings/2026/1", cap=600)
    if "active" in groups:
        # every man the NHL calls active, and which of them the site has no page for
        import gzip
        import pathlib
        root = pathlib.Path(__file__).resolve().parent.parent
        known = {str(p["id"]) for p in json.loads((root / "docs/data/players.json").read_text())["players"]}
        hist = set(json.loads(gzip.decompress((root / "data/raw/history/players.json.gz").read_bytes())))
        for q in ("*", "%2A"):
            u = f"https://search.d3.nhle.com/api/v1/search/player?culture=en-us&limit=10000&q={q}&active=true"
            get(u, cap=900)
        with urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=60) as r:
            rows = json.load(r)
        print("active:", len(rows), "| with a team:", sum(bool(x.get("teamAbbrev")) for x in rows))
        miss = [x for x in rows if str(x["playerId"]) not in known]
        print("no page on the site:", len(miss), "| not in the history file either:", sum(str(x["playerId"]) not in hist for x in miss))
        for x in miss:
            if x.get("teamAbbrev") or str(x["playerId"]) not in hist:
                print("|".join(str(x.get(k)) for k in ("playerId", "name", "positionCode", "teamAbbrev", "lastTeamAbbrev", "lastSeasonId")), "" if str(x["playerId"]) in hist else "NEW")
    if "stats" in groups:
        # which fields each stats report returns, and how many rows this season has
        base = "https://api.nhle.com/stats/rest/en"
        exp = "cayenneExp=" + urllib.parse.quote("seasonId=20262027 and gameTypeId=2")
        for rep in ("skater/realtime", "skater/faceoffwins", "skater/timeonice", "skater/shootout", "goalie/shootout",
                    "team/realtime", "team/faceoffwins", "team/shootout", "team/powerplaytime", "team/penaltykilltime",
                    "team/powerplay", "team/penaltykill", "skater/penalties", "team/penalties"):
            try:
                url = f"{base}/{rep}?isAggregate=false&isGame=false&start=0&limit=100&{exp}"
                with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40) as r:
                    d = json.load(r)
                print("=" * 30, rep, "total", d.get("total"), "rows", len(d.get("data", [])))
                if d.get("data"):
                    print(json.dumps(d["data"][0]))
            except Exception as e:  # noqa: BLE001
                print("=" * 30, rep, "ERR", repr(e))
    if "tradehist" in groups:
        # past seasons' trade lists (Wikipedia, CC BY-SA), to calibrate how many trades GM mode's league makes
        import base64
        import gzip
        for y in (2021, 2022, 2023, 2024, 2025):
            title = f"{y}\u2013{str(y + 1)[2:]} NHL transactions"
            url = ("https://en.wikipedia.org/w/api.php?action=parse&prop=wikitext&formatversion=2&format=json&redirects=1&page="
                   + urllib.parse.quote(title))
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40) as r:
                    wt = json.load(r)["parse"]["wikitext"]
            except Exception as e:  # noqa: BLE001
                print("ERR", title, repr(e))
                continue
            b = base64.b64encode(gzip.compress(wt.encode(), 9)).decode()
            print("TITLE", y, len(wt), len(b))
            for i in range(0, len(b), 8000):
                print(f"B64 {y} {b[i:i + 8000]}")
    if "oldpbp" in groups:
        for gid in (2016020500, 2018020500, 2019020500):
            url = f"https://api-web.nhle.com/v1/gamecenter/{gid}/play-by-play"
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40) as r:
                    d = json.load(r)
            except Exception as e:  # noqa: BLE001
                print("ERR", gid, repr(e)); continue
            plays = d.get("plays", [])
            shots = [p for p in plays if p.get("typeDescKey") in ("shot-on-goal", "missed-shot", "goal")]
            print("=" * 60, gid, d.get("gameState"), "plays", len(plays), "unblocked attempts", len(shots))
            for p in shots[:2]:
                print(json.dumps({k: p.get(k) for k in ("typeDescKey", "timeInPeriod", "situationCode", "homeTeamDefendingSide", "periodDescriptor")}),
                      json.dumps({k: (p.get("details") or {}).get(k) for k in ("xCoord", "yCoord", "zoneCode", "shotType", "eventOwnerTeamId", "shootingPlayerId", "scoringPlayerId")}))
            print("with coords:", sum(1 for p in shots if (p.get("details") or {}).get("xCoord") is not None),
                  "with situationCode:", sum(1 for p in shots if p.get("situationCode")),
                  "with defending side:", sum(1 for p in shots if p.get("homeTeamDefendingSide")))
    if "wiki" in groups:
        import re
        for title in ("2026–27 Toronto Maple Leafs season", "2025–26 Toronto Maple Leafs season",
                      "2024–25 Detroit Red Wings season", "2026–27 Dallas Stars season"):
            url = ("https://en.wikipedia.org/w/api.php?action=parse&prop=wikitext&formatversion=2&format=json&page="
                   + urllib.parse.quote(title))
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40) as r:
                    wt = json.load(r)["parse"]["wikitext"]
            except Exception as e:  # noqa: BLE001
                print("ERR", title, repr(e))
                continue
            m = re.search(r"===\s*Signings\s*===(.*?)(\n==[^=]|\n===\s*\w)", wt, re.S)
            print("=" * 100)
            print(title, "| length", len(wt), "| signings found:", bool(m))
            print((m.group(1) if m else wt[:1500])[:5000])
    if PP and "pp" in groups:
        q = urllib.parse.quote(PP)
        base = "https://puckpedia.com/api/v3"
        get(f"{base}/players?api_key={q}&limit=2")
        get(f"{base}/teams?api_key={q}&limit=2")
        get(f"{base}/players?api_key={q}&limit=2&page=2")
        get(f"{base}/contracts?api_key={q}&limit=1", cap=600)
        get(f"{base}/players/8478402?api_key={q}", cap=3000)
        get(f"{base}/players?api_key={q}&limit=1&nhl_id=8478402&include=contract", cap=3000)
        get(f"{base}/teams/1?api_key={q}", cap=3000)
        get(f"{base}/teams/1/roster?api_key={q}", cap=1500)
        get(f"{base}/cap?api_key={q}", cap=800)
    if EP and "ep" in groups:
        h = {"X-Api-Key": EP}
        base = "https://api.eliteprospects.com/v1"
        get(f"{base}/leagues?limit=2", h)
        get(f"{base}/draft-types?limit=20", h, cap=1500)
        get(f"{base}/draft-selections?limit=2", h)
        get(f"{base}/players/8478402", h)
        get(f"{base}/players/8478402/stats?limit=2", h)
        get(f"{base}/player-stats?limit=2", h)
        get(f"{base}/nhl-rights?limit=2", h)
        get(f"{base}/search?query=mcdavid&limit=2", h, cap=1200)


if __name__ == "__main__":
    main()
