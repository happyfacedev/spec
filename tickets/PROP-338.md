---
id: PROP-338
type: proposal
title: A sync that pushes a spec file over its size budget sends the ticket to the spec-writer instead of stranding its stage
status: open
stage: null
touches: [PIP-035]
violates: []
depends_on: []
changed: []
questions: []
---
Seen in Clustr on 25 Dec 2026 (PROP-210): master's modules/acp/contracts.md was 591 lines and the ticket added 45; after the stage-start sync the merged file was 636, over its 600-line budget (L011). The code reviewer approved, but check-report refuses every report while lint is red, the reviewer may edit no file, and `ticket start <ID> spec-writer` is refused because the next stage is reviewer. No role could record the stage; the only way out was a separate ticket on master to split the file, then a re-sync. Proposed: when a sync (or a merge-sync) leaves lint red only because of size or other spec-only findings the branch's own spec edits caused, the sync opens a spec-writer stage limited to fixing those findings (as a merge-clash stage is limited to resolving the clash), and the earlier stages' evidence stays valid where the fix does not change a unit's meaning. A reviewer may also return 'changes' with such a finding even while lint is red, so the ticket can go back to the writer.
