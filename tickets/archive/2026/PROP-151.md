---
id: PROP-151
type: proposal
title: A blocked stage's work is kept on a spec-owned ref per ticket and stage, never in the shared git stash list
status: absorbed
resolved_by: ADR-085
stage: null
touches: [PIP-002, PIP-008, PIP-021, TKT-012]
violates: []
depends_on: []
changed: []
questions: []
---
Field report from astro (notes 34, 59), 2026-11-30 and 2026-12-03. The owner is away; decisions are written here.

`git stash` is repository-wide: every worktree shares one list, positions shift whenever anything pushes or pops, and nothing marks an entry as spec's. A lead cleaning up its own stash dropped stash@{0}, which was spec's "PROP-019 implementer: blocked" (31 files); it survived only as a dangling commit found with `git fsck`. Separately, stashing a tester's staged deletions failed ("pathspec ... did not match any files") because spec stashes with literal pathspecs, and nothing was recorded.

What I want: wherever spec today keeps a stage's uncommitted work in a stash named "<ID> <role>: blocked" (blocked stage, third refusal, restart, build lane, ticket close), it instead commits that work, new files and deletions included (staged or not), to the ref `refs/spec/held/<ID>/<role>` (one commit whose parent is the branch head at that moment), and restores it from there the same way the stash is restored today, then deletes the ref. Output and question text name the ref and the exact commands to inspect and recover it (`git show --stat refs/spec/held/<ID>/<role>`, and how to apply it by hand). A project that still has old "<ID> <role>: blocked" stash entries from before the upgrade keeps working: a stage start restores from the ref if there is one, else from a stash entry with that name as today. `spec ticket close` and `spec queue` list held refs by ticket.

Must still hold: no work is ever lost (INV-012); a restore that does not apply is kept whole and blocks the ticket with a question, as PIP-002/R5 says for stashes; generated files and the worktree-setup paths are still left out exactly as today; nothing spec does touches `git stash list` for new work. Put new scenarios in a new pipeline feature if PIP-002 or PIP-008 is near its budget.
