#!/bin/sh
# C5 (models/FINDINGS.md): markRunning writes the ticket's running mark and then spec/stages/<ID>.json. A kill between the two
# leaves a running ticket with no start evidence (PIP-027/S8): every overlapping ticket's start is an error until `--restart`.
# The state a kill leaves is made by hand (status line only, no stage file); the CLI that reads it is the real one.
# Drives the real CLI in a temporary repository. Exit 0 = the consequence is shown.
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
git add -A && git commit -q -m init
SPEC="$HERE/node_modules/.bin/tsx $HERE/src/cli/main.ts --root $T/app/spec"
$SPEC worktree add PROP-202 > /dev/null          # the start made the worktree before it was killed
python3 - <<PY
import re
p='$T/app.worktrees/PROP-202/tickets/PROP-202.md'
s=open(p).read()
s=re.sub(r'^status: .*$','status: in_progress',s,count=1,flags=re.M)
s=re.sub(r'^stage: .*$','stage: spec-writer',s,count=1,flags=re.M)
open(p,'w').write(s)
PY
ls "$T/app/.git/spec/stages" 2>/dev/null || echo "== PROP-202 marked running, no stage start record (what a kill leaves)"
echo "== PROP-201 (overlaps PROP-202) asks to start:"
$SPEC next PROP-201 --format json --harness claude-code > "$T/out.json" || true
python3 -c "
import json,sys
d=json.load(open('$T/out.json'))
print('action:', d.get('action'), '| reason:', d.get('reason'), '| blockers:', d.get('blockers'))"
grep -q 'start evidence is unavailable' "$T/out.json" && echo "CONSEQUENCE SHOWN: a ticket killed mid-start blocks overlapping starts until --restart"
