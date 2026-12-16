---
id: PROP-063
type: proposal
title: spec stats measures rounds and finding classes per ticket
status: done
stage: null
touches: [PIP-003, PIP-008, PIP-018]
violates: []
depends_on: []
changed: [CLI-001/S1, PIP-003/R3, PIP-003/S18, PIP-004/R8, PIP-004/S10, PIP-004/S13, PIP-004/S15, PIP-004/S16, PIP-004/S18, PIP-004/S19, PIP-004/S20, PIP-004/S22, PIP-007/S19, PIP-007/S20, PIP-008/R10, PIP-008/S23, PIP-017/R10, PIP-017/S13, PIP-018/R7, PIP-018/S7, PIP-018/S9, PIP-020, PIP-020/R1, PIP-020/R2, PIP-020/R3, PIP-020/R4, PIP-020/R5, PIP-020/R6, PIP-020/S1, PIP-020/S2, PIP-020/S3, PIP-020/S4, PIP-020/S5, PIP-020/S6, pipeline.FindingClass, pipeline.ReviewFinding, pipeline.ReviewFinding.class, pipeline.RoundStats, pipeline.RoundStats.approved, pipeline.RoundStats.firstRound, pipeline.RoundStats.meanRounds, pipeline.StageRecord, pipeline.StageRecord.findings, pipeline.StageRecord.refusals, pipeline.Stats, pipeline.Stats.since, pipeline.Stats.tickets, pipeline.StatsResult, pipeline.StatsResult.spec, pipeline.StatsResult.tickets, pipeline.StatsResult.totals, pipeline.StatsTotals, pipeline.StatsTotals.answered, pipeline.StatsTotals.blocked, pipeline.StatsTotals.findings, pipeline.StatsTotals.minimum, pipeline.StatsTotals.refusals, pipeline.StatsTotals.reopened, pipeline.StatsTotals.review, pipeline.StatsTotals.specReview, pipeline.StatsTotals.stages, pipeline.StatsTotals.tickets, pipeline.TicketStats, pipeline.TicketStats.answered, pipeline.TicketStats.blocked, pipeline.TicketStats.findings, pipeline.TicketStats.id, pipeline.TicketStats.minimum, pipeline.TicketStats.refusals, pipeline.TicketStats.reopened, pipeline.TicketStats.review, pipeline.TicketStats.rounds, pipeline.TicketStats.specReview, pipeline.TicketStats.stages, pipeline.TicketStats.type]
questions:
  - id: Q1
    kind: blocker
    text: syncing ticket/PROP-063 with main conflicts in spec/modules/pipeline/features/PIP-017-task-for-a-delegated-stage.md; a person must merge
    default: null
    cites: []
    answer: "Merged main by hand: kept PROP-077's PIP-017/S12, R9 and this ticket's S13, R10."
    raised_by: spec-review
  - id: Q2
    kind: blocker
    text: "tests: true. tests/core/report-scenarios.test.ts, PIP-004/S22 ('One problem per finding without a class'), gives its third finding cites: [PRV-001/R1], but the chat-mini spec has no PRV-001/R1 (PRV-001 has no rules; R1 is PRV-002's). check-report therefore also gives 'a finding cites PRV-001/R1, which does not exist' (PIP-004/R3), so the test expects 2 problems and gets 3. The code is right; use an ID chat-mini has (for example PRV-001/S3). Every other test passes: 1766 of 1767. Its changes are kept in git stash \"PROP-063 implementer: blocked\"; the next implementer stage gets them back."
    default: null
    cites: [PIP-004/S22, PIP-004/R8]
    answer: "Yes: the tester changes PRV-001/R1 to an ID chat-mini has (for example PRV-001/S3)."
    raised_by: implementer
---
From docs/PROCESS-LEDGER.md: the self-improving loop needs numbers the tool produces, not the lead's memory.

1. Reviewer findings (and spec-review findings) carry a class: `findings: [{ cites: [...], text: "...", class: C1|C2|C3|C4|C5|C6|C7|C8|C9|other }]`. check-report refuses a finding without a class on reports from these roles. The classes are defined once in the conventions (spec/core) so roles and lint share them.
2. Each recorded stage keeps: role, result, attempt number (report refusals), and for review stages the verdict and the findings' classes (already in history/report store — extend what is missing).
3. `spec stats [<TICKET>...] [--since <date>] [--format json]` prints per ticket: stages run per role (rounds), report refusals, review verdicts in order (`changes, changes, approve`), findings per class, and totals across tickets: mean review rounds to approve, share of tickets approved in one round, findings per class. Text output is a short table.
4. docs/PROCESS-LEDGER.md explains how to read it; the rule: a ticket with more than one review round gets a retro and a process change before the next ticket.
