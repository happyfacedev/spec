---
id: ADR-070
title: Do not turn background convenience into broad edit access
status: accepted
---
## Decision
Treat detected edit mode as a scheduling input, not an edit grant. Ask before changing it, and use foreground stages when the reported mode is not suitable for background edits.

## Consequences
The harness remains the authority on an edit. The project does not replace a missing permission with blanket Edit or Write rules.

## Context
X142 records verification of background subagent edit permissions in Claude Code 2.1.311 on 2026-10-31. In the sibling worktree tested in X141 G1/G2, `default` denied the background subagent's Edit and Write calls, while `acceptEdits` allowed them. The full trial record stays in [DECISIONS.md](../../DECISIONS.md).

Explains: INV-008, INS-017, install.LocalClaudeSettings.

## Alternatives
Always background stages, or add unrestricted edit permissions. The first can strand stages waiting for edits; the second extends permissions beyond ticket work.
