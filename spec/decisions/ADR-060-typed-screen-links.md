---
id: ADR-060
title: Let screens link the information and actions they expose
status: accepted
---
## Decision
Use shows links for displayed contracts and calls links for operations a screen triggers.

## Consequences
Changing a displayed value or the operation behind an action can reach the screen without inventing a navigation graph.

## Context
A screen may describe visible state but still depend on the contracts that carry it. Historical record: [DECISIONS.md](../../DECISIONS.md), X109.

Explains: format.Screen, FMT-011.

## Alternatives
Describe those relationships only in prose, or require a navigation edge for every screen. Neither gives the same direct signal about the data and actions affected.
