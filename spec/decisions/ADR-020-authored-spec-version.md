---
id: ADR-020
title: Version authored spec, not generated output
status: accepted
---
## Decision
Fingerprint the authored spec for its displayed version. Do not make generated views or role prompts part of that version.

## Consequences
Regenerating views or editing stage instructions alone does not make a brief appear to describe a different product spec. Authored decisions are part of the version.

## Context
Generated views should not determine their own input version; counting prompts churned references in briefs without changing what they could quote. Historical record: [DECISIONS.md](../../DECISIONS.md), X17.

Explains: FMT-001, graph.Graph.

## Alternatives
Use the Git commit or fingerprint every project file. Either moves the spec version for unrelated edits.
