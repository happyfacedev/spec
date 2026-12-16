---
id: ADR-016
title: Warn in lint; enforce type requirements at the gate
status: accepted
---
## Decision
Lint warns when a ticket fails its type-specific requirements; the gate refuses work on that ticket.

## Consequences
The queue can contain a ticket that still needs its scope corrected without making unrelated spec lint fail. This does not make malformed ticket files valid.

## Context
One workflow check was expected both to show why a ticket cannot start and to leave the fixture lintable so the gate could be exercised. Historical record: [DECISIONS.md](../../DECISIONS.md), X9.

Explains: tickets.Gate, LNT-014.

## Alternatives
Make the type checks lint errors, or make them advisory everywhere. The first blocks unrelated lint; the second starts underspecified work.
