---
id: ADR-068
title: Guard the ticket workflow with auditable Git evidence
status: accepted
---
## Decision
Use edit and Git guards to prevent accidental changes outside the ticket workflow, and verify recorded history independently. A deliberate one-commit exception leaves an auditable bypass decision. Startup context points to the workflow instead of pasting the queue.

## Consequences
Prompts and local markers assist the workflow but do not prove legitimacy on their own. A checked commit's pinned CLI is evidence, not the authority that verifies it. Review and history checks can see the ticket or bypass that explains a governed change.

## Context
A prompt alone cannot attest to what entered the base branch. An emergency exception must also not become a silent, permanent permission. Historical record: [DECISIONS.md](../../DECISIONS.md), X140.

Explains: install.ProjectCli, format.EnforceConfig, INV-010, INS-008.

## Alternatives
Rely on an agent instruction or an unchecked commit marker, or forbid all exceptions. The first two are not durable evidence; the last would encourage undocumented workarounds.
