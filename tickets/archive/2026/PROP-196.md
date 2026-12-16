---
id: PROP-196
type: proposal
title: A tests-only tester stage after an implementer block goes to the reviewer when the code is unchanged
status: absorbed
absorbed_into: PROP-165
stage: null
touches: [PIP-001, PIP-008]
violates: []
depends_on: []
changed: []
questions: []
---
Addendum to PROP-165 (2026-12-07). An implementer that blocks with only tests: true blockers goes to the tester, then back to the implementer. That implementer can only submit a no-op report, and it pays another full suite run. After an implementer's tests-only hand-off, the same tester stage goes straight to the reviewer. The owner is away; decisions are written here.

What I want: make the two routes agree. After a tester stage that follows an implementer stage, the next stage is the reviewer when all of these hold:
- the tester changed only tests/;
- the implementer's code is unchanged;
- the tester's run passed the full suite.

Must still hold: a proposal's tests are the tester's and code is the implementer's.
