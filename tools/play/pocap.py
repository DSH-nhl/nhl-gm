"""The other teams and the playoff cap (rule 44): pocap.py TEAM [seasons]
A team seldom ends up over it, so this makes it happen: before the last stretch of each season the four best other teams get dead cap
that leaves them short. Checks that nobody it dresses breaks the cap, that who sits doesn't play in the box scores, that the pages say
so, and that a refresh gives the same playoffs. Also lists who was shut down for the year in each season."""
import sys, json, tempfile; from gm import *
team, N = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 2; bad = 0
OVER = """(() => { const c = HC; return ctxOf(c.A)(() => { const y = YR(), r = c.run, l = D.teams.map((x) => x.team).filter((a) => a !== c.t).sort((a, b) => r.odds[b] - r.odds[a]).slice(0, 6);
  D.owed = D.owed || {}; l.forEach((a) => { D.owed[a] = { ...(D.owed[a] || {}), [y]: 22 }; }); return l; }); })()"""
CHECK = """(() => { const c = HC; return ctxOf(c.A)(() => { const r = c.run, W = r.W, y = YR(), out = [], hit = (p) => bookOf(W, p) * (1 - (W.retained[p.id] ? W.retained[p.id].pct / 100 : 0)), po = playoffsOf(c.A, r), made = new Set(r.R.detail.made.map((i) => r.R.names[i])); let n = 0;
  Object.entries(r.pc || {}).forEach(([a, l]) => { const dead = deadIn(a, y) + (((D.owed || {})[a] || {})[y] || 0) + Object.entries(W.retained).reduce((t, [id, q]) => t + (q.by === a && PBY[id] ? PBY[id].aav * q.pct / 100 : 0), 0);
    l.forEach((z, i) => { if (!z) return; n += 1; const men = rostersOf(W)[a].filter((p) => p.rp != null && !isFarm(W, p) && !hurtAt(c.A, p, spanOf().last + PO_DAYS[i], W)), sit = new Set(z.sit), inn = new Set(z.inn), top = ["F", "D", "G"].flatMap((g) => men.filter((p) => p.grp === g && !inn.has(p.id)).map((p) => [p, p.rp / availOf(riskOf(p), g === "G", Math.round(spanOf().per))]).sort((p, q) => q[1] - p[1]).map((q) => q[0]).slice(0, DRESS[g])), on = top.filter((p) => !sit.has(p.id)).concat([...inn].map((id) => PBY[id])), cost = on.reduce((t, p) => t + hit(p), 0) + Math.max(0, 20 - on.length) * minIn(y);
      if (cost + dead > capIn(y) + 0.02) out.push(`${a} round ${i + 1}: ${(cost + dead - capIn(y)).toFixed(2)} over with ${on.length} men`); if (!z.sit.length || !(z.loss >= 0)) out.push(`${a}: ${JSON.stringify(z)}`);
      if (made.has(a)) (po.gb[i + 1] || []).forEach((g) => { z.sit.forEach((id) => { if (g[id] && g[id].gp) out.push(`${PBY[id].name} (${a}) sat for the cap and played in round ${i + 1}`); }); }); }); });
  return { n, out, mine: (r.pc || {})[c.t] ? 1 : 0, shut: r.all.filter((m) => m.sh).map((m) => `${m.t} ${PBY[m.p].name} (${m.why}, ${dayText(gmDate(m.day))})`), pc: Object.entries(r.pc || {}).filter(([a]) => made.has(a)).map(([a, l]) => `${a}: ${l.map((z) => (z ? z.sit.map((id) => lastName(PBY[id])).join("+") + ` over ${z.over} loss ${z.loss}` : "-")).join(" | ")}`), br: po.series.map((x) => [x.a, x.b, x.w, ...x.n]) }; }); })()"""
with GM(tempfile.mkdtemp(prefix="pocap")) as g:
    g.new(team, inj=1, start=True)
    for y in range(N):
        forced = None
        for i in range(90):
            if forced is None and g.info()["pos"] >= g.info()["segs"] - 2: forced = g.T(OVER)
            if g.play()[2]["phase"] != "season": break
        r = g.T(CHECK); print("season", y + 1, "forced:", forced, "| team-rounds over:", r["n"], "| shut down:", r["shut"]); [print("  ", x) for x in r["pc"]]
        for x in r["out"][:10]: print("!!", x); bad += 1
        if not r["n"]: print("!! nobody was over the playoff cap"); bad += 1
        if r["mine"]: print("!! your own team is in it"); bad += 1
        for a in [x.split(":")[0] for x in r["pc"] if not x.split(": ")[1].startswith("-")][:2]:
            t = g.js("(a) => { G.go('#/gm/t/' + a); return document.body.innerText; }", a)
            if "Playoff cap:" not in t: print(f"!! {a}'s page doesn't say who sits"); bad += 1
        g.home(); g.playoffs("round"); g.go("#/gm/moves"); g.home()
        e = g.errs()
        if e: print("!!", e[:2]); bad += 1
        g.summer()
print("problems:", bad)
