---
id: ADR-066
title: Keep the main session in charge of delegation
status: accepted
---
## Decision
The active session delegates the stage selected by the CLI, using the project's role models. The CLI supplies stage context and checks and records the returned report rather than launching a separate headless pipeline.

## Consequences
A project can use the same pipeline with different harnesses. The person can see stages in the session that is driving the ticket.

## Context
The headless runner and generated per-project role agents coupled orchestration to one harness and made work hard to follow from the active session. Historical record: [DECISIONS.md](../../DECISIONS.md), X137, X139.

Explains: cli.Next, pipeline.Brief, PIP-017, PIP-018.

## Alternatives
Keep an independent headless scheduler or let each harness implement its own stage order. Those put stage ownership and checks in competing places.
