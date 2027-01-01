#!/bin/bash
# actions.sh WORKFLOW.yml [key=value ...] : start a GitHub Actions workflow, wait until it's done, say how it went and print the end of its log.
# One at a time: two that commit at once can fail on the push.   e.g. actions.sh update.yml   |   actions.sh oneoff.yml script=rentals args=
cd "$(dirname "$0")/../.." || exit 1
A=repos/DSH-nhl/nhl-gm/actions; W=$1; shift; F=(); for x in "$@"; do F+=(-f "inputs[${x%%=*}]=${x#*=}"); done
last() { gh api "$A/workflows/$W/runs?per_page=1" --jq '.workflow_runs[0]|[.id // 0,.status // "",.conclusion // ""]|@tsv'; }
B=$(last | cut -f1); gh api -X POST "$A/workflows/$W/dispatches" -f ref=main "${F[@]}" || exit 1
for _ in $(seq 300); do sleep 8; R=$(last); I=$(echo "$R" | cut -f1); [ "$I" != "$B" ] && echo "$R" | grep -q completed && break; done
echo "$W $R"; J=$(gh api "$A/runs/$I/jobs" --jq '.jobs[0].id')
gh api "$A/jobs/$J/logs" | cut -c30- | grep -v '^##\[\|^shell:\|^env:\|^  [A-Za-z0-9_]*: /opt\|^\[command\]\|^.\[36' | sed '/Post job cleanup/,$d' | tail -"${LOG:-25}" | cut -c1-400
echo "$R" | grep -q success
