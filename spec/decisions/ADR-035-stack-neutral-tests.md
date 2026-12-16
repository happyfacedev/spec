---
id: ADR-035
title: Read test results across stacks through one command
status: accepted
---
## Decision
Let a project run its own tests and supply a supported machine-readable result. Match coverage by scenario ID, including the identifier-safe spellings used where test names cannot contain punctuation.

## Consequences
A stage uses the same test and coverage surface regardless of the project's language. A nearby scenario number never counts as the requested one.

## Context
Requiring a JavaScript-shaped test name and report would make the workflow depend on the first fixture's stack. Historical record: [DECISIONS.md](../../DECISIONS.md), X51, X59.

Explains: pipeline.RunTests, pipeline.TestCase, PIP-010, PIP-011.

## Alternatives
Expose a separate integration per language, or rely on process exit alone. Neither provides the same scenario-level evidence to all stages.
