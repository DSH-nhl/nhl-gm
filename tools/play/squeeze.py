"""Teams short of cap room, and taking contracts nobody wants (Dec 30): squeeze.py TEAM [seasons]
At stops through each season and in the summer: every team listed as short of room really is, the men it would move cost less than
they would without the squeeze, a price it quotes is one the builder says yes to (also after a refresh), and a bad contract comes with
something. Takes one such deal a season and one in the summer, and checks both teams' room and that the pieces arrive."""
import sys, json, re, tempfile; from gm import *
team, N = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 1; bad = 0; n = {"stops": 0, "teams": 0, "cheaper": 0, "asked": 0, "with": 0, "opened": 0, "made": 0}
def no(x):
    global bad; bad += 1; print("!!", x, flush=True)
SQ = """(() => { const c = HC; return ctxOf(c.A)(() => { const q = squeezes(c); return !q ? [] : inTrade(c, () => [...q].map(([a, x]) => [a, x.need, +teamCap(a).space.toFixed(2), sqWhy(c, x), [...blockOf(c).values()].filter((z) => z.a === a && z.sq).map((z) => { const v = assetVal("p" + z.p.id)[autoMode(a)], cr = capCred(a, z.p.aav, ["p" + z.p.id], v); return [z.p.id, z.p.name, z.p.aav, +v.toFixed(2), +cr.toFixed(2)]; })])); }); })()"""
BADC = """(() => { const c = HC; return ctxOf(c.A)(() => inTrade(c, () => PL.players.filter((p) => p.team && p.team !== c.t && p.status === "roster" && !p.hurt && p.aav >= 1.5 && assetVal("p" + p.id).bal < -1 && p.aav <= teamCap(c.t).space).sort((a, b) => assetVal("p" + a.id).bal - assetVal("p" + b.id).bal).slice(0, 12).map((p) => [p.id, p.name, p.team, p.aav]))); })()"""
ASK = lambda i: f"ctxOf(HC.A)(() => askPrice(HC, 'p{i}', 0))"
ANS = "() => { const r = document.querySelector('.card.result'), b = document.getElementById('togm'); return { txt: r ? r.innerText.slice(0, 300) : '', can: !!b && !b.disabled }; }"
ROOM = "(() => { const c = HC; return ctxOf(c.A)(() => inTrade(c, () => Object.fromEntries(D.teams.map((x) => [x.team, teamCap(x.team).space])))); })()"
with GM(tempfile.mkdtemp(prefix="sqz")) as g:
    def look(take):
        n["stops"] += 1; g.home(); l = g.T(SQ); done = False
        for a, need, sp, why, men in l:
            n["teams"] += 1
            if need <= 0: no(f"{a} need {need}: {why}")
            for i, nm, aav, v, cr in men:
                if cr <= 0 or cr > 0.5 * abs(v) + 0.02: no(f"{nm}: worth {v}, {cr} off")
                n["cheaper"] += 1
        g.go("#/gm/trades"); t = g.js("() => { const e = document.getElementById('squeeze'); return e ? e.innerText : ''; }")
        if "Holiday roster freeze" in g.js("() => document.body.innerText"): g.home(); return False
        if bool(l) != bool(t): no(f"the card {'is missing' if l else 'shows without a team'}: {l}")
        for i, nm, a, aav in [[m[0], m[1], x[0], m[2]] for x in l for m in x[4]][:4] + g.T(BADC)[:6]:
            h = g.T(ASK(i)); n["asked"] += 1; hr = re.findall(r'href="(#/gmtrade[^"]+)"', h)
            if "undefined" in h or "NaN" in h: no(f"{nm}: {re.sub('<[^>]+>', '', h)[:200]}")
            if not hr: continue
            n["with"] += 1; g.go(hr[0].replace("&amp;", "&")); r = g.js(ANS); n["opened"] += 1
            if not r["can"] and "You'd be $" in r["txt"]: continue      # the quote says it puts you over the cap
            if not r["can"]: no(f"{nm} ({a}): quoted, but the builder says no: {r['txt'][:260]}")
            if take and not done:
                g.reload(); g.go(hr[0].replace("&amp;", "&")); r = g.js(ANS)
                if not r["can"]: no(f"{nm} ({a}): the builder says no after a refresh: {r['txt'][:260]}"); continue
                q = dict(x.split("=") for x in hr[0].replace("&amp;", "&").split("?")[1].split("&")); g.home(); r0 = g.T(ROOM); g.go(hr[0].replace("&amp;", "&")); g.js("() => document.getElementById('togm').click()"); box = g.js("() => G.boxes()"); g.home(); r1 = g.T(ROOM); done = True; n["made"] += 1
                if not g.T(f"(() => {{ const c = HC; return ctxOf(c.A)(() => inTrade(c, () => {json.dumps(q['gb'].split('.'))}.every((x) => (x[0] === 'p' ? (PBY[+x.slice(1)] || {{}}).team === c.t : D.picks.some((r) => 'k' + pickKey(r) === x && r.owner === c.t))))); }})()"): no(f"{nm}: not everything arrived {q} {box}")
                if r1[a] <= r0[a] + 0.01: no(f"{a} got no room from sending {nm} ({r0[a]:.2f} -> {r1[a]:.2f})")
                print(f"   took {nm} ({aav:.2f}M) from {a}: gave {q.get('ga') or 'nothing'}, got {q['gb']}; their room {r0[a]:.2f} -> {r1[a]:.2f}", flush=True)
        g.go("#/gm/trades"); t0 = time.time(); g.js("() => { const b = document.getElementById('dumpgo'); if (b) b.click(); }"); g.page.wait_for_timeout(60); t = g.js("() => { const e = document.getElementById('dumpbox'); return e ? e.innerText : ''; }"); n["slow"] = max(n.get("slow", 0), round(time.time() - t0, 2)); hs = g.js("() => [...document.querySelectorAll('#dumpbox a[href*=gmtrade]')].map((a) => a.hash)"); n["paid"] = n.get("paid", 0) + len(hs)
        if "undefined" in t or "NaN" in t: no(t[:200])
        for h in hs[:3]:
            g.go(h); r = g.js(ANS)
            if not r["can"]: no(f"paid to take a contract, but the builder says no: {h} {r['txt'][:200]}")
        g.home(); e = g.errs()
        if e: no(e[:2])
        return done
    g.new(team, inj=1, start=True)
    for y in range(N):
        took = False
        for i in range(90):
            dt, did, j = g.play()
            if j["phase"] != "season": break
            if i % 3 == 1 and g.T("canTrade(HC)"): took = look(not took) or took
        g.home(); g.playoffs("round"); look(True); g.draft(); g.resign(); look(False); g.market(); g.next_season(); print("season", y + 1, n, flush=True)
print("problems:", bad)
