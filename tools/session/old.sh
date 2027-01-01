#!/bin/bash
# old.sh RULE OUT.js : the last published app.js with that rule number (RV_NOW), from git's history.  old.sh live OUT.js : the one on main now.
cd "$(dirname "$0")/../.." || exit 1
[ "$(git rev-parse --is-shallow-repository)" = true ] && git fetch -q --unshallow origin main
[ "$1" = live ] && { git fetch -q origin main; git show origin/main:docs/app.js > "$2"; grep -om1 "RV_NOW = [0-9]*" "$2"; exit; }
for c in $(git log --format=%h -- docs/app.js); do
  if git show "$c:docs/app.js" | grep -qm1 "RV_NOW = $1;"; then git show "$c:docs/app.js" > "$2"; echo "rule $1: $c"; exit 0; fi
done; echo "no build with rule $1"; exit 1
