---
id: TASK-013
type: task
title: "Main's full suite passes again: PIP-022/S2-S4 tests stop failing only when the whole suite runs"
status: done
stage: null
touches: [PIP-022]
violates: []
depends_on: []
changed: [PIP-022/S2, PIP-022/S3, PIP-022/S4]
questions: []
---
Refiled from BUG-007 as a task: the failing tests already exist and pass alone, so a test-first bug stage cannot show them failing; this is test-isolation work. Urgent: main's full suite is red, so every implementer and tester advance is refused.

On main at 2de79222, `spec test` (the full suite, through the shared test turn) gives 2580 passed, 5 failed:
- PIP-022/S2 Another advance that records the stage meanwhile is not undone by a no-results advance
- PIP-022/S2 A newer stored report is not overwritten by a no-results advance
- PIP-022/S3 Every way a run gives no results is a check that could not run
- PIP-022/S4 A report with another problem is still refused when the test command times out
- TKT-013/S7 Closing overlaps a start, report or second close

The same four PIP-022 tests refused BUG-003's and PROP-154's implementer advances (PROP-154 twice, once at load average 9), so this is deterministic, not load. Run alone, the file tests/cli/advance-check-could-not-run-part-1.test.ts passes (vitest directly, and `spec test PIP-022/S2`, `spec test PIP-022/S4`). So the failure appears only when the whole suite runs: test-order or shared-state interference (process env such as SPEC_TEST_PART set by partition files, the getBuiltinModule spy, the shared test-run turn or lock files, or a vitest worker reused across files). Suspects are the latest merges: TASK-010 (partition guard), TASK-011 (test-run turn signal tests) and PROP-140 (flaky rerun at every gate).

Expected: the whole suite passes on main, and each test gives the same result alone and in the full run. Find the interference and remove it at its cause (isolate the state the tests share); do not weaken assertions.

BUG-007 tester's diagnosis:
Diagnosis (tester notes; the check-report contract reserves its `findings` field for reviewer roles):

The full-suite reproduction is `npx vitest run --root /Users/alexpavelm/dev/happyface/spec.worktrees/BUG-007 --reporter=dot` (same worktree Vitest config and full suite). It failed six tests, including the four BUG-007 cases. The target alone passed 6/6; target plus partitioned-suites, merge-untracked, build-lane-proof-failures, ticket-close-locks, or both advance-check wrappers individually passed, so I did not isolate a minimal pair.

Captured target errors: S2 same-advance timed out after 300000ms; S2 newer-report hook did not run (expected one callback, got zero); S3 nostart returned report-rejection missing PRV-002 coverage instead of `the check could not run`; S4 threw `TypeError: vi.mocked(...).getBuiltinModule.getMockImplementation is not a function`. The concrete shared-state hazard is global Vitest mock restoration: both `tests/cli/merge-untracked.test.ts` and `tests/cli/build-lane-proof-failures.test.ts` call `vi.restoreAllMocks()` in `afterAll`, which can restore the target file's `process.getBuiltinModule` spy when tests overlap/reuse a worker. That directly explains S4 and disables the spawnSync interception used by S2/S3. Suggested fix: remove suite-wide `vi.restoreAllMocks()` from those files and restore only the spies each file owns. Full run also had separate timeouts in `advance-record.test.ts` and `ticket-close-locks.test.ts`.


Done when: `spec test` (whole suite) on the branch passes three times in a row, and the target file still passes alone.
