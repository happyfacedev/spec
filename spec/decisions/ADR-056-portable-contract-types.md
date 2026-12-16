---
id: ADR-056
title: Use one portable notation for types, absence and literals
status: accepted
---
## Decision
Use a single checked type notation. A keyed record is a named type with members; `T?` permits an omitted member, while `T | null` permits a value that is null. A quoted literal does not refer to a contract.

## Consequences
Two stacks share the same meaning, and each nested key worth addressing can have an ID. A member has one type rather than multiple interpretations.

## Context
Free text mixed language-specific spellings and failed to distinguish missing keys from present nulls. Historical record: [DECISIONS.md](../../DECISIONS.md), X96, X105, X117.

Explains: format.TypeExpression, FMT-007, LNT-016.

## Alternatives
Keep free text or allow inline objects. Both are easy to write, but neither gives a portable and addressable shape with reliable validation.
