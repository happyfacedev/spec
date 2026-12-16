---
id: ADR-031
title: Bound the text queue without hiding that it was cut
status: accepted
---
## Decision
Group live queue entries by readiness. Bound the text view and say how many tickets were left out when it cannot show every entry.

## Consequences
A blocked ticket may appear ready again when its gate passes. A short queue does not imply that it contains every ticket.

## Context
A queue meant for frequent interactive use could grow beyond a session's useful context. Historical record: [DECISIONS.md](../../DECISIONS.md), X42.

Explains: tickets.Queue, TKT-010.

## Alternatives
Return the full list every time, or silently truncate it. One grows without limit and the other misrepresents the queue.
