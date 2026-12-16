---
id: ADR-065
title: Keep ID-shaped data distinct from links
status: accepted
---
## Decision
Treat quoted values as data, not citations. Report a dangling recognised ID in prose without converting the prose reference into a graph dependency.

## Consequences
A test can show literal ID-shaped output or describe unrelated standards without inventing contract uses or spec units.

## Context
Literal examples were mistaken for links; prose warnings also misread names that did not use a prefix registered by the spec. Historical record: [DECISIONS.md](../../DECISIONS.md), X120, X123, X132.

Explains: format.Step, format.TypeExpression, LNT-017.

## Alternatives
Scan every ID-shaped token as a dependency, or ignore all prose references. One changes reach incorrectly; the other hides broken author-facing pointers.
