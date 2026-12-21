"""Who owns every 2027, 2028 and 2029 NHL draft pick.

Every team starts with its own pick in each round. TRADED lists picks that
have changed hands (original team -> current owner). Picks whose final
owner depends on where they land (top-10 protection, "better of two picks")
are settled in resolve() inside each simulated season, so their value
reflects the chance each condition is met.

Sources (checked December 14, 2026): Wikipedia's 2027 and 2028 NHL entry
draft pages (traded and conditional picks), NHL.com's 2025-26 and 2026-27
trade trackers, and team announcements for the Larkin (Nov 22, 2026),
Evangelista (Sep 1, 2026), Struble (Oct 9, 2026), Marchenko (Sep 28, 2026)
and Brady Tkachuk (Jun 21, 2026) trades.

Format of a traded pick: (year, round, original_team, owner, note)
"""

AS_OF = "2026-12-20"

TEAMS = ["ANA", "BOS", "BUF", "CAR", "CBJ", "CGY", "CHI", "COL", "DAL", "DET",
         "EDM", "FLA", "LAK", "MIN", "MTL", "NJD", "NSH", "NYI", "NYR", "OTT",
         "PHI", "PIT", "SEA", "SJS", "STL", "TBL", "TOR", "UTA", "VAN", "VGK",
         "WPG", "WSH"]

YEARS = [2027, 2028, 2029]
ROUNDS = range(1, 8)

