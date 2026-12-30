"""Does every other team stay within its cap? After each season: the room the trade engine gives a team against its real room (cap less payroll,
plus relief for men out for the season). Any difference is a leak; none since rule 39.
    python3 tools/play/caps.py TEAM SEASONS INJ [app.js]"""
import sys, tempfile, shutil
from gm import *
team, n, inj = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]); app = sys.argv[4] if len(sys.argv) > 4 else None; d = tempfile.mkdtemp(prefix="ov")
J = r"""(() => { const c = HC; return ctxOf(c.A)(() => { const W = c.W, run = c.run, L = STATE.get(run), out = []; if (!L) return 'no state';
  D.teams.forEach((t) => { const a = t.team; if (a === c.t) return; const real = teamCap(a).space - (W.capDelta[a] || 0), th = L.T[a].space, rel = (L.rel || {})[a] || 0, leak = D.rv >= 43 ? th - roomWith(real, rel) : th - rel - real; if (Math.abs(leak) < 0.05) return;
    const mv = run.all.filter((m) => (m.type === 'trade' && (m.a === a || m.b === a)) || (m.t === a && (m.type === 'up' || m.type === 'down'))).map((m) => m.type === 'trade' ? [m.day, m.waiv ? 'WAIV' : 'trade', 'in', (m.a === a ? m.gb : m.ga).filter((x) => x[0] === 'p').map((x) => { const p = PBY[+x.slice(1)]; return [p.name, p.aav, p.status, p.farm ? 'farm' : '', (m.ret || {})[x] || 0, (W.down[p.id] || {}).aav || '']; }), 'out', (m.a === a ? m.ga : m.gb).filter((x) => x[0] === 'p').map((x) => { const p = PBY[+x.slice(1)]; return [p.name, p.aav, p.status, p.farm ? 'farm' : '', (m.ret || {})[x] || 0]; })] : [m.day, m.type, PBY[m.p].name, m.aav, m.em ? 'em' : '', m.bk ? 'bk' : '', PBY[m.p].status]);
    out.push([a, 'start room', +teamCap(a).space.toFixed(2), 'thinks', +th.toFixed(2), 'relief', +rel.toFixed(2), 'real', +real.toFixed(2), 'LEAK', +leak.toFixed(2), mv]); });
  return out; }); })()"""
with GM(d, app=app) as g:
    g.new(team, inj=inj, start=True)
    for k in range(n):
        while g.info()["phase"] == "season":
            dt, did, j = g.play(); s = [x for x in did if "STUCK" in x]
            if s and not g.unstick(s[0]): break
        r = g.T(J); print("==", g.info()["y"], len(r) if isinstance(r, list) else r)
        if isinstance(r, list):
            for x in r:
                print("  ", *x[:-1])
                if k == n - 1 or len(sys.argv) > 5:
                    for m in x[-1]: print("       ", m)
        if k < n - 1: g.summer()
shutil.rmtree(d, ignore_errors=True)
