"""What do rentals (men whose contracts end this summer) cost at the deadline in the game, next to the last five real deadlines?
Plays TEAM through the deadline for some seasons and keeps the other teams' trades of one regular skater, 27 or older, for picks and
prospects in the last 45 days before it; on deadline day it also asks what the best rentals would cost you.
    python3 tools/play/rentals.py TEAM [seasons=1] [inj=1] [today|start] [out.json]
    python3 tools/play/rentals.py show a.json b.json ...        (the real trades are in data/raw/history/deadline_trades.json)"""
import sys, json, shutil, tempfile, gzip, datetime as dt
from gm import *

BK = {"F": [(0, 15), (15, 25), (25, 35), (35, 45), (45, 55), (55, 200)], "D": [(0, 12), (12, 20), (20, 30), (30, 45), (45, 200)]}
GRAB = r"""(() => { const c = HC; return ctxOf(c.A)(() => { const dl = deadlineDay(), z = statsOf(c.A, c.run) || c.z, out = [], inf = (x, from) => { if (x[0] === 'k') { const [y, r, o] = x.slice(1).split('-'); return ['k', +y - YR() - 1, +r, o, Math.round(10 * assetVal(x).bal) / 10]; } const p = PBY[+x.slice(1)]; const s = z && z.S && z.S[p.id]; return ['p', p.name, p.grp, Math.round(10 * p.age) / 10, Math.round(pts34(p, z)), p.cgp || 0, seasonsAfter(p), (p.fa || 'UFA'), Math.round(10 * assetVal(x).bal) / 10, Math.round(10 * assetVal(x).win) / 10, p.status, p.draft ? p.draft[2] : null, Math.round(10 * rpLive(p)) / 10, p.aav]; };
  c.run.all.filter((m) => m.type === 'trade' && !m.waiv && m.modes && m.day >= dl - 45 && m.day <= dl).forEach((m) => out.push({ d: dl - m.day, a: m.a, b: m.b, ga: m.ga.map((x) => inf(x)), gb: m.gb.map((x) => inf(x)), ret: m.ret || {}, modes: m.modes }));
  return { y: YR(), l: out }; }); })()"""

def deals(l):
    """[position, points per 82, age, best pick round or 9, picks, other men, salary kept, value of what came back, his rating] of one regular for futures"""
    out = []
    for t in l:
        for x, y in ((t["ga"], t["gb"]), (t["gb"], t["ga"])):
            reg = [z for z in x if z[0] == "p" and z[5] >= 100 and z[10] == "roster" or z[0] == "p" and z[5] >= 160]
            if len(reg) != 1 or reg[0][6] != 0 or reg[0][7] != "UFA" or reg[0][2] == "G" or reg[0][3] < 26.7: continue
            if any(z[0] == "p" and z[5] >= 100 for z in y) or not y: continue
            p = reg[0]; pk = sorted([z[2], z[1]] for z in y if z[0] == "k")
            out.append([p[2], p[4], p[3], pk[0][0] if pk else 9, pk, [z[1] for z in y if z[0] == "p"], bool(t["ret"]), round(sum(z[4] if z[0] == "k" else z[8] for z in y) - sum(z[4] if z[0] == "k" else z[8] for z in x if z is not p), 1), p[12], p[1], t["d"], p[13]])
    return out

def real():
    H = ROOT / "data/raw/history"; T = json.load(open(H / "deadline_trades.json")); P = json.loads(gzip.decompress((H / "players.json.gz").read_bytes()))
    last = {y: max(t["date"] for t in T if t["date"][:4] == str(y)) for y in {int(t["date"][:4]) for t in T}}
    def line(i, y):
        p = P.get(str(i))
        if not p: return None
        g = lambda s, k: sum(x.get(k) or 0 for x in p["seasons"] if x["league"] == "NHL" and x["type"] == 2 and x["season"] == s)
        a, b = (y - 1) * 10000 + y, (y - 2) * 10000 + y - 1
        return {"pos": p["pos"], "age": (dt.date(y, 3, 7) - dt.date.fromisoformat(p["birth"])).days / 365.25, "gp": g(a, "gamesPlayed"), "p82": 82 * (g(a, "goals") + g(a, "assists") + .5 * (g(b, "goals") + g(b, "assists"))) / max(1, g(a, "gamesPlayed") + .5 * g(b, "gamesPlayed")),
                "cgp": sum(x.get("gamesPlayed") or 0 for x in p["seasons"] if x["league"] == "NHL" and x["type"] == 2 and x["season"] <= a), "name": p["last"]}
    legs = {}
    for t in T:
        for s in t["got"].values():
            for x in s:
                if x[0] == "p" and x[1]: legs.setdefault((x[1], t["date"][:4]), []).append(t)
    out = []
    for t in T:
        y = int(t["date"][:4]); a, b = t["teams"]
        for buy, sell in ((a, b), (b, a)):
            g, back = t["got"][buy], t["got"][sell]; reg = [(x, line(x[1], y)) for x in g if x[0] == "p" and x[1]]; reg = [(x, l) for x, l in reg if l and l["gp"] >= 25 and l["cgp"] >= 100]
            if len(reg) != 1 or len(legs[reg[0][0][1], str(y)]) > 1: continue          # a third team in it: Wikipedia splits those into pairs that don't add up
            x, l = reg[0]; vet = [line(z[1], y) for z in back if z[0] == "p" and z[1]]
            if x[4] != 1 or l["age"] < 26.7 or l["pos"] == "G" or not back or any(v and v["cgp"] >= 100 and v["gp"] >= 25 for v in vet) or (dt.date.fromisoformat(last[y]) - dt.date.fromisoformat(t["date"])).days > 45: continue
            pk = sorted([z[2], z[1] - y] for z in back if z[0] == "k"); out.append(["D" if l["pos"] == "D" else "F", l["p82"], l["age"], pk[0][0] if pk else 9, pk, [z[2] for z in back if z[0] == "p"], x[3] > 0, None, None, f"{l['name']} {y}", None, None])
    return out

