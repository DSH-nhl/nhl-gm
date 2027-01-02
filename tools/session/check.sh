#!/bin/bash
# check.sh quick|full [first seed] : the tests to run before publishing, two at a time, against the build that's live now.
# Every line of the summary must say ok. quick is about 10 minutes, full about 30. The teams change with the day and the half of it.
cd "$(dirname "$0")/../.." || exit 1
M=${1:-quick}; S=${2:-$((RANDOM + 1000))}; O=$(mktemp -d "${TMPDIR:-/tmp}/check.XXXXXX"); P=$(bash tools/session/copy.sh)
bash tools/session/old.sh live "$O/live.js"; bash tools/session/old.sh 46 "$O/r46.js"; bash tools/session/old.sh 52 "$O/r52.js"
T=(ANA BOS BUF CAR CBJ CGY CHI COL DAL DET EDM FLA LAK MIN MTL NJD NSH NYI NYR OTT PHI PIT SEA SJS STL TBL TOR UTA VAN VGK WPG WSH)
K=$(( ($(date +%j | sed 's/^0*//') * 2 + ($(date +%H | sed 's/^0//') >= 17 ? 1 : 0)) * 7 )); t() { echo "${T[$(( (K + $1 * 5) % 32 ))]}"; }
echo "results in $O (copy $P), seeds from $S"; cd "$P" || exit 1
run() { local n=$1; shift; timeout 2400 python3 "$@" > "$O/$n.txt" 2>&1; }
A() { run old_live tools/play/oldsaves.py "$O/live.js" "$(t 0)" 1; run monkey1 tools/play/monkey.py "$(t 1)" 300 start 1 "$S"; run resume tools/play/resume.py "$(t 2)" 1 today
  [ "$M" = full ] && { run old_r46 tools/play/oldsaves.py "$O/live.js" "$(t 3)" 1 "$O/r46.js"; run summer tools/play/summer.py "$(t 4)" 1; run picks tools/play/picks.py "$(t 5)" 2 today bal "$S"; run backup tools/play/backup.py "$(t 6)" 1 start 0 4; }; }
B() { run monkey2 tools/play/monkey.py "$(t 7)" 300 today 1 "$((S + 1))" 1280; run played tools/play/played.py "$O/live.js" "$(t 8)" 1 today; run roam tools/play/roam.py "$(t 9)" 2 1 start 390; run real tools/play/real.py; run listday tools/play/listday.py "$(t 14)" today
  [ "$M" = full ] && { run old_r52 tools/play/oldsaves.py "$O/live.js" "$(t 10)" 1 "$O/r52.js"; run trades tools/play/trades.py "$(t 11)" 1 today 3 summer; run minors tools/play/minors.py "$(t 12)" 2 today "$S"; run health tools/play/health.py "$(t 13)" 2 1; }; }
A & B & wait
bad=0; for f in "$O"/*.txt; do n=$(basename "$f" .txt); l=$(tail -1 "$f" | cut -c1-170)
  case "$n" in old_*) ok='ALL THE SAME';; resume) ok='compared: SAME';; played) ok=' 0 different';; backup) ok='THE SAME';; monkey*|roam) ok=' 0 things found';; real) ok='^real tabs checked: 0';; health) ok='.';; *) ok=' 0 problems';; esac
  # health's own flags: a team with too few or too many men (payroll over the cap in March is injured reserve, so it isn't one)
  if [ "$n" = health ] && grep '!!' "$f" | grep -q 'healthy men\|goalies\|has [0-9]* F'; then ok='NOT THIS'; l=$(grep '!!' "$f" | head -1); fi
  if tail -3 "$f" | grep -q "$ok" && ! grep -q '^Traceback' "$f"; then echo "ok    $n: $l"; else echo "LOOK  $n: $l   ($f)"; bad=1; fi; done
exit $bad
