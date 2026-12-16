---
id: ADR-051
title: Never free the identity of removed behaviour
status: accepted
---
## Decision
Retire removed scenario and rule numbers permanently, retain other removed units as tombstones, and refuse to reactivate a removed ID. A replacement takes a new ID.

## Consequences
A deleted test or old ticket cannot silently start referring to different behaviour. The spec and test coverage checks can see what went away.

## Context
Removing the highest scenario, manually dropping a retired number, or reviving a removed type formerly made the same identifier available to an unrelated unit. Historical record: [DECISIONS.md](../../DECISIONS.md), X88, X98, X118.

Explains: INV-001, format.Feature, PIP-007.

## Alternatives
Track removal only in Git history, or allow reusing a number when no current link cites it. Both make old references ambiguous.
