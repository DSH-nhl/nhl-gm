"""The day Central Scouting's list comes out, rehearsed: does the site's draft board fill in, and does a new GM game draft the real names?

Until the list is out it makes a pretend one in a copy of the site (October's "players to watch", in a random order inside each grade, so
the names are real and the ranks are not: never publish it), runs pipeline/draft_class.py on it, and checks the pages and a new game on it.
Once docs/data/draft.json has a real list, `real` does the same checks on that.
    python3 tools/play/listday.py make                 makes the copy and prints its folder (then any tool here runs in that folder)
    python3 tools/play/listday.py TEAM [start|today] [folder from make, or real]        without the last one: the real list when it's out, else a pretend one
Checks: the board on a phone and a wide screen; in a new game every ranked man has the name, position, club, league, country and age of
the list, before the draft, after it, the next season and on his own page; each plays where his league allows; a game begun before the
list keeps the names it had."""
import datetime as dt, json, pathlib, random, shutil, subprocess, sys, tempfile

HERE = pathlib.Path(__file__).resolve().parents[2]
LG = {"NCAA (BIG10)": "BIG10", "NCAA (H-EAST)": "H-EAST", "NCAA (HE)": "H-EAST", "NCAA (NCHC)": "NCHC", "NCAA (ECAC)": "ECAC"}
NAT = {"SWEDEN": "SWE", "FINLAND": "FIN", "RUSSIA": "RUS", "CZECHIA": "CZE", "SLOVAKIA": "SVK", "SWISS": "CHE", "GERMANY": "DEU", "AUSTRIA": "AUT", "LATVIA": "LVA", "BELARUS": "BLR", "NORWAY": "NOR", "DENMARK": "DNK"}


def make(seed=7):
    """a copy of the site with a pretend 2027 list in it"""
    T = pathlib.Path(tempfile.mkdtemp(prefix="listday."))
    for d in ("docs", "data", "pipeline", "tools"):
        shutil.copytree(HERE / d, T / d)
    rnd, raw = random.Random(seed), T / "data/raw/history"
    W = json.loads((raw / "draft_watch.json").read_text())["2027"]
    sys.path.insert(0, str(T / "pipeline")); from draft_class import proper as cap
    out = {c: [] for c in "1234"}
    for g in "ABCWL":
        l = [r for r in W if r[9][0] == g]; rnd.shuffle(l)
        for last, first, pos, h, w, b, reg, club, lg, _, _, hand in l:
            c = ("3" if pos == "G" else "1") if reg == "NA" else ("4" if pos == "G" else "2")
            nat = next((v for k, v in NAT.items() if lg.startswith(k)), None) or ("USA" if lg.startswith(("USHL", "NTDP", "HIGH", "NAHL")) or "NTDP" in lg else "CAN" if reg == "NA" else "CZE")
            out[c].append([cap(last), cap(first), pos, int(h), w, b, nat, club, LG.get(lg, "BIG10" if lg.startswith("NCAA") else lg), len(out[c]) + 1, None, hand])
    C = json.loads((raw / "cs_rankings.json").read_text()); C["2027"] = out
    (raw / "cs_rankings.json").write_text(json.dumps(C, separators=(",", ":"), ensure_ascii=False))
    r = subprocess.run([sys.executable, "pipeline/draft_class.py"], cwd=T, capture_output=True, text=True)
    (T / "draft_class.txt").write_text(r.stdout + r.stderr)
    if r.returncode: print(r.stdout[-3000:], r.stderr[-3000:]); raise SystemExit("draft_class.py failed")
    return T


if sys.argv[1:2] == ["make"]: print(make()); raise SystemExit

from gm import *
team, mode, src = sys.argv[1], (sys.argv[2:3] or ["today"])[0], (sys.argv[3:4] or [""])[0]
if not src and json.loads((HERE / "docs/data/draft.json").read_text())["status"] != "waiting": src = "real"
T = HERE if src == "real" else pathlib.Path(src) if src else make(); DR = json.loads((T / "docs/data/draft.json").read_text()); B = DR["board"]; bad = []
def no(*x): bad.append(1); print("  !!", *x, flush=True)
CHECK = (pathlib.Path(__file__).parent / "roam.py").read_text().split('CHECK = r"""')[1].split('"""')[0]
GRP = lambda lg: "CHL" if lg in ("OHL", "WHL", "QMJHL") else "NCAA" if lg == "NCAA" else "US" if lg == "USNTDP" or lg.startswith("high school") or (lg.isupper() and len(lg) < 7) else "EU"
OF = {"CHL": "CHL", "NCAA": "NCAA", "USHL": "US", "EUR": "EU", "EJR": "EU", "EUR2": "EU", "AHL": "AHL"}
POS = {"LW": "L", "RW": "R", "F": "C"}
OLD = "ctxOf(HC.A)(() => boardOf(HC.A, 2027).map((p) => p.name + p.pos + p.age))"
KIDS = """ctxOf(HC.A)(() => PL.players.filter((p) => p.real && p.draft && p.draft[0] === 2027).map((p) => { const nhl = p.status === "roster" && !p.farm, sg = p.aav != null || !!p.sgd, m = nhl ? null : msNow(HC.A, p, sg, 1);
  return { id: p.id, name: p.name, pos: p.pos, bc: p.bc, age: p.age, nhl, sg, lg: nhl ? "NHL" : msLeague(p, p.age, sg), t: m && m.t, dlg: p.dlg, was: (p.ms || []).slice(-1)[0] }; }))"""

