---
id: PROP-206
type: proposal
title: A merge or stage check is not refused for a test that fails the same way on the base branch
status: absorbed
resolved_by: ADR-085
stage: null
touches: [WSP-010, PIP-006]
violates: []
depends_on: []
changed: []
questions: []
---
From SPEC-SYSTEM-NOTES 20a and 20c (two weeks of spec on astro; high impact). A test that already fails on main refuses the next merge or stage check of whatever ticket runs it, and burns one of that ticket's three attempts. TASK-062 (a verbatim file split) was refused for a smoke test that had been failing on main since PROP-090. PROP-128 was taken down to its last attempt by 10 engine tests it never touched. spec keeps no record of main's results, so it cannot tell an inherited failure from one the ticket caused.

What I want:
1. When a required run (stage check or merge gate) has failures after the flaky rerun, spec runs only the failing tests once on the base commit the ticket is compared with (the merge base for a stage check, the current base tip for a merge), in a clean checkout of that commit, under the same test command and filter mechanism.
2. A failure that also fails on the base is inherited. It is listed under its own heading ("inherited: fails on <base short sha> too") and does not refuse the run. A failure that passes on the base still refuses as today.
3. The base result is kept per base commit and test, so later runs against the same base reuse it instead of running it again (same cache rules as the test-run cache: invalid when the commit or test command changes).
4. spec queue (or spec stats) lists the inherited failures on the current base tip, so a person can file one ticket for them.
5. An inherited-only refusal never counts as an attempt.

Must still hold: a ticket that breaks a passing test is refused as today; a run whose base check cannot run (checkout or command failure) falls back to today's behaviour; documented scenarios (PIP-033) keep their own base-proof rules.

Test seams: a fixture repo whose base commit has one failing test and a ticket branch that leaves it failing and adds no new failure. The fake test command reads which tests fail from a file in the tree.
