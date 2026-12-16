---
id: PROP-116
type: proposal
title: A small proposal can run its tests and code in one build stage, with test first proved by the check
status: done
stage: null
touches: [PIP-021, PIP-001, PIP-006]
violates: []
depends_on: []
changed: [INS-020/S24, INV-003, INV-004, INV-013, PIP-001, PIP-001/R2, PIP-001/R9, PIP-001/S35, PIP-002/R4, PIP-002/S19, PIP-004/R9, PIP-004/S23, PIP-005/R1, PIP-005/S14, PIP-006, PIP-006/R9, PIP-006/S26, PIP-008/R9, PIP-008/S10, PIP-012/S30, PIP-014/R5, PIP-014/S10, PIP-017/R18, PIP-017/S22, PIP-019/R1, PIP-019/R4, PIP-019/R5, PIP-019/S4, PIP-019/S6, PIP-020/R2, PIP-020/S7, PIP-021, PIP-021/R1, PIP-021/R2, PIP-021/R3, PIP-021/R9, PIP-021/R10, PIP-021/R11, PIP-021/R12, PIP-021/S6, PIP-021/S9, PIP-021/S10, PIP-021/S11, PIP-021/S12, PIP-021/S13, PIP-021/S14, PIP-021/S15, PIP-021/S16, PIP-022/R1, PIP-022/S3, PIP-024, PIP-024/R1, PIP-024/R2, PIP-024/R3, PIP-024/R4, PIP-024/R5, PIP-024/R6, PIP-024/S1, PIP-024/S2, PIP-024/S3, PIP-024/S4, PIP-024/S5, PIP-024/S6, PIP-024/S7, PIP-024/S8, PIP-024/S9, PIP-024/S10, PIP-024/S11, PIP-024/S12, PIP-024/S13, PIP-024/S14, TKT-001/R14, TKT-001/S31, TKT-001/S32, TKT-001/S33, TKT-012/R12, TKT-012/S12, pipeline.Advanced, pipeline.Advanced.stash, pipeline.Blocker, pipeline.Blocker.tests, pipeline.Report, pipeline.Report.mutations, pipeline.Role, pipeline.StageRecord, pipeline.StageRecord.lane, pipeline.StageRecord.mutations, pipeline.TicketStats, pipeline.TicketStats.minimum, tickets.CloseResult, tickets.CloseResult.stashes, tickets.KeptStash, tickets.KeptStash.name, tickets.Lane]
questions:
  - id: Q1
    kind: preference
    text: Which role runs the build stage?
    default: The implementer, which in this lane may also change test files; no new role, prompt or delegation key
    cites: [PIP-021]
    answer: null
    raised_by: null
  - id: Q2
    kind: preference
    text: What is the lane called in the ticket's frontmatter?
    default: build
    cites: [PIP-021]
    answer: null
    raised_by: null
  - id: Q3
    kind: preference
    text: May a bug ticket use the lane too?
    default: "No: light lanes stay for proposals only, as PIP-021 says"
    cites: [PIP-021]
    answer: null
    raised_by: null
---
Review of 2026-11-10. spec stats over all 109 measured tickets: 776 stages for a minimum of 472, 63 blocked, 47 reopened. docs/SELF-HOSTING.md names the dominant churn (P32, P42, and D11, D12, D18 in docs/PROCESS-LEDGER.md): the implementer finds a wrong test and may not edit it, the tester fixes it without seeing the code, and the ticket goes back and forth; PROP-076 and PROP-077 shortened that loop but kept it. No ticket has ever used a light lane. What I want: a third light lane, set by a person in the ticket's frontmatter like docs and tests, in which one stage writes the tests and the code together, between the spec review and the reviewer. Test first stays, as a check instead of a split between two roles: the stage's check takes the stage's test files alone on the tree as it was before the stage, and each new or changed scenario's test must fail there on an assertion; on the stage's whole tree every test must pass. The mutations a tester names (PIP-019) are still named, and the reviewer still checks some. Like the other light lanes, the CLI keeps it honest, and any stage can send the ticket to the full order. The cost to weigh in the spec: no independent tester reads the scenarios before the code exists.
