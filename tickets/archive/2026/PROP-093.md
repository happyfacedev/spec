---
id: PROP-093
type: proposal
title: Spec review checks computed output a scenario pins
status: done
stage: null
touches: [PIP-017]
violates: []
depends_on: []
changed: [PIP-017/R12, PIP-017/R13, PIP-017/S15, PIP-017/S16, PIP-017/S17]
questions: []
---
Self-hosting finding P55 (docs/SELF-HOSTING.md). On PROP-081 the spec-writer pinned exact output of logic it could not run (computed footprints and ID orders). The values were wrong, and three tester and implementer rounds went to finding that out. The role prompts should prevent it: the spec-writer prefers properties (ordering, membership, counts it can derive by hand) over pinned computed values, and when a scenario does pin a value computed by non-trivial logic, the spec review recomputes it from the scenario's Givens, and returns changes with a C-class finding if it does not match. Change the prompt rules for both roles (PIP-017) and their scenarios.
