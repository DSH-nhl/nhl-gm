"""Play GM mode from a script (Playwright + Chrome), with the site's own code and buttons.

Used by roam.py (play-throughs) and oldsaves.py (saved games must play out the same on a new build).
Nothing here is part of the site. Pages come from a docs/ folder on disk, so no server is needed:
    with GM(profile_dir, app="docs/app.js") as g: g.new("COL", inj=1); g.play(1)
`app` can be any build's app.js (git show <commit>:docs/app.js > old.js); the data comes from this checkout.
Math.random and Date.now are fixed, so the same steps give the same game on every build."""
import json, pathlib, mimetypes, time
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
DOCS = ROOT / "docs"
ORIGIN = "http://gm.test/"

INIT = """(() => { let a = %d; Math.random = () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  let n = 0; Date.now = () => 1798500000000 + (n += 1); window.__seed = (x) => { a = x; n = x * 1000; }; window.__err = []; window.addEventListener("error", (e) => window.__err.push(String(e.message) + ((e.error && e.error.stack) ? " " + e.error.stack.split("\\n").slice(1, 6).join(" ").replace(/http:\\/\\/gm\\.test\\//g, "") : "")));
  const ce = console.error; console.error = (...x) => { window.__err.push(x.map((y) => (y && y.stack) || String(y)).join(" ").slice(0, 600)); ce(...x); }; })()"""

# runs inside the page: window.__T(code) evaluates code inside the site's own script, so it can see everything
DRIVER = r"""
window.G = (() => {
  const T = (s) => window.__T(s), $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
  const click = (el) => { if (!el || el.disabled) return false; el.click(); return true; }, twice = (sel) => { click($(sel)); return click($(sel)); };
  const go = (h) => { T(`location.hash = ${JSON.stringify(h)}`); T("route()"); };
  const boxes = () => { const l = $$("body > .card.small").map((e) => e.textContent); $$("body > .card.small").forEach((e) => e.remove()); return l; };
  const info = () => T(`(() => { const c = HC; return { phase: c.phase, pos: c.pos, segs: c.segs, y: YRof(c), rec: c.me && c.me.gp ? c.me.w + "-" + c.me.l + "-" + c.me.otl : "", room: c.room, over: c.over }; })()`.replace("YRof(c)", "ctxOf(c.A)(() => YR())"));
  // what stops play (too few goalies or skaters, over 23, over the cap): fix it with the buttons the page offers
  function fix() {
    const did = [];
    for (let i = 0; i < 25; i++) {
      if ($("#news")) { click($("#newsok")); continue; }
      const up = $("#stage [data-up]"), all = $("#stage [data-upall]"), cut = $("#autocut"), fs = $("#stage [data-fsign]");
      if (up) { click(up); did.push("goalie up"); const b = boxes(); if (b.length) did.push(b[0].slice(0, 90)); continue; }
      if (all) { click(all); did.push("call-ups"); boxes(); continue; }
      if (fs) { did.push("signed: " + fs.textContent); click(fs); boxes(); continue; }
      if (cut) { click(cut); did.push("cuts"); boxes(); continue; }
      const co = $("#capout [data-down]"); if (co) { const id = co.dataset.down; twice(`#capout [data-down="${id}"]`); did.push("cap: down " + id); boxes(); continue; }
      break;
    }
    return did;
  }
  const digest = (o) => { const seen = new Set(); return JSON.stringify(o, (k, v) => (v instanceof Map ? { M: [...v] } : v instanceof Set ? { S: [...v] } : ArrayBuffer.isView(v) ? Array.from(v) : typeof v === "function" ? undefined : v)); };
  // everything a game holds, for comparing builds: the save, every stored result, and the season's statistics
  function dump(all) {                            // all: every stored result, else only the latest
    return digest(T(`(() => { const every = ${all ? 1 : 0}; const g = gmLoad(), A = activeSeason(g), out = { g: JSON.parse(JSON.stringify(g)), runs: {} }; delete out.g.t1; delete out.g.t0;
      within(gmData(A), () => { const n = gmNow(A), z = statsOf(A, n.run);
        out.now = { pos: n.pos, W: n.W, pf: A.pf, stops: stopDays() }; out.S = z && z.S; out.T = z && z.T; out.xp = z && z.xp; out.ln = z && z.ln; out.split = z && z.split; out.fill = z && [...z.fill || []];
        out.ext = PL.players.filter((p) => p.ext).map((p) => [p.id, p.ext, p.aex || 0, p.exg || 0, p.value]);
        const L = n.run && STATE.get(n.run); if (L) out.L = Object.entries(L.T).map(([a, x]) => [a, x.ros.map((p) => p.id), x.fut, x.space, x.pay, x.retN, x.retAmt, x.n, x.firsts]).concat([[...L.moved].sort(), L.avail]);
        if (n.over) { const P = playoffsOf(A, n.run); out.po = P && P.series; out.poS = P && P.S; } });
      Object.entries(FZ ? FZ.runs : {}).forEach(([k, r], i, l) => { if (!every && k !== (A.pre || "") + (out.now.pos >= out.now.stops.length + 1 ? "end" : out.now.pos)) return; out.runs[k] = { key: r.key, log: r.log, pts: r.pts, rw: r.rw, gp: r.gp, day: r.day, odds: r.odds, all: (r.all || []).map((m) => ({ ...m, gr: undefined })), pf: r.pf, delta: r.delta, made: r.R && r.R.made, rp: r.R && r.R.pts, det: r.R && r.R.detail }; });
      return out; })()`));
  }
  return { T, $, $$, click, twice, go, boxes, info, fix, dump };
})();
"""


