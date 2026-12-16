---
id: PROP-092
type: proposal
title: "A light lane: a ticket that changes only text or only tests skips the stages it has nothing for"
status: done
stage: null
touches: [PIP-001, TKT-001]
violates: []
depends_on: []
changed: [INV-013, PIP-001, PIP-001/R9, PIP-001/R10, PIP-001/R11, PIP-001/S26, PIP-001/S27, PIP-001/S28, PIP-001/S29, PIP-001/S30, PIP-001/S31, PIP-001/S32, PIP-001/S33, PIP-001/S34, PIP-002, PIP-008, PIP-012/R16, PIP-012/S30, PIP-020/R2, PIP-020/S7, PIP-021, PIP-021/R1, PIP-021/R2, PIP-021/R3, PIP-021/R4, PIP-021/R5, PIP-021/R6, PIP-021/R7, PIP-021/R8, PIP-021/S1, PIP-021/S2, PIP-021/S3, PIP-021/S4, PIP-021/S5, PIP-021/S6, PIP-021/S7, PIP-021/S8, TKT-001, TKT-001/R14, TKT-001/S31, TKT-001/S32, TKT-001/S33, TKT-005, TKT-006, TKT-012, WSP-004, pipeline.Report, pipeline.Report.lane, pipeline.StageRecord, pipeline.StageRecord.lane, tickets.Lane, tickets.Ticket, tickets.Ticket.lane]
questions: []
---
Self-hosting findings P40 and P62 (docs/SELF-HOSTING.md). Every proposal runs spec-writer, spec-review, tester, implementer and reviewer. Two kinds of tickets spend stages with nothing to do: (1) a ticket that only aligns scenario text with behaviour the code already has (PROP-073): no test can fail first, so the tester and implementer have nothing to change; (2) a test-only fix (PROP-090): spec review and the implementer have nothing to review or change. The person decided (2026-11-01) that small tickets should get a lighter pipeline. Let a ticket declare its lane in its frontmatter, so the stage order skips the empty stages, with checks that keep it honest: lint or the gate refuses a lane whose ticket shape doesn't fit, and a stage that turns out to need a skipped stage can still send the ticket back to the full lane. The reviewer always runs. Keep INV-002 (nothing merges untested): a text-only ticket's existing tests must still cover the scenarios it changes. Decide the field name, the allowed lanes and the fallback in the spec.
