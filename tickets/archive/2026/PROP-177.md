---
id: PROP-177
type: proposal
title: The merge-order exemption and the done-ticket start hold from BUG-005 are stated in the spec
status: absorbed
resolved_by: 2edb5f706ebbab25c1a34d31b2c72167113e381e
stage: null
touches: [PIP-027, PIP-002, TKT-011, WSP-007]
violates: []
depends_on: [BUG-005]
changed: []
questions: []
---
Follow-up to BUG-005 (reviewer round 2, 2026-12-06). BUG-005 is a bug, so it may not edit spec (PIP-005/R2); its fix shipped behaviour the spec does not yet state. The owner is away; decisions are written here.

State, without changing the code BUG-005 merged:
1. PIP-027/R1: a younger done proposal may merge before an earlier-started ticket only when that earlier ticket is open or blocked with its gate ready, and its next stage is held by that younger ticket's unmerged scenario or rule number (the same admission check `spec next` uses). Every other case still refuses with 'merge <older> first', whether the older ticket is running, idle, blocked on a question, waiting on an unmerged dependency, or done. Add scenarios for: the exemption; an idle older ticket that next admits (refused); a blocked older ticket (refused); an older ticket waiting on a dependency (refused); a third done ticket that holds no number (refused). Update WSP-007/S28 to match.
2. PIP-002/R2: a file-changing start also waits while a done, unmerged proposal holds a number the starter would add ('X must wait for Y, which is done but not merged').
3. TKT-011/R8: spec plan lists a ticket held by a done ticket's number with no wave and 'merge Y first'.
4. When an older ticket is held by numbers from two done tickets, either may merge first (do not depend on ID order).

Must still hold: two tickets that edit the same unit merge in first-stage order whenever both can progress.
