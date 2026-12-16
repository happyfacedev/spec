---
id: ADR-050
title: Keep a feature ID stable across module moves
status: accepted
---
## Decision
A feature prefix allocates an ID; moving the feature to another module does not rename it. Keep full, qualified IDs for contract members.

## Consequences
Tests, tickets and history still refer to the same feature after a move. A member name can express its own casing instead of forcing a language-specific rename.

## Context
Requiring a feature's prefix to match its current folder made a move invalidate existing references. Historical record: [DECISIONS.md](../../DECISIONS.md), X87, X95.

Explains: format.Unit, format.Member, FMT-003.

## Alternatives
Derive all IDs from current placement, or use member headings with only the short name. Neither preserves a single greppable reference across contexts.
