---
id: PROP-001
type: proposal
title: Lint refuses a draft marker on a member
status: done
stage: null
touches: [ADP-001]
violates: []
depends_on: []
changed: [ADP-001, ADP-001/R1, ADP-001/S1, ADP-001/S2, ADP-001/S3, ADP-001/S4, ADP-001/S5, ADP-001/S6, ADP-001/S7, ADP-001/S8, ADP-001/S9]
questions:
  - id: Q1
    kind: blocker
    text: "npm run lint fails only in tests/cli/draft-marker.test.ts: 8 no-confusing-void-expression errors at lines 119, 140, 146, 152, 159, 165, 170, 189 (arrow shorthands returning void). Clearing them means editing that test file, which the implementer may not change. The tester must add braces to those arrows, or Alex must decide on a lint-config change. The reverted change makes ADP-001/S8 pass, full suite 508 passed, typecheck clean."
    default: null
    cites:
      - ADP-001/S8
      - ADP-001/R1
    answer: "Fixed: a person commit (ab716c3) ran eslint --fix on the tester's test file; no behaviour change. Resume the implementer stage."
    raised_by: implementer
---
Review 2026-10-29, ADP-001#Q1: a member's "· Draft:" marker does nothing today. Lint should refuse it on a member and say to mark the contract instead.
