---
id: ADR-045
title: Schedule independent tickets together, not dependent changes
status: accepted
---
## Decision
Keep explicit dependencies and direct conflicts on the same spec unit or eligible committed code or test path out of the same wave. ADR-081/D7 supersedes the original same-feature rule. A whole-feature edit and an edit to one of its numbered units still conflict. Disjoint numbered edits and independent additions can proceed together when there is no other direct conflict (TKT-011/R2–R3, PIP-031/R3).

## Consequences
Independent work can start together. A dependency is not met merely because its pipeline finished: its result must be available on the base branch.

## Context
Serializing by overlapping files suppressed unrelated work; allowing two proposals to allocate on one feature produced the same scenario ID on both branches. Historical record: [DECISIONS.md](../../DECISIONS.md), X79, X127.

Explains: tickets.Plan, TKT-009.

## Alternatives
Serialize all work on similar files, or allow everything with no direct ticket dependency. Both ignore the actual ways work can interfere.
