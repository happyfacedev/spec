---
id: PROP-040
type: proposal
title: A reviewer's changes verdict goes back to the spec-writer when a finding names a gap in the spec
status: done
stage: null
touches: [PIP-008]
violates: []
depends_on: []
changed: [INV-004, PIP-001/R3, PIP-001/R5, PIP-001/S10, PIP-001/S13, PIP-001/S14, PIP-001/S15, PIP-001/S16, PIP-001/S17, PIP-003/R3, PIP-003/S11, PIP-003/S12, PIP-004/R6, PIP-004/S19, PIP-006/R2, PIP-006/R3, PIP-006/R9, PIP-006/S26, PIP-008/R10, PIP-008/S23, PIP-012/R8, PIP-012/S2, PIP-012/S18, pipeline.ReviewFinding, pipeline.ReviewFinding.spec, pipeline.StageRecord, pipeline.StageRecord.findings, pipeline.Verdict]
questions:
  - id: Q1
    kind: preference
    text: How does a reviewer mark a finding as a gap in the spec rather than in the code?
    default: "the finding carries spec: true; any such finding sends the ticket to the spec-writer, otherwise to the implementer as today"
    cites: []
    answer: null
    raised_by: null
  - id: Q2
    kind: blocker
    text: INV-004 and PIP-006/R3 require a proposal's tester to leave at least one new-scenario test failing on the ticket branch. After a spec-gap round the implementer's code is already on the branch, so a scenario the code already delivers makes every new test pass and check-report refuses the tester. The e2e case PIP-001/S13 h) hits this. The spec must say the test-first check on a tester rerun after a review round is judged against the base branch, or accepts passing tests there.
    default: null
    cites:
      - INV-004
      - PIP-004
      - PIP-006
      - PIP-006/R3
      - PIP-001/R5
    answer: "Decided by the user: the test-first check applies only before the implementer's first stage on the ticket. On a tester stage after the implementer has run (a rerun after a review round), new tests may pass, since a pass means the code already delivers that scenario; lint and typecheck still apply. Change INV-004 and PIP-006/R3 to say so, with a scenario for the rerun case."
    raised_by: tester
  - id: Q3
    kind: blocker
    text: "tests/core/review-gap.test.ts PIP-006/S26 passes PRV-001/S4 as a new scenario, but fixture PRV-001 has only S1-S3, so no test name can cover it and checkReport (PIP-006/R1) reports 'no test covers PRV-001/S4'. The test contradicts S26, whose tests cover every scenario in scope. Use a scenario the fixture has (or a name list that includes S4). Everything else passes, including e2e case h). Its changes are kept in git stash \"PROP-040 implementer: blocked\"; the next implementer stage gets them back."
    default: null
    cites:
      - PIP-006/S26
      - PIP-006/R1
      - PIP-006/R9
    answer: "Right: the PIP-006/S26 test must use a scenario the fixture has (or a name list that includes the one it adds), so it fails only on the rerun rule. Back to the tester."
    raised_by: implementer
  - id: Q4
    kind: blocker
    text: "The reviewer's two findings ask for tests only (blocked reviewer reports with spec: true; a multiline finding folded in briefs); the tester must add them"
    default: null
    cites:
      - PIP-004/S19
      - PIP-012/S18
    answer: "Agreed: the two findings need tests only. Back to the tester."
    raised_by: implementer
---
Self-hosting finding P13. PROP-019's second review found a regression no scenario covered. The changes verdict sent the ticket to the implementer, who may not add scenarios or tests, so a person had to reopen the spec-writer by re-answering an old question with --back.

With this change, a reviewer finding can say the spec lacks a scenario or rule; ticket advance then sends a proposal with such a finding back to the spec-writer (a bug or task, which has no spec-writer stage, to the tester), with the findings in the next brief. Findings about the code keep sending the ticket to the implementer. The reviewer role text says when to mark a finding this way.
