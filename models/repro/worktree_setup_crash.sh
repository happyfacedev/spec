#!/bin/sh
# C3 (models/FINDINGS.md): `spec worktree add` killed after git made the worktree and before it recorded
# the setup outcome used to leave a worktree that the next add reported as "already at", setup never run.
# Fixed by WSP-001/R7 (a ".pending" marker written before git makes the worktree): the next add runs setup again.
# Drives the real CLI in a temporary repository (never this worktree).
# Exit 0 = bug reproduced; exit 1 = no bug (the expected result since the fix).
set -eu
# Git's hook or bisect environment belongs to the caller, not the temporary repository.
git_local_vars=$(git rev-parse --local-env-vars)
# Git prints one environment variable name per line.
# shellcheck disable=SC2086
unset $git_local_vars GIT_NAMESPACE GIT_CEILING_DIRECTORIES GIT_DISCOVERY_ACROSS_FILESYSTEM GIT_QUARANTINE_PATH
HERE=$(cd "$(dirname "$0")/../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
cp -R "$HERE/fixtures/chat-mini" "$T/app"
cd "$T/app"
git init -q -b main . && git config --local user.email t@t && git config --local user.name t
python3 - <<'PY'
import json
c = json.load(open('spec/config.json'))
c['worktreeSetup'] = 'kill -9 $PPID'          # the spec process dies inside its setup command
json.dump(c, open('spec/config.json', 'w'))
PY
git add -A && git commit -q -m init
SPEC="$HERE/node_modules/.bin/tsx $HERE/src/cli/main.ts --root $T/app/spec"
echo "== first add: setup kills the spec process"
$SPEC worktree add TASK-101 || echo "(killed, exit $?)"
test -d "$T/app.worktrees/TASK-101" && echo "worktree dir exists after the kill"
ls "$T/app/.git/spec/setup" 2>/dev/null || echo "no setup record, no marker"
python3 - <<'PY'
import json
c = json.load(open('spec/config.json'))
c['worktreeSetup'] = 'touch setup-ran'         # setup now works
json.dump(c, open('spec/config.json', 'w'))
PY
echo "== second add: setup should run again"
OUT=$($SPEC worktree add TASK-101)
echo "$OUT"
if [ -e "$T/app.worktrees/TASK-101/setup-ran" ]; then echo "OK: setup ran again (no bug)"; exit 1; fi
echo "BUG REPRODUCED: add says already-at, worktreeSetup never ran"
