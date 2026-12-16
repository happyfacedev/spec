---
id: ADR-046
title: Keep a ticket's stages in one isolated worktree
status: accepted
---
## Decision
Give a ticket one worktree for its successive stages. The worktree has the project CLI and gets the project's configured setup.

## Consequences
Separate tickets do not share an editing root, but a later stage of the same ticket inherits the branch context it needs.

## Context
One shared tree cannot isolate parallel writes; an unrelated fresh tree per delegated stage needlessly splits a ticket's work. Historical record: [DECISIONS.md](../../DECISIONS.md), X80.

Explains: workspace.AddWorktree, workspace.Worktree, WSP-001.

## Alternatives
Use the main checkout for every ticket, or give every stage an unrelated tree. Neither isolation model matches a ticket's lifetime.
