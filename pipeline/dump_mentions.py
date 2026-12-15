"""Temporary: save the sentences and signing-table rows contracts.py reads, for offline tests."""
import concurrent.futures as cf, gzip, json, re
import contracts as C
players = json.loads(gzip.decompress((C.HIST / "players.json.gz").read_bytes()))
act = C.HIST / "active.json.gz"
if act.exists():
    players.update(json.loads(gzip.decompress(act.read_bytes())))
rosters = json.loads((C.HIST / "rosters.json").read_text())["teams"]
want = {i for t in rosters.values() for i in t["roster"] + t["prospects"]}
for k, p in players.items():
    if p.get("team") in rosters and p.get("active") and any(s["league"] == "NHL" and s["season"] >= 20252026 for s in p["seasons"]):
        want.add(int(k))
titles = C.wikidata_titles()
table = C.team_signings(titles, want, players)
def work(pid):
    try:
        text, _ = C.article_text(titles[pid]) if pid in titles else ("", None)
    except Exception:
        text = ""
    ss = C.sentences(text)
    keep = [s if re.search(r"contract|extension|\bdeal|pact|20[0-3]\d|buyout|bought out|terminat|waive", s, re.I) else "" for s in ss]
    while keep and not keep[-1]:
        keep.pop()
    p = players.get(str(pid)) or {}
    return pid, {"title": titles.get(pid), "name": p.get("name"), "birth": p.get("birth") or p.get("birthDate"), "s": keep, "t": table.get(pid, [])}
with cf.ThreadPoolExecutor(max_workers=4) as ex:
    out = dict(ex.map(work, sorted(want)))
(C.ROOT / "mentions.json.gz").write_bytes(gzip.compress(json.dumps(out).encode()))
print(len(out))
