---
id: PROP-106
type: proposal
title: A test hand-off is not refused for check failures only in test files; the tester check lints its test files
status: done
stage: null
touches: [PIP-008]
violates: []
depends_on: []
changed: [PIP-006/R7, PIP-006/S19, PIP-008/R13, PIP-008/R15, PIP-008/S30, PIP-008/S31, PIP-008/S32]
questions: []
---
Self-hosting finding P74. On PROP-098 the implementer finished the code and reported a tests blocker: `npm run lint` failed only on two errors in the tester's test file, which the implementer may not edit. The hand-off (PIP-008/R13) was refused because a check command failed on the whole tree ('not handed to the tester: npm run lint fails'), so the ticket blocked on a person's answer and the implementer's code was stashed. The failure was exactly what the tester had to fix. Meanwhile the tester's own report had passed check-report with that lint error in place. Fix: when a check command's failures name only test files (testGlobs), the hand-off goes ahead; and the tester's report check runs the project's check commands so a tester cannot leave lint errors in its own test files.
