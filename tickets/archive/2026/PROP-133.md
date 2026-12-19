---
id: PROP-133
type: proposal
title: A stage report's fields are checked before its tests run, and check-report --format-only checks only them
status: absorbed
resolved_by: 44f4e7e30da28d4012d67e38805330b2f129ba2c
stage: null
touches: [PIP-004, PIP-008, PIP-019]
violates: []
depends_on: []
changed: []
questions: []
---
Field report from running the astro project through spec (2026-11-28/29, notes items 3, 6, 7, 28). Owner decisions are written here; the owner is away, so do not raise blockers for them.

1. A tester lost refusal attempt 2 of 3 after an 11-minute test run because two scenarios lacked a `mutations` entry; another lost one to a file path in `changed`. Today `checkStage` runs the test command first and checks the report's fields afterwards. What I want: every check that needs no test run (report block shape, unit IDs exist on the ticket's branch, `changed` holds only unit IDs, a mutation for every scenario the role must name, verdicts and findings allowed for the role) runs first. When any fails, the report is refused in seconds with those problems only, and the test command is not run. Such a field-only refusal does not use one of the three test-check attempts; it is counted apart, and the fifth field-only refusal of the same stage blocks the ticket the way the third attempt does today.

2. A done tester or implementer report cannot be validated cheaply: every `check-report` runs the full test command, so agents that self-check trigger 10-minute runs. And `roles/_shared.md` tells every role to loop on `spec check-report` until it prints "report ok", which causes exactly that. What I want: `spec check-report <role> <TICKET> --format-only` runs only the field checks of point 1, never the test or check commands, and says "report fields ok (tests not run)" on success. The shared role prompt tells roles to self-check with `--format-only`, never the full form.

3. `check-report` run from the main checkout resolved a ticket's new scenario IDs against main's spec and reported them as not existing; from the worktree it passed. `ticket advance` already resolves against the ticket's worktree. What I want: `check-report` for a ticket that has a worktree resolves units against that worktree's spec, from wherever it is run, like `advance`.

Must still hold: a report that passes the field checks gets exactly the test-backed checks it gets today; no report is accepted that is accepted only because its tests were not run (format-only never records anything); refusal counts and the third-attempt block for test-check refusals are unchanged. PIP-008 is at 244 of 250 lines and PIP-004 at 216: put new scenarios in a new feature of the pipeline module if they do not fit.

From PROP-195: Cheap stage checks (lint, report fields, stale bundles) run before the test turn; testers get a notes list

Addendum to PROP-133 (2026-12-07, running spec on itself). Four tester and implementer advances in a row were refused only after their full suite run (6–16 min each, plus the wait for the test turn), for problems found in seconds without tests:
- lint errors in the new test files: three times the same `@typescript-eslint/no-unsafe-assignment` on vitest's asymmetric matchers such as `expect.stringMatching` inside `objectContaining`;
- a tester report that set findings;
- committed bundles not rebuilt after a src/ change (INS-014/S3, S14).

The owner is away; decisions are written here.

What I want:
1. Before waiting for the test turn, the advance and check-report run the field checks, lint on the files the stage changed, and the stale-generated-file check, and refuse at once on any of them.
2. This repository's eslint config turns off no-unsafe-assignment, no-unsafe-return and no-unsafe-argument for tests/**, where vitest's matchers are typed any.
3. The tester report gets an optional `notes` list (cites and text, no verdict). It is for coverage the tester cannot test, or fixture choices the reviewer should know about.
4. The tester prompt says:
   - findings stay empty, and notes go in that list;
   - after writing a fixture, check that the written file holds what the test meant. A helper that ignored an option made two tests fail on base for the wrong reason.
5. The implementer prompt says: after changing src/, run the build and commit its outputs.

Must still hold: a report that passes these checks gets exactly the test-backed checks it gets today.
