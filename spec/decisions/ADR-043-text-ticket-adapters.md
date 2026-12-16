---
id: ADR-043
title: Exchange ticket text with a tracker, not mapped fields
status: accepted
---
## Decision
A tracker adapter lists tickets and writes their current text through the published protocol. A write carries the previous text so an adapter can refuse to overwrite another edit.

## Consequences
An adapter can store the same ticket as the files store without learning its frontmatter fields. A declined adapter write must not be treated as saved.

## Context
Field-by-field adapters duplicate the schema and would need to change with it. Historical record: [DECISIONS.md](../../DECISIONS.md), X77.

Explains: tickets.CommandStore, tickets.TrackerPut, TKT-004.

## Alternatives
Require each adapter to translate the ticket into tracker-native fields. A tracker may do so internally, but that translation is not the spec tool's interface.
