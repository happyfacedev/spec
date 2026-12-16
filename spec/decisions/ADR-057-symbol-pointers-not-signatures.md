---
id: ADR-057
title: Use a symbol pointer, not a second signature
status: accepted
---
## Decision
When a contract includes an implementation pointer, name the symbol, not its signature. Check for stale pointers without claiming that locating the name proves conformance.

## Consequences
Members remain the source for the inputs. A pointer helps a tester navigate to the entry point without duplicating the shape of the operation.

## Context
Unstructured pointers could disappear unnoticed, while writing argument lists in both the pointer and contract let them diverge. Historical record: [DECISIONS.md](../../DECISIONS.md), X101, X112, X128.

Explains: format.Contract, adopt.CodeGap, ADP-004.

## Alternatives
Keep pointers in unchecked prose, or require a full signature in the pointer. The first gives no drift signal and the second creates two authorities for inputs.
