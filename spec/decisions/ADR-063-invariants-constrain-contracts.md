---
id: ADR-063
title: Link an invariant to the contract it constrains
status: accepted
---
## Decision
Name the contract or member in an invariant's `Applies to:` line. Use that link to bring its constraint and showing scenarios into reach.

## Consequences
A feature can see a relevant invariant without already listing it. A contract member's constraint is not lost when an incidental setup link is removed.

## Context
Secrecy checks were previously found through links that did not describe what the feature actually used. Historical record: [DECISIONS.md](../../DECISIONS.md), X115.

Explains: format.Invariant, FMT-009, GRF-008.

## Alternatives
Make every feature declare every applicable invariant by hand. A feature author discovering a contract could miss the very constraint the brief ought to surface.
