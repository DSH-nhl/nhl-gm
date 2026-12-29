"""What can you do with each kind of player at each point of the year? Plays TEAM through one season and its summer, and at every
phase opens one or two men of every kind (yours with years left, yours expiring, entry-level, in the minors, unsigned, another
team's, a pending free agent, unsigned men, draftees) and prints the buttons on his page and what it says. A line with !! is a
dead end: no button, and nothing that says why not or when.
    python3 tools/play/acts.py TEAM [all]            all: print every line, not only the dead ends"""
import sys, tempfile, shutil, re
from gm import *
PICK = r"""(() => { const c = HC; return ctxOf(c.A)(() => { const W = c.W, y1 = YR() + 1, out = {}, put = (k, p) => { (out[k] = out[k] || []).length < 2 && out[k].push([p.id, p.name]); }, tm = (p) => W.teamOf[p.id] || p.team, S = c.phase === 'summer' ? summerOf(c.A, c.run) : null;
  const l = PL.players.slice().sort((a, b) => b.value - a.value);
  l.forEach((p) => { const a = tm(p), me = a === c.t, sg = W.signed[p.id], on = onTeam(W, p), farm = on && isFarm(W, p), ex = p.exp === y1 && !p.ext && !sg, h = c.phase === 'season' && hurtNow(c, p);
    if (me) { if (h) return put('mine, hurt', p); if (sg) return put('mine, signed this season', p); if (farm) return put(p.elc ? 'mine, minors, entry-level' : 'mine, minors', p); if (on) return put(p.elc ? (ex ? 'mine, entry-level, last year' : 'mine, entry-level') : ex ? (isUfa(p) ? 'mine, pending UFA' : 'mine, pending RFA') : p.exp === y1 + 1 ? 'mine, one more year' : 'mine, years left', p); return put('mine, prospect ' + (p.aav != null ? 'signed' : 'not signed'), p); }
    if (!a || !team(a)) return put('nobody\'s, free agent', p);
    if (S && S.free && S.free.has(p.id)) return put('let go by his team, free to sign', p);
    if (p.status === 'prospect') return put('theirs, prospect', p); if (sg) return put('theirs, signed this season', p);
    put(ex ? (isUfa(p) ? 'theirs, pending UFA' : 'theirs, pending RFA') : 'theirs, years left', p); });
  if (S && !S.draft.clock) { S.draft.forEach((x) => put(x.team === c.t ? 'my draftee' : 'their draftee', x.p)); S.udfa.forEach((p) => put('undrafted signing ' + (p.team === c.t ? 'mine' : 'theirs'), p)); }
  return out; }); })()"""
SEE = r"""() => { const app = document.getElementById('app'); app.querySelectorAll('.jumps').forEach((x) => x.remove()); const t = app.innerText; const b = [...app.querySelectorAll('button, a.btn, a.more, a.linkbtn')].filter((x) => x.offsetParent && !/watch list|Compare|Back|Show|Hide|sort/i.test(x.innerText)).map((x) => x.innerText.replace(/\s+/g, ' ').trim()).filter((x) => x);
  const h = app.querySelector('h1'), cut = t.indexOf('Projection'); return [b, t.slice(0, cut > 0 ? cut : 1500).replace(/\s+/g, ' ')]; }"""
