"""This season's NHL captains and alternates, read from Wikipedia's "List of current NHL captains and alternate captains"
(CC BY-SA).

Runs in GitHub Actions (leaders.yml, weekly). Writes data/letters.json, which players.py reads:
{note, read, source, teams: {ABBR: {c: captain's player id or 0, since: start year, a: [alternates' ids], names: [...]}}}.

Anyone can edit Wikipedia, so a name counts only when the NHL's own rosters have that man on that team (this also drops a man who
was traded before the page caught up), a captaincy is empty only when the page says so or the captain has left, and the whole read is
thrown away (the last good file stays) when the page looks broken: fewer than 32 teams, or too few names found.
"""
import datetime as dt
import json
import re

from contracts import ROOT, TEAMS, norm_name, wikitext

OUT = ROOT / "data" / "letters.json"
PAGE = "List of current NHL captains and alternate captains"
ABBR = {v: k for k, v in TEAMS.items()} | {"Utah Mammoth": "UTA", "Utah Hockey Club": "UTA"}
NOTE = ("Captains and alternate captains for the season, from Wikipedia's List of current NHL captains and alternate captains (CC BY-SA), read "
        "every week by pipeline/letters.py. c = captain's player id (0: no captain), since = start year of his first season as this "
        "team's captain, a = alternates, home and road.")


def name_of(row):
    m = re.search(r"\{\{\s*sortname\s*\|([^|{}]*)\|([^|{}]*)", row, re.I)
    if m:
        return f"{m.group(1).strip()} {m.group(2).strip()}"
    for m in re.finditer(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]", row):
        t = (m.group(2) or m.group(1)).strip()
        if t not in ABBR and not re.search(r"season|File:|Image:", m.group(1)):
            return t
    return None


def table(wt, head):
    """Rows of the first table under a heading: (team, name or None, start year, D or not, says vacant)."""
    m = re.search(rf"==\s*{head}\s*==(.*?)(?:\n==[^=]|\Z)", wt, re.S)
    t = re.search(r"\{\|(.*?)\n\|\}", m.group(1), re.S) if m else None
    out, team = [], None
    for row in re.split(r"\n\|-[^\n]*", t.group(1)) if t else []:
        row = re.sub(r"<ref[^>/]*/>|<ref[^>]*>.*?</ref>|<!--.*?-->|\{\{\s*efn.*?\}\}(?=\s*(?:\n|$))", "", row, flags=re.S)
        h = re.search(r"^!.*?\[\[([^\]|]+)", row, re.M)
        if h and h.group(1).strip() in ABBR:
            team = ABBR[h.group(1).strip()]
        body = re.sub(r"^!.*$", "", row, flags=re.M)
        if not team or not body.strip():
            continue
        y = re.search(r"\b(20\d\d)\s*[–-]\s*\d\d", body)
        out.append((team, name_of(body), int(y.group(1)) if y else None,
                    bool(re.search(r"\{\{\s*sort\s*\|\s*\d\s*\|\s*D\s*\}\}|^\|+\s*D\s*$", body, re.M)), bool(re.search(r"vacant", body, re.I))))
    return out


def build(wt, players, old):
    """(teams, problems). players: docs/data/players.json rows."""
    on = {}
    for p in players:
        if p.get("team"):
            on.setdefault((p["team"], norm_name(p["name"])), []).append(p)
    last = {}
    for p in players:
        if p.get("team"):
            last.setdefault((p["team"], norm_name(p["name"].split(" ", 1)[-1])), []).append(p)
    byid = {p["id"]: p for p in players}

    def find(team, name, d):
        l = on.get((team, norm_name(name))) or last.get((team, norm_name(name.split(" ", 1)[-1]))) or []
        if len(l) > 1:                                         # two men of one name on one team (Vancouver's Petterssons): the position tells
            l = [p for p in l if (p["pos"] == "D") == d]
        return l[0] if len(l) == 1 else None
    caps, alts = table(wt, "Captains"), table(wt, "Alternate captains")
    teams, bad = {}, []
    for team, name, y, d, vacant in caps:
        p = find(team, name, d) if name else None
        was = (old.get(team) or {}).get("c") or 0
        if name and not p:
            bad.append(f"{team} captain {name} isn't on the team")
        if not name and not vacant and was and (byid.get(was) or {}).get("team") == team:
            bad.append(f"{team}: no captain read, kept {was}")
            teams[team] = dict(old[team], a=[])
            continue
        teams[team] = {"c": p["id"] if p else 0, "since": y if p else None, "a": [], "names": [p["name"]] if p else []}
    for team, name, y, d, vacant in alts:
        if not name or team not in teams:
            continue
        p = find(team, name, d)
        if not p:
            bad.append(f"{team} alternate {name} isn't on the team")
        elif p["id"] != teams[team]["c"] and p["id"] not in teams[team]["a"]:
            teams[team]["a"].append(p["id"])
            teams[team]["names"].append(p["name"])
    return teams, bad


def main():
    players = json.loads((ROOT / "docs" / "data" / "players.json").read_text())["players"]
    old = json.loads(OUT.read_text())
    teams, bad = build(wikitext(PAGE), players, old["teams"])
    nc, na = sum(1 for t in teams.values() if t["c"]), sum(len(t["a"]) for t in teams.values())
    print("teams", len(teams), "| captains", nc, "| alternates", na, "| left out:", "; ".join(bad) or "nobody", flush=True)
    if len(teams) != 32 or nc < 20 or na < 50 or len(bad) > 20:
        print("The page doesn't read right: kept the last good list")
        return
    byid = {p["id"]: p["name"] for p in players}
    for t in sorted(teams):
        a, b = old["teams"].get(t) or {"c": 0, "a": []}, teams[t]
        if a["c"] != b["c"] or set(a["a"]) != set(b["a"]):
            n = lambda l: ", ".join(byid.get(i, str(i)) for i in l if i) or "nobody"
            print(f"  {t}: C {n([a['c']])} -> {n([b['c']])} | A {n(a['a'])} -> {n(b['a'])}")
    if teams != old["teams"] or old.get("note") != NOTE:
        OUT.write_text(json.dumps({"note": NOTE, "read": dt.date.today().isoformat(), "source": "https://en.wikipedia.org/wiki/" + PAGE.replace(" ", "_"),
                                   "teams": dict(sorted(teams.items()))}, ensure_ascii=False, indent=1))
        print("written")
    else:
        print("no change")


if __name__ == "__main__":
    main()