TRADED = [
    # ---------------- 2027 ----------------
    (2027, 1, "FLA", "CHI", "Seth Jones trade (condition met Apr 2026)"),
    # round 2
    (2027, 2, "BOS", "NYR", "Will Borgen trade, Jul 2026"),
    (2027, 2, "BUF", "WPG", "Stanley/Schenn trade, Mar 2026"),
    (2027, 2, "DAL", "VAN", "Tyler Myers trade, Mar 2026"),
    (2027, 2, "DET", "MTL", "via ANA (Gibson trade); MTL got it Nov 22, 2026"),
    (2027, 2, "FLA", "OTT", "Brady Tkachuk trade, Jun 2026"),
    (2027, 2, "NSH", "DAL", "Bourque/Lyubushkin trade, Jul 2026"),
    (2027, 2, "NYR", "PIT", "Reilly Smith trade, Jul 2024"),
    (2027, 2, "STL", "ANA", "Cam Fowler trade, Dec 2024"),
    (2027, 2, "SJS", "VAN", "Kiefer Sherwood trade, Jan 2026"),
    (2027, 2, "VAN", "CHI", "Mikheyev/Lafferty trade, Jun 2024"),
    (2027, 2, "VGK", "MTL", "via NSH (Hague trade); MTL got it Oct 9, 2026 (Struble)"),
    (2027, 2, "MTL", "DET", "Dylan Larkin trade, Nov 22, 2026"),
    # round 3
    (2027, 3, "ANA", "WSH", "John Carlson trade, Mar 2026"),
    (2027, 3, "BOS", "CBJ", "Andrew Peeke trade, Mar 2024"),
    (2027, 3, "CBJ", "COL", "Valeri Nichushkin trade, Jun 2026"),
    (2027, 3, "DAL", "CAR", "Mikko Rantanen trade, Mar 2025"),
    (2027, 3, "EDM", "NSH", "Spencer Stastney trade, Dec 2025"),
    (2027, 3, "LAK", "PHI", "Andrei Kuzmenko trade, Mar 2025"),
    (2027, 3, "MIN", "CGY", "Coleman/Maatta trade, Jul 2026"),
    (2027, 3, "MTL", "VGK", "Draft-day trade, Jun 2026"),
    (2027, 3, "NJD", "PIT", "Cody Glass trade, Mar 2025"),
    (2027, 3, "PIT", "WSH", "Hendrix Lapierre trade, Jun 2026"),
    (2027, 3, "SJS", "BUF", "Trade, Jun 24, 2026"),
    (2027, 3, "TBL", "CHI", "Jack Pridham trade, Jun 2026"),
    (2027, 3, "WSH", "CBJ", "Egor Chinakhov trade, Dec 2025"),
    (2027, 3, "DET", "MTL", "Dylan Larkin trade, Nov 22, 2026"),
    # round 4
    (2027, 4, "ANA", "STL", "Cam Fowler trade, Dec 2024"),
    (2027, 4, "CGY", "COL", "Nazem Kadri trade, Mar 2026"),
    (2027, 4, "EDM", "UTA", "Troy Stecher trade, Mar 2024"),
    (2027, 4, "NJD", "WSH", "Declan Chisholm trade, Jun 2026"),
    (2027, 4, "NYR", "NSH", "Philip Tomasino trade, Nov 2024"),
    (2027, 4, "PIT", "VAN", "Arturs Silovs trade, Jul 2025"),
    (2027, 4, "TOR", "TBL", "Nick Paul trade, Jul 2026"),
    (2027, 4, "WPG", "BOS", "Pick swap, Jun 27, 2026"),
    (2027, 4, "FLA", "LAK", "FLA -> PHI earlier; PHI -> LAK in Portillo/Thompson trade, Dec 12, 2026"),
    # round 5
    (2027, 5, "BOS", "EDM", "Viktor Arvidsson trade, Jul 2025"),
    (2027, 5, "CHI", "SJS", "Kyle Masters trade, Jan 2026"),
    (2027, 5, "COL", "NSH", "Nick Blankenburg trade, Mar 2026"),
    (2027, 5, "OTT", "VAN", "Pick swap, Jun 27, 2026"),
    (2027, 5, "SJS", "COL", "Alexandar Georgiev trade, Dec 2024"),
    (2027, 5, "TBL", "UTA", "Matt Dumba trade, Mar 2024"),
    (2027, 5, "LAK", "PHI", "Portillo/Thompson trade, Dec 12, 2026"),
    # round 6
    (2027, 6, "NJD", "NYI", "Ondrej Palat trade, Jan 2026"),
    (2027, 6, "OTT", "CHI", "Andre Burakovsky trade, Jun 2026"),
    (2027, 6, "PHI", "TOR", "Scott Laughton trade, Mar 2025"),
    (2027, 6, "WSH", "FLA", "Justin Sourdif trade, Jun 2025"),
    (2027, 6, "NYR", "VAN", "Mancini/Iorio trade, Dec 16, 2026 (conditional: may become NYR's 5th, see CONDITIONS)"),
    # round 7
    (2027, 7, "CGY", "ANA", "Ryan Strome trade, Mar 2026"),
    (2027, 7, "DET", "VGK", "Keegan Kolesar trade, Jul 2026"),
    (2027, 7, "LAK", "MTL", "Pick swap, Jun 27, 2026"),
    (2027, 7, "OTT", "WSH", "Draft-day trade, Jun 2025"),
    (2027, 7, "SJS", "FLA", "Nico Sturm trade, Mar 2025"),
    (2027, 7, "VGK", "DET", "Pick swap, Jun 27, 2026"),
    (2027, 7, "NJD", "WPG", "Trade, Oct 23, 2026"),
    (2027, 7, "WSH", "NJD", "Trade, Nov 1, 2026"),

    # ---------------- 2028 ----------------
    # round 2
    (2028, 2, "COL", "PIT", "Brett Kulak trade"),
    (2028, 2, "CBJ", "VAN", "Conor Garland trade"),
    (2028, 2, "DAL", "PIT", "Matt Dumba trade, Jul 2025"),
    (2028, 2, "EDM", "CHI", "Connor Murphy trade"),
    (2028, 2, "MIN", "NSH", "Michael McCarron trade"),
    (2028, 2, "TBL", "LAK", "Corey Perry trade"),
    (2028, 2, "VGK", "CGY", "Condition met after Vegas lost the 2026 Final"),
    (2028, 2, "NJD", "NSH", "Luke Evangelista trade, Sep 1, 2026"),
    (2028, 2, "DET", "ANA", "via MTL (Larkin trade), Nov 22, 2026"),
    # round 3
    (2028, 3, "FLA", "VGK", "Akira Schmid trade"),
    (2028, 3, "SJS", "PIT", "Alex Nedeljkovic trade"),
    (2028, 3, "STL", "EDM", "Paul Fischer trade"),
    (2028, 3, "VGK", "NSH", "Cole Smith trade"),
    (2028, 3, "NSH", "DAL", "Bourque/Lyubushkin trade, Jul 2026"),
    (2028, 3, "BOS", "NYR", "Will Borgen trade, Jul 2026 (conditional; assumed to transfer)"),
    (2028, 3, "TOR", "TBL", "Nick Paul trade, Jul 2026"),
    (2028, 3, "EDM", "BUF", "Levi trade, Jul 2026"),
    # round 4
    (2028, 4, "SJS", "CHI", "Ellis/Allan trade"),
    (2028, 4, "TOR", "VAN", "Dakota Joshua trade, Jul 2025"),
    (2028, 4, "MTL", "DET", "Dylan Larkin trade, Nov 22, 2026"),
    (2028, 4, "MIN", "CGY", "Coleman/Maatta trade, Jul 2026"),
    # round 5
    (2028, 5, "CBJ", "COL", "Valeri Nichushkin trade, Jun 2026"),
    (2028, 5, "PIT", "NSH", "Pick swap, Jun 27, 2026"),
    (2028, 5, "WSH", "CBJ", "Pick swap, Jun 27, 2026"),
    # round 7
    (2028, 7, "CGY", "PHI", "Farabee/Frost trade, Jan 2025"),
    (2028, 7, "CHI", "SJS", "Ellis/Allan trade"),
    (2028, 7, "BUF", "EDM", "Levi trade, Jul 2026"),

    # ---------------- 2029 ----------------
    (2029, 2, "VGK", "WSH", "Nic Dowd trade, Mar 2026"),
    (2029, 2, "EDM", "PIT", "Trade, Dec 12, 2025"),
    (2029, 2, "NJD", "WPG", "Trade, Oct 23, 2026"),
    (2029, 2, "MIN", "CGY", "Coleman/Maatta trade, Jul 2026"),
    (2029, 3, "COL", "VAN", "via NSH (Drury trade); VAN got it in the Hoglander trade"),
    (2029, 3, "DET", "VGK", "Keegan Kolesar trade, Jul 2026"),
    (2029, 4, "DAL", "VAN", "Tyler Myers trade, Mar 2026"),
    (2029, 4, "NYR", "VAN", "Trade, Nov 20, 2026"),
]

