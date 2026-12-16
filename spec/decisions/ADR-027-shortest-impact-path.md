---
id: ADR-027
title: Report a reached unit once at its nearest depth
status: accepted
---
## Decision
When following reach deeper, keep each re-verify item at its nearest depth, with the paths at that depth. Do not repeat changed or inner-ring units in the outer ring.

## Consequences
The depth shows how directly a unit depends on the change and does not inflate the tighter rings.

## Context
A dependency can be reached by more than one path. Repeating units at later depths made it unclear whether they needed a separate re-check. Historical record: [DECISIONS.md](../../DECISIONS.md), X32.

Explains: graph.ImpactItem, GRF-012.

## Alternatives
List every walk through the graph. That would favour completeness of walks over a useful set of units to re-verify.
