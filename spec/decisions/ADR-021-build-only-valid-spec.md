---
id: ADR-021
title: Keep generated views when the spec cannot be parsed
status: accepted
---
## Decision
Build refuses parse errors before writing generated output, and leaves an output whose contents already match alone.

## Consequences
A failed build does not replace the previous usable views with partial ones. A repeat build makes no unrelated edits.

## Context
A reader uses the views as a map of a spec, not as a recovery record of a half-parsed spec. Historical record: [DECISIONS.md](../../DECISIONS.md), X19.

Explains: graph.Build, GRF-001.

## Alternatives
Generate a partial map alongside parse findings. It could look authoritative while quietly omitting units.
