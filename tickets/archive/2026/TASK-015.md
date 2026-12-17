---
id: TASK-015
type: task
title: Restore the proof-source model fault inputs deferred by PROP-248
status: absorbed
absorbed_into: PROP-250
stage: null
touches: [PIP-033]
violates: []
depends_on: []
changed: []
questions: []
---
PROP-248 merged with four model fault inputs deferred, because the model guard refused them before the fix (the PIP-006/R13 gap that PROP-249 addresses). Until they are back, the S23 model witnesses and invariants for non-source-fixtures, non-source-fixtures-suite-only, unreadable-source and unlisted-base-copy never run. Apply spec.worktrees/_stage-tasks/PROP-248-restore-faults.patch to models/pipeline/stage_order.faults.ts (check it with git apply --check first), confirm `npm run models` passes with the fixed scanner on main, and change nothing else. Behaviour does not change.
