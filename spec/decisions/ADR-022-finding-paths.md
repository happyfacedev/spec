---
id: ADR-022
title: Report finding paths relative to the tree that owns them
status: accepted
---
## Decision
Report authored spec paths from the spec root, and ticket paths from the project root.

## Consequences
A finding names a path relative to the tree that owns the file even when invoked from another working directory.

## Context
The spec can live inside a project that keeps its tickets outside the spec root; one path base would obscure that distinction. Historical record: [DECISIONS.md](../../DECISIONS.md), X20.

Explains: lint.Finding, LNT-001.

## Alternatives
Use invocation-relative or absolute paths. Invocation-relative paths vary by caller; absolute paths bake machine-specific locations into output.
