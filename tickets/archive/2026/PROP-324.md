---
id: PROP-324
type: proposal
title: Two tickets that share a file wait only when their branches really clash
status: done
stage: null
touches: [PIP-027/R2, TKT-011/R2]
violates: []
depends_on: [PROP-322, PROP-311]
changed: [ADR-045, ADR-081, PIP-027/R2, PIP-027/R4, PIP-027/S21, PIP-027/S25, PIP-027/S29, PIP-027/S30, PIP-031/S14, PIP-031/S16, PIP-031/S25, PIP-045/S1, PIP-045/S4, PIP-045/S7, PIP-046/S17, TKT-011, TKT-011/R2, TKT-011/R4, TKT-011/S4]
questions: []
---
Alex approved this on 2026-12-23. Today any shared code or test path holds a stage or a merge, whatever the lines. Replaying Clustr's 77 merged tickets, about 70% of nearby pairs changed the same file, and only about half of the back-to-back pairs that did (25 of 52) clashed when merged. So the rule is wrong about half the time.

Wanted, with one shared answer for `spec plan`, stage starts, `spec next` and merge order:

1. When two branches changed the same eligible code or test path, they conflict only if a trial merge of the two committed branch tips reports a textual conflict in an eligible path either of them changed. Name the first clashing path in ascending order, with today's wording ("both change <path>").
2. A screen both branches edited is treated the same way: a conflict only if the trial merge clashes in that screen's file.
3. Everything else stays: two edits of one scenario, rule, contract member, invariant or decision still conflict even when the text merges cleanly, because the meaning can clash (whole-feature prose is PROP-314). Dependencies are unchanged.
4. If the trial merge cannot be run or read, fall back to today's answer: the shared path or screen conflicts (INV-022). It never becomes "no conflict".

The trial merge must not touch a branch, index or worktree, and must not leave objects in the repository. Run it only for a pair that shares a path or an edited screen, and once per pair of tips in a command, so `spec plan` stays quick with many branches in flight.

Code: `compareOverlap` in `src/core/plan.ts` and `sharedEdit` in `src/core/merge-order.ts` decide from evidence that `src/cli/overlap.ts` reads. `src/core` runs no process, so pass the clashes in as evidence. `prospectiveSyncWait` in `src/cli/tickets.ts` (removed by PROP-311, still in history) shows a `git merge-tree` call with a private object folder. Amend ADR-045 and ADR-081/D7 where they say a shared path is a direct conflict.

Accepted risk: two branches can merge cleanly and still be wrong together. The sync, the stage checks and the full merge gate catch that, as they do for any two tickets today.
