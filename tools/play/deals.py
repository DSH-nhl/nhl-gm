"""The biggest free-agent deals of each summer in a game: what the pay line says, what he asked, the going rate, what he signed for.
    python3 tools/play/deals.py TEAM SEASONS out.json [app.js]"""
import sys, tempfile, json, shutil
from gm import *
team, n, out = sys.argv[1], int(sys.argv[2]), sys.argv[3]; app = sys.argv[4] if len(sys.argv) > 4 else None; d = tempfile.mkdtemp(prefix="gm"); R = []
J = r"""(() => { const c = HC; return ctxOf(c.A)(() => { const S = summerOf(c.A, c.run), M = c.A.mkt, W = S.W, out = [], T = mktTeams(S, M), seen = new Set(), z = statsOf(c.A, c.run);
  const d = (p) => ({ n: p.name, t: p.team, cgp: p.cgp, v: worth3(p), v1: S.next(p), was: p.aav, age: ageNext(p), ask: S.ask0(p), go: goingRate(p, S), lat: lat34(p, 0, z, 0), latl: lat34(p, carryOf(c.A, p, stopDays().length + 1), z, 1), pts: pts34(p, z), grp: p.grp, s: z.S[p.id] && [z.S[p.id].gp, z.S[p.id].g, z.S[p.id].a], heat: heatOf() });
  M.log.forEach((x) => { const p = PBY[x.p]; if (!p || !isUfa(p)) return; seen.add(p.id); out.push({ ...d(p), aav: x.aav, y: x.y, how: 'mkt' }); });
  Object.entries(T).forEach(([a, x]) => x.ros.forEach((r) => { const p = r.p; if (seen.has(p.id) || r.rook || p.exp !== S.y1 || p.ext || W.signed[p.id] || !isUfa(p)) return; out.push({ ...d(p), aav: r.hit, y: r.y || 0, how: 'team' }); }));
  c.run.all.filter((m) => m.type === 'ext' && PBY[m.p] && isUfa(PBY[m.p])).forEach((m) => out.push({ ...d(PBY[m.p]), aav: m.aav, y: m.y, how: 'ext' }));
  return { cap: S.capN, minN: S.minN, out }; }); })()"""
with GM(d, app=app) as g:
    g.new(team, inj=1, start=True)
    for _ in range(n):
        while g.info()["phase"] == "season":
            dt, did, j = g.play(); s = [x for x in did if "STUCK" in x]
            if s and not g.unstick(s[0]): break
        g.playoffs(); g.draft(); g.resign(12); g.market(bids=1); R.append(g.T(J)); g.next_season()
json.dump(R, open(out, "w")); shutil.rmtree(d, ignore_errors=True)
for s in R:
    print(s["cap"], "heat", round(s["out"][0]["heat"], 3))
    for x in sorted(s["out"], key=lambda x: -x["aav"])[:14]: print("  %-22s %4.1f %s v %4.1f pts %3.0f %s model %4.1f with luck %4.1f ask %4.1f%% rate %4.1f%% signed %4.1f%% x%d %s" % (x["n"], x["age"], x["grp"], x["v"], x["pts"], x["s"], x["lat"], x["latl"], 100*x["ask"]/s["cap"], 100*x["go"]/s["cap"], 100*x["aav"]/s["cap"], x["y"], x["how"]))
