---
id: TASK-017
type: task
title: "PIP-053/S4 fails on Linux CI: the refusal names a later stage start than the restart"
status: done
stage: null
touches: [PIP-053]
violates: []
depends_on: []
changed: []
questions: []
---
CI on 10e94dbc (run 50392024958) failed tests/cli/report-binding.test.ts > PIP-053/S4 'restart during turn wait': the refusal says stage start 2026-12-18T21:56:37.499Z while the test restarted at 21:56:24.952Z and read record.started == restartAt. Passes locally 3/3. Find whether the live stage start moves after the restart (a real race in the PROP-276 publication re-check or in the restart/delegate path) or the test reads the wrong expectation on a slow runner; fix the cause, not the symptom. Main is frozen (D14) until this lands.
