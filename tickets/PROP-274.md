---
id: PROP-274
type: proposal
title: Check a tester's documents claims before any test run and name the cause of a refusal
status: open
stage: null
touches: [PIP-033, PIP-006]
violates: []
depends_on: []
changed: [PIP-033/R1, PIP-033/S4, PIP-033/S6, PIP-033/S19, PIP-033/S21, PIP-033/S22, PIP-033/S23, PIP-037/R1, PIP-037/S4, PIP-041/S8, PIP-048, PIP-048/R1, PIP-048/R2, PIP-048/R3, PIP-048/S1, PIP-048/S2, PIP-048/S3, PIP-048/S4, PIP-048/S5]
questions:
  - id: Q1
    kind: blocker
    text: "tests/cli/scenario-selection-evidence.test.ts:198 (tester documents variant) claims SET-001/S4 but its fixture has no literal source test titled for it, so PIP-048's source check now correctly refuses before any run ('no matching complete literal test title was found') and the expected scenario/scenario-proof calls never happen. Tester: give the fixture a literal SET-001/S4 test in the stage source so the claim reaches the proof run."
    default: null
    cites: [PIP-041/S8, PIP-048/S1]
    answer: "Tester owns both: (1) give the PIP-041/S8 'tester documents' fixture a literal SET-001/S4 source test so the claim reaches the proof run under PIP-048; (2) apply the one-line model-harness change in models/pipeline/stage_order.explore.ts:133 (suppliedProof.match returns { kind: ... } because ProofTests.match now returns a ProofMatch object); the patch is at spec.worktrees/_stage-tasks/PROP-274-model-harness.patch. Then the implementer restores its stash (code only) and confirms."
    raised_by: implementer
  - id: Q2
    kind: blocker
    text: "models/pipeline/stage_order.explore.ts:133 suppliedProof.match must return { kind } now that ProofTests.match returns an object (the source check carries a cause). The model harness is tester-owned: apply that one-line change (match: (test, changed) => ({ kind: !changed || test.name.endsWith(' changed') ? 'qualified' : 'unchanged' })). Its changes are kept in git stash \"PROP-274 implementer: blocked\"; the next implementer stage gets them back. Not handed to the tester: npm run typecheck fails (exit 2): > spec-skill@0.1.0 typecheck; > tsc --noEmit && tsc --noEmit -p fixtures/chat-mini && tsc --noEmit -p models/tsconfig.json; models/pipeline/stage_order.explore.ts(133,29): error TS2322: Type 'string' is not assignable to type 'ProofMatch'.; Type 'string' is not assignable to type 'ProofMatch'."
    default: null
    cites: [PIP-048/S3]
    answer: "Covered by the Q1 answer: the tester applies this model-harness line too (patch at spec.worktrees/_stage-tasks/PROP-274-model-harness.patch)."
    raised_by: implementer
---
D16/I76/I80: a documents claim refused after a full test run cost about 9 minutes per attempt (PROP-253 twice, PROP-255 once). The coordinator's prototype _stage-tasks/proof-precheck.ts classifies each claimed test without running tests (qualified, unchanged, unmatched, ambiguous duplicate title, uncertain base file). Specify a cheap pre-check that runs before the stage's test run, refuses early with the cause and the uncertain base file it names, and re-validates against the same inputs at record time.
