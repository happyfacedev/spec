---
id: ADR-053
title: Follow typed references, not prose mentions
status: accepted
---
## Decision
A qualified reference used as a type is a dependency. Follow typed dependencies in impact and briefs; a passing mention in prose is not a dependency.

## Consequences
Changing a shared type reaches the contracts and features that rely on it without pulling in everything that happens to mention its name.

## Context
A field could keep the same written type name while that type's definition changed, leaving important consumers out of impact. Historical record: [DECISIONS.md](../../DECISIONS.md), X90.

Explains: format.LinkKind, format.TypeExpression, GRF-008.

## Alternatives
Make every occurrence an edge, or recognise only direct feature links. The former invents dependencies; the latter loses real typed ones.
