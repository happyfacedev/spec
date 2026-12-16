---
id: ADR-064
title: Represent external ownership without inventing providers
status: accepted
---
## Decision
Mark a module external when it describes the contracts of another system this product uses. It has no features; features here may call its operations and can pass on an external error, but cannot provide its operation or originate its event.

## Consequences
Dependencies on another system are explicit without fictitious implementation features. A local operation that passes an error through can say what its caller receives.

## Context
A call to another system either warned about having no provider or got a fictional provider. Treating all external outcomes alike then hid returned errors. Historical record: [DECISIONS.md](../../DECISIONS.md), X119, X124.

Explains: format.Module, format.LinkKind, FMT-012.

## Alternatives
Repeat ownership on each contract or require every external operation to have an internal provider. Neither reflects where the boundary is.
