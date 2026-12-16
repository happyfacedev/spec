#!/bin/sh
# C4 (models/FINDINGS.md): `spec worktree remove` used to remove the worktree of a ticket whose stage is running,
# when the ticket files live outside the repository (so the running mark leaves the tree clean).
# Fixed by WSP-002/R4: remove refuses while the stage runs.
# Drives the real CLI in a temporary repository.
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
mkdir "$T/proj"
cp -R "$HERE/fixtures/chat-mini" "$T/proj/app"
mv "$T/proj/app/tickets" "$T/proj/tickets"          # tickets outside the repository (WSP-002/S6)
cd "$T/proj/app"
git init -q -b main . && git config --local user.email t@t && git config --local user.name t
python3 - <<'PY'
import json
c = json.load(open('spec/config.json'))
c['tickets'] = {'adapter': 'files', 'dir': '../tickets'}
json.dump(c, open('spec/config.json', 'w'))
PY
git add -A && git commit -q -m init
TSX="$HERE/node_modules/.bin/tsx $HERE/src/cli/main.ts"
$TSX --root "$T/proj/app/spec" worktree add TASK-101
WT="$T/proj/app.worktrees/TASK-101"
( cd "$WT" && $TSX --root "$WT/spec" --tickets "$T/proj/tickets" ticket start TASK-101 implementer )
echo "== status of the running ticket:"; grep -E '^(status|stage):' "$T/proj/tickets/TASK-101.md"
echo "== tree status (empty = clean):"; git -C "$WT" status --porcelain
echo "== remove while the stage runs:"
if $TSX --root "$T/proj/app/spec" --tickets "$T/proj/tickets" worktree remove TASK-101 && test ! -d "$WT"; then
  echo "BUG REPRODUCED: the running stage's worktree is gone"
  exit 0
fi
test -d "$WT" && echo "OK: remove refused, the running stage's worktree is still there (no bug)"
exit 1
