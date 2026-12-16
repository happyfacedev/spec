---
id: ADR-054
title: Connect features by the contracts they really use
status: accepted
---
## Decision
Use distinct link verbs for value reads and writes, outcomes and inputs, and calling or providing operations. An operation called here normally has one provider here.

## Consequences
Impact can distinguish a caller from a provider. An unprovided or competing operation is visible without requiring every scenario trigger to be an operation or preventing a deprecation transition.

## Context
Labelling an operation as a write left the producer and caller indistinguishable, but not every user action needs a separately named operation. Historical record: [DECISIONS.md](../../DECISIONS.md), X91, X108, X131.

Explains: format.LinkKind, format.Feature, LNT-013.

## Alternatives
Merge the verbs into generic uses and produces, or require a named operation in every When. The first hides contract kind; the second forces artificial triggers.
