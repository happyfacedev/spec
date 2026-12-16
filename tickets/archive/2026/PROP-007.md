---
id: PROP-007
type: proposal
title: --depth is checked only by impact and orchestrate
status: done
stage: null
touches: [CLI-001, CLI-003]
violates: []
depends_on: []
changed: [CLI-001, CLI-001/S1, CLI-001/S2, CLI-001/S3, CLI-001/S4, CLI-001/S5, CLI-001/S6, CLI-003, CLI-003/R2, CLI-003/R4, CLI-003/S1, CLI-003/S2, CLI-003/S3, CLI-003/S4, CLI-003/S5, CLI-003/S6, CLI-003/S7, CLI-003/S8, CLI-003/S9, CLI-003/S10, CLI-003/S11, CLI-003/S12, CLI-003/S13, CLI-003/S14, CLI-003/S15, CLI-003/S16, CLI-003/S17, CLI-003/S18, CLI-006, CLI-006/S1, PIP-015, PIP-015/S11, cli.InvalidDepth]
questions:
  - id: Q1
    kind: blocker
    text: 'CLI-006/S1 is in the re-verify ring and expects spec brief --depth x to print the depth error; the proposal makes brief ignore --depth, so it must change. Left unchanged for a person to decide. Its changes are kept in git stash "PROP-007 spec-writer: blocked"; the next spec-writer stage gets them back.'
    default: null
    cites:
      - CLI-006/S1
      - CLI-003/R4
    answer: "Change CLI-006/S1 to keep its point (a malformed command line still exits 0 with the problem on stdout) with an input brief still refuses: spec brief --format xml, whose stdout today is '--format is text or json, not xml', an empty line, then the usage text, with exit 0. --depth was only S1's example."
    raised_by: spec-writer
---
Review 2026-10-29, CLI-003#Q2: like every other unused option, --depth is ignored by commands that do not take it; impact and orchestrate still refuse a depth that is not a whole number of 1 or more.

Moved here from PROP-027 (its Q2): the usage text names --depth on the orchestrate line (CLI-001/S1), the way the impact line already does.
