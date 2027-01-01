"""NHL Central Scouting's preliminary "players to watch" list (a PDF, out in October), for the months before its ranked list in January.

It doesn't rank anybody: every player gets a letter. A = a candidate for the first round, B = the second or third, C = the fourth or
fifth, W = the sixth or seventh, LV = hurt, not seen enough (the list's own key). The address of the PDF is different every year, so the year's goes in WATCH by hand; a year already read is skipped.

Runs in GitHub Actions (draft.yml; needs pdftotext). Writes data/raw/history/draft_watch.json:
{year: [[last, first, pos, height in inches, weight, birth date, region NA/ITL, club, league, rating, college, shoots/catches], ...]}
"""
import datetime as dt
import json
import pathlib
import re
import subprocess
import sys
import tempfile
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "raw" / "history" / "draft_watch.json"
UA = {"User-Agent": "Mozilla/5.0 (compatible; nhl-gm fan project; +https://github.com/DSH-nhl/nhl-gm)"}
WATCH = {2027: "https://media.d3.nhle.com/image/private/t_document/prd/ooeazaxsz8401xbkyrsx.pdf"}
ROW = re.compile(r"^\s*(NA|ITL)\s+([A-Z]{1,2})\s+(\S.*?)\s{2,}(\S.*?)\s+(\d{1,2}-[A-Z][a-z]{2}-\d\d)\s+(C|LW|RW|D|G|F|W)\s+([LR])?\s*(\d)'\s*([\d.]+)\"\s+(\d{2,3})\s+(.*)$")


def rows(text):
    out, odd = [], []
    for line in text.splitlines():
        m = ROW.match(line)
        if not m:
            if re.search(r"\d{1,2}-[A-Z][a-z]{2}-\d\d", line):
                odd.append(line)
            continue
        reg, rate, last, first, dob, pos, hand, ft, inch, wt, rest = m.groups()
        c = [x.strip() for x in re.split(r"\s{2,}", rest.strip())] + ["", "", ""]
        out.append([last.strip(), first.strip(), pos, round(12 * int(ft) + float(inch), 2), int(wt), dt.datetime.strptime(dob, "%d-%b-%y").date().isoformat(), reg, c[0], c[1], rate, c[2], hand])
    return out, odd


def main():
    have = json.loads(OUT.read_text()) if OUT.exists() else {}
    for y, url in WATCH.items():
        if str(y) in have and "--again" not in sys.argv:
            continue
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
            pdf = r.read()
        with tempfile.TemporaryDirectory() as d:
            p = pathlib.Path(d) / "w.pdf"
            p.write_bytes(pdf)
            text = subprocess.run(["pdftotext", "-layout", str(p), "-"], capture_output=True, text=True, check=True).stdout
        l, odd = rows(text)
        n = {}
        for r in l:
            n[r[9]] = n.get(r[9], 0) + 1
        print(y, "players", len(l), n, "| lines not read", len(odd))
        for x in odd[:25] + text.splitlines()[:12]:
            print("   ", x[:220])
        for r in l[:6] + [r for r in l if r[9] == "A"]:
            print("  ", r)
        if len(l) >= 200:
            have[str(y)] = l
            OUT.write_text(json.dumps(have, ensure_ascii=False, separators=(",", ":")).replace("],[", "],\n["))


if __name__ == "__main__":
    main()
