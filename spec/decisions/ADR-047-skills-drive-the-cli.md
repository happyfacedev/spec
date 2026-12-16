---
id: ADR-047
title: Keep skill entry points on the same CLI workflow
status: accepted
---
## Decision
Use skills as the interactive entry points for spec lookup and filing changes. They load spec context and let the same CLI enforce ticket creation and workflow rules.

## Consequences
The person does not have to reproduce CLI arguments from memory, and the skill is not a second source of validity rules.

## Context
A native skill entry gives a session the current project's context; a separate agent-only filing path could bypass the command's validation. Historical record: [DECISIONS.md](../../DECISIONS.md), X81, X83.

Explains: install.LoadSkill, INS-012.

## Alternatives
Only expose bare commands, or make skills enforce an independent ticket workflow. The former loses useful session context and the latter can drift.
