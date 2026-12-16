---
id: ADR-061
title: Keep structured examples attached to their step
status: accepted
---
## Decision
Let a step carry a table or fenced block. Its content is part of that step's behaviour and its citations, without allocating IDs to example rows.

## Consequences
A change to meaningful example data is a scenario change, and readers can see which step the data belongs to.

## Context
Some outcomes are clearer as a small table or structured value than as many almost-identical sentences. Historical record: [DECISIONS.md](../../DECISIONS.md), X110.

Explains: format.Step, format.Scenario, FMT-005.

## Alternatives
Make examples unscoped prose or assign a separate ID to every row. The former loses meaning in comparisons; the latter adds identities that model no separate unit.
