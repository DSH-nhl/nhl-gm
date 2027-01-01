#!/bin/bash
# publish.sh "what changed" : stamps the build, checks it loads, commits everything staged by name here, pushes, waits for the site to go out.
cd "$(dirname "$0")/../.." || exit 1
python3 tools/stamp.py && node --check docs/app.js || exit 1
git add docs/app.js docs/index.html docs/version.json docs/style.css tools pipeline .github PROJECT_NOTES.md CLAUDE.md data/*.json
git diff --cached --quiet || git commit -qm "$1

Co-Authored-By: Claude <noreply@anthropic.com>"
git pull -q --rebase --autostash origin main && git -c push.negotiate=true push -q origin main || exit 1
H=$(git rev-parse HEAD); echo "pushed $(git log -1 --format='%h %s' | cut -c1-90)"
for _ in $(seq 40); do sleep 8; S=$(gh api 'repos/DSH-nhl/nhl-gm/actions/runs?per_page=6' --jq ".workflow_runs[]|select(.name==\"pages build and deployment\" and .head_sha==\"$H\")|.status+\" \"+(.conclusion // \"\")" | head -1); case "$S" in completed*) echo "site: $S"; exit 0;; esac; done
echo "site: still going out"
