---
id: ADR-074
title: "Bypass: PROP-148 depends on PROP-193 to break a merge-order deadlock"
kind: bypass
status: superseded
---
## Decision
Permit one commit outside a ticket for: PROP-148 depends on PROP-193 to break a merge-order deadlock

Date: 2026-12-07 · Git user: alexpavelm
Opened by: agent (Astro) after the person's approval in the session

## Consequences
- This exception is recorded and expires after one commit or one hour.

## Context
- A person chose to bypass the normal ticket workflow.
- PROP-193 was done but `spec merge` held it behind the earlier-started PROP-148 (PIP-027/R1), while PROP-148's tester stage waited for PROP-193 to merge: PROP-148 adds format.Config.testLoad, which reaches FMT-002, which PROP-193 changes. Neither could move.
- An explicit dependency takes precedence over overlap order (PIP-027/R1, TKT-011/R6), and it matches the real order. The lasting fix belongs in PROP-181: merge order holds a done ticket only behind an earlier ticket that can progress now.

## Alternatives
- Deliver the change through a ticket: not chosen for this emergency.
