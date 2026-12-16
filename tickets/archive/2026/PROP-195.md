---
id: PROP-195
type: proposal
title: Cheap stage checks (lint, report fields, stale bundles) run before the test turn; testers get a notes list
status: absorbed
absorbed_into: PROP-133
stage: null
touches: [PIP-004, PIP-008, PIP-019]
violates: []
depends_on: []
changed: []
questions: []
---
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
