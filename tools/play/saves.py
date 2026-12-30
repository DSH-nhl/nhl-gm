"""Saves (Dec 29): does an old season tucked away in IndexedDB come back exactly, does a full browser say so and go on, and does
a slow or failed read of the game's data keep the game?
    python3 tools/play/saves.py TEAM [seasons, 3 or more]"""
import sys, shutil, tempfile
from gm import *
team = sys.argv[1]; N = max(3, int(sys.argv[2]) if len(sys.argv) > 2 else 3); bad = []
def check(ok, what): print("  ok  " if ok else "  !!  ", what, flush=True); bad.append(what) if not ok else None
SZ = "() => { const r = localStorage.getItem('nhlgm-v1'), g = JSON.parse(r); return [r.length, [g].concat(g.more).map((x) => x.tk || 0).join('')]; }"
def cp(a): e = tempfile.mkdtemp(prefix="saves") + "/x"; shutil.copytree(a, e, ignore=shutil.ignore_patterns("Singleton*")); return e
def back(g):
    g.go("#/gm/moves"); r = g.js("() => { const f = () => document.getElementById('redo2'), b = f(); if (!b) return false; b.click(); if (f()) f().click(); return true; }"); g.page.wait_for_timeout(300)
    g.page.wait_for_function("document.querySelector('.gmhead')", timeout=100000); g.page.wait_for_timeout(1500); return r
d = tempfile.mkdtemp(prefix="saves"); D = {}
with GM(d) as g:
    g.new(team, inj=0, start=True)
    for k in range(N):
        for i in range(90):
            dt, did, j = g.play()
            if j["phase"] != "season": break
        g.playoffs(); g.draft(1); D[k] = json.dumps(g.dump(True)["S"]); g.resign(12); g.market(bids=1); g.next_season(); g.page.wait_for_timeout(1800); print("  season", k + 1, "saved as", g.js(SZ), g.errs()[:1], flush=True)
    for i in range(3): g.play()
with GM(cp(d)) as g:
    g.reload(); g.home(); check("1" in g.js(SZ)[1], "seasons behind the last two are tucked away")
    for k in range(N - 1, max(-1, N - 4), -1): ok = back(g); check(ok and json.dumps(g.dump(True)["S"]) == D[k], f"back to the summer of season {k + 1}: the same stats")
    check(not g.errs(), "no page errors")
with GM(cp(d)) as g:
    g.reload(); g.home(); g.page.wait_for_timeout(1500)
    g.js("() => { const f = Storage.prototype.setItem; window.__lim = 5000; Storage.prototype.setItem = function (k, v) { if (k !== '__homes' && String(v).length > window.__lim) throw new DOMException('full', 'QuotaExceededError'); return f.call(this, k, v); }; }")
    a = g.info()["pos"]; g.play(); g.page.wait_for_timeout(1500); g.go("#/gm"); b = g.info()["pos"]; check(b > a and g.js("() => !!document.getElementById('badsave')"), "a full browser: the game goes on, with a warning on the page")
    g.js("() => { window.__lim = 1e9; }"); g.play(); g.go("#/gm"); check(not g.js("() => !!document.getElementById('badsave')"), "room again: saved, and the warning is gone"); c = g.info()["pos"]; g.reload(); g.home(); check(g.info()["pos"] == c, "and still there after a reload")
for how in ("slow", "bad"):
    with GM(cp(d)) as g:
        g.ctx.add_init_script("""(() => { const o = IDBFactory.prototype.open; window.__bad = '%s'; IDBFactory.prototype.open = function (...a) { if (window.__bad === 'bad') throw new Error('no'); const r = o.apply(this, a); if (window.__bad !== 'slow') return r; return new Proxy(r, { set(t, k, v) { if (k === 'onsuccess') t.onsuccess = () => setTimeout(() => v(), 1500); else t[k] = v; return true; }, get(t, k) { const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } }); }; })()""" % how)
        g.page.goto("http://gm.test/#/gm/team"); g.page.reload(); g.page.wait_for_timeout(14000); T = "() => document.getElementById('app').innerText"
        if how == "bad": check("Try again" in g.js(T), "a failed read says so"); g.js("() => { window.__bad = ''; document.getElementById('fzagain').click(); }"); g.page.wait_for_timeout(2500)
        check(g.js("() => !!document.querySelector('.gmhead')") and not g.js("() => JSON.parse(localStorage.getItem('nhlgm-v1')).lost"), f"a {how} read: the game opens and nothing is lost")
print("problems:", len(bad)); [print("  -", x) for x in bad]
