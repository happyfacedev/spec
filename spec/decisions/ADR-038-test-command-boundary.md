---
id: ADR-038
title: Run the project's own test command with bounded inputs
status: accepted
---
## Decision
Run the configured test command in the project, put only the validated scenario filter and the report path into it, and bound its execution time from start.

## Consequences
The project chooses its test runner, but a scenario argument is not arbitrary command text. A stuck command cannot run without a time limit.

## Context
The workflow needed to run the project's native tests without making a caller-supplied test filter part of the command language. Historical record: [DECISIONS.md](../../DECISIONS.md), X56.

Explains: pipeline.RunTests, format.Config, PIP-009.

## Alternatives
Assemble a separate test invocation per stack, or pass through the filter verbatim. One couples spec to each runner; the other gives data control over the command.
