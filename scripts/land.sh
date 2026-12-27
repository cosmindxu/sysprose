#!/usr/bin/env bash
# Moves a branch of origin forward to a commit that both gates passed as it is.
#
#   bash scripts/land.sh <branch> [<commit>]           says whether it may move, and what that changes in the tests
#   bash scripts/land.sh <branch> [<commit>] --push    moves it
#
# It never merges. Merge what is ready on a branch of its own, push that, and land the commit the gates passed: then the
# branch others start from, and `main`, which is published, only ever hold a commit that was tested as it stands.
set -euo pipefail
repo=repos/cosmindxu/sysprose
refuse() { echo "REFUSED: $*"; exit 1; }

push=false
args=()
for a in "$@"; do if [ "$a" = --push ]; then push=true; else args+=("$a"); fi; done
to=${args[0]:-}
[ -n "$to" ] || refuse 'name the branch to move'
cd "$(git rev-parse --show-toplevel)"
sha=$(git rev-parse --verify -q "${args[1]:-HEAD}^{commit}") || refuse "${args[1]} is no commit here"
at=${sha:0:7}

git fetch -q origin "+refs/heads/$to:refs/remotes/origin/$to" || refuse "$to could not be fetched"
git merge-base --is-ancestor "origin/$to" "$sha" || refuse "$at does not hold all of $to: merge $to in, push, and let the gates run on the result"

# A run of a pull request tests what merging would give, which is another commit.
runs=$(gh api "$repo/actions/runs?head_sha=$sha&per_page=100" --jq '.workflow_runs[] | select(.event != "pull_request") | [.name, .status, .conclusion // "-", .run_attempt, .id, .html_url] | @tsv') ||
  refuse 'the runs of GitHub Actions could not be read'
for gate in CI 'verify examples'; do
  id=
  while IFS=$'\t' read -r name status conclusion attempt run url; do
    [ "$name" = "$gate" ] || continue
    echo "$gate on $at: $status $conclusion, attempt $attempt: $url"
    [ "$conclusion" != success ] || id=$run
    if [ "$conclusion" = failure ] || [ "$attempt" != 1 ]; then echo '  It failed once on this commit: say in your message why.'; fi
  done <<<"$runs"
  [ -n "$id" ] || refuse "$gate has not passed on $at"
  if [ "$gate" = CI ] && [ "$to" = main ]; then
    stale=$(gh api "$repo/actions/runs/$id/artifacts?name=test-summary" --jq .total_count) || refuse 'the artifacts of the run could not be read'
    [ "$stale" = 0 ] || refuse 'docs/TEST-SUMMARY.md is out of date: bash scripts/take-summary.sh, commit it and push'
  fi
done

# What no gate can judge, since the branch brings its own tests and its own CI: read it before it lands.
echo "Expected answers that $to holds and $at does not. Each needs its reason in a commit message:"
git diff -U0 "origin/$to" "$sha" -- test | awk '
  /^--- / { file = substr($0, 7); next }
  /^-/ && (file ~ /(held-to|known-faults)\.ts$/ || /expect\(|\.to[A-Z][A-Za-z]*\(|[^a-z]it\(|^-\/\/ (ask|right|today):/) { if (file != last) print "  " file; last = file; print "    " $0; n++ }
  END { if (!n) print "  none" }'
echo 'Changes to the gates themselves:'
git diff --name-only "origin/$to" "$sha" -- .github vitest.config.ts playwright.config.ts scripts/gen-test-report.ts scripts/lost-tests.ts scripts/land.sh | sed 's/^/  /' | grep . || echo '  none'

if $push; then
  git push origin "$sha:refs/heads/$to"
else
  echo "$at may land on $to: run this again with --push."
fi
