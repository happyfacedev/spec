---
id: ADR-034
title: Make brief usable from a skill even on bad input
status: accepted
---
## Decision
Make `spec brief` give guidance rather than a failing exit when it cannot answer a call. Missing skill arguments should still reach a useful entry point.

## Consequences
A command substitution that loads a brief can show the reader how to recover instead of losing the response.

## Context
The same guidance is read both directly and by a skill, which needs a useful response when its input is incomplete. Historical record: [DECISIONS.md](../../DECISIONS.md), X48.

Explains: pipeline.UnknownRole, PIP-015, CLI-006.

## Alternatives
Use the ordinary usage-error exit. That is appropriate for other commands, but not for this guidance surface.
