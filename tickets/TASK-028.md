---
id: TASK-028
type: task
title: A test run started outside spec's test turn is refused in this repository
status: open
stage: null
touches: [PIP-009]
violates: []
depends_on: []
changed: []
questions: []
---
From process review 2026-12-20-5 item 2: at 21:13Z a delegate ran `npm test` on 13 files outside the turn while PROP-297's merge waited 240 s for load 20.8 to fall below 14; merge suites slowed from 755 s to 930 s. Make tests/global-setup.ts throw unless the run was started by `spec test`, a stage check or a merge (an environment marker spec sets), or `CI` is set; the message names `.spec/bin/spec test <scenario ID>`. Touches test infrastructure only. Verify that stage checks, merges, CI and `spec test` still run.