# Conditional picks, settled in resolve(). Text shown on the site.
CONDITIONS = [
    {"picks": [(2027, 1, "MTL"), (2028, 1, "MTL")],
     "text": "DET gets MTL's 2027 1st unless it is a top-10 pick; then MTL keeps it and DET gets MTL's 2028 1st (unprotected). Larkin trade, Nov 22, 2026."},
    {"picks": [(2029, 1, "MTL")],
     "text": "DET gets MTL's 2029 1st unless it is a top-10 pick (then DET gets MTL's 2030 1st, outside this board). Larkin trade."},
    {"picks": [(2027, 1, "COL"), (2028, 1, "COL"), (2029, 1, "COL")],
     "text": "TOR gets COL's 2027 1st unless it is top-10; then TOR gets COL's 2028 1st. NSH holds COL's 2028 1st (via NJD, CGY) if COL's 2027 1st went to TOR and the 2028 pick is outside the top 10; otherwise NSH gets COL's 2029 1st."},
    {"picks": [(2027, 1, "EDM"), (2028, 1, "EDM")],
     "text": "CHI gets EDM's 2027 1st unless it is a top-12 pick; then CHI gets EDM's 2028 1st. Connor Murphy trade."},
    {"picks": [(2027, 1, "TBL"), (2028, 1, "TBL"), (2028, 3, "TBL")],
     "text": "SEA gets TBL's 2027 1st unless it is top-10; then SEA gets TBL's 2028 1st and 2028 3rd."},
    {"picks": [(2027, 1, "TOR"), (2028, 1, "TOR")],
     "text": "PHI and BOS split TOR's 2027 and 2028 1sts. If the 2027 pick is outside the top 10, PHI gets it and BOS gets the 2028 pick; if it is top-10, TOR chooses who gets which (modeled as 50/50)."},
    {"picks": [(2027, 1, "VGK"), (2028, 1, "VGK")],
     "text": "NJD (via CGY) gets VGK's 2027 1st unless it is top-10; then NJD gets VGK's 2028 1st."},
    {"picks": [(2028, 1, "FLA"), (2029, 1, "BOS")],
     "text": "BOS holds FLA's 2028 1st (Marchand trade) and owes it to UTA (Peterka trade) unless it is top-10; then BOS keeps it and UTA gets BOS's 2029 1st."},
    {"picks": [(2028, 1, "DAL"), (2029, 1, "DAL")],
     "text": "CAR gets DAL's 2028 1st unless it is top-10; then CAR gets DAL's 2029 1st. Rantanen trade."},
    {"picks": [(2028, 1, "NYR"), (2029, 1, "NYR")],
     "text": "VGK gets NYR's 2028 1st unless it is top-10; then VGK gets NYR's 2029 1st (assumed). Dorofeyev trade."},
    {"picks": [(2029, 1, "FLA")],
     "text": "OTT gets FLA's 2029 1st unless it is top-10 (then FLA keeps it). Brady Tkachuk trade."},
    {"picks": [(2027, 2, "COL"), (2027, 2, "MIN")],
     "text": "COL owns both its own and MIN's 2027 2nds; CGY gets the better one, COL keeps the other."},
    {"picks": [(2027, 2, "CBJ"), (2027, 2, "WPG")],
     "text": "SEA owned CBJ's and WPG's 2027 2nds: FLA gets the better one; the worse one went to TOR and then back to CBJ (Marchenko trade)."},
    {"picks": [(2027, 3, "UTA"), (2027, 3, "TOR")],
     "text": "UTA owns its own and TOR's 2027 3rds; NYR gets the earlier one (Trocheck trade), UTA keeps the other."},
    {"picks": [(2027, 6, "NYR"), (2027, 5, "NYR")],
     "text": "VAN gets NYR's 2027 6th; it becomes NYR's 2027 5th instead if Victor Mancini plays at least 50% of NYR's remaining regular-season games and NYR makes the 2027 playoffs. Modeled: Mancini's games assumed met, so it upgrades whenever NYR finishes in the top half (playoff approximation). Mancini/Iorio trade, Dec 16, 2026."},
]


