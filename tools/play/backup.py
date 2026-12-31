"""Does a game that comes back from a backup file play on exactly as it would have?

Plays a game, backs it up with the page's own code, opens the file in a fresh browser, then plays both on through the same
stops and compares everything the game holds (seasons > 0: that many summers first, so later seasons' data is in the file too).
    python3 tools/play/backup.py TEAM [inj 0/1] [start|today] [summers before the backup] [stops after it]"""
import sys, shutil, tempfile, random
from gm import *

team = sys.argv[1]; inj = int(sys.argv[2]) if len(sys.argv) > 2 else 1; start = (sys.argv[3] if len(sys.argv) > 3 else "start") == "start"
summers = int(sys.argv[4]) if len(sys.argv) > 4 else 0; after = int(sys.argv[5]) if len(sys.argv) > 5 else 4
MAKE = """backupOf(gmLoad()).then(async (f) => { const b = new Uint8Array(await f.blob.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return [f.name, btoa(s)]; })"""
OPEN = """(async () => { const s = atob(%s), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); const x = await restoreFrom(new File([b], 'a.nhlgm')); if (!x) return 'not restored'; savesPut([x]); return 'ok ' + x.team; })()"""

def on(g):
    out = []; rnd = random.Random(7)
    for i in range(after):
        if i % 2 == 1: g.take_offer(i)
        if i % 3 == 0: g.lines("best")
        dt, did, j = g.play(); out.append(g.dump())
        if j["phase"] != "season": break
    return out, g.errs()

a, b = tempfile.mkdtemp(prefix="bk"), tempfile.mkdtemp(prefix="bk")
with GM(a) as g:
    g.new(team, inj=inj, start=start)
    for y in range(summers + 1):
        for i in range(60 if y < summers else 3):
            dt, did, j = g.play()
            if j["phase"] != "season": break
        if y < summers: g.summer(bids=1)
    # saving the file from the menu notes the time in the game, and nothing else (Dec 31: it wiped who had been put back in after an injury)
    KEEP = "JSON.stringify((({ t1, bku, ...x }) => x)(gmLoad()))"; was = g.T(KEEP); g.go("#/gm/menu"); g.js("() => G.click(G.$(`[data-bk='-1']`))"); g.page.wait_for_selector("#bksave"); g.js("() => { const b = G.$('#bksave'); b.removeAttribute('href'); b.click(); }"); g.page.wait_for_timeout(50)
    if g.T(KEEP) != was or not g.T("gmLoad().bku"): print("DIFFERENT: backing up changed the game")
    g.home()
    g.page.wait_for_timeout(500); name, data = g.T(MAKE); homes = g.js("() => localStorage.getItem('__homes')"); first = g.dump(); A, ea = on(g)
print(name, f"{len(data) * 3 / 4 / 1048576:.2f} MB")
with GM(b) as g:
    print(g.T(OPEN % json.dumps(data))); g.js("(h) => localStorage.setItem('__homes', h)", homes); g.go("#/gm/menu"); g.js("() => G.click(G.$(`[data-load='0']`))"); g.page.wait_for_function("document.querySelector('.gmhead')"); second = g.dump(); B, eb = on(g)
def clean(x):
    x = json.loads(json.dumps(x))
    for k in ("fz", "fs", "t1", "bku"): x["g"].pop(k, None)
    x.pop("L", None); return x                     # the trade engine's notes are worked out again when they're needed
bad = 0
for i, (x, y) in enumerate([(first, second)] + list(zip(A, B))):
    r = diff(clean(x), clean(y))
    if r: bad += 1; print("at the backup" if i == 0 else f"stop {i} after it", *r, sep="\n   ")
print("errors", ea, eb) if ea or eb else None
print(f"{team}: {'THE SAME' if not bad and len(A) == len(B) else 'DIFFERENT'} at the backup and over {len(A)} stops after it")
shutil.rmtree(a, ignore_errors=True); shutil.rmtree(b, ignore_errors=True)
