---
id: ADR-023
title: Suggest only nearby known IDs
status: accepted
---
## Decision
Refuse an unknown ID; include a suggested ID only when the input is plausibly a typo.

## Consequences
A misspelling is recoverable without telling a reader that an unrelated unit is what they meant.

## Context
An unconditional nearest match offered advice even for arbitrary input. Historical record: [DECISIONS.md](../../DECISIONS.md), X22.

Explains: graph.UnknownId, GRF-005.

## Alternatives
Always suggest the nearest ID, or never suggest. The first is misleading; the second loses the useful fix for a near miss.
