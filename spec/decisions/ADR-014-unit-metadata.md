---
id: ADR-014
title: Use a status line for units inside a page
status: accepted
---
## Decision
Give units that share a Markdown page their own compact metadata line instead of file frontmatter. Keep member inheritance and the invariant's active default.

## Consequences
A contract, member or invariant can keep its ID and record its retirement without needing a separate file.

## Context
A page may hold several independently addressable units; its frontmatter cannot state each one's lifecycle. Historical record: [DECISIONS.md](../../DECISIONS.md), X6.

Explains: format.Contract, format.Member, format.Invariant.

## Alternatives
Give every unit its own file. That sacrifices the module page as a reading unit just to attach metadata.
