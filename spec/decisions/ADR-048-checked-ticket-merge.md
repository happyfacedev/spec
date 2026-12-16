---
id: ADR-048
title: Merge only the verified combined result
status: accepted
---
## Decision
Merge done tickets only after checking the proposed combined result. Regenerate views rather than hand-merging generated output.

## Consequences
An otherwise passing ticket cannot land if its interaction with the base fails lint or tests. Passing checks still apply when only generated output conflicted.

## Context
Validating a ticket branch alone misses behaviour and conflicts introduced by combining it with a newer base. Historical record: [DECISIONS.md](../../DECISIONS.md), X84.

Explains: workspace.Merge, INV-002.

## Alternatives
Let each approved branch land without checking the combination, or resolve generated views as authored text. Neither verifies what the base receives.
