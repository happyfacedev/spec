---
id: PROP-205
type: proposal
title: "Polish backlog: the few behavioural items from five follow-up tickets, the rest parked"
status: absorbed
resolved_by: ADR-085
stage: null
touches: [WSP-011, PIP-035, TKT-012]
violates: []
depends_on: []
changed: []
questions: []
---
Owner policy 2026-12-07: follow-up tickets were being filed faster than tickets merged (67 filed, 33 merged in four days). Reviewer follow-ups are no longer filed one by one. This ticket supersedes PROP-161, PROP-168, PROP-169, PROP-199 and PROP-203. Their full text stays in their own files for reference.

In scope (behaviour only):
1. (from PROP-161 #6, #7) The merge preflight's index-lock check finds the lock with `git rev-parse --git-path index.lock`, so a base checkout that is a linked worktree is checked. It waits up to 5 seconds for a live Git process's lock to clear before refusing.
2. (from PROP-203 #2) An unreadable comparison during sync renumbering (a side's committed spec does not parse, or the fork cannot be read) refuses with the sync-conflict path when a collision cannot be ruled out, instead of a silent plain merge.
3. (from PROP-203 #3) When the renumber commit lands on an intervening parent and does not verify, undo to that parent, as the verified path does.
4. (from PROP-199 #4) gateTicket falls back to the ticket's own absorbed_into when deps are not passed, so a single-hop absorbed ticket names its destination.

Parked (not to be done unless a later field problem needs it): every wording, citation, test-label and extra-boundary item in the five superseded tickets.
