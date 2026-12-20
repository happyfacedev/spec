---
id: PROP-261
type: proposal
title: A selection audit lists unmapped test files and shared test inputs no full-suite glob matches
status: absorbed
resolved_by: ADR-085
stage: null
touches: [PIP-041]
violates: []
depends_on: []
changed: []
questions: []
---
(I54): a command that lists test files no scenario maps to, and non-test files under `testGlobs` that no `fullSuiteGlobs` entry matches. Opting in to selection requires a clean result. PROP-252 is the guard for spec's own config; this is the general command. (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)
