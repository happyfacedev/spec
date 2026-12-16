---
id: ADR-018
title: Keep cross-file checks when lint is scoped to files
status: accepted
---
## Decision
A file list narrows per-file lint findings, not the checks that need the whole spec.

## Consequences
An edit-time invocation can limit local noise without missing a broken reference or a duplicate ID elsewhere.

## Context
A file filter is useful after an edit, but relationships that cross the filter are still part of the spec. Historical record: [DECISIONS.md](../../DECISIONS.md), X14.

Explains: lint.Lint, LNT-002.

## Alternatives
Read only the selected files. References outside them would be indistinguishable from missing references.
