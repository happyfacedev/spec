---
id: ADR-045
title: Schedule independent tickets together, not dependent changes
status: superseded
superseded_by: ADR-081
---
## Decision
Keep explicit dependencies and changes to shared units out of the same wave. Serialize proposals on the same feature, where they can both assign a new scenario number; do not serialize a bug or task merely for using the same feature.

## Consequences
Independent work can start together. A dependency is not met merely because its pipeline finished: its result must be available on the base branch.

## Context
Serializing by overlapping files suppressed unrelated work; allowing two proposals to allocate on one feature produced the same scenario ID on both branches. Historical record: [DECISIONS.md](../../DECISIONS.md), X79, X127.

Explains: tickets.Plan, TKT-009.

## Alternatives
Serialize all work on similar files, or allow everything with no direct ticket dependency. Both ignore the actual ways work can interfere.
