---
id: PROP-333
type: proposal
title: Sync merges spec files unit by unit before calling it a conflict
status: open
stage: null
touches: [PIP-035]
violates: []
depends_on: []
changed: [PIP-002/R6, PIP-002/S24, PIP-035, PIP-035/R5, PIP-035/R7, PIP-035/R8, PIP-035/S15, PIP-035/S16, PIP-035/S17, PIP-035/S18, PIP-035/S19, PIP-035/S20, PIP-035/S21, PIP-060, PIP-060/R1, PIP-060/R3, PIP-060/S23, WSP-006/R2, WSP-006/S7]
questions: []
---
From a Fable 5.2 process review of Clustr's last two days on spec (126 tickets), accepted by Alex on 25 Dec: /private/tmp/claude-501/-Users-alexpavelm-astro/61d80cfc-34d3-4306-9b4f-52cc918a5405/scratchpad/process-review-fable.md (section cited). Section 1b. Before spec declares a conflict in a feature, module or screen file during sync, merge the file unit by unit: each frontmatter list as a set, the intent line, each '### S<n>' block, each '- R<n>:' line, each module list line. A unit only one side changed takes that side; units both sides added are kept in ID order after PIP-035's renumbering; a unit both sides changed differently stays a conflict and starts a merge stage that names it. The result must lint clean, else the whole file goes to the merge stage as today. The sync commit lists the units merged this way. Fixtures: Clustr sync commits 701c6ec4 and 8c727839 (WSP-015). About 14 of 33 recent clashes would have needed no agent. Touches PIP-035, PIP-002/R6, PIP-060/R1.
