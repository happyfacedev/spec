---
id: PIP-042
title: Refuse when the stash lock is unavailable
module: pipeline
status: active
---

## Intent
Keep one command from changing the repository's stash list while another command holds its stash lock, and tell the caller when it can retry.

## Behaviour
### S1: A blocked stage cannot save work while another command holds the stash lock
Given "TASK-101" has a running "implementer" stage in a linked worktree, with stash-eligible uncommitted changes and a valid blocked report
And a command in another checkout of the same repository holds "/work/chat/.git/spec/stash.lock" as process 4242 throughout the wait
When the main session sends the blocked report on stdin to `spec ticket advance TASK-101`
Then it waits for the stash lock for up to 60 seconds, exits 1 and prints "another spec command (pid 4242) holds /work/chat/.git/spec/stash.lock; try again once it ends; nothing was recorded, the stage is still running" followed by LF on stderr (R1)
And the stage remains running with the same history and uncommitted work, and the stash list is unchanged (R1, PIP-008/R9)

### S2: A close cannot save work while another command holds the stash lock
Given a running ticket "TASK-101" whose checked-out branch has stash-eligible work, the caller is on the clean base, and the close reason is valid (TKT-013/R1)
And process 4242 holds "/work/chat/.git/spec/stash.lock" throughout the wait
When the developer runs `spec ticket close TASK-101 --resolved-by <commit>`, with the full object ID of a commit reachable from the base as the reason
Then it exits 1 and prints "another spec command (pid 4242) holds /work/chat/.git/spec/stash.lock; try again once it ends" followed by LF on stderr (R1)
And the ticket stays running, with its uncommitted work and the stash list unchanged (R1, TKT-013/R2)

### S3: Stage recording requires a Git repository
Given "/work/chat" contains a valid spec and the running ticket "TASK-101", and Git cannot identify a repository there or in a parent folder
When the main session runs `spec ticket advance TASK-101` for that project
Then it exits 1 and prints "/work/chat is not a git repository" followed by LF on stderr, without recording the stage (R1)

## Rules
- R1: Wait up to 60 seconds for the repository-wide stash lock before changing the stash list. The lock is `.git/spec/stash.lock` in a standard checkout, or `spec/stash.lock` under the common Git directory shared by linked worktrees. If the lock stays held, the refusal is "another spec command (pid <n>) holds <path>; try again once it ends", using the absolute lock path and "?" for an unknown PID. An advance that needs to stash appends "; nothing was recorded, the stage is still running", and a close that cannot start its stash gives the refusal as written. A stage start that cannot obtain the lock to restore a stash (PIP-027/S13) and a `spec next <ID> --restart` that cannot obtain it to stash work give the same refusal as close. If a Git repository cannot be found, refuse with "<root> is not a git repository", naming the project root. Advance and close stash refusals exit 1 and preserve the ticket's stage and unstashed work.

## Out of scope
- Which changes are kept and when to restore them (PIP-008/R9, PIP-002/R4, TKT-013/R2)
