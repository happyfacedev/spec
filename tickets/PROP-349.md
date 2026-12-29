---
id: PROP-349
type: proposal
title: A git call that never ends does not hold up a commit for ever
status: absorbed
absorbed_into: PROP-351
stage: null
touches: []
violates: []
depends_on: []
changed: []
questions: []
---
Seen on 29 December in Clustr, on PROP-377: `spec hook git pre-commit` stood still for 45 minutes in spawnSync on `git cat-file --batch` (src/io/git.ts:337), which waited for the end of its input. Seen once, at a load of about 30, node 26.9.0.

Wanted: A git process that spec starts has a time limit (60 s for reads); past it spec ends it, tries a read once more, then fails with the command's name. A hook that fails refuses the commit, as today.

Keep it lean: one limit in the one place that starts git.
