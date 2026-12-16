---
id: ADR-028
title: Make unresolved scoped questions explicit before work starts
status: accepted
---
## Decision
Check the ticket's questions, the units it names and the owning feature of a named scenario or rule. An answered question does not block; an open preference only permits work when it has a default.

## Consequences
A default is an explicit way forward, not a guess at an answer. Unrelated questions elsewhere in the spec do not stop a scoped ticket.

## Context
Checking only ticket questions hid decisions on units. Treating every preference as optional let a stage proceed when nobody had supplied a choice. Historical record: [DECISIONS.md](../../DECISIONS.md), X36, X37.

Explains: tickets.Question, tickets.GateResult, TKT-007.

## Alternatives
Use a project-wide question stop, or leave stage roles to discover questions. Those approaches are respectively too broad and too late.
