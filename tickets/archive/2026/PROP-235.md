---
id: PROP-235
type: proposal
title: In the tests lane, a review finding about tests sends the ticket back to the tester and keeps the lane
status: absorbed
absorbed_into: PROP-165
stage: null
touches: [PIP-021]
violates: []
depends_on: []
changed: []
questions: []
---
PIP-021/R8 moves a light-lane ticket to the full lane when the reviewer marks a finding as tests. In the tests lane that adds an implementer stage with nothing to do: on 2026-12-16 PROP-216 went tester → reviewer (changes, tests) → tester → implementer (no change) → reviewer. Want: in the tests lane a tests-marked finding (no spec finding) goes back to the tester and the ticket stays in the tests lane; a spec finding still leaves the lane. Docs and build lanes keep R8 as it is.
