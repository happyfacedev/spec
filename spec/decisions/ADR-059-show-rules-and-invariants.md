---
id: ADR-059
title: Require a checkable witness for a rule or invariant
status: accepted
---
## Decision
A scenario cites the rule or invariant it shows. An invariant that cannot be demonstrated by a scenario uses `Shown by:` to state where it is checked instead.

## Consequences
An author can find the scenario to revisit when changing a rule. A non-scenario constraint still needs named evidence rather than a pretend user step.

## Context
Changed constraints could make it through the spec stage with its old scenarios intact. Non-functional checks did not fit a scenario without misrepresenting their evidence. Historical record: [DECISIONS.md](../../DECISIONS.md), X107, X116, X125.

Explains: format.Rule, format.Invariant, LNT-017.

## Alternatives
Treat rules as free-standing prose, or force a scenario for every constraint. The first hides untested changes; the second loses valid non-scenario evidence.
