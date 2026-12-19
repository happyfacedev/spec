---
id: PROP-155
type: proposal
title: A kept test run is reused only when its results explain its exit, and a test that did not run is not 'missing'
status: absorbed
resolved_by: ADR-085
stage: null
touches: [PIP-008, PIP-006, PIP-022]
violates: []
depends_on: []
changed: []
questions: []
---
Field report from astro (notes 42, 19a), 2026-11-30. The owner is away; decisions are written here.

Testers ran check-report while the disk was low; astro's runner refused to start the Flutter suites and exited 1 with zero failed tests. `ticket advance` then saw the same tree, reused that run silently, and refused with "no test covers CON-008/S7" for every Flutter scenario. That cost an attempt each, and the refusal never mentioned the disk.

What I want:
1. A kept run is reused only when it exited 0, or when its non-zero exit is explained by failed tests or failed files in its own report. Otherwise it is discarded and the command runs again. Whenever a kept run IS reused, the output says "tests: reused the run made at <time> on this tree" (it already does for some paths; make it every path).
2. A run whose command exited non-zero with no failed test in a finished report is a check that could not run (PIP-022), not a refusal, and the message carries the last 5 non-empty lines of the command's stderr (bounded to 1,000 characters).
3. "no test covers X" is said only when no test named for X is in the run at all. When a test named for X exists in the project's test files (by the PIP-011 naming match) but did not appear in this run, the problem is instead "the test for X did not run in this check: <file>" and, like (2), the check counts as could-not-run rather than a refusal.

Must still hold: real failing tests still refuse; INV-002 and INV-015 (no result without running the tests) hold; the finished-run marker from PROP-134 still gates reuse.
