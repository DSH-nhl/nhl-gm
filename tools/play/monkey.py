"""Presses things at random, as an impatient person on a phone would: opens any GM page, taps any button, link, menu or folded
part it sees (never "Delete", "Start over" or going back a summer), plays on now and then, and after every tap looks for page
errors, words like undefined or NaN, a blank page, and two taps that disagree. Every so often it closes the page and opens the
game again, which must give the same team, lines, picks and cap room.
    python3 tools/play/monkey.py TEAM [taps] [start|today] [inj 0/1] [seed] [width]"""
import sys, shutil, tempfile, time, random, re
from gm import *
team = sys.argv[1]; N = int(sys.argv[2]) if len(sys.argv) > 2 else 600; start = (sys.argv[3] if len(sys.argv) > 3 else "start") == "start"; inj = int(sys.argv[4]) if len(sys.argv) > 4 else 1; seed = int(sys.argv[5]) if len(sys.argv) > 5 else 1; width = int(sys.argv[6]) if len(sys.argv) > 6 else 390
rnd = random.Random(f"{team}{seed}"); found, last = [], []
PAGES = ["", "/team", "/team/roster", "/team/future", "/team/org", "/team/cap", "/team/prog", "/team/sched", "/team/ahl", "/team/ahl", "/needs", "/trades", "/trades/find", "/trades/block", "/trades/pack", "/trades/done", "/fa", "/fa/college", "/fa/cfa", "/draft", "/league", "/league/leaders", "/league/teams", "/league/playoffs", "/league/hot", "/league/ahl", "/league/ahl", "/history", "/history/drafts", "/history/scouts", "/moves", "/review", "/search"]
NO = r"delete|start over|start a new|go back to|back up|backup|undo the season|redo|copy link|share|download|new game|leave|real site|quit"
# what can be tapped now (a dialog first, when one is open), with the words on it
LIST = r"""(no) => { const re = new RegExp(no, 'i'), top = document.querySelector('#news, .modal, dialog[open]') || document.getElementById('app'), vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.disabled; };
  window.__tap = [...top.querySelectorAll('button, a[href^="#/gm"], select, summary, tr.click, input[type=checkbox], input[type=range], input[type=number]')].filter((e) => vis(e) && !re.test(e.textContent + ' ' + (e.id || '')) && !/redo|del|wipe|load|import/i.test((e.id || '') + Object.keys(e.dataset).join(' ')));
  return window.__tap.map((e) => (e.tagName + ' ' + (e.id ? '#' + e.id + ' ' : '') + Object.entries(e.dataset).slice(0, 3).map(([k, v]) => `[${k}=${String(v).slice(0, 24)}]`).join('') + ' ' + (e.tagName === 'SELECT' ? '' : e.textContent.trim().replace(/\s+/g, ' ').slice(0, 50)))); }"""
TAP = r"""([i, r]) => { const e = window.__tap[i]; if (!e || !e.isConnected) return 'gone';
  if (e.tagName === 'SELECT') { const o = [...e.options].filter((x) => !x.disabled); if (!o.length) return ''; e.value = o[Math.floor(r * o.length)].value; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return 'chose ' + e.value; }
  if (e.type === 'range' || e.type === 'number') { const a = +e.min || 0, b = +e.max || 10; e.value = a + Math.round(r * (b - a)); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return 'set ' + e.value; }
  e.click(); return ''; }"""
CHECK = r"""() => { const bad = [], a = document.getElementById('app'), t = a.innerText + ' ' + [...document.querySelectorAll('body > .card.small, #news')].map((e) => e.innerText).join(' '), m = t.match(/.{0,60}\b(undefined|NaN|null|Infinity|\[object)\b.{0,40}/); if (m) bad.push('text: ' + m[0]); if (t.trim().length < 40) bad.push('blank page');
  const w = document.documentElement.scrollWidth, v = document.documentElement.clientWidth; if (w > v + 2) bad.push(`page is ${w} wide on a ${v} screen`); return bad; }"""
# the things a refresh must not change
STATE = r"""(() => { const c = HC; if (!c || !c.W) return null; return ctxOf(c.A)(() => { const W = c.W, on = (p) => W.teamOf[p.id] || p.team; return JSON.stringify({ y: YR(), phase: c.phase, pos: c.pos, room: c.phase === 'summer' ? 0 : Math.round((c.room || 0) * 1000), men: PL.players.filter((p) => on(p) === c.t && p.status !== 'fa').map((p) => [p.id, onTeam(W, p) ? 1 : 0, isFarm(W, p) ? 1 : 0]).sort((a, b) => a[0] - b[0]), picks: Object.entries(W.pickOwner).filter(([k, t]) => t === c.t).map(([k]) => k).sort(), signed: Object.entries(W.signed).map(([k, s]) => [k, s.t, s.aav, s.y]).sort(), moves: c.A.moves.length, cfa: c.A.cfa || 0, elc: c.A.elc || 0, bids: c.A.mkt ? [c.A.mkt.day, Object.keys(c.A.mkt.bids || {}).length] : 0 }); }); })()"""
SANE = r"""(() => { const c = HC; if (!c || !c.W) return []; return ctxOf(c.A)(() => { const W = c.W, bad = [], own = {}; D.picks.forEach((r) => { const k = pickKey(r); own[k] = (own[k] || 0) + r.prob; }); PL.players.forEach((p) => { const s = W.signed[p.id]; if (s && !(s.aav > 0 && s.y > 0)) bad.push(p.name + ' signed for ' + s.aav + ' x ' + s.y); if (p.aav != null && !(p.aav >= 0)) bad.push(p.name + ' cap hit ' + p.aav); }); const ids = PL.players.map((p) => p.id); if (new Set(ids).size !== ids.length) bad.push('a player is in the league twice'); if (c.phase === 'season' && c.room != null && !Number.isFinite(c.room)) bad.push('cap room ' + c.room); if (c.phase === 'season') { const L = linesNow(c.A, W, c.pos).L, l = L.F.flat().concat(L.D.flat(), L.G).filter(Boolean), two = l.filter((x, i) => l.indexOf(x) !== i); if (two.length) bad.push('in the lines twice: ' + two.map((x) => PBY[x].name + ' ' + PBY[x].grp).join(', ')); } return bad; }); })()"""
def note(what):
    k = re.sub(r"\d+", "#", what)
    if k in [re.sub(r"\d+", "#", x) for x in found]: return
    found.append(what); print("  !!", what[:500]); print("     after:", " > ".join(last[-6:])[:900], flush=True)

