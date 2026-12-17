---
id: PROP-241
type: proposal
title: Proof comparison stays verifiable in test files with regex literals, so documented scenarios can be proved
status: open
stage: null
touches: [PIP-033]
violates: []
depends_on: []
changed: [PIP-033, PIP-033/R1, PIP-033/S19, PIP-033/S21, PIP-033/S22]
questions:
  - id: Q1
    kind: blocker
    text: "The new proof-source fixtures expose the current scanner's failures. The required model check exits 1 and PIP-006/R13 prevents a done tester report before the scanner can be fixed in the implementer stage. Its changes are kept in git stash \"PROP-241 tester: blocked\"; the next tester stage gets them back."
    default: null
    cites: [PIP-006/R13, PIP-033/R1, INV-004]
    answer: "Keep the three failing CLI tests (PIP-033/S19, S21, S22): they are the test-first evidence. Take the new proof-source fault inputs out of models/pipeline/stage_order.faults.ts for this stage, keeping a copy in your report, so npm run models passes on the current code. They go back in at a later tester round, after the implementer has fixed the scanner, when they pass."
    raised_by: tester
---
Since PROP-182 merged, PIP-033/R1 makes a documentation claim unverifiable whenever the source scan meets a regex literal or JSX text it cannot tokenize with certainty, and src/io/proof-tests.ts scans every test file at the merge base for a moved copy of the claimed test. In spec's own repository the scanner cannot read 170 of its 327 test files (measured 2026-12-17), so every claim that a changed or added test documents current behaviour is refused: PROP-230's tester stage blocked on this, and no ticket here can document behaviour any more. Want: (1) the scanner reads a regex literal with certainty in the positions where JavaScript and TypeScript allow only a regex (after `(`, `,`, `=`, `:`, `[`, `!`, `&`, `|`, `?`, `{`, `}`, `;`, `return`, `typeof` and similar), and treats only a truly ambiguous `/` as uncertain; (2) an uncertain base file blocks the comparison only when it could hold the claimed test's copy, which you need to define (for example it contains the same title, or the claimed test's own file at the base), so a regex in an unrelated file does not make every claim unverifiable. Keep fail-closed for a file that could hold the copy. Measure the unreadable-file count on this repository before and after.
