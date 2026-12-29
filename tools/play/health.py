"""Does the league stay healthy over many seasons? Plays TEAM through SEASONS seasons (no injuries unless asked) and prints
one line a season: scoring, spread of the standings, ages, pay, rosters, talent. Flags what a real league wouldn't show.
    python3 tools/play/health.py TEAM [seasons] [inj 0/1] [app.js]        app.js: an older build, to see whether an oddity is new"""
import sys, shutil, tempfile, time
from gm import *

team = sys.argv[1]; seasons = int(sys.argv[2]) if len(sys.argv) > 2 else 8; inj = int(sys.argv[3]) if len(sys.argv) > 3 else 0
STATS = r"""(() => { const c = HC; return ctxOf(c.A)(() => {
  const z = c.z, run = c.run, W = c.W, T = z.T, names = D.teams.map((t) => t.team), mean = (l) => l.reduce((a, v) => a + v, 0) / Math.max(1, l.length), sd = (l) => { const m = mean(l); return Math.sqrt(mean(l.map((v) => (v - m) ** 2))); }, q = (l, p) => { const s = l.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  const ros = PL.players.filter((p) => onTeam(W, p) && !isFarm(W, p) && names.includes(W.teamOf[p.id] || p.team)), by = (a) => ros.filter((p) => (W.teamOf[p.id] || p.team) === a), S = Object.entries(z.S).map(([id, s]) => ({ p: PBY[id], s })).filter((x) => x.p && x.s.gp), sk = S.filter((x) => x.p.grp !== "G"), gl = S.filter((x) => x.p.grp === "G" && x.s.gp >= 25);
  const pts = names.map((a) => 2 * T[a].w + T[a].otl), gp = mean(names.map((a) => T[a].gp)), pt = (x) => x.s.g + x.s.a, top = sk.slice().sort((a, b) => pt(b) - pt(a)), sg = sk.slice().sort((a, b) => b.s.g - a.s.g);
  const pay = names.map((a) => capIn(YR()) - (teamCap(a).space - (W.capDelta[a] || 0))), hits = ros.filter((p) => p.aav != null).map((p) => p.aav / capIn(YR()));
  const bad = []; names.forEach((a) => { const l = by(a), n = (g) => l.filter((p) => p.grp === g).length; if (n("G") < 2) bad.push(a + " has " + n("G") + " goalies"); if (n("F") < 12 || n("D") < 6) bad.push(a + " has " + n("F") + " F, " + n("D") + " D"); const well = l.filter((p) => !(injOn(c.A) && hurtAt(c.A, p, spanOf().last))).length; if (well > 29) bad.push(a + " has " + well + " healthy men");      /* no 23-man limit after the deadline */ });
  names.forEach((a, i) => { const rel = injOn(c.A) ? reliefOf(c.A, W, a, stopDays().length) : 0, most = Math.max(capIn(YR()), capIn(YR()) - teamCap(a).space) + rel; /* a man out for the season comes off the cap, and a few real teams start over it */ if (a !== c.t && pay[i] > most + 0.5) bad.push(a + " payroll " + pay[i].toFixed(1) + " over " + most.toFixed(1) + " (cap and injury relief)"); if (pay[i] < floorIn(YR()) - 1) bad.push(a + " payroll " + pay[i].toFixed(1) + " under the floor " + floorIn(YR()).toFixed(1)); });
  const fa = PL.players.filter((p) => p.status === "fa"), pro = PL.players.filter((p) => p.status === "prospect");
  return { y: YR(), gpg: mean(names.map((a) => T[a].gf / T[a].gp)), pp: mean(names.map((a) => T[a].ppg / Math.max(1, T[a].ppo))), sv: mean(gl.map((x) => 1 - x.s.ga / Math.max(1, x.s.sa))), svTop: q(gl.map((x) => 1 - x.s.ga / Math.max(1, x.s.sa)), 0.95), ptsSd: sd(pts), ptsMax: Math.max(...pts), ptsMin: Math.min(...pts), top: top.slice(0, 3).map((x) => x.p.name + " " + pt(x)), t20: mean(top.slice(0, 20).map((x) => x.p.age)), t20m: top.slice(0, 20).filter((x) => x.p.made).length, t35: top.slice(0, 50).filter((x) => x.p.age >= 35).length, spread: [100, 90, 80, 70, 60, 50, 40].map((v) => sk.filter((x) => pt(x) >= v).length).concat([50, 40, 30, 20].map((v) => sk.filter((x) => x.s.g >= v).length)).concat([pt(top[0]), pt(top[4]), pt(top[19]), pt(top[49]), sk.filter((x) => x.p.grp === 'D' && pt(x) >= 60).length]), n100: sk.filter((x) => pt(x) >= 100).length, g50: sk.filter((x) => x.s.g >= 50).length, gTop: sg[0].p.name + " " + sg[0].s.g,
    age: mean(ros.map((p) => p.age)), u22: ros.filter((p) => p.age < 22).length, o35: ros.filter((p) => p.age >= 35).length, men: ros.length / 32, val: ros.reduce((a, p) => a + Math.max(0, p.value), 0) / 32, now: ros.reduce((a, p) => a + Math.max(0, (p.s[0] || 0)), 0) / 32, star: ros.filter((p) => p.s[1] >= 6).length, payMean: mean(pay) / capIn(YR()), payMin: Math.min(...pay) / capIn(YR()), min: hits.filter((h) => h < 0.0095).length / hits.length, big: hits.filter((h) => h >= 0.08).length, heat: D.heat || 1, fa: fa.length, faBest: Math.max(0, ...fa.map((p) => worth3(p))), pro: pro.length, proVal: pro.reduce((a, p) => a + Math.max(0, p.value), 0) / 32, n: PL.players.length, made: ros.filter((p) => p.made).length, trades: (run.moves || []).filter((m) => m.type === "trade" && !m.waiv).length, ext: (run.all || []).filter((m) => m.type === "ext" && m.ai).length, odd: PL.players.filter((p) => !(p.value > -60 && p.value < 120) || !(p.age > 15 && p.age < 50) || (p.aav != null && !(p.aav > 0))).map((p) => p.name).slice(0, 5), bad: bad.slice(0, 6) };
}); })()"""
d = tempfile.mkdtemp(prefix="gm"); t0 = time.time(); rows = []
with GM(d, app=sys.argv[4] if len(sys.argv) > 4 else None) as g:
    g.new(team, inj=inj, start=True)
    for y in range(seasons):
        for i in range(70):
            dt, did, j = g.play()
            s = [x for x in did if "STUCK" in x]
            if s and not g.unstick(s[0]): print("  stuck:", s[0][:160]); break
            if j["phase"] != "season": break
        if g.info()["phase"] == "season": break
        r = g.T(STATS); rows.append(r); g.playoffs()
        print(f"{r['y']}: {r['gpg']:.2f} goals, PP {r['pp']*100:.1f}%, sv {r['sv']:.3f} (best {r['svTop']:.3f}) | points sd {r['ptsSd']:.1f}, {r['ptsMin']}-{r['ptsMax']} | {', '.join(r['top'])}; {r['gTop']} goals; {r['n100']} at 100, {r['g50']} at 50 G; top 20 scorers average {r['t20']:.1f} years, {r['t20m']} made up; {r['t35']} of the top 50 are 35+"
              f" | age {r['age']:.1f}, {r['u22']} under 22, {r['o35']} 35+, {r['men']:.1f} men | value {r['val']:.0f}, this season {r['now']:.1f}, stars {r['star']} | pay {r['payMean']*100:.0f}% (low {r['payMin']*100:.0f}%), min deals {r['min']*100:.0f}%, {r['big']} at 8%+, heat {r['heat']:.2f} | free agents {r['fa']} (best {r['faBest']:.1f}) | prospects {r['pro']}, value {r['proVal']:.0f} | made-up {r['made']} | trades {r['trades']}, ext {r['ext']} | players {r['n']}", flush=True)
        sp = r["spread"]; print("      points 100/90/80/70/60/50/40+: %s | goals 50/40/30/20+: %s | leader %d, 5th %d, 20th %d, 50th %d | D at 60+ %d" % ("/".join(map(str, sp[:7])), "/".join(map(str, sp[7:11])), *sp[11:]), flush=True)
        if r["bad"] or r["odd"]: print("   !!", r["bad"], r["odd"])
        g.draft(); g.resign(12); g.market(bids=1); n = g.next_season(); e = g.errs()
        if e: print("   ERROR", e[:2])
        if any("STUCK" in x for x in n): print("  ", n[-1][:200]); break
m = [sum(r["spread"][i] for r in rows) / len(rows) for i in range(16)]; REAL = [8.4, 15.4, 29.6, 52.6, 88, 135.4, 197, 3.2, 15.2, 48.6, 137.4, 135.8, 106.8, 85.6, 70.6, 10.2]      # the NHL, average of 2021-22 to 2025-26 (data/raw/history)
print("average: points 100+ to 40+ " + ", ".join(f"{a:.0f} ({b:.0f})" for a, b in zip(m[:7], REAL[:7])) + " | goals 50+ to 20+ " + ", ".join(f"{a:.0f} ({b:.0f})" for a, b in zip(m[7:11], REAL[7:11])) + " | leader, 5th, 20th, 50th " + ", ".join(f"{a:.0f} ({b:.0f})" for a, b in zip(m[11:15], REAL[11:15])) + f" | D at 60+ {m[15]:.0f} ({REAL[15]:.0f}); the real NHL in brackets")
print(f"{time.time()-t0:.0f} s"); shutil.rmtree(d, ignore_errors=True)
