---
id: ADR-040
title: Keep complete summaries without long commit subjects
status: accepted
---
## Decision
Ask roles for a short one-line summary, tolerate a longer one within the report limit, and retain it in ticket history. Keep the commit subject short.

## Consequences
A summary can be useful in history without making a revision log unwieldy. A mildly long summary does not alone force a role to repeat the report.

## Context
Early real role reports were refused for going beyond the requested length even though the extra text was useful. Historical record: [DECISIONS.md](../../DECISIONS.md), X65.

Explains: pipeline.Report, pipeline.StageRecord.

## Alternatives
Enforce the prompt length as the report limit, or allow unbounded summary lines. The former loses useful reports and the latter overfills their compact views.
