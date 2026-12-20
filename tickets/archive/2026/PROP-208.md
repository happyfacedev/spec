---
id: PROP-208
type: proposal
title: A removal runs every test that names a deleted symbol, and a test file that fails to load is reported as such
status: absorbed
resolved_by: ADR-085
stage: null
touches: [PIP-026, PIP-023]
violates: []
depends_on: []
changed: []
questions: []
---
From SPEC-SYSTEM-NOTES 65 and its addendum (high impact). Scoped stage and merge runs execute only the tests a ticket's scope reaches. When a ticket deletes code, tests elsewhere that import, patch or pin the deleted symbol keep passing those gates and break later: on astro, batch close #11 found 8 stale failures from two removal tickets. That cost two follow-up tickets and a red release suite. Inside one ticket, a test file that no longer compiled showed up as 'no test covers WSP-006/S8' instead of naming the file.

What I want:
1. When a stage's diff against its base deletes or renames an exported symbol, a config key or a file, the stage's test selection adds every test file that names it. Names are found by a whole-word search of the test globs for the deleted identifiers and paths, and listed in the run as "added because it names <symbol> (deleted)". This applies to stage checks and to the merge gate wherever runs are scoped.
2. A test file that the runner reports as failing to load or collect (a suite error with no test results) is reported as "<file> failed to load: <first error line>" and refuses as a failing test. It is never reported as a 'no test covers <scenario>' gap for the scenarios its tests name.
3. For spec text: the spec-review brief and the reviewer brief list spec units whose text still names a deleted identifier or config key.

Must still hold: unscoped full-suite runs are unchanged; a search that finds nothing adds nothing; selection stays deterministic.

Test seams: a fixture whose branch deletes an exported function that a test file outside the ticket's scope imports, and a test file with a syntax error. Partly overlaps PROP-155 #3 (the misleading message); the writer should reconcile with it.
