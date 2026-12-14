"""One-off probe: what do the PuckPedia and Elite Prospects keys return?

Prints status codes and a short, key-redacted sample of each response so the
data layout can be checked. Keys come only from environment variables
(GitHub Actions secrets) and are never printed or saved.
"""
import json
import os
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
    print("PuckPedia key present:", bool(PP), "| Elite Prospects key present:", bool(EP))
    if PP:
        q = urllib.parse.quote(PP)
        base = "https://puckpedia.com/api/v3"
        get(f"{base}/players?api_key={q}&limit=2")
        get(f"{base}/teams?api_key={q}&limit=2")
        get(f"{base}/players?api_key={q}&limit=2&page=2")
        get(f"{base}/contracts?api_key={q}&limit=1", cap=600)
    if EP:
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
