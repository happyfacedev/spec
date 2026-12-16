---
id: PROP-110
type: proposal
title: A JUnit report whose DOCTYPE holds a quoted ']' is read
status: done
stage: null
touches: [PIP-010]
violates: []
depends_on: []
changed: [PIP-010, PIP-010/R3, PIP-010/S15]
questions: []
---
Follow-up from PROP-102's reviewer, picked by the person on 2026-11-01. isCompleteJUnit in src/core/test-report.ts counts brackets inside quoted DOCTYPE literals while it skips the doctype, so a valid report whose internal subset holds <!ENTITY example "a]b"> is refused as 'not a complete JUnit report'. Track quoted literals while scanning the doctype so a ']' inside quotes does not end the internal subset. Add the case to PIP-010 (the S6/R3 JUnit reading).
