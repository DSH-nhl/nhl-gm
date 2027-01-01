"""Probe: what the trade tables of Wikipedia's NHL transactions pages look like."""
import re
from contracts import wikitext
for y in (2023, 2026):
    w = wikitext(f"{y - 1}–{y % 100:02d} NHL transactions")
    t = w[w.index("==Trades=="):]
    t = re.sub(r"<ref[^>/]*/>|<ref[^>]*>.*?</ref>", "", t, flags=re.S)
    print("=====", y, re.findall(r"^==+.*?==+", t, re.M))
    m = [x.start() for x in re.finditer(r"March [1-8], 20", t)]
    print(t[m[2] - 300:m[2] + 3300] if len(m) > 2 else t[:2500])
