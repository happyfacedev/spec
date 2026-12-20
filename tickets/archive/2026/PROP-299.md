---
id: PROP-299
type: proposal
title: A documents claim on an it.each test is judged by the outer each call, so a changed test reads as unchanged
status: done
stage: null
touches: [PIP-024]
violates: []
depends_on: []
changed: [PIP-024/S15, PIP-033/R1, PIP-033/R2, PIP-033/R3, PIP-033/S5, PIP-033/S26, PIP-033/S27, PIP-033/S28, PIP-033/S29, PIP-033/S30, PIP-033/S31, PIP-033/S32, PIP-033/S33]
questions: []
---
Found on PROP-292 (2026-12-20). tests/cli/check-commands.test.ts:275 defines `it.each(['check-report','advance'] as const)("PIP-037/S4 ... (%s)", async (command) => {...})`. The tester changed the test body, but `spec check-report` refused the documents claim with 'the test definition is unchanged from the base'. src/io/proof-tests.ts (around lines 110-156) fingerprints the first call it finds, `it.each(` with the unchanged array argument, not the inner call that carries the title and the body, so any it.each/test.each/describe.each test whose table is unchanged always reads as unchanged (line 263). Workaround used: drop the claim. Expected: for a curried each-call, the definition that carries the title and body is the one fingerprinted (and the title template's %s/$name placeholders are matched the way PIP-024 says computed titles are). The spec-writer should name the violated scenario in PIP-024 (or PIP-026) that covers documents claims on changed tests, and add one for each-style tests if none exists.
