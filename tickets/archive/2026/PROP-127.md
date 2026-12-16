---
id: PROP-127
type: proposal
title: spec split moves scenarios into a new feature and leaves each old ID pointing at its new one
status: done
stage: null
touches: [FMT-004, FMT-003, FMT-005, GRF-005, LNT-006, CLI-001, TKT-008]
violates: []
depends_on: []
changed: [CLI-001, CLI-001/S1, CLI-001/S2, CLI-001/S3, CLI-001/S4, CLI-001/S5, CLI-001/S6, CLI-005/R3, FMT-003/S2, FMT-004, FMT-004/R2, FMT-004/R3, FMT-004/R5, FMT-004/S12, FMT-005, FMT-005/R7, FMT-005/S10, FMT-005/S17, FMT-005/S18, FMT-005/S19, FMT-005/S20, FMT-005/S21, FMT-005/S22, FMT-005/S23, FMT-005/S24, FMT-005/S25, GRF-005/S20, LNT-006, LNT-006/R3, LNT-006/S1, LNT-006/S2, LNT-006/S3, LNT-006/S4, LNT-006/S5, LNT-006/S6, LNT-006/S7, LNT-006/S8, LNT-006/S9, LNT-006/S10, LNT-006/S11, LNT-006/S12, LNT-006/S13, LNT-006/S14, LNT-006/S15, LNT-006/S16, LNT-006/S17, LNT-006/S18, LNT-006/S19, LNT-010/S1, LNT-010/S2, LNT-010/S3, LNT-010/S4, LNT-010/S5, LNT-010/S6, LNT-010/S7, LNT-010/S8, LNT-010/S9, LNT-010/S10, LNT-010/S11, LNT-010/S12, LNT-010/S13, LNT-010/S14, LNT-010/S15, LNT-010/S16, LNT-010/S17, LNT-010/S18, TKT-008, TKT-008/R6, TKT-008/S1, TKT-008/S2, TKT-008/S3, TKT-008/S4, TKT-008/S5, TKT-008/S6, TKT-008/S7, TKT-008/S8, TKT-008/S9, TKT-008/S10, TKT-008/S11, TKT-008/S12, TKT-008/S13, TKT-008/S14, TKT-008/S15, format.Feature, format.Feature.moved, format.Feature.retired, format.Feature.title, format.Split, format.Split.feature, format.Split.title, format.Split.units, format.SplitRefused, format.SplitResult, format.SplitResult.moved, graph.ShownUnit, graph.ShownUnit.status, graph.ShownUnit.text, lint.RuleCode]
questions:
  - id: Q1
    kind: preference
    text: Who renames the tests that name a moved scenario?
    default: split changes no test file; it prints the old-to-new ID map, a test named by an old ID is reported by spec gaps, and a tester stage renames it
    cites: [FMT-004, FMT-003]
    answer: null
    raised_by: null
  - id: Q2
    kind: preference
    text: Can split run outside a ticket?
    default: "split itself has no ticket-stage gate; PIP-005/S1, PIP-005/S4, PIP-005/S7 and INV-003 refuse spec edits by roles other than spec-writer"
    cites: [FMT-005]
    answer: null
    raised_by: null
  - id: Q3
    kind: blocker
    text: the spec-review asked for changes 3 times; a person must decide. How should PROP-127 proceed?
    default: null
    cites: []
    answer: "One more spec-writer round: add the split line to CLI-001's usage, swap LNT-006/S19's first two fixes, apply the review's approved items and follow-ups as decided in the writer task."
    raised_by: overseer
  - id: Q4
    kind: blocker
    text: the spec-review asked for changes 4 times; a person must decide. How should PROP-127 proceed?
    default: null
    cites: []
    answer: "One more spec-writer round: a failed file write is a tool failure (CLI-005, exit 2, internal-error prefix), not a SplitRefused refusal; refuse a title with no letter or digit; name the old IDs in FMT-003/S2."
    raised_by: overseer
---
Scale review of 2026-11-22. Features grow by accretion: INS-014 holds 38 scenarios and 17 rules, and its S7 alone has six Then/And lines. The line budget pushes new work into new features (PROP-125 created INS-019 that way), but moving existing scenarios out of a big feature is manual: each moved scenario gets a new ID, nothing points from the old ID to the new one, and every test, ticket and cite that named the old ID silently stops matching. So big features keep growing, because splitting one costs more than adding to it.

What I want: `spec split <feature> <scenario or rule IDs...> --into <new feature title>` creates a new feature in the same module with the next free ID, moves the named scenarios and rules into it in their order with new numbers, and leaves each old scenario and rule ID as a tombstone that points at its new ID (as FMT-004 already does for removed features). `spec show` on an old ID shows where it went. The rules a moved scenario cites move with it or stay cited across features; say which. Lint keeps INV-001: an old ID is never reused. The command prints the old-to-new map so the person, or the next stage, can follow it.
