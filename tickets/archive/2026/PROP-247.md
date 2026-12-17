---
id: PROP-247
type: proposal
title: Stage checks run the test files the ticket's scenarios select, not the whole suite
status: absorbed
resolved_by: ecee3582f8dc6f56f83327292016fd5a439463cf
stage: null
touches: [PIP-026, PIP-006, FMT-002]
violates: []
depends_on: []
changed: []
questions: []
---
Measured on this repository on 2026-12-17: the tester stage is half of all stage time (30.8 of about 62 h, median 61 min), because every ticket runs the full 3,354-test suite (504 s) 5 to 7 times through one test turn. Selecting by import graph does not help here: `vitest related` on one source file selects 3,147 of 3,354 tests, because CLI tests run the whole CLI in-process. Selecting by scenario does: for 9 open tickets, the test files of the ticket's scope scenarios plus its must-change list take 15 to 183 s (median 53 s).

Add a stage test selection that spec computes itself, written as a new pipeline feature (PIP-006 and PIP-008 are at their line budget). Select (a) the test files the branch added or changed; (b) the files that hold a test titled for a scenario of a feature in the ticket's scope, or for a scenario the branch added, changed, retired or renumbered; (c) the files with tests of the must-change list from `spec impact`; (d) an always-run list from config. Take the title-to-file map from the newest finished full report of a commit the branch contains. Pass the files to the runner through a new placeholder in a new config command, for example `npx vitest run {testFiles} --reporter=json --outputFile="{report}"`. Use the selection in place of the tester's extra full run (PIP-026/R4), the tests-lane and hand-off full runs, and the build stage's full run, because the test-first checks (PIP-006/R1 to R4, R8, R10) concern only scenarios inside the selection.

Fall back to the full command when there is no usable full report, when a scope scenario has no test in the map or the changed files, when the selection is over half the suite's file seconds, or when a changed path matches a new `fullSuiteGlobs` list (for spec: vitest.config.ts, tests/setup.ts, tests/global-setup.ts, tests/tmp.ts, package*.json, spec/config.json and the gate's own code). Merge keeps running the full suite. Ship the behaviour off unless its config is set, and turn it on for this project in a separate one-line config ticket. Replaces PROP-231. Evidence and estimates: spec.worktrees/_research/acceleration-proposals.md change 2.