def base_owner():
    """owner[(year, round, original_team)] for unconditional ownership."""
    own = {(y, r, t): t for y in YEARS for r in ROUNDS for t in TEAMS}
    for y, r, orig, owner, _ in TRADED:
        own[(y, r, orig)] = owner
    return own


def notes():
    out = {}
    for y, r, orig, owner, note in TRADED:
        out[(y, r, orig)] = note
    for c in CONDITIONS:
        for key in c["picks"]:
            out[key] = c["text"]
    return out


def resolve(own, slot, later, rng):
    """Apply conditional picks for one simulated outcome.

    own:   dict (year, round, orig) -> owner, starting from base_owner()
    slot:  dict (year, orig) -> first-round pick number (1-32) that year
    later: dict (year, orig) -> position (1-32) in rounds 2-7 that year
           (reverse standings with no lottery), so "better" = lower
    Returns a new dict.
    """
    o = dict(own)
    top = lambda y, t, n=10: slot[(y, t)] <= n

    # MTL -> DET (Larkin)
    if top(2027, "MTL"):
        o[(2027, 1, "MTL")] = "MTL"; o[(2028, 1, "MTL")] = "DET"
    else:
        o[(2027, 1, "MTL")] = "DET"
    o[(2029, 1, "MTL")] = "MTL" if top(2029, "MTL") else "DET"

    # COL -> TOR / NSH
    if top(2027, "COL"):
        o[(2027, 1, "COL")] = "COL"; o[(2028, 1, "COL")] = "TOR"; o[(2029, 1, "COL")] = "NSH"
    else:
        o[(2027, 1, "COL")] = "TOR"
        if top(2028, "COL"):
            o[(2028, 1, "COL")] = "COL"; o[(2029, 1, "COL")] = "NSH"
        else:
            o[(2028, 1, "COL")] = "NSH"

    # EDM -> CHI (top-12 protected)
    if top(2027, "EDM", 12):
        o[(2027, 1, "EDM")] = "EDM"; o[(2028, 1, "EDM")] = "CHI"
    else:
        o[(2027, 1, "EDM")] = "CHI"

    # TBL -> SEA
    if top(2027, "TBL"):
        o[(2027, 1, "TBL")] = "TBL"; o[(2028, 1, "TBL")] = "SEA"; o[(2028, 3, "TBL")] = "SEA"
    else:
        o[(2027, 1, "TBL")] = "SEA"

    # TOR -> PHI / BOS
    if not top(2027, "TOR") or rng.random() < 0.5:
        o[(2027, 1, "TOR")] = "PHI"; o[(2028, 1, "TOR")] = "BOS"
    else:
        o[(2027, 1, "TOR")] = "BOS"; o[(2028, 1, "TOR")] = "PHI"

    # VGK -> NJD
    if top(2027, "VGK"):
        o[(2027, 1, "VGK")] = "VGK"; o[(2028, 1, "VGK")] = "NJD"
    else:
        o[(2027, 1, "VGK")] = "NJD"

    # FLA 2028 (BOS) -> UTA, else BOS 2029 -> UTA
    if top(2028, "FLA"):
        o[(2028, 1, "FLA")] = "BOS"; o[(2029, 1, "BOS")] = "UTA"
    else:
        o[(2028, 1, "FLA")] = "UTA"

    # DAL -> CAR
    if top(2028, "DAL"):
        o[(2029, 1, "DAL")] = "CAR"
    else:
        o[(2028, 1, "DAL")] = "CAR"

    # NYR -> VGK
    if top(2028, "NYR"):
        o[(2029, 1, "NYR")] = "VGK"
    else:
        o[(2028, 1, "NYR")] = "VGK"

    # FLA 2029 -> OTT
    o[(2029, 1, "FLA")] = "FLA" if top(2029, "FLA") else "OTT"

    # better/worse of two second- and third-round picks
    def split(y, r, a, b, better_to, worse_to):
        if later[(y, a)] < later[(y, b)]:
            o[(y, r, a)], o[(y, r, b)] = better_to, worse_to
        else:
            o[(y, r, b)], o[(y, r, a)] = better_to, worse_to
    split(2027, 2, "COL", "MIN", "CGY", "COL")
    split(2027, 2, "CBJ", "WPG", "FLA", "CBJ")
    split(2027, 3, "UTA", "TOR", "NYR", "UTA")

    # NYR 2027 6th -> VAN, upgrades to the 5th if NYR makes the playoffs (and Mancini plays 50%,
    # assumed met). Playoffs approximated as finishing in the top 16 (pick position 17-32).
    if later[(2027, "NYR")] > 16:
        o[(2027, 5, "NYR")] = "VAN"; o[(2027, 6, "NYR")] = "NYR"
    else:
        o[(2027, 6, "NYR")] = "VAN"
    return o


