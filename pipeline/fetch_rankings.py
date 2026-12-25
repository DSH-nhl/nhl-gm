"""NHL Central Scouting's midterm and final lists, every draft since 2008.

Writes data/raw/history/cs_rankings.json: {year: {category: [[last, first, pos,
height, weight, birth date, country, club, league, midterm rank, final rank]]}}
with categories 1 = North American skaters, 2 = international skaters,
3 = North American goalies, 4 = international goalies. Past years are fetched
once; the coming draft's list is checked on every run (it's out in January).
"""
import datetime as dt
import json
import pathlib
import time
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "raw" / "history" / "cs_rankings.json"
UA = {"User-Agent": "Mozilla/5.0 (nhl-gm data pipeline)"}


def get(url):
    for k in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            time.sleep(3 * (k + 1))
        except Exception:  # noqa: BLE001
            time.sleep(3 * (k + 1))
    raise SystemExit(f"could not fetch {url}")


def main():
    now = dt.datetime.now(dt.timezone.utc)
    coming = now.year + (1 if now.month >= 8 else 0)                  # the next draft
    have = json.loads(OUT.read_text()) if OUT.exists() else {}
    for y in range(2008, coming + 1):
        old = have.get(str(y))
        if old and len(old) == 4 and y < coming:
            continue
        cats = {}
        for c in (1, 2, 3, 4):
            d = get(f"https://api-web.nhle.com/v1/draft/rankings/{y}/{c}")
            if d and d.get("draftYear") == y and d.get("rankings"):
                cats[str(c)] = [[r.get("lastName"), r.get("firstName"), r.get("positionCode"), r.get("heightInInches"),
                                 r.get("weightInPounds"), r.get("birthDate"), r.get("birthCountry"), r.get("lastAmateurClub"),
                                 r.get("lastAmateurLeague"), r.get("midtermRank"), r.get("finalRank"), r.get("shootsCatches")] for r in d["rankings"]]
            time.sleep(0.3)
        if cats:
            have[str(y)] = cats
        print(y, {c: (len(v), sum(1 for r in v if r[9]), sum(1 for r in v if r[10])) for c, v in cats.items()} or "not out yet")
    OUT.write_text(json.dumps(have, separators=(",", ":"), ensure_ascii=False))
    for u in ("https://records.nhl.com/site/api/draft-prospect?cayenneExp=draftYear=2027&limit=2",
              "https://records.nhl.com/site/api/draft-prospect?cayenneExp=draftYear=2026&limit=1",
              "https://search.d3.nhle.com/api/v1/search/player?culture=en-us&limit=5&q=Landon%20DuPont"):
        try:
            print(u, json.dumps(get(u))[:900])
        except SystemExit as e:
            print(e)


if __name__ == "__main__":
    main()
