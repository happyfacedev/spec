---
id: ADR-055
title: Author each relationship once; derive the views
status: accepted
---
## Decision
Commit a browsable module index and build the fuller graph on demand. Derive module dependencies from contract use rather than requiring a separate module list or feature prerequisites.

## Consequences
A reader sees the authored module summary without maintaining a second copy. Edits that do not change the index's navigation do not churn it.

## Context
Hand-maintained copies drifted. The full graph includes details that changed with every edit and collided on parallel branches. Historical record: [DECISIONS.md](../../DECISIONS.md), X92, X93, X111.

Explains: graph.Index, graph.Graph, GRF-002, GRF-004, INV-005.

## Alternatives
Commit the full generated graph or maintain separate relationship lists. Both create avoidable conflicts or disagreement without adding authored information.
