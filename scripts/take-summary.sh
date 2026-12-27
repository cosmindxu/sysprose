#!/usr/bin/env bash
# Puts the docs/TEST-SUMMARY.md that CI wrote for a commit (HEAD, or the one named) into the checkout, to be committed.
set -euo pipefail
repo=repos/cosmindxu/sysprose
cd "$(git rev-parse --show-toplevel)"
sha=$(git rev-parse --verify "${1:-HEAD}^{commit}")
run=$(gh api "$repo/actions/runs?head_sha=$sha&per_page=100" --jq '[.workflow_runs[] | select(.name == "CI" and .event != "pull_request")][0].id // empty')
[ -n "$run" ] || { echo "CI has not run on ${sha:0:7}: push it"; exit 1; }
id=$(gh api "$repo/actions/runs/$run/artifacts?name=test-summary" --jq '.artifacts[0].id // empty')
[ -n "$id" ] || { echo "Run $run hands over no summary: the committed one is this run's, or a shard is red or not finished."; exit 1; }
zip=$(mktemp)
trap 'rm -f "$zip"' EXIT
gh api "$repo/actions/artifacts/$id/zip" >"$zip"
unzip -qo "$zip" TEST-SUMMARY.md -d docs
git --no-pager diff --stat -- docs/TEST-SUMMARY.md
