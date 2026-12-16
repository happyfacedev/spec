---
id: ADR-037
title: Preserve stage outcomes as ticket history
status: accepted
---
## Decision
Record an accepted stage and its assumptions, or reflect a blocked stage's unanswered facts as ticket questions. A refused report is not a successful stage.

## Consequences
The next session can see why a stage stopped or what default it used. Questions stay with the work instead of being lost in an agent conversation.

## Context
The session driving stages cannot be the only place where a report's outcome or decision is recorded. Historical record: [DECISIONS.md](../../DECISIONS.md), X54.

Explains: pipeline.StageRecord, pipeline.AdvanceTicket.

## Alternatives
Keep stage results solely in the session. A later session could neither resume reliably nor tell what someone needs to answer.
