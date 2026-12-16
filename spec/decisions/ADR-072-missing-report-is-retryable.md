---
id: ADR-072
title: Do not treat a missing report as a failed stage
status: accepted
---
## Decision
Accept the existing stored-report route as well as explicit report intake. If no report is available, leave the stage running so the same submission can be retried.

## Consequences
A missing delivery does not spend the stage or record a successful check. A report that actually arrives still has to pass the same stage checks.

## Context
Early stage drivers lost valid work when the final message was not forwarded in its original form. Historical record: [DECISIONS.md](../../DECISIONS.md), X74.

Explains: pipeline.NoReport, pipeline.AdvanceTicket.

## Alternatives
Require the driver to retype a report, or interpret its absence as a refusal. Neither distinguishes failed delivery from a report that arrived and was checked.
