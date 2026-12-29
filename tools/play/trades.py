"""Build trades in the GM game's trade builder the way a person would, and check that what it says holds.

    python3 tools/play/trades.py TEAM [inj 0/1] [today|start] [stops to play first] [summer]
Asks for players around the league (best ones, regulars, bad contracts, prospects), clicks every idea the builder gives
("They'd say yes if you add", "Or take back", "They'd also add", salary kept) and checks the answer really becomes yes;
gets third teams to keep salary on a few, makes those trades, and checks the caps, the pick, the texts and the next stop.
With `summer` it does the same after the season, before free agency."""
import sys, shutil, tempfile, time
from gm import *

team = sys.argv[1]; inj = int(sys.argv[2]) if len(sys.argv) > 2 else 1; start = len(sys.argv) > 3 and sys.argv[3] == "start"; first = int(sys.argv[4]) if len(sys.argv) > 4 else 0; summer = "summer" in sys.argv
bad = []; n = {"asked": 0, "ideas": 0, "none": 0, "third": 0, "made": 0}; slow = 0
def note(x): bad.append(x); print("  !!", x[:500], flush=True)
ANS = "() => { const h = document.querySelector('#verdict h2 span'), a = document.getElementById('app').innerText; return { yes: !!h && h.textContent === 'Yes', why: [...document.querySelectorAll('.nodeal li')].map((e) => e.innerText), ideas: [...document.querySelectorAll('[data-idea]')].map((e) => [e.dataset.idea, e.innerText]), btn: (document.getElementById('togm') || {}).disabled === false, odd: (a.match(/.{0,40}\\b(undefined|NaN|null|Infinity)\\b.{0,40}/) || [''])[0], hash: location.hash }; }"
CAPS = "(() => { const c = HC; return ctxOf(c.A)(() => { const f = () => Object.fromEntries(D.teams.map((t) => [t.team, teamCap(t.team).space])); return within(c.phase === 'summer' ? summerBundle(c.A) : gmBundle(c.A), f); }); })()"