def table(l, r, n):
    w = {1: 7.5, 2: 3.8, 3: 1.9, 4: 1.3, 5: 1.1, 6: 1.0, 7: 0.9}                      # a contender's picks on the site's scale, for a rough total
    tot = lambda x: sum(w[k] * .95 ** max(0, d) for k, d in x[4]) + 2.0 * len(x[5])
    for g in "FD":
        print(f"\n{'forwards' if g == 'F' else 'defencemen'}, points per 82".ljust(28) + "n".rjust(5) + "  best pick back: 1st   2nd   3rd  4-7th  none | picks | with another man | salary kept | rough total")
        for lo, hi in BK[g]:
            for who, q in (("NHL 2022-26", r), ("the game", l)):
                q = [x for x in q if x[0] == g and lo <= x[1] < hi]; m = max(1, len(q)); f = lambda c: f"{100 * sum(c(x) for x in q) / m:5.0f}%"
                print(f"{lo:>4}-{hi if hi < 200 else '':<4} {who:12}".ljust(27) + f"{len(q):6d}" + "            " + "".join(f(lambda x, k=k: x[3] in k) for k in ((1,), (2,), (3,), (4, 5, 6, 7), (9,))) + f" | {sum(len(x[4]) for x in q) / m:4.1f}  | {f(lambda x: bool(x[5]))}           | {f(lambda x: x[6])}      | {sum(map(tot, q)) / m:5.1f}")
    print(f"\nrentals a deadline: NHL {len(r) / 5:.0f} (two-team trades only), the game {len(l) / max(1, n):.0f}")

if __name__ == "__main__":
    if sys.argv[1] == "show":
        S = [s for f in sys.argv[2:] for s in json.load(open(f))]; L = [d for s in S for d in deals(s["l"])]; table(L, real(), len(S))
        for x in sorted(L, key=lambda x: -x[1])[:25]: print("  ", x[9], x[0], round(x[2]), "pts", x[1], "| rating", x[8], "| back", x[4], x[5], "| worth", x[7], "| kept" if x[6] else "")
        sys.exit()
    team, n, inj, start = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 1, int(sys.argv[3]) if len(sys.argv) > 3 else 1, len(sys.argv) > 4 and sys.argv[4] == "start"
    d = tempfile.mkdtemp(prefix="gm"); out = []
    with GM(d) as g:
        g.new(team, inj=inj, start=start)
        for i in range(n):
            while True:
                _, did, j = g.play(); s = [x for x in did if "STUCK" in x]
                if s and not g.unstick(s[0]): break
                if j["phase"] != "season" or g.T("(() => { const c = HC; return ctxOf(c.A)(() => pastDl(c.pos)); })()"): break
            out.append(g.T(GRAB)); print(team, out[-1]["y"], "trades before the deadline", len(out[-1]["l"]), "| rentals", len(deals(out[-1]["l"])), flush=True)
            if i < n - 1:
                while g.info()["phase"] == "season":
                    _, did, j = g.play(); s = [x for x in did if "STUCK" in x]
                    if s and not g.unstick(s[0]): break
                g.summer()
    shutil.rmtree(d, ignore_errors=True)
    if len(sys.argv) > 5: json.dump(out, open(sys.argv[5], "w"))
    else: table([x for s in out for x in deals(s["l"])], real(), len(out))
