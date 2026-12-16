---
id: ADR-071
title: Let large shared pages split without changing unit identity
status: accepted
---
## Decision
Allow the authored invariants and glossary to use multiple files in their named folders as well as a single page.

## Consequences
Independent additions need not edit the same page. Moving a known unit within those locations changes its file, not its identity.

## Context
A single page is convenient for a small spec but concentrates parallel edits as the spec grows. Historical record: [DECISIONS.md](../../DECISIONS.md), X100.

Explains: FMT-001, format.Invariant.

## Alternatives
Require one page at every size, or require a file for every unit. The first needlessly joins parallel work; the second makes small specs harder to read.