class GM:
    def __init__(self, profile, app=None, width=390, height=844, seed=12345, docs=None, patch=None):
        self.profile, self.app, self.w, self.h, self.seed = str(profile), pathlib.Path(app) if app else None, width, height, seed
        self.docs, self.patch = pathlib.Path(docs) if docs else DOCS, patch

    def __enter__(self):
        self.pw = sync_playwright().start()
        self.ctx = self.pw.chromium.launch_persistent_context(self.profile, headless=True, viewport={"width": self.w, "height": self.h})
        self.ctx.add_init_script(INIT % self.seed)
        self.ctx.route("**/*", self._serve)
        self.page = self.ctx.pages[0] if self.ctx.pages else self.ctx.new_page()
        self.page.set_default_timeout(120000)
        self.open()
        return self

    def __exit__(self, *a):
        try: self.page.wait_for_timeout(400)          # let the browser finish storing the game
        except Exception: pass
        self.ctx.close(); self.pw.stop()

    def _serve(self, route):
        u = route.request.url
        if not u.startswith(ORIGIN): return route.abort()
        p = u[len(ORIGIN):].split("?")[0].split("#")[0] or "index.html"
        f = self.docs / p
        if p == "version.json" or not f.is_file(): return route.fulfill(status=404, body="")
        if p == "app.js":
            s = (self.app or f).read_text()
            for a, b in (self.patch or []):
                assert a in s, f"patch target missing: {a[:60]}"
                s = s.replace(a, b, 1)
            i = s.rindex("})();"); s = s[:i] + 'window.__T = (code) => eval(code);\n' + s[i:]
            return route.fulfill(status=200, content_type="text/javascript; charset=utf-8", body=s)
        route.fulfill(status=200, content_type=mimetypes.guess_type(p)[0] or "application/octet-stream", body=f.read_bytes())

    def open(self, hash=""):
        self.page.goto("about:blank"); self.page.goto(ORIGIN + "index.html" + hash)
        self.page.wait_for_function("window.__T && document.getElementById('app').children.length > 0")
        self.page.evaluate(DRIVER)

    def reload(self):
        """close the page and open the game again, as a phone does"""
        self.page.wait_for_timeout(300); self.open(); self.go("#/gm"); self.js("() => G.click(G.$(`[data-load='-1']`))"); self.page.wait_for_function("document.querySelector('.gmhead')")

    def js(self, code, arg=None): return self.page.evaluate(code, arg)
    def T(self, code): return self.page.evaluate("(c) => window.__T(c)", code)
    def go(self, h): self.js("(h) => G.go(h)", h)
    def info(self): return self.js("() => G.info()")
    def errs(self):
        e = self.js("() => window.__err.splice(0)")
        if self.js("() => !!document.querySelector('#app .card.warn h2') && document.querySelector('#app .card.warn h2').textContent.includes('hit an error')"): e.append(self.js("() => document.querySelector('#app .card.warn').textContent.slice(0, 700)"))
        return e

    def new(self, team, inj=0, start=False):
        self.go("#/gm/menu/new")
        self.js("([s, i]) => { G.click(G.$(`[data-opt='from:${s}']`)); G.click(G.$(`[data-opt='inj:${i}']`)); }", ["start" if start else "today", inj])
        self.js("(t) => { document.getElementById('gmt').value = t; G.click(document.getElementById('gmgo')); }", team)
        self.page.wait_for_function("document.getElementById('stage')")

    def home(self): self.js("""() => { let k = 0; try { k = +(localStorage.getItem("__homes") || 0) + 1; localStorage.setItem("__homes", k); } catch (e) { /* no storage */ } window.__seed(4242 + 7919 * k); }"""); self.go("#/gm"); self.page.wait_for_function("document.querySelector('.gmhead')")

    def play(self, to=None):
        """play to the next stop (or stop number `to`); returns seconds and what had to be fixed first"""
        self.home(); did = self.js("() => G.fix()"); i = self.info()
        if i["phase"] != "season": return 0, did, i
        t0 = time.time()
        ok = self.js("(to) => { const b = G.$(`#stage [data-play='${to}']`); return G.click(b); }", to or i["pos"] + 1)
        dt = time.time() - t0
        msgs = self.js("() => G.boxes()"); j = self.info()
        if not ok or (j["phase"] == "season" and j["pos"] == i["pos"]): did.append("STUCK: " + " | ".join(msgs))
        return dt, did, j

    def dump(self, all=False): return json.loads(self.js("(a) => G.dump(a)", all))

    # --- things a GM does at a stop, through the page's own buttons (each returns what it did, or "")
    def shut_down(self):
        """ends a hurt man's season (from his page), when one is on long-term injured reserve"""
        id = self.T("(() => { const c = HC; if (!c || typeof shutOk !== 'function') return 0; return ctxOf(c.A)(() => { const l = PL.players.filter((p) => shutOk(c, p)); return l.length ? l[0].id : 0; }); })()")
        if not id: return ""
        self.go(f"#/gm/p/{id}"); r = self.js("(id) => { G.twice(`[data-shut='${id}']`); return G.boxes().join(' '); }", id); self.page.wait_for_timeout(5); return "shut down: " + r

    def take_offer(self, n=0):
        self.go("#/gm/trades"); r = self.js("(n) => { const l = G.$$('[data-offer][data-act=yes]'); const b = l[n % Math.max(1, l.length)]; if (!b) return ''; G.click(b); return 'took an offer'; }", n)
        self.page.wait_for_timeout(5); return r and r + ": " + "; ".join(self.js("() => G.boxes()"))

    def lines(self, kind):
        self.go("#/gm/team")
        if kind in ("best", "coach"): return self.js("(k) => { const f = (u) => G.click(G.$(`[data-um='${u}:${k}']`) || G.$(`[data-um='${u}:best']`)); return f('F') && f('D') ? 'lines: ' + k : ''; }", kind)
        return self.js("""(n) => { const l = G.$$('[data-ln]').filter((e) => /^[FD]/.test(e.dataset.ln)); if (!l.length) return ''; const el = l[n % l.length], o = [...el.options].filter((x) => x.value && x.value !== el.value && !/^up:/.test(x.value)); if (!o.length) return '';
          const pick = o[(n * 7) % o.length]; el.value = pick.value; el.onchange(); return 'lines: ' + el.dataset.ln + ' ' + pick.textContent.slice(0, 30); }""", kind)

    def extend(self, n=0):
        self.go("#/gm/team/cap"); r = self.js("(n) => { const l = G.$$('#exts [data-tkt]'); const b = l[n % Math.max(1, l.length)]; if (!b) return ''; const id = b.dataset.tkt; G.twice(`#exts [data-tkt='${id}']`); return 'extended ' + id; }", n)
        return r and r + ": " + "; ".join(self.js("() => G.boxes()"))

    def unstick(self, why):
        """a way out of a block, as the page suggests; True if something was done"""
        if "salary floor" in why:
            for _ in range(6):
                self.home(); h = self.js("() => { const a = G.$('#floorout a[href^=\"#/gmtrade\"]'); return a ? a.getAttribute('href') : G.$('#floorout') ? 'fa' : ''; }")
                if not h: return True
                if h != "fa": self.go(h); ok = self.js("() => { const b = G.$('#togm'); const t = b ? b.textContent + (b.disabled ? ' (off) ' + (G.$('.nodeal') || {}).innerText : '') : 'no button'; if (b && !b.disabled) G.click(b); G.boxes(); return t; }"); self.last = ok
                if h == "fa" or "off" in ok or "no button" in ok:
                    if not self.sign_fa(): return False
            return False
        if "healthy skaters" in why: self.last = "signed " + self.sign_fa(); return self.last != "signed "
        return False

    def answers(self):
        """offer sheets and arbitration awards waiting for a yes or no (matches the sheet, takes the one-year award, walks away from a big one)"""
        self.js("""() => { for (let i = 0; i < 8; i++) { const a = G.$$('[data-arb]'); if (a.length) { const b = a.find((x) => /:0$/.test(x.dataset.arb)) || a[0]; G.twice(`[data-arb='${b.dataset.arb}']`); continue; } if (G.$('[data-osin]')) { G.twice("[data-osin='1']"); if (G.$('[data-osin]')) G.twice("[data-osin='0']"); continue; } break; } G.boxes(); }""")

    def sign_fa(self, n=0):
        self.go("#/gm/fa"); return self.T("""(() => { const c = HC, A = c.A; return ctxOf(A)(() => { const sg = skaterGap(c), l = PL.players.filter((p) => p.status === 'fa' && !c.W.signed[p.id] && p.grp && faPrice(A, p).need <= c.room + 1e-9 && (!sg || (p.grp === (sg.nF < 12 ? 'F' : 'D')))).sort((a, b) => sg ? rpOf(b) - rpOf(a) : faPrice(A, b).need - faPrice(A, a).need); const p = l[0]; if (!p) return ''; const v = faPrice(A, p).need; A.moves.push({ type: 'sign', p: p.id, t: c.t, aav: v, y: 1, at: c.pos }); gmSave(c.g); renderGM(); return p.name + ' ' + v; }); })()""")

    def callup(self, n=0):
        self.go("#/gm/team/roster"); r = self.js("(n) => { const l = G.$$('[data-up]'); const b = l[n % Math.max(1, l.length)]; if (!b) return ''; G.click(b); return 'call-up'; }", n)
        return r and r + ": " + "; ".join(self.js("() => G.boxes()"))[:120]

    def back_in(self):
        self.home(); return self.js("() => { let n = 0; for (let i = 0; i < 6; i++) { const b = G.$('[data-backin]'); if (!b) break; G.click(b); n++; G.boxes(); } return n ? `${n} back in` : ''; }")


    # --- after the season
    def playoffs(self, by="all"):
        """the playoffs (all at once, or by game), then the lottery"""
        self.home(); self.js("() => { G.boxes(); }")
        for _ in range(140):
            if self.info()["phase"] != "playoffs": return
            r = self.js("""(by) => { const n = G.$('#newsok'); if (n) G.click(n); const l = G.$('#lotgo'); if (l) { G.click(l); if (G.$('#lotgo')) G.click(G.$('#lotgo')); return 'lottery'; } const b = by === 'game' ? G.$('#pogame') : by === 'round' ? G.$('#ponext') : G.$('#poall'); return G.click(b) ? 'po' : 'none'; }""", by)
            if r == "none": break
        assert self.info()["phase"] == "summer", ("playoffs stuck", self.js("() => G.boxes()"))

    def draft(self, picks=0):
        self.home(); self.js("() => G.click(G.$('#dgo'))")
        for i in range(picks): self.js("(i) => { const l = G.$$('[data-dk]'); G.click(l[i % Math.max(1, l.length)]); }", i)
        self.js("() => G.click(G.$('#dauto'))")

    def resign(self, most=30):
        """say yes to what each expiring player asks, best first, while there's cap room; returns who signed"""
        self.home(); out = []
        for _ in range(most):
            r = self.js("""() => { const seen = window.__seen = window.__seen || new Set(), rows = G.$$('#contracts .fa').filter((e) => e.querySelector('[data-tkt]') && !e.textContent.includes('over the cap')), b = rows.map((e) => e.querySelector('[data-tkt]')).find((e) => !seen.has(e.dataset.tkt)); if (!b) return ''; seen.add(b.dataset.tkt); G.twice(`#contracts [data-tkt='${b.dataset.tkt}']`); return G.boxes().join(' ') || 'no'; }""")
            if not r: break
            if "signed" in r: out.append(r)
        self.js("() => { window.__seen = null; }"); return out

    def market(self, days=8, bids=0):
        """open free agency, bid the 'high chance' price on a few men the room allows, day by day; returns your signings"""
        self.home()
        if self.js("() => !!G.$('#openfa')"): self.js("() => G.click(G.$('#openfa'))")
        for d in range(days):
            self.go("#/gm/fa")
            if self.js("() => !!G.$('[data-osin],[data-arb]')"): self.answers()
            if bids and d < 4: self.js("""(n) => { let done = 0; for (const id of G.$$('[data-fopen]').slice(0, 14).map((e) => e.dataset.fopen)) { if (done >= n) break; const o = G.$(`[data-fopen='${id}']`); if (!o) continue; G.click(o); const l = G.$$(`[data-lvp='${id}']`); if (!l.length) continue; G.click(l[l.length - 1]); G.click(G.$(`[data-bid='${id}']`)); if (!G.boxes().some((x) => /room|cap/i.test(x))) done++; } }""", bids)
            if not self.js("() => { const b = G.$('#mktnext'); return G.click(b); }"): break
            self.js("() => G.boxes()")
        for _ in range(6):
            self.home()
            if self.js("() => !!G.$('[data-osin],[data-arb]')"): self.answers()
            if not self.js("() => G.click(G.$('#mktend'))"): break

    def summer_room(self): return self.T("(() => { const c = HC; return ctxOf(c.A)(() => { const S = summerOf(c.A, c.run), M = c.A.mkt || noMkt(), T = mktTeams(S, M)[c.t], left = S.capN - campOf(S, M).T[c.t].cap; return [left, campOf(S, M).T[c.t].cap - floorIn(S.y1)]; }); })()")

    def next_season(self):
        """start the next season; when that's blocked (over the cap, under the floor) clear it as a person could; returns what it did"""
        did = []
        for _ in range(12):
            self.home()
            if self.js("() => { const b = G.$('#year2'); return G.click(b); }"): self.page.wait_for_function("document.getElementById('stage')"); return did
            left, over_floor = self.summer_room()
            if left < 0:
                r = self.T("""(() => { const c = HC, A = c.A; return ctxOf(A)(() => { const S = summerOf(A, c.run), M = A.mkt || noMkt(), T = mktTeams(S, M), l = T[c.t].ros.filter((r) => r.hit >= 1 && !r.rook).sort((a, b) => shedWhy(a.p) - shedWhy(b.p));
                  const need = campOf(S, M).T[c.t].cap - S.capN; const X = T[c.t], cap0 = capOf(X, S), eff = new Map(l.map((r) => [r, cap0 - capOf({ keep: X.keep, ros: X.ros.filter((z) => z !== r) }, S)])), e = (r) => eff.get(r); l.sort((a, b) => (e(b) >= need ? 1 : 0) - (e(a) >= need ? 1 : 0) || (e(a) >= need ? e(a) - e(b) : e(b) - e(a))); /* by what it takes off the cap: with more than 23 men, moving a cheap one takes off nothing */ for (const r of l) { const v = shedWhy(r.p); if (v < -3) continue; const to = Object.keys(T).filter((a) => a !== c.t && S.capN - T[a].cap >= r.hit).sort((a, z) => T[a].cap - T[z].cap)[0]; if (to) { A.shed = (A.shed || []).concat({ p: r.p.id, to, n: 1 }); return "gave " + r.p.name + " to " + to; } } return ""; }); })()""")
                self.T("gmSave(HC.g)"); did.append(r or "nobody to move")
                if not r: break
            elif over_floor < 0 and self.js("() => !!G.$('#floorsum a[href^=\"#/gmtrade\"]')"):
                h = self.js("() => G.$('#floorsum a[href^=\"#/gmtrade\"]').getAttribute('href')"); self.go(h); self.page.wait_for_timeout(30); ok = self.js("() => G.twice('#togm')"); did.append("took a contract to reach the floor: " + str(ok) + " " + "; ".join(self.js("() => G.boxes()"))[:120])
            elif over_floor < 0: self.js("() => { G.go('#/gm/fa'); G.click(G.$('[data-late]')); G.boxes(); }"); did.append("signed a leftover")
            else: break
        did.append("STUCK in the summer: " + self.js("() => (G.$('#year2') || {}).disabled + ' ' + G.boxes().join(' ')")); return did

    def summer(self, bids=0, picks=0):
        self.playoffs(); self.draft(picks); self.resign(); self.market(bids=bids); return self.next_season()


def diff(a, b, path="", out=None, cap=12):
    """the first few places two dumps differ"""
    out = [] if out is None else out
    if len(out) >= cap: return out
    if type(a) != type(b) and not (isinstance(a, (int, float)) and isinstance(b, (int, float))): out.append(f"{path}: {str(a)[:80]} != {str(b)[:80]}")
    elif isinstance(a, dict):
        for k in list(a) + [k for k in b if k not in a]:
            if k not in a or k not in b: out.append(f"{path}.{k}: only in {'first' if k in a else 'second'}")
            else: diff(a[k], b[k], f"{path}.{k}", out, cap)
            if len(out) >= cap: break
    elif isinstance(a, list):
        if len(a) != len(b): out.append(f"{path}: length {len(a)} != {len(b)}")
        for i, (x, y) in enumerate(zip(a, b)):
            diff(x, y, f"{path}[{i}]", out, cap)
            if len(out) >= cap: break
    elif a != b: out.append(f"{path}: {str(a)[:80]} != {str(b)[:80]}")
    return out
