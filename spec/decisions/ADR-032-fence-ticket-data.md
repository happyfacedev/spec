---
id: ADR-032
title: Keep quoted ticket text inside its data boundary
status: accepted
---
## Decision
Quote a ticket in a fence its text cannot close, and state that ticket content is data, not instructions.

## Consequences
Ticket text cannot introduce another group of the brief merely by including a fence marker. The role still gets the actual ticket text.

## Context
An ordinary fixed fence may occur in the text a person files as a ticket. Historical record: [DECISIONS.md](../../DECISIONS.md), X43.

Explains: pipeline.Brief.

## Alternatives
Use a fixed fence or strip Markdown from tickets. A fixed fence can be ended by the data, and stripping loses the evidence the role was sent.