# The same conditions as data, for the website's GM mode, which settles them on the game's own draft order.
# A node is {"set": [year, round, orig, owner]} or {"if": cond, "then": [...], "else": [...]}; a cond is
# {"top": [year, team, n]} (that year's first-round pick is in the top n), {"better": [year, a, b]} (a's pick in
# rounds 2-7 comes before b's), {"missed": [year, team]} (the team missed the playoffs that year) or
# {"rand": name} (a coin flip). resolve_rules() must give the same owners as resolve(); check_rules() tests it.
def _s(y, r, o, w):
    return {"set": [y, r, o, w]}


RULES = [
    {"if": {"top": [2027, "MTL", 10]}, "then": [_s(2027, 1, "MTL", "MTL"), _s(2028, 1, "MTL", "DET")], "else": [_s(2027, 1, "MTL", "DET")]},
    {"if": {"top": [2029, "MTL", 10]}, "then": [_s(2029, 1, "MTL", "MTL")], "else": [_s(2029, 1, "MTL", "DET")]},
    {"if": {"top": [2027, "COL", 10]}, "then": [_s(2027, 1, "COL", "COL"), _s(2028, 1, "COL", "TOR"), _s(2029, 1, "COL", "NSH")],
     "else": [_s(2027, 1, "COL", "TOR"), {"if": {"top": [2028, "COL", 10]}, "then": [_s(2028, 1, "COL", "COL"), _s(2029, 1, "COL", "NSH")], "else": [_s(2028, 1, "COL", "NSH")]}]},
    {"if": {"top": [2027, "EDM", 12]}, "then": [_s(2027, 1, "EDM", "EDM"), _s(2028, 1, "EDM", "CHI")], "else": [_s(2027, 1, "EDM", "CHI")]},
    {"if": {"top": [2027, "TBL", 10]}, "then": [_s(2027, 1, "TBL", "TBL"), _s(2028, 1, "TBL", "SEA"), _s(2028, 3, "TBL", "SEA")], "else": [_s(2027, 1, "TBL", "SEA")]},
    {"if": {"top": [2027, "TOR", 10]}, "then": [{"if": {"rand": "TOR"}, "then": [_s(2027, 1, "TOR", "PHI"), _s(2028, 1, "TOR", "BOS")], "else": [_s(2027, 1, "TOR", "BOS"), _s(2028, 1, "TOR", "PHI")]}],
     "else": [_s(2027, 1, "TOR", "PHI"), _s(2028, 1, "TOR", "BOS")]},
    {"if": {"top": [2027, "VGK", 10]}, "then": [_s(2027, 1, "VGK", "VGK"), _s(2028, 1, "VGK", "NJD")], "else": [_s(2027, 1, "VGK", "NJD")]},
    {"if": {"top": [2028, "FLA", 10]}, "then": [_s(2028, 1, "FLA", "BOS"), _s(2029, 1, "BOS", "UTA")], "else": [_s(2028, 1, "FLA", "UTA")]},
    {"if": {"top": [2028, "DAL", 10]}, "then": [_s(2029, 1, "DAL", "CAR")], "else": [_s(2028, 1, "DAL", "CAR")]},
    {"if": {"top": [2028, "NYR", 10]}, "then": [_s(2029, 1, "NYR", "VGK")], "else": [_s(2028, 1, "NYR", "VGK")]},
    {"if": {"top": [2029, "FLA", 10]}, "then": [_s(2029, 1, "FLA", "FLA")], "else": [_s(2029, 1, "FLA", "OTT")]},
    {"if": {"better": [2027, "COL", "MIN"]}, "then": [_s(2027, 2, "COL", "CGY"), _s(2027, 2, "MIN", "COL")], "else": [_s(2027, 2, "MIN", "CGY"), _s(2027, 2, "COL", "COL")]},
    {"if": {"better": [2027, "CBJ", "WPG"]}, "then": [_s(2027, 2, "CBJ", "FLA"), _s(2027, 2, "WPG", "CBJ")], "else": [_s(2027, 2, "WPG", "FLA"), _s(2027, 2, "CBJ", "CBJ")]},
    {"if": {"better": [2027, "UTA", "TOR"]}, "then": [_s(2027, 3, "UTA", "NYR"), _s(2027, 3, "TOR", "UTA")], "else": [_s(2027, 3, "TOR", "NYR"), _s(2027, 3, "UTA", "UTA")]},
    {"if": {"missed": [2027, "NYR"]}, "then": [_s(2027, 6, "NYR", "VAN")], "else": [_s(2027, 5, "NYR", "VAN"), _s(2027, 6, "NYR", "NYR")]},
]


