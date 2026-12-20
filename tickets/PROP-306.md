---
id: PROP-306
type: proposal
title: A documents claim needs proof that the credited definition is the one the runner registered
status: open
stage: null
touches: [PIP-033]
violates: []
depends_on: []
changed: []
questions: []
---
From PROP-299's final review (C4, largely pre-existing on main). Proof matches a reported passing title to a unique literal test definition in source. If that definition sits in dead code (never registered) while a computed-title test is what actually registered the reported name, the literal definition is credited as changed evidence; PIP-033/R3 extends the same gap to a partition shim's `await import(...)` that never runs (for example behind a SPEC_TEST_PART branch). The spec currently treats a passing result as proof of registration. Change: credit a definition only when the runner's report ties the result to that definition's file and location (Vitest/Jest report file and line or the test's location), or when the definition is reachable from the reported file without conditional execution; otherwise refuse the claim with a reason. Trust gap (INV-004, INV-023).