WHY = re.compile(r"(retiring|no trades, signings or contracts until|isn.t on the free-agent market|when free agency opens|isn't looking for an NHL deal|nobody can sign him until|he's signed with)", re.I)
def offers(g, phase):
    """sign or bid on a man from his own page: a free agent during the season; a free agent and another team's RFA on July 1"""
    if phase == "season":
        l = g.T("(() => { const c = HC; return ctxOf(c.A)(() => PL.players.filter((p) => p.status === 'fa' && !c.W.signed[p.id] && !hurtNow(c, p)).sort((a, b) => b.value - a.value).slice(0, 30).map((p) => [p.id, p.name, faPrice(c.A, p).mid, c.room])); })()")
        for i, n, mid, room in l:
            if mid * 1.3 > room: continue
            g.go(f"#/gm/p/{i}"); ok = g.js("(i) => { const e = G.$(`#app [data-fi='${i}']`); if (!e) return 0; e.value = 6; e.dispatchEvent(new Event('input')); return 1; }", i)
            if not ok: print("  !! no offer box for", n); return
            g.js("([i, v]) => { const e = G.$(`#app [data-fi='${i}']`); e.value = v; e.dispatchEvent(new Event('input')); G.click(G.$(`#app [data-fo='${i}']`)); }", [i, round(min(room, mid * 1.3), 2)]); print("  signed from his page:", n, g.js("() => G.boxes()")); return
    else:
        r = g.T("(() => { const c = HC; return ctxOf(c.A)(() => { const S = summerOf(c.A, c.run), M = c.A.mkt; return [mktLeft(M).sort((a, b) => worth3(a) - worth3(b)).slice(-60, -59).map((p) => [p.id, p.name]), PL.players.filter((p) => sheetable(c, S, M, p)).sort((a, b) => worth3(a) - worth3(b)).slice(0, 1).map((p) => [p.id, p.name])]; }); })()")
        for i, n in r[0]: g.go(f"#/gm/p/{i}"); print("  bid from his page:", n, g.js("(i) => { const e = G.$(`#app [data-faaav='${i}']`), b = G.$(`#app [data-bid='${i}']`); if (!e || !b) return '!! no offer box'; e.value = 1.2; e.dispatchEvent(new Event('input')); return G.click(b); }", i), g.js("() => G.boxes()"), g.T("(() => Object.keys(HC.A.mkt.my).length)()"), g.js("(i) => !!G.$(`#app [data-unbid='${i}']`)", i))
        for i, n in r[1]: g.go(f"#/gm/p/{i}"); print("  offer sheet from his page:", n, g.js("(i) => !!G.$(`#app [data-sheet='${i}']`)", i), g.js("(i) => G.twice(`#app [data-sheet='${i}']`)", i), g.js("() => G.boxes()"))
def matrix(g, when, every):
    got = g.T(PICK); print(f"== {when}")
    for k in sorted(got):
        for i, n in got[k]:
            g.go(f"#/gm/p/{i}"); g.page.wait_for_timeout(15); b, t = g.js(SEE); b = [x for x in b if x not in ("NHL", "AHL")]
            act = t[t.find("Compare") if "Compare" in t else 0:]; acts = [x for x in b]
            dead = not acts and not WHY.search(t)
            if dead or every: print(("  !! " if dead else "     ") + f"{k:32} {n:24} {acts[:7]}" + ("" if acts else "   | " + t[60:420]))
    e = g.errs(); 
    if e: print("  errors", e[:3])
    sys.stdout.flush()
if __name__ == "__main__":
    team = sys.argv[1]; every = len(sys.argv) > 2; d = tempfile.mkdtemp(prefix="gm")
    with GM(d) as g:
        g.new(team, inj=1, start=True); matrix(g, "opening night", every); done = set()
        for i in range(80):
            dt, did, j = g.play(); s = [x for x in did if "STUCK" in x]
            if s and not g.unstick(s[0]): break
            if j["phase"] != "season": break
            if j["pos"] in (3, 5, 6): matrix(g, f"season, stop {j['pos']}", every); offers(g, "season")
        g.home(); matrix(g, "playoffs", every); g.playoffs(); g.home(); matrix(g, "June, before the draft", every); g.draft(); g.home(); matrix(g, "June, after the draft", every)
        g.home(); g.js("() => G.click(G.$('#openfa'))"); g.js("() => G.boxes()"); g.home(); matrix(g, "July 1", every); offers(g, "July 1"); g.market(bids=1); g.home(); matrix(g, "September", every)
    shutil.rmtree(d, ignore_errors=True)
