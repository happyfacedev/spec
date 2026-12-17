---
id: PROP-250
type: proposal
title: Restore the proof-source model fault inputs deferred by PROP-248
status: open
stage: null
lane: tests
touches: [PIP-033]
violates: []
depends_on: []
changed: [PIP-033/S23, PIP-033/S24]
questions: []
---
Replaces TASK-015: a task has no tester stage, so it cannot change models/** (tester-owned through testGlobs). Run this in the tests lane. PROP-248 merged with four model fault inputs deferred, because the model guard refused them before the fix (the PIP-006/R13 gap that PROP-249 addresses). Until they are back, the PIP-033/S23 model witnesses and invariants for non-source-fixtures, non-source-fixtures-suite-only, unreadable-source and unlisted-base-copy never run. Apply spec.worktrees/_stage-tasks/PROP-248-restore-faults.patch to models/pipeline/stage_order.faults.ts (git apply --check first), confirm `npm run models` passes on the fixed scanner, and change nothing else. No spec or code change.