d = tempfile.mkdtemp(prefix="gm")
with GM(d) as g:
    g.new(team, inj=inj, start=start)
    for _ in range(first):
        i = g.info()
        if i["pos"] >= i["segs"] - 3: break      # still before the deadline
        g.play()
    if summer:
        while g.play()[2]["phase"] == "season": pass
        g.playoffs(); g.draft()
    g.home()
    def ask(who):
        global slow
        t, code = who; t0 = time.time(); g.go(f"#/gmtrade?a={team}&b={t}&gb={code}"); a = g.js(ANS); slow = max(slow, time.time() - t0); n["asked"] += 1
        if a["odd"]: note(f"{who}: text {a['odd']}")
        for e in g.errs(): note(f"{who}: ERROR {e[:300]}")
        return a
    c = g.T("(() => { const c = HC; return ctxOf(c.A)(() => within(c.phase === 'summer' ? summerBundle(c.A) : gmBundle(c.A), () => [c.room, teamCap(c.t).space])); })()")
    if not summer and abs(c[0] - c[1]) > 0.02: note(f"cap room: {c[0]:.2f} at the top of the page, {c[1]:.2f} in the trade builder")
    want = g.T("""(() => { const c = HC; return ctxOf(c.A)(() => within(c.phase === 'summer' ? summerBundle(c.A) : gmBundle(c.A), () => { const l = PL.players.filter((p) => p.team && team(p.team) && p.team !== c.t && p.aav != null && p.exp && p.status === 'roster' && !p.hurt), h = (p) => hash32(p.id + 'x'), pick = (f, k) => l.filter(f).sort((a, b) => h(a) - h(b)).slice(0, k);
      return pick((p) => p.value > 15, 4).concat(pick((p) => p.value > 4 && p.value <= 15, 8), pick((p) => p.value > 0.5 && p.value <= 4, 6), pick((p) => p.value < 0, 4), pick((p) => p.aav > 6, 6)).map((p) => [p.team, 'p' + p.id, p.name, p.aav]).concat(PL.players.filter((p) => p.status === 'prospect' && p.team && p.team !== c.t && p.value > 2).sort((a, b) => h(a) - h(b)).slice(0, 4).map((p) => [p.team, 'p' + p.id, p.name, 0])); })); })()""")
    for t, code, name, aav in want:
        a = ask((t, code)); said = len(a["ideas"]); n["none"] += 0 if said or a["yes"] else 1
        print(f"{name} ({t}, {aav}):", "yes" if a["yes"] else "no: " + " / ".join(a["why"])[:170], "| ideas:", "; ".join(x[1] for x in a["ideas"])[:200], flush=True)
        for idea, text in a["ideas"]:
            g.go(a["hash"]); g.js("(h) => { const b = [...document.querySelectorAll('[data-idea]')].find((e) => e.dataset.idea === h); if (b) b.click(); }", idea); b = g.js(ANS); n["ideas"] += 1
            if not b["yes"]: note(f"{name}: idea '{text}' didn't get to yes: {b['why']} {b['hash']}")
    # third teams
    for t, code, name, aav in [w for w in want if w[3] >= 3]:
        a = ask((t, code)); opts = {}
        for r in (25, 50):
            g.js("(x) => { const d = document.getElementById('third'); if (d) d.open = true; const b = document.querySelector(`[data-bq='${x}']`); if (b) b.click(); }", f"{code}~{r}")
            opts[r] = g.js("() => [...document.querySelectorAll('[data-br]')].map((e) => [e.dataset.br, e.innerText])")
        if not opts[50] and not opts[25]: continue
        n["third"] += 1; print(f"third team for {name} ({aav}): 25%:", "; ".join(x[1] for x in opts[25])[:150], "| 50%:", "; ".join(x[1] for x in opts[50])[:150], flush=True)
        o = (opts[50] or opts[25])[0]; pct = 50 if opts[50] else 25
        if n["made"] >= 4: continue
        g.js("(x) => document.querySelector(`[data-bq='${x}']`).click()", f"{code}~{pct}"); g.js("(x) => document.querySelector(`[data-br='${x}']`).click()", o[0]); b = g.js(ANS)
        for _ in range(3):
            if b["yes"] or not b["ideas"]: break
            add = [i for i in b["ideas"] if i[0].startswith("a~")] or b["ideas"]; g.js("(h) => { const b = [...document.querySelectorAll('[data-idea]')].find((e) => e.dataset.idea === h); if (b) b.click(); }", add[-1][0]); b = g.js(ANS)
        if not b["yes"]: print("    no deal:", " / ".join(b["why"])[:200]); continue
        br = o[0].split("~")[2]; c0 = g.T(CAPS); pay = g.T("TS.br.pay"); sent = g.T("(() => { const c = HC; return ctxOf(c.A)(() => within(c.phase === 'summer' ? summerBundle(c.A) : gmBundle(c.A), () => TS.ga.reduce((a, x) => { const p = x[0] === 'p' && PBY[+x.slice(1)]; return a + (p && p.status !== 'prospect' ? p.aav || 0 : 0); }, 0))); })()")
        g.js("() => document.getElementById('togm').click()"); box = g.js("() => G.boxes()"); c1 = g.T(CAPS); n["made"] += 1; keep = aav * pct / 100
        if any("room" in x or "cap" in x for x in box): note(f"{name}: said yes, then {box}")
        if abs((c0[br] - c1[br]) - keep) > 0.02: note(f"{name}: {br} should lose {keep:.2f} of room, lost {c0[br] - c1[br]:.2f}")
        ltir = g.T(f"(() => {{ const c = HC; return ctxOf(c.A)(() => (c.phase === 'summer' ? 0 : reliefOf(c.A, c.W, '{t}', c.pos))); }})()")      # injured-reserve relief changes with the room
        if not ltir and abs((c1[t] - c0[t]) - (aav - sent)) > 2.6: note(f"{name}: {t} should gain {aav - sent:.2f}, gained {c1[t] - c0[t]:.2f}")
        own = g.T("((ks) => { const c = HC; return ctxOf(c.A)(() => within(c.phase === 'summer' ? summerBundle(c.A) : gmBundle(c.A), () => ks.map((k) => D.picks.filter((r) => 'k' + pickKey(r) === k).map((r) => r.owner).join()))); })(" + json.dumps(pay) + ")")
        if any(x != br for x in own): note(f"{name}: the pick went to {own}, not {br}")
        g.go("#/gm/trades/done"); tx = g.js("() => document.getElementById('app').innerText"); i = tx.find("% of")
        print("    made it:", b["hash"][:110], "| text:", tx[max(0, i - 160):i + 90].replace("\n", " ") if i > 0 else "NOT ON THE PAGE")
        if i < 0: note(f"{name}: the third team isn't on the Done trades page")
        again = ask((team if False else t, code))      # he's yours now: nothing to ask
        g.go(f"#/gmtrade?a={team}&b={t}&ga={code}"); r = g.js("() => (document.querySelector('.krule') || {}).innerText || ''")
        if "No salary can be kept" not in r: note(f"{name}: salary could be kept on him again: {r}")
        g.go("#/gm/moves"); look = g.js(ANS)
        if look["odd"]: note(f"moves page: {look['odd']}")
    if not summer:
        for _ in range(2):
            dt, did, j = g.play()
            for e in g.errs(): note(f"play: {e[:300]}")
        d0 = g.dump(True); g.T("(() => { FZ.runs = {}; if (FZ.snaps) FZ.snaps = []; })()"); g.T("renderGM()"); d1 = g.dump(True)
        if json.dumps(d0["now"]["W"], sort_keys=True) != json.dumps(d1["now"]["W"], sort_keys=True): note("played again from opening night, the league isn't the same")
    elif g.info()["room"] >= 0: print("next season:", g.next_season(), g.info())
    for e in g.errs(): note(f"end: {e[:300]}")
shutil.rmtree(d, ignore_errors=True); print(team, n, f"slowest builder page {slow:.2f} s", f"{len(bad)} problems")
