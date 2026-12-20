---
id: TASK-012
type: task
title: Make the timing-sensitive tests for PIP-025/S6, TKT-013/S7 and PIP-022/S2-S4 pass under machine load
status: absorbed
resolved_by: ADR-085
stage: null
touches: [PIP-025, TKT-013, PIP-022]
violates: []
depends_on: []
changed: []
questions: []
---
Test-only hardening; no behaviour change. Urgent: these flakes burn stage attempts.

Seen 2026-12-05 while this repo ran several tickets at once (load average 20-29):
- PROP-173 implementer attempt 3 refused (ticket blocked) on PIP-025/S6 "Time spent waiting for a test-run turn is in the duration" and TKT-013/S7 "Closing overlaps a start, report or second close"; the flaky rerun (PIP-032) failed them again.
- BUG-003 and PROP-154 implementer attempts refused on PIP-022/S2 ("Another advance that records the stage meanwhile is not undone by a no-results advance", "A newer stored report is not overwritten by a no-results advance"), PIP-022/S3 "Every way a run gives no results is a check that could not run", PIP-022/S4 "A report with another problem is still refused when the test command times out" (tests/cli/advance-check-could-not-run-part-1.test.ts). All pass in isolation and through `spec test`.
- Measured on main with five reruns each under load: PIP-025/S6 3/5 pass, TKT-013/S7 1/3 pass. Every failure is a timeout.

What I want: each of these tests passes reliably on a loaded machine. Replace wall-clock sleeps and fixed short waits with event-driven synchronisation (wait for a file, a lock, a pipe or a process event), give the inner test-command timeouts that the tests rely on a value the test controls through the existing env knobs (SPEC_TEST_RUN_TIMEOUT_MS etc.) with a margin well under the vitest per-test timeout, and raise the vitest timeout of these tests where a real child process must run. Assertions and the scenarios they pin stay exactly as they are. Verify by running each file five times in a row while another full suite runs.
