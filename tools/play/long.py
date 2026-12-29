"""How long can one game go? Plays season after season for SECONDS and prints, for each, the cap, players, made-up men on NHL
rosters, the size of the save (KB in localStorage, MB in IndexedDB), the time it took and any errors.
    python3 tools/play/long.py SECONDS"""
import sys, tempfile, time
from gm import *
t0 = time.time(); LIM = float(sys.argv[1])
SIZE = """() => new Promise((ok) => { const kb = [...Array(localStorage.length).keys()].reduce((a, i) => a + localStorage.key(i).length + (localStorage.getItem(localStorage.key(i)) || "").length, 0) / 1024; indexedDB.databases().then((l) => { let n = 0, left = l.length; if (!left) ok([Math.round(kb), 0]); l.forEach((d) => { const r = indexedDB.open(d.name); r.onsuccess = () => { const db = r.result, st = [...db.objectStoreNames]; let k = st.length; if (!k) { if (!--left) ok([Math.round(kb), n]); return; } st.forEach((x) => { const q = db.transaction(x).objectStore(x).getAll(); q.onsuccess = () => { try { n += JSON.stringify(q.result).length / 1048576; } catch (e) { n += 0; } if (!--k) { db.close(); if (!--left) ok([Math.round(kb), Math.round(n * 10) / 10]); } }; }); }; }); }); })"""
with GM(tempfile.mkdtemp(prefix="long")) as g:
    g.new("UTA", inj=1, start=True); n = 0
    while time.time() - t0 < LIM:
        t1 = time.time(); bad = ""
        for i in range(90):
            j0 = g.info(); dt, did, j = g.play(to=j0["segs"] + 1 if i % 2 == 0 else None) if False else g.play(); s = [x for x in did if "STUCK" in x]
            if s and not g.unstick(s[0]): bad = s[0][:160]; break
            if j["phase"] != "season": break
        if bad: print("stopped", j, bad, flush=True); break
        info = g.T("(() => { const c = HC; return ctxOf(c.A)(() => [YR(), capIn(YR()).toFixed(1), PL.players.length, PL.players.filter((p) => p.status === 'roster').length, PL.players.filter((p) => p.made && p.status === 'roster').length]); })()")
        g.playoffs(); g.draft(1); g.resign(15); g.market(bids=1); x = g.next_season(); n += 1
        print(n, info, j.get("rec"), "size KB/MB", g.js(SIZE), f"{time.time()-t1:.0f}s", x, g.errs()[:1], flush=True)
        if any("STUCK" in str(z) for z in x): break
print("done", n)
