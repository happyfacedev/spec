---
id: PROP-229
type: proposal
title: Specify the setup-failure token, the generated-check lock and the temporary index handling no rule states
status: done
stage: null
touches: [WSP-001, WSP-009]
violates: []
depends_on: []
changed: [INV-027, INV-028, WSP-001, WSP-001/R5, WSP-001/S8, WSP-001/S16, WSP-001/S26, WSP-001/S27, WSP-001/S28, WSP-001/S29, WSP-009, WSP-009/R7, WSP-009/R8, WSP-009/R9, WSP-009/S8, WSP-009/S9, WSP-009/S10, WSP-009/S11, WSP-009/S12, WSP-009/S13, WSP-009/S14, WSP-009/S15]
questions:
  - id: Q1
    kind: blocker
    text: 'The all-stage model check requires refreshed models/_generated/impact.json and models/_generated/surface.json. The project classifies both as tester-owned, so the spec-writer cannot refresh them to pass the check. Its changes are kept in git stash "PROP-229 spec-writer: blocked"; the next spec-writer stage gets them back.'
    default: null
    cites: [WSP-001/R5, WSP-009/R7, WSP-009/R8, WSP-009/R9, PIP-036/R1, format.Config.specGlobs, format.Config.testGlobs]
    answer: "Resolved on main by 93a8dfdc: generated indexes (surface, unowned exports, model impact) are no longer committed or checked for staleness; the surface baseline models/completeness/known-unspecified.json is now in specGlobs, so remove the entries your spec now names; the impact index is computed when needed. Rerun the stage checks; nothing generated needs refreshing."
    raised_by: spec-writer
---
Specify behaviour the code already has and no rule states, so the spec is complete. Change no code. Each item below is current behaviour; write it as rules and scenarios in the owning feature (or a new feature where none fits), and keep each scenario true of today's code.

Feature WSP-001 (add a ticket worktree):
- [K1] `.git/spec-setup-failed` (src/io/ticket-state.ts:60-95): a file in the checkout's own Git administrative directory (`git rev-parse --git-dir` of that worktree) that holds a random token. When a worktree's setup fails, the same token is written to `spec/setup/<ID>.failed` in the common Git directory (WSP-001/R5), and a later add counts the setup as failed only when the two tokens match. So a worktree moved with `git worktree move` keeps its failure, and a brand-new `git worktree add` at the same path starts clean. WSP-001/R5 and S16 state the `.failed` file and the re-run, not this link.

Feature WSP-009 (rebuild a project's generated files):
- [K1] `.git/spec/generated-stage.lock` (src/cli/generated.ts:118): the lock a stage's generated-files check holds while the generator command runs, so two checks in one checkout never compare another run's restored output. A check waits up to 10 minutes; when it cannot take the lock the problem is 'could not check generated files: another rebuild is running; run <command>'. PIP-005/R8 states the check, not the lock or the wait.
- [K1] `.git/index` (src/cli/generated.ts:132, src/io/stash.ts:108): two uses beyond PIP-008/R12's temporary index for the test-run tree. The generated-files check copies the real index to a temporary `GIT_INDEX_FILE`, runs the generator against that copy, restores generated outputs it changed and leaves the real index as it was. A close stash that must leave some staged edits out creates `<index>.lock` exclusively, builds the stash from filtered copies of the index, and renames the lock over the real index only when the stash was made. State both, and what each reports when it fails.

If an item turns out to be wrong behaviour rather than unstated behaviour, do not specify it: report it as a finding.
