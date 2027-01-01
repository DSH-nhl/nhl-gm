"""Probe: what the trade tables of Wikipedia's NHL transactions pages look like."""
import re
from contracts import wikitext
for y in (2022, 2026):
    for t in (f"{y - 1}–{y % 100:02d} NHL transactions", f"List of {y - 1}–{y % 100:02d} NHL season transactions"):
        try:
            w = wikitext(t)
        except Exception as e:  # noqa: BLE001
            w = ""; print(t, type(e).__name__)
        print("=====", t, len(w), re.findall(r"^==+.*?==+", w, re.M)[:30])
        i = w.find("March 1, ")
        print(w[i - 200:i + 3000] if i > 0 else w[:1500])
