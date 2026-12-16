---
id: ADR-062
title: Write only the feature links its steps cannot infer
status: accepted
---
## Decision
Derive ordinary reads, calls, inputs and outcomes from step citations. Keep `writes:`, `provides:` and `observes:` for the distinctions a step does not carry.

## Consequences
An observation still reaches the scenario that checks it but is not a runtime dependency. Readers need not maintain a second copy of most scenario links.

## Context
Manual verbs confused test setup with behaviour and could put an observer in the wrong impact ring. After the verbs were tied to step positions, much of the list was redundant. Historical record: [DECISIONS.md](../../DECISIONS.md), X114, X134.

Explains: format.Feature, format.StepKeyword, FMT-008.

## Alternatives
Require every link by hand or infer every link. The first repeats the steps; the second cannot distinguish a read from a write or a check from a use.
