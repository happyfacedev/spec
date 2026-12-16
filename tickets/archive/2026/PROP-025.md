---
id: PROP-025
type: proposal
title: merge refuses without a test command, checks every argument first, and says when it keeps a worktree
status: done
stage: null
touches: [WSP-006, WSP-007]
violates: []
depends_on: []
changed: [WSP-006, WSP-006/R8, WSP-006/S9, WSP-007, WSP-007/R2, WSP-007/R3, WSP-007/S16, WSP-007/S17, workspace.Merge, workspace.MergeResult, workspace.MergeResult.worktreeKept, workspace.NoTestCommand]
questions: []
---
Review 2026-10-29. WSP-006#Q2: a merge with no test command (no config.json) is refused, as INV-002 requires. WSP-006#Q3: after a merge, a worktree kept because it has uncommitted changes is reported, with why.

Absorbed from PROP-026 (same spec merge command). Review 2026-10-29, WSP-007#Q1: "spec merge TASK-101 cart" refuses with the usage error before merging TASK-101.
