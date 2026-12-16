---
id: PROP-039
type: proposal
title: plan suggests tickets to combine, and its pre-spec overlap rule skips members most features use
status: done
stage: null
touches: [TKT-011]
violates: []
depends_on: [PROP-038]
changed: [TKT-011, TKT-011/R9, TKT-011/R10, TKT-011/R11, TKT-011/S1, TKT-011/S25, TKT-011/S26, tickets.Plan, tickets.PlanGroup, tickets.PlanGroup.command, tickets.PlanGroup.contract, tickets.PlanGroup.ids, tickets.PlanGroup.module, tickets.PlanGroup.reach, tickets.PlanGroup.type, tickets.PlanResult, tickets.PlanResult.together]
questions:
  - id: Q1
    kind: preference
    text: When is a contract member used too widely to signal overlap before a ticket's spec stage?
    default: when more than a quarter of the spec's active features read or write it
    cites: []
    answer: null
    raised_by: null
  - id: Q2
    kind: preference
    text: What combined reach still counts as small enough to suggest combining two tickets?
    default: at most 60 scenarios to re-verify together, as impact counts them
    cites: []
    answer: null
    raised_by: null
---
Self-hosting findings from batch 2.

1. Pre-spec overlap (TKT-011/R9, from ADR-002) widens a proposal through every contract its features use. Members nearly every feature reads (cli.CommandResult.exitCode, cli.CommandResult.stdout, format.Config.baseBranch) make unrelated tickets queue for up to five waves. Leave such widely used members out of the widening, and say so in the reason line when a member was skipped.

2. `spec plan` gains a section "Could run together" after the waves, listing pairs (or larger sets) of open, unstarted tickets of one type that share a module and a contract their touched features read or write, and whose combined reach is small. Each line names the tickets, the shared module and contract, the combined reach, and the command to combine them (spec ticket combine). It is advice only: the waves do not change. JSON output carries the same suggestions.
