---
id: PROP-236
type: proposal
title: An implementer whose code change breaks the type check or lint of a test file can hand the stage to the tester
status: open
stage: null
touches: [PIP-008]
violates: []
depends_on: []
changed: [PIP-008/R13, PIP-008/R15, PIP-008/S30, PIP-008/S31, PIP-057, PIP-057/R1, PIP-057/R2, PIP-057/S1, PIP-057/S2, PIP-057/S3]
questions: []
---
On 2026-12-16 PROP-148's implementer added a config key; the typed exhaustive-config fixture under tests then failed lint and typecheck. The implementer may not edit tests on a proposal, and the hand-off to the tester (PIP-008/R13) was refused because `npm run lint` failed, so the ticket deadlocked until a person used `spec ticket answer --back tester`. Want: when every lint and typecheck failure on the implementer's tree is in a test file, the hand-off to the tester proceeds (with the implementer's code kept for the next implementer stage), and only failures in code still refuse it.
