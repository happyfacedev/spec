---
id: ADR-024
title: Follow a feature's outputs to their consumers
status: accepted
---
## Decision
Treat a scenario or rule target as a change to its owning feature. Follow the feature's produced contracts and the types those outputs shape to find consumers.

## Consequences
A consumer can be in reach even when the upstream change is expressed as a feature or a member write rather than a change to the whole contract it reads.

## Context
Impact lost consumers when a feature wrote a member of a shared shape instead of writing the enclosing contract directly. Historical record: [DECISIONS.md](../../DECISIONS.md), X28, X122.

Explains: graph.ComputeImpact, GRF-009.

## Alternatives
Re-verify only direct consumers of exactly the named output. That misses readers that rely on the shape through another contract.