print(f"{DR['status']}: {len(B)} on the board, {sum('col' in x for x in B)} with a college, {sum('st' in x for x in B)} with seasons")
if DR["status"] == "waiting" or len(B) < 200: no("no list, or a short one")
if len({x["name"] for x in B}) < len(B): print("  two men share a name:", [n for n in {x["name"] for x in B} if sum(y["name"] == n for y in B) > 1])
for x in B:
    if not x["club"] or not x["lg"] or not x["nat"] or not 17.9 <= x["age"] <= 21.5 or not 64 <= (x["h"] or 0) <= 82: print("  odd on the list itself:", {k: x[k] for k in ("n", "name", "pos", "club", "lg", "nat", "age", "h", "w")})
for w in (390, 1280):
    with GM(tempfile.mkdtemp(prefix="gm"), width=w, docs=T / "docs") as g:
        g.go("#/draft"); b = g.js(CHECK, w); e = g.errs(); t = g.js("() => document.getElementById('app').innerText")
        if b or e or B[0]["name"] not in t or "isn't out yet" in t: no("the board's page", w, b, e)
d = tempfile.mkdtemp(prefix="gm")
if src != "real" and json.loads((HERE / "docs/data/draft.json").read_text())["status"] == "waiting":      # a game begun before the list, opened on the day after it
    with GM(d, docs=HERE / "docs", app=T / "docs/app.js") as g: g.new(team, inj=1, start=mode == "start"); g.play(); g.home(); a = g.T(OLD); g.page.wait_for_timeout(1500)
    with GM(d, docs=T / "docs") as g:
        g.reload(); g.home(); b = g.T(OLD)
        if a != b or not g.T("!!SITE_D.cls"): no("a game begun before the list changed its class", a[:3], b[:3])
with GM(tempfile.mkdtemp(prefix="gm"), docs=T / "docs") as g:
    g.new(team, inj=1, start=mode == "start"); g.go("#/gm/draft"); b = g.js(CHECK, 390)
    if b: no("the game's Draft tab", b)
    l = g.T("ctxOf(HC.A)(() => boardOf(HC.A, 2027).map((p) => ({ name: p.name, pos: p.pos, bc: p.bc, age: ageNext(p), lg: msLeague(p, p.age, false), dlg: p.dlg, real: p.real })))")
    for x, p in zip(B, l):
        P = str(x["pos"]).split("/")[0]
        if p["name"] != x["name"] or p["pos"] != POS.get(P, P) or p["bc"] != x["nat"] or abs(p["age"] + 0.21 - x["age"]) > 0.15 or (x["lg"] and OF[p["lg"]] != GRP(x["lg"])): no("not the man on the list:", x["name"], x["pos"], x["lg"], x["nat"], x["age"], p)
    for _ in range(60):
        if g.play()[2]["phase"] != "season": break
    g.playoffs(); g.draft(); g.resign(8); g.market(); by = {x["name"]: x for x in B}; kept = {}
    for y in range(2):
        g.next_season(); k = g.T(KIDS); n = {}
        for p in k:
            x = by[p["name"]]; own = GRP(x["lg"]); now = OF.get(p["lg"], p["lg"]); n[p["lg"]] = n.get(p["lg"], 0) + 1; col = x.get("col", "")
            ok = now in (own, "NHL") or (now == "AHL" and p["sg"]) or (now == "NCAA" and not p["sg"] and (col or own in ("US", "CHL"))) or (now == "AHL" and y) or (now == "US" and own == "US")
            if col and not p["sg"] and own != "NCAA" and not p["nhl"] and (now == "NCAA") != (2027 + y >= int(col[-4:])) and now != "AHL": no("college when he didn't say so, or not when he did:", x["name"], col, p["lg"], p["t"], 2027 + y)
            if not ok: no("plays where he couldn't:", x["name"], x["lg"], x["club"], x["nat"], x["age"], p)
            if y == 0 and p["t"] and p["lg"] in ("CHL", "NCAA", "EUR") and own == now and p["lg"] == OF.get(p["dlg"][0], {"SHL": "EUR", "Liiga": "EUR", "KHL": "EUR", "NL": "EUR", "DEL": "EUR", "OHL": "CHL", "WHL": "CHL", "QMJHL": "CHL"}.get(p["dlg"][0])) and p["t"] != p["dlg"][1]: no("changed clubs over the summer:", x["name"], p["dlg"], p["t"])
            kept.setdefault(p["id"], p["bc"])
            if kept[p["id"]] != p["bc"] or p["name"] not in by: no("somebody else now:", p)
        print(f"  {2027 + y}-{28 + y}: {len(k)} of them, by league {n}", flush=True)
        for p in sorted(k, key=lambda p: -p["id"])[:6]:
            g.go(f"#/gm/p/{p['id']}"); g.page.wait_for_timeout(150); b = g.js(CHECK, 390); e = g.errs()
            if b or e: no("his page:", p["name"], b, e)
        if y == 0:
            for _ in range(60):
                if g.play()[2]["phase"] != "season": break
            g.playoffs(); g.draft(); g.resign(8); g.market()
    e = g.errs()
    if e: no(e[:3])
if not src: shutil.rmtree(T, ignore_errors=True)
print(f"{team}: {len(bad)} problems")
