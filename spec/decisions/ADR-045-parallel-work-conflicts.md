---
id: ADR-045
title: Schedule independent tickets together, not dependent changes
status: accepted
---
## Decision
Keep explicit dependencies out of the same wave. A direct conflict holds a stage only until a done ticket merges and otherwise gives a note (PIP-002/R2, PIP-002/R9). A direct conflict is a shared edit of one spec unit, or edits to one screen or eligible code or test path that clash in a trial merge of the committed branches (PIP-027/R4). ADR-081/D7 supersedes the original same-feature rule. A whole-feature edit and an edit to one of its numbered units still conflict. Disjoint numbered edits and independent additions can proceed together when there is no other direct conflict (TKT-011/R2–R3, PIP-031/R3).

## Consequences
Independent work can start together. A dependency is not met merely because its pipeline finished: its result must be available on the base branch.

Two branches can merge cleanly and still be wrong together. The sync, the stage checks and the full merge gate catch that. Of 52 back-to-back merged pairs in one project that changed the same file, only 25 clashed, so a shared file alone was a wrong reason to wait about half the time (PROP-324).

## Context
Serializing by overlapping files suppressed unrelated work; allowing two proposals to allocate on one feature produced the same scenario ID on both branches. Historical record: [DECISIONS.md](../../DECISIONS.md), X79, X127.

Explains: tickets.Plan, TKT-009.

## Alternatives
Serialize all work on similar files, or allow everything with no direct ticket dependency. Both ignore the actual ways work can interfere.
