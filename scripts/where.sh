#!/usr/bin/env bash
# Where things stand, for a session about to start an item, to merge or to push: the branch the work goes towards, how
# far this checkout is behind it, what CI says of it, and what else is open. It fetches and reads; it changes no branch
# of yours and no file. UNKNOWN means not known, never fine.
cd "$(git rev-parse --show-toplevel)" || exit 1
runs=repos/cosmindxu/sysprose/actions/runs

git fetch -q --prune origin '+refs/heads/*:refs/remotes/origin/*' || echo 'UNKNOWN: git fetch failed, so nothing below is current.'

# Work goes towards the newest branch `main` does not hold, those with a slash in their name aside: they are somebody's item
# (`claude/…`) or a bot's. Between releases it goes towards `main`.
bases=$(git for-each-ref --no-merged origin/main --sort=-committerdate --format='%(refname:lstrip=3)' refs/remotes/origin | grep -vE '/|^HEAD$')
base=$(head -n 1 <<<"$bases")
base=${base:-main}
tip=$(git rev-parse --short=7 "origin/$base") || { echo "UNKNOWN: origin/$base cannot be read."; exit 1; }
here=$(git rev-parse --abbrev-ref HEAD)
echo "Work goes towards $base, at $tip, $(git log -1 --format=%cr "origin/$base"). $here is $(git rev-list --count "HEAD..origin/$base") commits behind it."
[ "$(wc -l <<<"$bases")" -le 1 ] || echo "Other branches not in main: $(tail -n +2 <<<"$bases" | paste -sd ' ')"

# What the two gates say of it: the newest run, and which of its jobs are red, also while others still run.
if seen=$(gh api "$runs?branch=$base&per_page=50" --jq '.workflow_runs[] | select(.event != "pull_request") | [.name, .head_sha[:7], .status, .conclusion // "-", .id] | @tsv' 2>/dev/null); then
  for gate in CI 'verify examples'; do
    IFS=$'\t' read -r _ sha status conclusion id < <(awk -F'\t' -v g="$gate" '$1 == g' <<<"$seen") || { echo "  $gate: UNKNOWN, it never ran there."; continue; }
    [ "$status" = completed ] || conclusion=$status
    echo "  $gate: $conclusion on $sha$([ "$sha" = "$tip" ] || echo ', which is NOT its newest commit')"
    [ "$conclusion" = success ] ||
      gh api "$runs/$id/jobs?per_page=100" --jq '.jobs[] | select(.conclusion == "failure") | "    RED: " + .name' 2>/dev/null || echo '    UNKNOWN: its jobs could not be read.'
  done
else
  echo '  UNKNOWN: CI could not be read. Do not take the branch for green.'
fi

# What others have open, and whether it touches the files this checkout has changed.
changed() { git diff --name-only "$@" 2>/dev/null | sort; }
mine=$(changed "$(git merge-base HEAD "origin/$base" 2>/dev/null || echo HEAD)")
older=0
echo 'Open branches (pushed in the last three days):'
while IFS='|' read -r at branch when subject; do
  [ "$branch" = "$base" ] || [ "$branch" = "$here" ] || [ "$branch" = HEAD ] && continue
  [ "$at" -ge $(($(date +%s) - 3 * 86400)) ] || { older=$((older + 1)); continue; }
  echo "  $branch, $when: $subject"
  both=$(comm -12 <(echo "$mine") <(changed "origin/$base...origin/$branch") | sed '/^$/d' | paste -sd ' ')
  [ -z "$both" ] || echo "    also changes: $both"
done < <(git for-each-ref --no-merged "origin/$base" --sort=-committerdate --format='%(committerdate:unix)|%(refname:lstrip=3)|%(committerdate:relative)|%(subject)' refs/remotes/origin)
[ "$older" = 0 ] || echo "  and $older older, which count as given up."
exit 0
