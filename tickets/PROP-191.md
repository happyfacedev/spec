---
id: PROP-191
type: proposal
title: Every path that stashes a ticket's work first waits on a stopped Git operation
status: open
stage: null
touches: [CLI-009, CLI-007, PIP-008, TKT-012]
violates: []
depends_on: [PROP-149]
changed: []
questions: []
---
Follow-up to PROP-149 (spec-review and reviewer findings, 2026-12-07). PROP-149 covered spec next and --restart only. The owner is away; decisions are written here.

1. Closing a running ticket (INV-012) and advancing a stage as blocked (PIP-008/R9) can still stash a stopped rebase, cherry-pick, revert or am resolution. Give both the same sync-conflict wait and stash nothing.
2. `spec ticket start` calls the start without the in-progress check (src/cli/tickets.ts startTicket with no options), so it can start over a stopped merge. Reproduce; if true, it gets the same wait.
3. rebasingWorktree reads every detached worktree's rebase state on each start of a ticket with no worktree, so an unreadable state in another ticket's worktree refuses an unrelated start. Read only the requested branch's worktree.
4. Wording: CLI-009/R1's wt-status.c link points at lines 1721-1746 and 1791-1814 at v2.52.0; S20's am case says `git am --3way`; CLI-007/S10's But names am too; S16's unmerged-only fallback prints its commands; generatedPaths under a stopped operation; a symlinked or relative --root restart prints Git's canonical worktree path.

Must still hold: nothing is stashed while any Git operation is stopped in the ticket worktree.
