---
id: ADR-086
title: "Accept merge base moves that change only the ticket directory"
status: accepted
---
## Decision
Accept the edit to the concurrency model's `inv_all` under WSP-011/R9 and INV-002. The digest comes from `npm run --silent models -- --guard main`.

approves: 39db55540064fd1054a3d648302f627715a1b4337053c35a1a0fd714bbadea7c

## Consequences
- A merge whose base moved during its test run only by commits inside the tested base's eligible ticket directory publishes without a full re-run and without workspace.MergeBaseMoved (WSP-011/R9, WSP-011/S25).
- The tested base revision supplies the ticket directory and checkCache; anything it cannot read fails closed with a full re-run (WSP-011/S26).

## Context
- Ticket-only commits such as "spec: archive closed tickets" moved main during merge test runs and forced 12-minute full re-runs or MergeBaseMoved refusals (PROP-183). The model now tracks the tested base revision separately from the base tip.

## Alternatives
- Keep INV-002 strict. Every ticket-file commit would keep forcing a full re-run, which capped merges per hour.
