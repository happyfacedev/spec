---
id: PROP-174
type: proposal
title: Role check-report skips the test run so a delegated stage never times out waiting for the shared test turn
status: absorbed
resolved_by: ecee3582f8dc6f56f83327292016fd5a439463cf
stage: null
touches: [PIP-004, PIP-017, PIP-009]
violates: []
depends_on: []
changed: []
questions: []
---
Field report from running this repository's own queue (2026-12-04/05). The owner is away; decisions are written here.

What happens: with format.Config.maxTestRuns 1, a delegated tester, implementer or reviewer runs `spec check-report <role> <ID>` as its role prompt tells it (PIP-017/R17). That check runs the full test command, so it first waits for the single shared test turn (PIP-009/R3), often behind a `spec ticket advance` or `spec merge` of another ticket that takes 10-20 minutes. Agent harnesses cap one tool call at about 10 minutes, so the call is killed: the stage ends with no verdict. Seen at least five times (PROP-140, BUG-004 and PROP-154 testers, BUG-005 and PROP-154 implementers). An implementer then reports `blocked` with a 'check-report timed out' blocker, which would turn into a question for a person, even though the code is fine; the main session has to hand-edit the report to done. The test run is also wasted work: `spec ticket advance` runs the same check again on the same tree (PIP-008/R12 reuses a kept run only when check-report finished).

What I want:
1. `spec check-report <role> <ID> --no-tests` runs every check of PIP-004 except running the test command: report shape, IDs, changed paths per role, lint, and the checks that need no test result. It prints one notice line on stderr, "tests not run (--no-tests); spec ticket advance runs them", and exits 0 when nothing else is wrong. It never takes or waits for a test turn and keeps no run (PIP-008/R12 unchanged).
2. The role prompts for tester, implementer and reviewer (PIP-017/R17) tell the stage to run `spec check-report <role> <ID> --report-file <file> --no-tests` once. They also say: when you need a test result, run `spec test <scenario ID>` for the scenarios you touched; never report blocked because a check or test run is waiting for or timed out on the shared test turn.
3. Spec-writer and spec-review prompts are unchanged (their check runs no tests already).

Must still hold: `spec ticket advance` runs the full checks with tests exactly as today and is the only place a stage's test result is decided; `spec check-report` without the flag behaves exactly as today; a project's older prompt (no --no-tests) still works.
