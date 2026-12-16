---
id: PROP-045
type: proposal
title: worktree remove takes the per-ticket lock that worktree add holds
status: done
stage: null
touches: [WSP-002]
violates: []
depends_on: []
changed: [WSP-002, WSP-002/R2, WSP-002/S8, WSP-002/S9, WSP-002/S10, workspace.RemoveWorktree, workspace.WorktreeBusy]
questions: []
---
Follow-up from PROP-023's final review. Since PROP-023, `spec worktree add` holds a per-ticket lock (`<common>/spec/worktree-<ID>.lock`) across the whole add, setup and retry-state change. `spec worktree remove` clears the same retry state (the .failed marker) without taking the lock, so a remove that overlaps an add for the same ticket can clear or race the state the add is writing. Remove takes the same lock for its whole run and waits for an add in progress, with the same timeout message.
