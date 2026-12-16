---
id: ADR-015
title: Distinguish deprecation from removal
status: accepted
---
## Decision
Keep active, deprecated and removed units distinct. A deprecated unit is still served; a removed one is a tombstone. Keep accepted and superseded as the decision-file spellings of active and removed.

## Consequences
Links to deprecated units warn rather than fail. Removal keeps history and the ID, not a live surface. A decision may supersede one or several predecessors; replacement chains preserve each successive decision rather than repointing old history. A removed module cannot contain live units.

## Context
Treating deprecation as removal left no way to describe a supported interface during migration. Requiring the first replacement to stay current made each later replacement rewrite old tombstones. Historical record: [DECISIONS.md](../../DECISIONS.md), X7, X99, X106, X130. X106 replaced X7's rule that a superseded ADR reads as deprecated.

Explains: format.Status, format.DecisionStatus, format.Decision, format.Module, FMT-010, LNT-009.

## Alternatives
Use one retirement state or rewrite every old replacement pointer at each retirement. Both lose information users rely on.
