---
id: ADR-036
title: Check and commit only the work the running stage owns
status: accepted
---
## Decision
Check changed paths against the stage that is running, not the role a report claims. A stage commit contains its own work and ticket update, not incidental changes to another ticket or worktree setup.

## Consequences
Stage evidence stays attributable to the ticket and to the role that was allowed to make it.

## Context
A selector based on the report could be forged, and another running ticket's uncommitted state must not ride along in a commit. Historical record: [DECISIONS.md](../../DECISIONS.md), X52, X55.

Explains: pipeline.CheckReport, pipeline.AdvanceTicket, INV-003.

## Alternatives
Trust the reported role or commit all visible changes. Both break the boundary between stages.
