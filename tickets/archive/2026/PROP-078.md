---
id: PROP-078
type: proposal
title: A brief's Ticket group carries the latest record per role, not the whole stage history
status: done
stage: null
touches: [PIP-012, PIP-015]
violates: []
depends_on: [PROP-060]
changed: [INS-014/S6, PIP-012/R3, PIP-012/R13, PIP-012/S3, PIP-012/S24, PIP-012/S25, PIP-012/S26, PIP-015/R6, PIP-015/S3, PIP-015/S7, PIP-015/S10, PIP-015/S14, PIP-015/S22]
questions: []
---
Measured on this repo (SELF-HOSTING P44). PROP-060's spec-review brief was 262 KB and its tester brief 214 KB. The `## Ticket` group pastes the whole ticket file into every stage's brief, about 360 lines of stage history with every record's assumed list. The first live spec-reviewer reported needing the prompt, the checklist, the delta and the neighbour expansions, "not the repeated full stage histories". Change: the Ticket group keeps the frontmatter fields other than history, the body, and every question with its answer. It keeps the latest done record of each role with its assumed list, and earlier records as one line each (role, result, summary). The full file stays one `spec show <ID>` away, and the brief says so. Also, from PROP-060's spec review: PIP-015/S22 and R6 list spec-review in the brief usage and skill argument hints, so a person can discover and rerun its brief.
