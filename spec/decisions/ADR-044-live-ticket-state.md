---
id: ADR-044
title: Read and edit the live ticket from any worktree
status: accepted
---
## Decision
Use the running ticket's worktree copy, or the unmerged branch's copy when no worktree is holding it, as the live file-store ticket. When the base tip says the ticket is absorbed, or says it is done and the ticket branch is merged, read it from the base branch instead (WSP-004/R1).

## Consequences
A queue or answer from the base checkout does not read or overwrite a stale base-branch copy of a ticket whose stage advanced elsewhere.

## Context
A ticket's branch is ahead of the base file during its pipeline, and the current stage can be visible only in its worktree. Historical record: [DECISIONS.md](../../DECISIONS.md), X78.

Explains: tickets.FilesStore, WSP-004.

## Alternatives
Use just the checkout's copy or require the person to switch worktrees to answer. Neither gives every session the same view of what is live.
