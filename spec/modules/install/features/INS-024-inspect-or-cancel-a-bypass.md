---
id: INS-024
title: Inspect or cancel a bypass
module: install
status: active
---
## Intent
Report and clear the repository's one-commit bypass from the CLI.

## Behaviour
### S1: Inspect or cancel the current bypass
Given the repository has an active bypass
When the user runs `spec bypass --status`
Then stdout is "bypass active: <id> · <reason> · expires <time>", or with `--format json` the object has "active" true and the keys "id", "reason" and "expiresAt" from the file (R1)
And a second status while the bypass is still active reports the same ID and expiry (R1)
When the user runs `spec bypass --cancel`
Then stdout is "bypass cancelled", or with `--format json` the object has only "cancelled" true (R1)
And a subsequent status or cancellation prints "no active bypass", or in JSON gives only "active" false for status and only "cancelled" false for cancellation (R1)
And each invocation exits 0 with empty stderr (R1)

### S2: Bypass usage rejects incompatible modes or the wrong reason count
Given a project with a resolvable spec root
When the user runs `spec bypass --status --cancel`
Then the command reports cli.UsageError with "use either --status or --cancel" as its first line (R1)
When the user runs `spec bypass` or `spec bypass one two` without either option
Then the command reports cli.UsageError with 'usage: spec bypass "<reason>" | --status | --cancel' as its first line (R1)

### S3: Bypass state is shared and expiry is checked on access
Given a bypass is opened in the base checkout
When `spec bypass --status --format json` is run in the base checkout and in a linked worktree before the expiry
Then both report the same ID, reason and expiry held in the common Git directory's `.git/spec-bypass.json` (R2, INS-015/R2)
And that file contains the creation time, actor and approval as in INS-015/R2
When status checks that bypass at or after its expiry, with no pending audit line left to clear
Then it reports an inactive bypass and removes the state file (R2, INS-015/R2)

## Rules
- R1: `spec bypass --status` and `spec bypass --cancel` return exit 0 and the text or JSON shown by S1. Combining the flags is a usage error. Without either flag exactly one positional reason is required, with the usage error of S2 for zero or multiple positionals.
- R2: Status reads the active bypass shared across the repository's worktrees and prunes used or expired state as in INS-015/R2.

## Out of scope
- Who can open a bypass and what authorizes a commit (INS-015).
