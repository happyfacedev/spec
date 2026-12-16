---
id: ADR-030
title: Recheck that a stage may start before mutating its tree
status: accepted
---
## Decision
Check the gate, stage order and working-tree eligibility before starting a stage. A repeat start for the already-running stage is not a new start.

## Consequences
An invalid start leaves the person's unrelated work alone; a retry cannot create a second running stage.

## Context
Preparation may switch branches and update ticket state, so a failed precondition cannot be left to a later command to undo. Historical record: [DECISIONS.md](../../DECISIONS.md), X40.

Explains: pipeline.StartStage, PIP-002.

## Alternatives
Start first and repair the branch or ticket if the gate refuses. That exposes unrelated work to an operation that was never allowed.
