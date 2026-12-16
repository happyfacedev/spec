---
id: ADR-049
title: Treat a draft as evidence until a person confirms it
status: accepted
---
## Decision
Mark draft units with their sources, keep the sources while confirmation is needed, and block a ticket that relies on a draft. Confirmation removes the draft marker and its sources.

## Consequences
Drafts are visible to spec tools without letting work build on an unconfirmed claim. A type reached through another contract cannot bypass the gate.

## Context
Adoption can reconstruct plausible spec from evidence, but the evidence cannot decide disputed behaviour. Historical record: [DECISIONS.md](../../DECISIONS.md), X85, X113.

Explains: adopt.DraftMarker, adopt.Confirm, ADP-001, ADP-005, tickets.Gate.

## Alternatives
Treat discovered text as accepted, or keep the sources forever. The former bypasses confirmation; the latter retains source pointers that may go stale.
