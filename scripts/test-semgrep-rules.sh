#!/bin/sh
# Runs every custom Semgrep rule file (.semgrep/<name>.yml) against its fixtures
# (.semgrep/<name>.ts and/or .semgrep/<name>.py). Fails if a rule has no fixture.
# `semgrep --test .semgrep/` alone finds no tests in recent Semgrep versions, so each pair
# is passed explicitly.
set -eu

dir="$(dirname "$0")/../.semgrep"
status=0

for rules in "$dir"/*.yml; do
  base="${rules%.yml}"
  found=0
  for fixture in "$base.ts" "$base.py"; do
    [ -f "$fixture" ] || continue
    found=1
    semgrep --test --metrics=off --config "$rules" "$fixture" || status=1
  done
  if [ "$found" -eq 0 ]; then
    echo "No fixture for $rules" >&2
    status=1
  fi
done

exit "$status"
