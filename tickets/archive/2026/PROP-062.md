---
id: PROP-062
type: proposal
title: Tests name the wrong implementation they catch, and briefs carry the neighbours' scenarios
status: done
stage: null
touches: [PIP-006, PIP-011, PIP-012, PIP-013]
violates: []
depends_on: []
changed: [PIP-006, PIP-012, PIP-012/R10, PIP-012/S2, PIP-012/S21, PIP-013, PIP-013/R2, PIP-013/R4, PIP-013/S1, PIP-013/S2, PIP-013/S3, PIP-013/S4, PIP-013/S5, PIP-013/S6, PIP-013/S7, PIP-019, PIP-019/R1, PIP-019/R2, PIP-019/R3, PIP-019/R4, PIP-019/S1, PIP-019/S2, PIP-019/S3, PIP-019/S4, pipeline.Mutation, pipeline.Mutation.scenario, pipeline.Mutation.wrong, pipeline.Report, pipeline.Report.mutations, pipeline.StageRecord, pipeline.StageRecord.mutations]
questions:
  - id: Q1
    kind: blocker
    text: "tests/core/neighbours.test.ts:70 expects the Neighbours group not to contain 'INV-001', but PIP-012/R10 says scenarios are quoted as stored, and CNV-001/S2 stores the step 'And \"claude\" is never called (INV-001)'. The code quotes it as stored, so the group contains 'INV-001' and the test fails. Stripping the citation would break R10. The tester should check for the invariant's own section, for example not.toMatch(/^### INV-001/m), instead of the bare ID. Its changes are kept in git stash \"PROP-062 implementer: blocked\"; the next implementer stage gets them back."
    default: null
    cites: [PIP-012/S21, PIP-012/R10]
    answer: "Yes: the tester changes neighbours.test.ts:70 to check that the invariant's own section is absent (for example not.toMatch(/^### INV-001/m)), since R10 quotes scenarios as stored, citations included."
    raised_by: implementer
  - id: Q2
    kind: blocker
    text: "Per PROP-062#Q1: tests/core/neighbours.test.ts:70 must check that the invariant's own section is absent (for example not.toMatch(/^### INV-001/m)) rather than the bare ID, since R10 quotes scenarios as stored. That is a tester change; the implementer code is complete and kept in the stash. Its changes are kept in git stash \"PROP-062 implementer: blocked\"; the next implementer stage gets them back."
    default: null
    cites: [PIP-012/S21, PIP-012/R10]
    answer: "Yes: back to the tester to fix the S21 assertion as Q1 says."
    raised_by: implementer
---
From docs/RETRO-PLUGIN-WORK.md (C1, C7).

1. Tester mutation rule: for each scenario it tests, the tester's report lists `mutations: [{ scenario: <ID>, wrong: "<plausible wrong implementation in one line>" }]`, one per scenario the ticket changes. check-report refuses a tester report on a proposal or bug that misses a changed scenario. The tester role prompt says: no test may compare generated output with itself, and each test must fail against the named wrong implementation.
2. The reviewer checks one mutation per test at random against the code (role prompt), and reports a finding when a test would still pass with the named wrong implementation.
3. Neighbours in briefs: every role's brief for a proposal or bug includes, under `## Neighbours`, the scenarios (titles + Given/When/Then) of features reached at depth 1 by the ticket's touches that the ticket does not touch itself, within the brief budget (PIP-013: neighbours are cut first, with a `spec show` line for what was cut).
