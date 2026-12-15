# Project notes: David Hymovitch's NHL analytics project

**Read this first in every new chat or session about this project, and update it at the end of every work session**
(decisions, new numbers, what changed, what's next). It is the project's memory: nothing important should live only in a chat.

Last updated: 2026-12-15.

## 1. Owner and how to work with him

- David Hymovitch: Holy Cross economics senior (graduates May 2027), D1 hockey player (ASU, then Holy Cross; captain of the USHL Muskegon Lumberjacks in juniors), from Scottsdale, AZ. Done with hockey after the 2026-27 season.
- Invited by Albie O'Connell (Montréal Canadiens management) to the Canadiens' 2027 draft room; wants to discuss this project there.
- **Every response ends with 4 parts:** (1) what he needs to do now and how, (2) an exact message to paste back so Claude can keep working, plus model/mode and effort (has been "Opus 5.5, High"), (3) questions for him, (4) anything else.
- **His answer to research questions is always "whatever makes the most sense and is best with research, practicality."** Decide those yourself from research; only ask about things only he can do or decide (buying a domain, choosing a name, money, accounts).
- He wants everything accurate on the first pass, explained in plain English.

## 2. The paper (done)

- "When Losing Pays: The Economics of Tanking in the NHL", Econ 314 (Econometrics, Prof. R. Baumann), Holy Cross, submitted Dec 11, 2026.
- Question: does NHL draft position predict career value (and so is losing rewarded)? Outcome: career point shares (Hockey-Reference); key regressor ln(pick); separate forward, defence and goalie models; data: Hockey-Reference draft tables, 2000-2015 drafts.
- Headline curve (career point shares by overall pick p): **value(p) = 114.2 − 40.7558 ln p + 3.7342 (ln p)²** (Table 2). Kept on the site for reference; the site's own curve re-fits the same form on point shares *above replacement* (section 4).

## 3. The website

- Live: https://dsh-nhl.github.io/nhl-gm/  Repo: DSH-nhl/nhl-gm (public). GitHub Pages serves `docs/`.
- Tabs: Teams, Players, Free agents (+ signing tool), Build trade, Trade finder, Real trades, Standings, Pick values, Insights, GM mode, Method.
- Status: non-commercial fan project. **No ads for now** (NHL.com terms limit commercial use of their data; "NHL" in the name is a trademark issue). Name/domain undecided: he didn't like Puck Ledger / Cap & Draft / Blue Line Ledger / The Pick Sheet / GM Ledger; hold off until launch. Ad research (Dec 2026): needs own domain (AdSense won't take github.io project sites), sports display ads ~$2-4 per 1,000 views under 1M views/month, Mediavine Journey from 1,000 sessions/month, Raptive from 25,000 pageviews. Launch to-do when ready: new name + domain, real per-player/per-team pages for search (site uses # routes), privacy policy, consent banner, ads.txt, analytics, design pass (brand colors, phone menu).

### Infrastructure (important constraints)

- The Claude sandbox can't reach NHL/Wikipedia hosts; **all external data is fetched in GitHub Actions**. Use `gh` REST only (GraphQL, Pages and secrets APIs are blocked).
- Dispatch: `gh api -X POST repos/DSH-nhl/nhl-gm/actions/workflows/<file>/dispatches -f ref=main`. Logs: `gh api repos/DSH-nhl/nhl-gm/actions/jobs/<JOB>/logs`.
- Push pattern: `git checkout -q docs/data/ data/derived/pick_curve.json data/derived/pick_timing.json; git add …; git commit; git pull -q --rebase origin main; git -c push.negotiate=true push -q origin main` (generated data is rebuilt by the update workflow, so don't commit local copies).
- **NHL stats API gives at most 100 rows a request, even with limit=-1, and unsorted pages can repeat or skip players.** Always use `stats_all()` in pipeline/fetch_history.py (sorted by id, repeats dropped, checked against the total).
- Workflows (all share concurrency group `data-commit`): update.yml (twice daily: fetch, fetch_stats.py, players.py, picks.py, lines), history.yml (monthly history refresh + draft re-draft test), contracts.yml (Wednesdays: Wikipedia contracts, free agents), validate.yml (accuracy check, Mondays + on demand), defense.yml (Tuesdays: xG/RAPM, backtests, sq weights), probe.yml (one-off API probes).
- **Never write the PuckPedia or Elite Prospects API keys anywhere** (only GitHub secrets PUCKPEDIA_API_KEY / EP_API_KEY). He won't pay for PuckPedia or Elite Prospects; EP's free tier denies stats. Probing the HockeyTech feeds behind CHL/USHL sites with keys taken from those sites was blocked by a safety check: don't do it unless David explicitly asks again.
- Contract figures must come from pages actually read (team/NHL.com announcements, TSN, Sportsnet, ESPN, The Athletic, Daily Faceoff, CapWages, PuckPedia public pages). Chatbot answers (e.g. Gemini) can be wrong.
- Scheduled tasks (Claude): "NHL site accuracy check (Mon + Thu)" trig_01HJFCW4DsF5mYrQ96MYD1Um, 7:23 pm ET Mon and Thu: validate, fix, hand-check 38 contracts per run (~75/week) into data/contract_overrides.json, re-check unsigned free agents. "Update NHL real trades" trig_01XpMBM7cVhMWpBYHzGfSFfM, Sundays 8:36 pm ET: add new trades to data/trades.json and pick ownership in pipeline/ownership.py.
- Accuracy check (pipeline/validate.py, 16 checks) last passed 16/16 on 2026-12-15, comparing all 907 players with games this season (before that day it was only comparing 100 skaters plus goalies, because of the API's 100-row limit).

## 4. Models (pipeline/)

- **Value unit:** point shares above replacement (a call-up's level), each later season discounted 10% (DISC 0.9), 84-game seasons from 2026-27. Trade value = on-ice value + what the contract and term add or cost.
- **Skater projections** (playermodel.py): ridge per horizon on weighted 3-season production (5:4:3), games share, age, and production per full season of games played (so injury seasons don't read as decline). No projection past age 42.
- **Goalies** (goalies.py): shots faced × save % above a call-up. **Prospects** (prospects.py): fewer than 82 NHL games, matched on draft slot, age, league and points per game (drafts 2005-19).
- **Pick curve:** log-quadratic in ln(pick), point shares above replacement, re-fit on drafts 2000-2016 (careers under way scaled up by the usual share of a career by then). Calibration: #1 picks 2005-16 made 73 PSAR in 10 seasons vs 64 expected; the old 2000-09 fit undershot picks after #20 by ~1/3. 2027 #1 ≈ 50 trade value, #32 ≈ 5.5. Timing: how careers unfold by tier (2005-10 drafts); control to ~9 seasons after the draft, then re-sign odds.
- **Contracts:** sources in priority: hand-checked overrides > team announcements (via Wikipedia team-season pages) > player articles > estimates (entry-level maximum). Fair cap hit = market fit on deals signed since 2023 (projected value over next 3 seasons, quadratic, under-26 discount), capped at 20% of the cap. Price of a point share ≈ $2.46M at the 2026-27 cap. Seasons after a player can leave as a UFA count at his re-sign chance (measured: depth ~40%, value 20 ~70%, stars 85-90%).
- **2025 CBA numbers in code:** league minimum $850k (2026-27), $900k, $950k, $1M (2029-30); entry-level max $1M for 2026 draftees, then minimum + $175k; cap $104M (2026-27), $113.5M (2027-28); max term 7 years to re-sign, 6 elsewhere; max salary 20% of cap; retention ≤50%, ≤3 retained contracts, ≤15% of cap, no re-retention within 75 regular-season days; 23-man active roster; buyouts 2/3 of remaining salary (1/3 under 26) over twice the remaining years; waiver exemption table by waiver age (skaters 18: 5 yrs/160 GP … 24: 2/60, 25+: 1 yr; goalies separate; 11+ NHL games at 18-19 in season one shortens it).
- **Entry-level value:** picks and unsigned prospects get the surplus of the entry-level deal they'll sign (from 2005-10 drafts: deals start with the first pro season, run 3/2/1 seasons by age; worth ~46-52% of value in those seasons; 4-8% of a career). Entry-level deals never cost value (two-way).
- **Shot quality** (defense.py, sq_backtest.py): xG model on unblocked shots since 2014-15; 5v5 RAPM ridge (λ = 100,000, chosen by repeatability for players who changed teams). Blend weights from a leak-free backtest of the site's own projections predicting team goal differential 1-4 seasons ahead: next season R² 0.34 → 0.39 with shot quality (better in 99.6% of resamples). Pooled: projection keeps 0.67, +0.76 PS per xG added, +0.66 per xG prevented, plus a per-minute amount so the league total is unchanged. Aging the ratings forward didn't help (tested; re-run weekly). Young players' projections don't deserve extra weight.
- **Roster strength** (players.py roster_strength): each team's expected goal differential per 82 from pre-season projections + shot quality, weighted as the backtest found; per-player share "rp". The standings simulation (picks.py) blends this season's goal share with it, the roster worth ~80 games of results (derived from the backtest error vs luck; league average over 35 games as fallback).
- **Faceoffs, hits, blocks, giveaways, takeaways, PP/PK time, shootouts** (fetch_stats.py → data/raw/stats.json → players.json/teams.json): display only, never in value. **Estimated faceoff goals = (wins − losses) / 101.6 at even strength + (wins − losses) / 40.9 on special teams**, from Table 1 of Schuckers, Pasquali & Curro, "An Analysis of NHL Faceoffs" (2012; statsportsconsulting.com/wp-content/uploads/FaceoffAnalysis12-12.pdf). Correction: earlier notes had 76.5 as the even-strength number and applied it to wins above 50%; 76.5 is the all-situations number, and the paper counts wins minus losses (the old version would have halved every estimate). A 60% team gains ~12 goals a season; this season's teams run about −3.5 to +2.9 through ~34 games. Ranks need 3 faceoffs per team game (FO%), 3 attempts (shootout %), 10 career attempts / 30 career shots (career shootout %).
- **Pre-draft model / 2027 draft ranking:** analytics-only model (draft-year league, points per game, age, height, position). Re-draft test 2006-16: model's top 32 produced ~90% of what teams' top 32 did (571 vs 635 PSAR in 10 seasons); model + draft order ≈ teams (643, better in 6 of 11 drafts); after round 1 the model orders players a bit better than teams. Adding D-1 season or goal share didn't help. Plan: blend the model with Central Scouting's midterm list (January) and use it to flag sleepers; stats for the 2027 pool from the NHL's own data when the list is out.

## 5. Site features (docs/app.js)

- Every table sortable, column abbreviations explained on hover, ranks for every player/team stat, charts (contract by season, cap by season, trade value by season, shot quality).
- Trade builder: grades by team type (win now / balanced / rebuild), quality-over-quantity package rule, contracts counted, cap check, salary retention (25/50%), CBA check, season-by-season chart, this season's playoff-odds change (4,000 in-browser re-simulations with the same luck).
- Lineups: each line, pair and starting goalie ranked against the same slot on all 32 teams; whole-lineup rank. Team pages: roster strength, "Moves to consider" (buyouts, bad contracts to move, lineup swaps for players rotating in and out).
- Insights: best 20-man team under the cap (exact knapsack on confirmed cap hits), over/underrated by the box score, buyout candidates.
- Free agents: unsigned now / free agents 2027; signing tool with CBA limits, contract grade, value by season, cap room, playoff-odds change.
- Players and team pages: "Main stats" / "Faceoffs, hits, PP/PK, shootouts" switch; Standings tab: "Team stats" view (22 sortable columns with ranks); all new stats are in the "Where he/they rank" tables.
- **GM mode, other teams' in-season trades** (leagueRun in app.js): games are played in date order (dates and the March 1, 2027 deadline are in picks.json `sim`); on 13 trade days the other 31 teams trade with each other, never with the user. Calibrated on the 77 days before the 2022-26 deadlines (318 trades; 231 two-team trades with a 25+ GP player, i.e. ~46 a season; 40% on deadline day, 75% in the last week; 77% one-way, 23% swaps; 65% F / 31% D / 4% G; median age 29.1; ~28% with retained salary where marked). 120 test seasons: 45.8 trades, 25% swaps, 29% retained, 63/34/4, median age 29.4, no rule broken. Rules: buy at ≥60% playoff odds, sell at ≤25%, both sides grade ≥ Fair in their own team type, within 0.2 of even in standard value, cap room (teams the site shows near or over the cap get $2.5M), retention ≤50% / ≤3 contracts / ≤15% of cap (50% only with ≤1 season left after this one, 25% with 2-3, none longer), nobody traded twice, no franchise faces (drafted by the team and 700+ GP), ≤2 first-rounders out per team. Trades change the rest of the season, playoffs, draft owners, and 2027-28 rosters and cap (retained salary now carries over too).
- GM mode (saved in the browser): trades and signings → play the rest of 2026-27 (standings, playoffs, Cup, 2027 lottery, your picks) → offseason (re-sign/let go, 2027-28 cap, free agency where you pick first; other teams keep their own free agents by re-sign odds, sign the rest by cap room, and dump contracts to get under the cap; all teams add 2027 first-round rookies) → play 2027-28 (full 83-game schedule, playoffs, 2028 lottery).

## 6. Known limits / data coverage

- Roster cap hits (Dec 15): ~505 of 808 exact (25 hand-checked, 192 team announcements, 288 Wikipedia articles), 175 estimated, 128 unknown; many teams show as over the cap until checks finish (~4 weeks at 75/week).
- Point shares favour offensive defencemen (Bouchard high); Barkov low after a lost season; no injury data (lineups come from recent games); NHL never published shift charts for some games.
- GM mode: other teams trade during 2026-27 but not yet during 2027-28, never offer the user a trade, and no-trade clauses aren't checked (no free data); a saved season is re-simulated when the site's data updates, so its result can change from one day to the next; free-agent asks don't react to competition; drafted players aren't named until the 2027 list exists; seasons after 2027-28 not yet.

## 7. Decision log

- 2026-12 (phase 2 start): build as a public website; skip paid data; contracts count in trade grades by default; older vets can show on the unsigned list; everything sortable with hover definitions.
- 2026-12-15: shot quality blended into values; Bedard/Celebrini kept as the test says (aging didn't help); entry-level bonus for picks/prospects; pick curve refit 2000-16; roster-driven team strength; contract hand-checks raised to ~75/week (twice weekly); no ads / safe on NHL data terms; name on hold; GM mode built through 2027-28 with league moves.

- 2026-12-15 (later): faceoff formula corrected from the original paper; new stats are display only; GM-mode trades calibrated on real deadlines instead of guessed; friend's feedback not received yet (ask for it).

## 8. Next steps

1. **GM mode (next):** free-agent bidding (asks respond to competition); keep a played season fixed when the data updates; trade offers from other teams to the user; in-season trades in 2027-28; more seasons (2028-29+) with aging, contracts and drafts.
2. January: Central Scouting midterm list → 2027 draft ranking page (model + list blend, sleepers).
3. Contract coverage to ~100% via the twice-weekly checks; then tighten cap space numbers.
4. Launch prep when David is ready (name, domain, per-page URLs, privacy/consent, analytics, design pass), still non-commercial until the data question is settled.
