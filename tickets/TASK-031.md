---
id: TASK-031
type: task
title: One command asks git for the same thing only once
status: open
stage: null
touches: [CLI-001]
violates: []
depends_on: []
changed: []
questions: []
---
Measurements: `/Users/alexpavelm/dev/happyface/clustr-notes/drafts/spec-suite-speed.md`, sections 1, 4 and 5 (P1). Approved by Alex on 29 December.

`spec plan` calls git 411 times here, 77% of its 7 seconds, mostly for the same refs and objects again. In the study a small cache cut that to 79 calls and half the processor time.

Wanted: within one command, answers that git gives about refs, objects and worktrees are kept and used again, in the one place that starts git (`src/io/git.ts`). Lookups for each ticket (`ticketGitState`, `resolveBaseRef`, `branchEditsFor`) are asked for together. Nothing about the state of the working files is ever kept. Every command that writes to the repository, a shell command and a hook empties what is kept. No command answers anything different from today; a stale answer is worse than a slow one, so whatever is in doubt is asked again.

Give the number of git calls and the time of `spec plan` and of `tests/cli/final-review-risk.test.ts` before and after.