ROOM = "(() => { const c = HC; return c && c.phase === 'season' ? [+c.room.toFixed(2), c.pos, c.A.n || 1] : null; })()"; room = None
d = tempfile.mkdtemp(prefix="monkey"); t0 = time.time(); plays = refresh = 0
with GM(d, width=width) as g:
    g.new(team, inj=inj, start=start); tap = 0
    while tap < N:
        g.go("#/gm" + rnd.choice(PAGES) if rnd.random() < 0.93 else "#/gmtrade"); last.append("PAGE " + g.js("() => location.hash"))
        for _ in range(rnd.randint(3, 14)):
            l = g.js(LIST, NO)
            if not l: break
            i = rnd.randrange(len(l)); tap += 1; r = g.js(TAP, [i, rnd.random()]); last.append(l[i] + (f" ({r})" if r else ""))
            if rnd.random() < 0.35: g.js(TAP, [i, rnd.random()])                # a second tap: confirms, or an impatient one
            if rnd.random() < 0.1: g.page.wait_for_timeout(rnd.choice([20, 120]))
            for e in g.errs(): note("ERROR " + e[:600])
            for b in g.js(CHECK): note(b)
            if "#/gm" not in g.js("() => location.hash"): last.append("left GM mode"); break
        for b in g.T(SANE): note(b)
        g.js("() => G.boxes()"); g.js("() => { const b = document.querySelector('#newsok'); if (b) b.click(); }")
        if rnd.random() < 0.3:                          # play on, whatever state the taps left things in
            j = g.info(); plays += 1; ph = j["phase"]
            try:
                if ph == "season":
                    dt, did, k = g.play(); s = [x for x in did if "STUCK" in x]
                    if s and not g.unstick(s[0]): g.go("#/gm"); note("can't play on: " + s[0][:200] + " | TRIED: " + " / ".join(x[:160] for x in did[-4:]) + " | HOME: " + g.js("() => (document.getElementById('stage') || app).innerText.replace(/\\s+/g, ' ').slice(0, 700)") + " | " + str(g.T("(() => { const c = HC; return ctxOf(c.A)(() => { const sg = skaterGap(c); return JSON.stringify({ at: gmv.at, room: c.room, gap: sg && { n: sg.n, nF: sg.nF, nD: sg.nD, k: (sg.k || []).length, fs: (sg.fs || []).length }, down: downList(c).slice(0, 3).map((x) => [x.p.name, x.net]), cut: cutList(c).length, over: overRoster(c) }); }); })()")))
                elif ph == "playoffs": g.playoffs(rnd.choice(["game", "round", "all"]))
                elif ph == "summer" and rnd.random() < 0.5: g.draft(1); g.resign(3); g.market(bids=1); x = g.next_season(); [(g.go("#/gm"), note("summer " + z[:200] + " | HOME: " + g.js("() => document.getElementById('app').innerText.replace(/\\s+/g, ' ').slice(100, 900)"))) for z in x if "STUCK" in z]
            except Exception as e: note(f"script stopped in {ph}: {str(e)[:300]}"); g.reload()
            ro = g.T(ROOM); last.append(f"PLAY to {g.info()['phase']} {g.info()['pos']}")
            if ro and ro[0] < -5 and (not room or room[0] >= -5): print(f"     (room {room} -> {ro}; after {' > '.join(last[-8:])[:700]})", flush=True)
            room = ro
        if rnd.random() < 0.12:
            g.go("#/gm"); a = g.T(STATE); g.reload(); g.home(); b = g.T(STATE); refresh += 1; last.append("REFRESH")
            if a != b:
                x, y = json.loads(a or "{}"), json.loads(b or "{}"); note("a refresh changed: " + "; ".join(f"{k}: {str(x.get(k))[:120]} -> {str(y.get(k))[:120]}" if k != "men" else f"men: {[m for m in x[k] if m not in y.get(k, [])][:6]} -> {[m for m in y.get(k, []) if m not in x[k]][:6]}" for k in x if x[k] != y.get(k)))
    j = g.info(); print(f"{team} seed {seed}: {tap} taps, {plays} plays, {refresh} refreshes, now {j['y']} {j['phase']} {j['pos']}; {len(found)} things found; {time.time() - t0:.0f} s")
shutil.rmtree(d, ignore_errors=True)
