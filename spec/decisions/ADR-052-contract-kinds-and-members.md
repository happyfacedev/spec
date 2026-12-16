---
id: ADR-052
title: Give every contract kind a consistent addressable shape
status: accepted
---
## Decision
Use qualified members for the parts of every structured contract, including inputs and errors. Distinguish a type expression, a member record and an operation with an output.

## Consequences
Shared value types and errors are first-class contracts. Members can be independently linked, and a contract cannot describe incompatible shapes at once.

## Context
Prose-only input and payload lists left some data without a stable identifier; a record with a competing type expression was ambiguous. Historical record: [DECISIONS.md](../../DECISIONS.md), X89, X129.

Explains: format.ContractKind, format.Contract, format.Member.

## Alternatives
Let each contract kind invent its own member syntax, or leave the shape in prose. Neither supports precise impact or validation.
