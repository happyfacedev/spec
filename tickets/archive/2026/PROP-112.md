---
id: PROP-112
type: proposal
title: A ticket done and merged on the base branch is read from there, whatever a leftover worktree says
status: done
stage: null
touches: [WSP-004]
violates: []
depends_on: []
changed: [WSP-004, WSP-004/R1, WSP-004/R2, WSP-004/S9, WSP-004/S10, WSP-004/S11, WSP-004/S12, WSP-004/S13, WSP-004/S14, WSP-004/S15, WSP-004/S16, WSP-004/S17, WSP-004/S18, workspace.BranchMoved]
questions:
  - id: Q1
    kind: preference
    text: Should spec worktree list mark a worktree whose ticket is done and merged on the base branch, so a person sees it can be removed?
    default: "No: out of scope here; this ticket only changes where the ticket is read from"
    cites: [WSP-004]
    answer: null
    raised_by: null
  - id: Q2
    kind: blocker
    text: syncing ticket/PROP-112 with main conflicts in src/cli/worktree.ts; a person must merge
    default: null
    cites: []
    answer: "Merged by hand on the ticket branch (96fb1ab, PROP-112: sync with main): src/cli/worktree.ts keeps TASK-006's snapshot reuse and PROP-112's base-branch reads; the two generated bundles were rebuilt."
    raised_by: reviewer
---
Review of 2026-11-10. WSP-004/R1 reads a ticket from the worktree that has its branch checked out, committed or not; only an absorbed ticket is read from the base tip (WSP-004/S8). On this repository a leftover worktree still had ticket/PROP-051 checked out, a branch merged into main long ago, with an uncommitted ticket file saying status in_progress, stage implementer (written before the ticket IDs were renumbered). So spec queue and spec plan on main listed PROP-051, which is done on main, as running, under another ticket's title; the plan would have held every ticket touching its features; and spec ticket answer PROP-051 would have written into that worktree. What I want: a ticket whose branch is merged into the base branch and whose file at the base tip says done is read from the base tip in every tree, as an absorbed ticket is, wherever else a copy is. The leftover worktree's file is left as it is. A ticket that is done on its branch but not merged yet is read as today.
