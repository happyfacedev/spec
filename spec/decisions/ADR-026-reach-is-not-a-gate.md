---
id: ADR-026
title: Report reach separately from readiness
status: accepted
---
## Decision
A scenario or rule in scope covers its feature. Impact reports reach and scope gaps without refusing the ticket; the gate decides whether those gaps prevent a start. Report unresolved scope IDs rather than dropping them.

## Consequences
A person can use impact to discover missing scope before fixing it, without mistaking a successful impact command for permission to start.

## Context
Reach exploration needs results even when the ticket is not ready, and narrowing a citation to a scenario must not hide its owning feature. Historical record: [DECISIONS.md](../../DECISIONS.md), X31, X33, X34.

Explains: graph.Impact, tickets.Gate, GRF-011.

## Alternatives
Require the feature to appear twice, or make impact reject the gaps it found. The first duplicates scope and the second makes discovery harder.
