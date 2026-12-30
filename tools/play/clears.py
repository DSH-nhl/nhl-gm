"""Rule 45: other teams move salary when they can't fit a man, and look at the playoff cap before they buy at the deadline.

Plays seasons and prints the trades made to clear room (who for, what came back, was he back in the lineup after), the men still
held at the end, and the men bought in the last month who then sat in the playoffs because of the cap. Older builds can be put in
to compare. Flags: a trade that didn't clear the room, a team left short of men, a man traded who couldn't be.
    python3 tools/play/clears.py TEAM [seasons] [start|today] [app.js]"""
import sys, tempfile, shutil
from gm import *

team = sys.argv[1]; seasons = int(sys.argv[2]) if len(sys.argv) > 2 else 2; start = (sys.argv[3] if len(sys.argv) > 3 else "start") == "start"; app = sys.argv[4] if len(sys.argv) > 4 else None
LOOK = r"""(() => { const c = HC; return ctxOf(c.A)(() => { const run = c.run, all = run.all, dl = deadlineDay(), nm = (x) => codeText(x, '').replace(/<[^>]+>/g, ''), txt = (m) => aiText(m).replace(/<[^>]+>/g, '');
  const tr = all.filter((m) => m.type === 'trade' && m.day != null && m.modes), held = all.filter((m) => m.type === 'ir' && !m.sh && !m.off), off = all.filter((m) => m.type === 'ir' && m.off), W = c.W;
  const sq = tr.filter((m) => m.sqz).map((m) => { const [p, need, h] = m.sqz, q = PBY[p], main = PBY[m.main], back = m.gb[0] === 'p' + p ? 'he went' : off.some((x) => x.p === p && x.day >= m.day) ? 'back on ' + (off.find((x) => x.p === p && x.day >= m.day).day - m.day) + ' days later' : h ? 'still held' : held.some((x) => x.p === p && x.day >= m.day) ? 'held anyway' : 'came back without being held'; return { t: txt(m), need, h, hit: +bookOf(W, main).toFixed(2), v: +assetVal('p' + main.id).bal.toFixed(1), add: +packageValue(m.gb.slice(1).map((x) => assetVal(x).bal)).toFixed(1), get: +packageValue(m.ga.map((x) => assetVal(x).bal)).toFixed(1), back, d: dl - m.day }; });
  const late = tr.filter((m) => dl - m.day <= 30), sat = []; if (run.pc) late.forEach((m) => [[m.a, m.gb], [m.b, m.ga]].forEach(([a, cs]) => cs.forEach((x) => { const id = x[0] === 'p' ? +x.slice(1) : 0; if (id && run.pc[a] && run.pc[a][0] && run.pc[a][0].sit.includes(id)) sat.push(PBY[id].name + ' (' + a + ', ' + money(bookOf(W, PBY[id])) + ')'); })));
  const short = D.teams.map((t) => t.team).filter((a) => a !== c.t).map((a) => [a, ['F', 'D', 'G'].map((g) => rosterIn(W, a).filter((p) => !isFarm(W, p) && p.grp === g).length)]).filter(([, n]) => n[0] < 12 || n[1] < 6 || n[2] < 2);
  const pc = run.pc ? Object.entries(run.pc).filter(([, l]) => l[0]).map(([a, l]) => [a, l[0].sit.length, l[0].loss]) : [];
  return { y: YR(), n: tr.length, late: late.length, men: late.filter((m) => m.gb.some((x) => x[0] === 'p')).length, sq, held: held.length, end: held.filter((m) => !off.some((x) => x.p === m.p && x.day >= m.day) && !tr.some((x) => x.day >= m.day && x.ga.concat(x.gb).includes('p' + m.p))).length, sat, short, pc, odds: D.teams.map((t) => [t.team, run.R ? 1 : 0]).length }; }); })()"""
tot = {"trades": 0, "clear": 0, "held": 0, "end": 0, "sat": 0, "late": 0, "pc": 0}; d = tempfile.mkdtemp(prefix="clears")
with GM(d, app=app) as g:
    g.new(team, inj=1, start=start)
    for y in range(seasons):
        for i in range(90):
            if g.play()[2]["phase"] != "season": break
        r = g.T(LOOK); tot["trades"] += r["n"]; tot["clear"] += len(r["sq"]); tot["held"] += r["held"]; tot["end"] += r["end"]; tot["sat"] += len(r["sat"]); tot["late"] += r["late"]; tot["pc"] += len(r["pc"])
        print(f"{r['y']}: {r['n']} trades ({r['late']} in the last month), {len(r['sq'])} to clear room | {r['held']} men held, {r['end']} to the end | teams over the playoff cap {len(r['pc'])}, giving up {sum(x[2] for x in r['pc']):.1f} goals; bought late and sitting: {r['sat']}{' !! short: ' + str(r['short']) if r['short'] else ''}", flush=True)
        for m in r["sq"]: print(f"    {m['t']} | cap hit {m['hit']}, value {m['v']}, back {m['get']}, added {m['add']}; needed {m['need']}{' (held)' if m['h'] else ''}, {m['back']}, {m['d']} days before the deadline", flush=True)
        e = g.errs()
        if e: print("   ERROR", e[:2])
        g.playoffs(); g.draft(); g.resign(12); g.market(bids=1); g.next_season()
shutil.rmtree(d, ignore_errors=True); print(team, tot)
