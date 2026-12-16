---
id: PROP-149
type: proposal
title: A restart never stashes a stopped rebase, cherry-pick or revert in the ticket worktree
status: done
stage: null
touches: [CLI-009, CLI-007]
violates: []
depends_on: [PROP-136]
changed: [CLI-007/R10, CLI-007/S10, CLI-009, CLI-009/R1, CLI-009/R4, CLI-009/S2, CLI-009/S19, CLI-009/S20, CLI-009/S21, INV-022, cli.NextReason, cli.NextReason.commands, cli.NextReason.paths]
questions: []
---
Follow-up from PROP-136's spec and code reviews (2026-11-30). PROP-136 makes a restart detect an in-progress manual merge (MERGE_HEAD or unmerged paths) before it stashes the stage's edits, so a stash never takes a merge. A rebase stopped with its conflict resolved and staged has neither, and a reviewer reproduced on Git 2.52.0 that the restart's stash then moves the resolution into the stash and leaves the rebase in progress. The owner is away; decisions are written here.

What I want: the in-progress check also detects a stopped rebase (`rebase-merge/` or `rebase-apply/` in the worktree's git dir), cherry-pick (`CHERRY_PICK_HEAD`) and revert (`REVERT_HEAD`), and reports the same sync-conflict wait, with the paths if any and the commands to finish or abort that operation (`git -C <worktree> rebase --continue` / `--abort`, and the cherry-pick/revert equivalents), quoted as the existing commands are. Nothing is stashed while any of them is in progress. Also, the printed commands for the in-progress merge wait are pinned in a scenario (commit, then the restart rerun).
