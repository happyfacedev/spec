---
id: PROP-138
type: proposal
title: spec stats counts the refusals of a stage that is still running
status: done
stage: null
touches: [PIP-020]
violates: []
depends_on: []
changed: [INV-021, PIP-018, PIP-018/R5, PIP-018/R6, PIP-018/R8, PIP-018/S3, PIP-018/S7, PIP-018/S8, PIP-018/S10, PIP-018/S11, PIP-020, PIP-020/R1, PIP-020/R2, PIP-020/R3, PIP-020/R5, PIP-020/R10, PIP-020/S1, PIP-020/S2, PIP-020/S3, PIP-020/S4, PIP-020/S11, PIP-020/S12, PIP-020/S13, PIP-020/S14, PIP-020/S15, PIP-020/S16, PIP-020/S17, pipeline.RunningStageStats, pipeline.RunningStageStats.attempts, pipeline.RunningStageStats.limit, pipeline.RunningStageStats.role, pipeline.Stats, pipeline.Stats.since, pipeline.Stats.tickets, pipeline.StatsTotals, pipeline.StatsTotals.refusals, pipeline.TicketStats, pipeline.TicketStats.minimum, pipeline.TicketStats.refusals, pipeline.TicketStats.running]
questions:
  - id: Q1
    kind: blocker
    text: the spec-review asked for changes 3 times; a person must decide. How should PROP-138 proceed?
    default: null
    cites: []
    answer: "One more spec-writer round, then spec review. Owner decision: a successful spec next <ID> --restart DISCARDS the abandoned run's pending refusals: the budget is fresh and spec stats counts refusals of recorded stages plus the current run only (S10 stands as written). This is deliberate: after a restart the question a lead asks is whether a retry is safe, and 0/3 answers it; no new store for abandoned refusals. Add one sentence saying exactly this to PIP-020/R3 (and the ticket intent's 'every refused report' means every refusal of a recorded stage or of the current run). Nothing else changes; the legacy-format intake scenario is added with the tests."
    raised_by: overseer
---
Field report from running the astro project through spec (notes item 2). The owner is away; decisions are written here.

A tester was refused twice ("attempt 2 of 3"), but `spec stats` showed `refused 0` for that ticket, because stats adds up only recorded history and a running stage's refusals sit in its pending refusal count. A lead deciding whether a retry is safe gets the wrong answer.

What I want: `spec stats` counts every refused report, recorded or still pending on a running stage, in the ticket's `refused` column and the totals. For a ticket with a running stage it also shows that stage's attempts as `<role> <n>/3` in a new `running` column (`-` when no stage runs). The JSON format carries the same values.

Must still hold: refusals are never counted twice once the stage is recorded; tickets without a running stage show exactly what they show today.
