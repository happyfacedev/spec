---
id: ADR-033
title: Quote the needed members with their contract context
status: accepted
---
## Decision
Use the ticket's declared scope or a unit's impact to select scope. Quote a whole contract when cited whole, otherwise the cited members under its head, and include the types and errors used by quoted contracts.

## Consequences
A focused brief keeps the meaning of a member, including its contract's heading and metadata, without treating all of its siblings as in scope.

## Context
A field-only quote lost its enclosing status and decisions. Flat selection also left referenced types and errors undefined for the role. Scope-dependent context belongs in the role's brief rather than in a generic instruction. Historical record: [DECISIONS.md](../../DECISIONS.md), X45, X46, X103.

Explains: pipeline.Brief.

## Alternatives
Always quote every member, or quote just the cited lines. The first spends context on irrelevant detail; the second makes the relevant detail harder to interpret.
