---
id: TASK-016
type: task
title: Load and timeout test fixtures advance os.uptime() with their fake clock (main's Linux CI)
status: open
stage: null
touches: [PIP-009]
violates: []
depends_on: []
changed: []
questions: []
---
Test-only repair for main's red Linux CI since PROP-230 (root cause: /Users/alexpavelm/dev/happyface/spec.worktrees/_research/bug-ci-linux-turns.md). The fake clock in tests/cli/test-load-fixture.ts (and the merge and timeout fixtures) advanced Date while os.uptime() stayed real, so PROP-230's boot-time staleness check rejected every fresh turn on a recently booted runner. The product behaviour (PIP-009/S32) is correct, so this is a task, not a bug: BUG-016's bug pipeline cannot carry a test-only repair (PIP-006/R2 needs a failing test first). The verified patch is /Users/alexpavelm/dev/happyface/spec.worktrees/_stage-tasks/BUG-016-fixture.patch (Linux Node 22: test-load 4/4, stage-selection-inputs 12/12). The product hazard (a spin without backoff) is PROP-271.
