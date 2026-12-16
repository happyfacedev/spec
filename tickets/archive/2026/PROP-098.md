---
id: PROP-098
type: proposal
title: A spec stage may not add an invariant or other core ID that a running ticket also added
status: done
stage: null
touches: [PIP-008]
violates: []
depends_on: []
changed: [PIP-007, PIP-007/R11, PIP-007/S22, PIP-007/S23, PIP-007/S24, PIP-007/S25, PIP-007/S26, PIP-007/S27]
questions:
  - id: Q1
    kind: blocker
    text: "npm run lint fails only in the tester's test file tests/cli/report-number-collision.test.ts:94 (scene helper): two @typescript-eslint/no-confusing-void-expression errors on the arrow functions `(dir) => addUnits(...)`, which need braces. The code is done and the tests pass; I may not edit tests. Its changes are kept in git stash \"PROP-098 implementer: blocked\"; the next implementer stage gets them back. Not handed to the tester: npm run lint fails (exit 1): > spec-skill@0.1.0 lint; > eslint . && tsx scripts/gen-role-manifest.ts --check; /Users/alexpavelm/dev/happyface/spec.worktrees/PROP-098/tests/cli/report-number-collision.test.ts; 94:64   error  Returning a void expression from an arrow function shorthand is forbidden. Please add braces to the arrow function  @typescript-eslint/no-confusing-void-expression; 94:103  error  Returning a void expression from an arrow function shorthand is forbidden. Please add braces to the arrow function  @typescript-eslint/no-confusing-void-expression"
    default: null
    cites: [PIP-007/S22]
    answer: Tester fixes the two lint errors in tests/cli/report-number-collision.test.ts:94 (add braces to the arrow functions); no other test change. Then the implementer restores its stashed code.
    raised_by: implementer
---
Self-hosting finding P67. PROP-092 and PROP-094 ran in parallel and both added INV-013. PROP-081's guard refuses a spec-writer report that takes a scenario or rule number or a lint code another running ticket's branch already added, but it does not cover invariants (spec/core/invariants.md) or other core IDs (decisions, glossary-level units). PROP-094's advance accepted INV-013; only the footprint check at the next stage noticed ("both change INV-013") and held PROP-094 until PROP-092 merges, after which it must renumber. Extend the same refusal to every new top-level unit ID a spec-writer adds (invariants first), with the same message shape that names the free number to use.
