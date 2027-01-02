"""Who plays, by age: skaters in the game's seasons next to the real league's, from the files keep.py writes.
    python3 tools/play/keep.py TEAM 8 start - a.json        (a few teams)
    python3 tools/play/old27.py a.json b.json ...
First each season: how many men of 27 or older play at all, 20 games and 40 games, and their share of all skaters' games; then men by age and games
(1 to 19, 20 to 39, 40 or more), 2022-23 to 2025-26 against the game's seasons. The line between 26 and 27 is the one to watch (rule 59)."""
import sys; FILES = sys.argv[1:]; sys.argv = ["x"]
from keep import *
AGES = [(0, 22), (22, 24), (24, 27), (27, 29), (29, 31), (31, 33), (33, 35), (35, 37), (37, 60)]

def by_age(S, lo, hi=999): return [sum(1 for q in S.values() if lo <= q[2] <= hi and a <= q[1] < b) for a, b in AGES]
def share(S): gp = sum(q[2] for q in S.values()); return [100 * sum(q[2] for q in S.values() if a <= q[1] < b) / gp for a, b in AGES]
def line(name, L):
    m = lambda f: [sum(f(S)[i] for S in L) / len(L) for i in range(len(AGES))]; old = lambda f: sum(m(f)[3:])
    print(f"{name:12} 27 or older: {old(lambda S: by_age(S, 1)):.0f} play, {old(lambda S: by_age(S, 20)):.0f} play 20 games, {old(lambda S: by_age(S, 40)):.0f} play 40 | share of games {old(share):.1f}% | by age", " ".join(f"{x:.1f}" for x in m(share)))
def table(name, L):
    m = lambda lo, hi=999: [round(sum(by_age(S, lo, hi)[i] for S in L) / len(L)) for i in range(len(AGES))]
    print(f"{name:12} 1-19 games {m(1, 19)} | 20-39 {m(20, 39)} | 40+ {m(40)}")

if __name__ == "__main__":
    R = real(); G = collections.defaultdict(list); print("ages from", [a for a, _ in AGES])
    for f in FILES:
        for s in json.load(open(f)): G[s["y"]].append({x[0]: [x[1], x[2], x[3]] for x in s["l"]})
    for y in range(2021, 2027): line(f"NHL {y}-{y - 1999}", [R[y]])
    for y in sorted(G): line(f"game {y}-{y - 1999}", G[y])
    print(); table("NHL 2022-26", [R[y] for y in (2022, 2023, 2024, 2025)])
    for a, b in ((2027, 2028), (2029, 2031), (2032, 2040)):
        L = [S for y in G if a <= y <= b for S in G[y]]
        if L: table(f"game {a}-{b}", L)
