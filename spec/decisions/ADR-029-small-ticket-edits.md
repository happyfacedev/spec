---
id: ADR-029
title: Limit a ticket edit to what the command owns
status: accepted
---
## Decision
Change only the ticket keys an operation owns; retain the body and unrelated authored content.

## Consequences
A stage or answer update is reviewable without unrelated changes to the ticket's history or wording.

## Context
Tickets carry human-authored explanations alongside CLI-owned state. Historical record: [DECISIONS.md](../../DECISIONS.md), X39.

Explains: tickets.Ticket, TKT-002.

## Alternatives
Reserialise the entire ticket on each edit. A small change would then risk rewriting text the CLI did not own.
