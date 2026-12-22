#!/usr/bin/env bash
# Runs the e2e suite (the list in package.json "test") in one style and prints a summary.
#   bash run-suite.sh                 # default style (whatever the org/user has: dashboard)
#   E2E_STYLE=liquid-glass bash run-suite.sh
# (E2E_STYLE forces one visual style for every browser context of the suites.)
#   SHARD=2/3 bash run-suite.sh       # every third suite, starting with the second (CI runs the shards side by side)
cd "$(dirname "$0")" || exit 1
files=$(node -e "console.log(require('./package.json').scripts.test.replace(/node /g,'').split(' && ').join(' '))")
skip="${SKIP:-}"
shard="${SHARD:-1/1}"; n=0
pass=0; fail=0; failed=""
for f in $files; do
  n=$((n+1)); [ $(( (n-1) % ${shard#*/} + 1 )) -eq "${shard%/*}" ] || continue
  case " $skip " in *" $f "*) echo "SKIPPED $f"; continue;; esac
  echo "=== $f (${E2E_STYLE:-default})"
  if node --import ./style-hook.mjs "$f"; then pass=$((pass+1)); else fail=$((fail+1)); failed="$failed $f"; fi
done
echo "SUITE ${E2E_STYLE:-default}: $pass passed, $fail failed${failed:+ ($failed )}"
[ "$fail" -eq 0 ]
