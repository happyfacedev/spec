---
id: TASK-030
type: task
title: A test helper sends only the tests that import it, not the whole suite
status: open
stage: null
touches: [PIP-026, PIP-041]
violates: []
depends_on: []
changed: []
questions: []
---
Measurements: `/Users/alexpavelm/dev/happyface/clustr-notes/drafts/spec-suite-speed.md`, sections 3 and 5 (P2). Approved by Alex on 29 December.

In 10 of the last 15 merged tickets a stage ran the whole suite only because it added or changed a private helper: `fullSuiteGlobs` in spec/config.json names every `tests/**/*-fixture.ts`, `*-suite.ts` and `*-helpers.ts`.

Wanted: take these three patterns out where the selection by imports (PIP-026, PIP-041) already finds the tests that use the file. Setup files that every test uses stay on the list. A helper reached by an import that cannot be followed, or by nothing, still runs the whole suite. Before the change, compare on the last 15 merged tickets what would be selected with what imports the file, and give the numbers in the report. If the selection itself has to change, stop and say so: that needs a proposal.
