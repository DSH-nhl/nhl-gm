"""Stamp a build id into docs/index.html (cache-busting ?v=), docs/app.js (BUILD) and docs/version.json.
Run before every commit that changes app.js or style.css: python3 tools/stamp.py
The site checks version.json (never cached) and offers a reload when a newer build is out."""
import datetime as dt, json, pathlib, re
D = pathlib.Path(__file__).resolve().parent.parent / "docs"
b = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d%H%M")
h = D / "index.html"; s = h.read_text()
s = re.sub(r'href="style\.css(\?v=\w+)?"', f'href="style.css?v={b}"', s)
s = re.sub(r'src="app\.js(\?v=\w+)?"', f'src="app.js?v={b}"', s)
h.write_text(s)
a = D / "app.js"; t = a.read_text()
t, n = re.subn(r'const BUILD = "\w*";', f'const BUILD = "{b}";', t)
assert n == 1, "BUILD line missing in app.js"
a.write_text(t)
(D / "version.json").write_text(json.dumps({"build": b}) + "\n")
print("build", b)
