---
id: ADR-019
title: Set editable size and brief budgets
status: accepted
---
## Decision
Use separate budget keys for authored unit size and each role's brief. Warn before a unit hits its size limit.

## Consequences
An author can split growing units before lint refuses them; a project can tune how much context each role gets without changing the spec format.

## Context
A single limit would serve neither reviewable Markdown units nor role-specific context. Historical record: [DECISIONS.md](../../DECISIONS.md), X15.

Explains: format.Config, LNT-015, PIP-013.

## Alternatives
Set one global limit or keep limits only in instructions. Neither gives an early, actionable finding at the affected unit.
