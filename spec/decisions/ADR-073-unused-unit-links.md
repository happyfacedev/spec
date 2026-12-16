---
id: ADR-073
title: Count member use without counting retirement as use
status: accepted
---
## Decision
Count a contract as referenced when any of its members is referenced. Exclude `superseded_by` links: they say where a superseded unit points, not that the replacement is used.

## Consequences
Using a narrow member does not make its contract look unused. A tombstone does not keep its successor in use merely by pointing at it.

## Context
Unused-unit warnings should point to real gaps, not encourage adding whole-contract references or imply that historical metadata is operational use. Historical record: [DECISIONS.md](../../DECISIONS.md), X16.

Explains: LNT-013, format.Link.

## Alternatives
Require a direct whole-contract link, or count every pointer. The first discourages precise citations, and the second can hide genuinely unused units.
