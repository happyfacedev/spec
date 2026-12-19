---
id: TASK-019
type: task
title: The turn race tests pass under machine load
status: in_progress
stage: implementer
touches: [PIP-009]
violates: []
depends_on: []
changed: []
questions: []
---
Test-only hardening. On 2026-12-19 the PROP-191 merge was refused because tests/cli/turn-races.test.ts 'PIP-009/S20 More than one run at a time (both turn limits omitted, a live gate moved aside as stale)' failed under load (load average ~11, a tester run in parallel), and failed again on the flaky rerun. It passes 3/3 on main and on the ticket branch when the machine is quieter. The test (BUG-014) freezes runs with SIGSTOP at file steps via tests/cli/turn-pause-preload.mjs; some wait or timeout in it is load-sensitive. Make S14, S18, S20, S24 and S25 in that file pass reliably under load: replace any fixed timeouts with event-driven waits or generous bounds the test controls, and keep the assertions and scenarios as they are. Verify by running the file 5 times in a row while a full suite runs.
