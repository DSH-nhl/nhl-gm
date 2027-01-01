"""Probe: what the trade tables of Wikipedia's NHL transactions pages look like."""
import re
from contracts import wikitext
for y in (2023, 2026):
    w = wikitext(f"{y - 1}–{y % 100:02d} NHL transactions")
    t = w[w.index("==Trades=="):]
    t = re.sub(r"<ref[^>/]*/>|<ref[^>]*>.*?</ref>", "", t, flags=re.S)
    i = re.search(r"=== ?March ?===", t).start()
    print("=====", y); print(t[i:i + 4200])
