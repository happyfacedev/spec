---
id: PROP-051
type: proposal
title: Rewriting a ticket keeps a flow-style field in flow style
status: done
stage: null
touches: [TKT-002]
violates: []
depends_on: []
changed: [TKT-002/R2, TKT-002/R3, TKT-002/S1, TKT-002/S2, TKT-002/S3, TKT-002/S4, TKT-002/S5, TKT-002/S6, TKT-002/S7, TKT-002/S8, TKT-002/S9]
questions:
  - id: Q1
    kind: blocker
    text: "S8 starts with history: [] and the blocked stage records a history entry, which R3 and S2 say is written as a block. expectFlow in tests/cli/ticket-flow-style.test.ts:44 fails on any line in the whole frontmatter starting with '  - ', not only under the key, so no code can satisfy both S8 and S2. Its changes are kept in git stash \"PROP-051 implementer: blocked\"; the next implementer stage gets them back."
    default: null
    cites:
      - TKT-002/S8
      - TKT-002/R3
      - TKT-002/S2
    answer: "Right: expectFlow must check only the lines under the key it asserts. Back to the tester."
    raised_by: implementer
  - id: Q2
    kind: blocker
    text: "Flow lists with comments now keep [ on the key's line; the tester adds raw-text regressions for commented flow questions and history. Its changes are kept in git stash \"PROP-051 implementer: blocked\"; the next implementer stage gets them back."
    default: null
    cites:
      - TKT-002/R3
    answer: "Agreed: the tester adds the commented-flow regressions."
    raised_by: implementer
---
Candidate from PROP-046's reviews. When `ticket advance` or `ticket answer` rewrites a ticket whose `history` or `questions` is written in YAML flow style (`history: [{...}]`), src/core/ticket-edit.ts rewrites that field as a block, which TKT-002/R2 (rewrites keep the file's own formatting, comments and spacing) does not allow. Keys and values survive since PROP-046, but the style changes. A field written in flow style stays in flow style when the CLI adds to or changes it; block stays block.
