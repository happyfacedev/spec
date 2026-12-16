---
id: ADR-058
title: Compare scenario steps and screen behaviour, not presentation
status: accepted
---
## Decision
Treat changes to scenario steps and a screen's states or copy as behavioural. A scenario title or a screen's layout alone is wording, not a new test obligation.

## Consequences
A wording change does not demand a failing test. A new screen outcome cannot pass the spec stage with every showing scenario left on the old outcome.

## Context
A rename should not turn an unchanged test red, but changed copy with a still-passing test could leave a stale promise. Historical record: [DECISIONS.md](../../DECISIONS.md), X104, X133.

Explains: format.Scenario, format.Screen, PIP-007.

## Alternatives
Treat every Markdown difference as behaviour, or exempt all screen changes. Both confuse wording with what the user relies on.
