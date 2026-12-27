#!/usr/bin/env bash
# When a session starts, is resumed or had its context cut: where things stand, which may have moved meanwhile, and in a
# cloud session, which starts from a fresh clone, what the tests need. The session reads what this prints; a step that
# fails says so and stops nothing.
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
export GIT_TERMINAL_PROMPT=0

timeout 30 bash scripts/where.sh || echo 'UNKNOWN: where things stand could not be read. Run bash scripts/where.sh yourself.'

[ "${CLAUDE_CODE_REMOTE:-}" = true ] || exit 0

# The packages, unless they were installed from this very lockfile. The note lies in the folder it speaks of, which `npm ci` empties.
note=node_modules/.session-start.sha256
if ! sha256sum --check --status "$note" 2>/dev/null; then
  if timeout 200 npm ci --silent >/tmp/npm-ci.log 2>&1; then
    sha256sum package-lock.json >"$note"
  else
    echo 'npm ci FAILED (/tmp/npm-ci.log): nothing can be tested before it passes.'
  fi
fi

# The OMG library test/conformance/corpus.test.ts reads, at the commit the bundled one was converted from, as CI fetches it.
# Without it that file runs one case instead of sixteen. Put in place only when it is whole.
library="$HOME/.stdlib-src"
commit=$(node -p "require('./src/library/std/manifest.json').commit")
if [ "$(git -C "$library" rev-parse -q --verify HEAD 2>/dev/null)" != "$commit" ] || [ ! -d "$library/sysml.library" ]; then
  new=$(mktemp -d)
  if git init -q "$new" && git -C "$new" remote add origin https://github.com/Systems-Modeling/SysML-v2-Release &&
    git -C "$new" sparse-checkout set sysml.library &&
    timeout 60 git -C "$new" fetch -q --depth 1 --filter=blob:none origin "$commit" && timeout 60 git -C "$new" checkout -q FETCH_HEAD &&
    [ -d "$new/sysml.library" ]; then
    rm -rf "$library" && mv "$new" "$library"
  else
    rm -rf "$new"
    echo 'The OMG library was NOT fetched: test/conformance/corpus.test.ts will run one case instead of sixteen.'
  fi
fi
exit 0
