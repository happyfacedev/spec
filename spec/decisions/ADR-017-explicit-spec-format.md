---
id: ADR-017
title: Name the spec format and reject unrecognised structure
status: accepted
---
## Decision
Use a declared format version and a known set of authored paths and sections. Lint identifies structural mistakes and distinguishes a spec that needs migration from a CLI that needs updating.

## Consequences
An unsupported or unrecognised shape is not silently treated as valid spec. Version findings tell the reader which side needs to change.

## Context
A liberal reader lost content when an author placed it under an unexpected heading or wrote it in the old format. Historical record: [DECISIONS.md](../../DECISIONS.md), X12, X86.

Explains: format.Config, LNT-004, LNT-010.

## Alternatives
Guess the format from the parts that parse. A guess would not tell an author which content the product missed.
