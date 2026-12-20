---
id: PROP-292
type: proposal
title: A failed check command refuses the stage before a full test run
status: done
stage: null
touches: [PIP-037, PIP-041]
violates: []
depends_on: []
changed: [PIP-006/S19, PIP-006/S21, PIP-006/S22, PIP-024/S7, PIP-032/S3, PIP-037, PIP-037/R1, PIP-037/S4, PIP-037/S7, PIP-037/S8, PIP-041/R5, PIP-041/S4, PIP-057/S3]
questions: []
---
From process review 2026-12-20-1 (section 4, item 4) and I147: PROP-166's second record failed lint first, then still ran the full suite for 761 s before refusing, burning a refusal attempt and 12.5 min of the shared test turn. Change: when a stage's check commands (lint, typecheck) fail and the required test run would be the full command, refuse at once and say the tests did not run because a check failed; when the required run is a selected set, keep running it so one attempt still shows every cheap problem (PIP-037/R1's one-refusal-reports-everything goal). Must still hold: a refused attempt still counts; a passing check still runs the tests; check-report and ticket advance behave the same.
