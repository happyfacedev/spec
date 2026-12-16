---
id: ADR-042
title: Require test-first evidence, with narrow compilation stubs
status: accepted
---
## Decision
Use the ticket type to distinguish changed behaviour, restoration of broken behaviour and work that changes no behaviour. Require red tests for behaviour work before implementation. Where compiling a new call needs its declaration, let the tester add only a minimal ticket-marked stub. In the build lane, the implementer writes the tests and code in one stage, and the CLI verifies the required failures in a separate run against the code before the build.

## Consequences
A compilation failure is not the behavioural failure a test must demonstrate. An implementer must leave the test suite passing and no stub the ticket added in place.

## Context
Compiled-language tests cannot exercise an entry point they cannot compile, but allowing implementation alongside the test defeats the independent first check. Historical record: [DECISIONS.md](../../DECISIONS.md), X44, X76, X82.

Explains: INV-004, PIP-024, pipeline.TestFailureKind, pipeline.CheckReport.

## Alternatives
Treat a compile error as the red test, or let the tester implement the new behaviour. Neither establishes that the test catches the missing behaviour.
