---
id: TASK-023
type: task
title: CI reports in about 15 minutes and never skips the model suite
status: absorbed
absorbed_into: TASK-024
stage: null
touches: []
violates: []
depends_on: []
changed: []
questions: []
---
From process review 2026-12-20-1 (section 4, item 2). A CI result on main takes 40 to 95 min; `npm test` failing skips the model backstop (it is a later step in the same job), so the model suite did not run for about 4 hours and 4 merges on 2026-12-20; each of three red episodes collected 1 to 3 more merges before anyone could know. Change .github/workflows/ci.yml: split `npm test` into four `vitest --shard` jobs on one Node version; run the full model suite and `verify-history` as their own jobs that do not depend on the test jobs; set fail-fast false; run the Node 24 matrix nightly (schedule) instead of on every push. Keep the intent comparison against github.event.before (TASK-021). Verify on a pull request that all jobs run and the wall time drops.