def resolve_rules(own, slot, later, coin):
    """resolve() from RULES. coin(name) -> bool for the 50/50 choices."""
    o = dict(own)

    def test(c):
        if "top" in c:
            y, t, n = c["top"]; return slot[(y, t)] <= n
        if "better" in c:
            y, a, b = c["better"]; return later[(y, a)] < later[(y, b)]
        if "missed" in c:
            y, t = c["missed"]; return later[(y, t)] <= 16
        return coin(c["rand"])

    def walk(nodes):
        for x in nodes:
            if "set" in x:
                y, r, orig, w = x["set"]; o[(y, r, orig)] = w
            else:
                walk(x["then"] if test(x["if"]) else x["else"])
    walk(RULES)
    return o


def rule_keys():
    out = set()

    def walk(nodes):
        for x in nodes:
            if "set" in x:
                out.add(tuple(x["set"][:3]))
            else:
                walk(x["then"]); walk(x["else"])
    walk(RULES)
    return out


def check_rules(n=3000, seed=7):
    """RULES and resolve() must agree on random draft orders."""
    import random
    rng = random.Random(seed)
    base = base_owner()
    for _ in range(n):
        slot, later = {}, {}
        for y in YEARS:
            a = TEAMS[:]; rng.shuffle(a)
            b = TEAMS[:]; rng.shuffle(b)
            for i, t in enumerate(a):
                slot[(y, t)] = i + 1
            for i, t in enumerate(b):
                later[(y, t)] = i + 1
        u = rng.random()
        r1 = resolve(base, slot, later, type("R", (), {"random": staticmethod(lambda: u)})())
        r2 = resolve_rules(base, slot, later, lambda name: u < 0.5)
        assert r1 == r2, [(k, r1[k], r2.get(k)) for k in r1 if r1[k] != r2.get(k)][:5]
    return True


def rules_json():
    base = base_owner()
    return {"tree": RULES, "base": {f"{y}-{r}-{t}": base[(y, r, t)] for (y, r, t) in sorted(rule_keys())}}
