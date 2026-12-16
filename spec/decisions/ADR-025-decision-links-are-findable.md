---
id: ADR-025
title: Use one decision link that impact and readers can follow
status: accepted
---
## Decision
Use `Decisions:` on contracts and invariants, and `decisions:` on features, to link the reasons that shape a unit. When a decision changes, its backlinks identify the units that cite it.

## Consequences
The rationale can be found from the spec rather than rediscovered in a separate log. The link is to an addressable decision, not merely a mention in prose.

## Context
An earlier format used a different label on invariants and reach limited to feature frontmatter could miss the other sources of a decision link. Historical record: [DECISIONS.md](../../DECISIONS.md), X29, X102.

Explains: format.Contract, format.Invariant, FMT-010, graph.Backlink, GRF-010.

## Alternatives
Use prose references only, or keep a separate invariant spelling. Neither gives one consistent, machine-readable way to reach the reason.
