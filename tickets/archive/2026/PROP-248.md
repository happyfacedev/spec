---
id: PROP-248
type: proposal
title: Proof comparison reads only test source files, so a binary fixture cannot block every documents claim
status: done
stage: null
touches: [PIP-033]
violates: []
depends_on: []
changed: [PIP-033/R1, PIP-033/S10, PIP-033/S23, PIP-033/S24, PIP-033/S25]
questions:
  - id: Q1
    kind: blocker
    text: 'format.Config.checkCommands runs the model guard for a done tester under PIP-006/R13. The live PIP-033/R1 invariant fails on pre-implementation code as expected. The pipeline needs an authorized way to record these witnesses and the red tests before implementation. Its changes are kept in git stash "PROP-248 tester: blocked"; the next tester stage gets them back.'
    default: null
    cites: [format.Config.checkCommands, PIP-006/R13, PIP-033/R1, PIP-033/S23, PIP-033/S24]
    answer: "Same resolution as PROP-241's Q1: there is no authorized way yet to record model fault inputs that fail before the fix (that pipeline gap is filed separately). Keep the S23–S25 CLI tests failing as they are. Remove from models/pipeline/stage_order.faults.ts only the fault inputs that make the model guard fail before implementation, and save exactly that removal as a reverse-applicable patch at /Users/alexpavelm/dev/happyface/spec.worktrees/_stage-tasks/PROP-248-restore-faults.patch. Keep every witness that passes. A tester round after the implementer restores the inputs."
    raised_by: tester
---
Urgent. On 2026-12-17, after PROP-241 merged, PROP-240's tester could not prove three documents claims: PIP-033/R1 compares a changed test against every merge-base file matching format.Config.testGlobs, and this repository's testGlobs include fixtures/**, which holds the gzip file fixtures/pinned-cli/spec-0ca7c31c.cjs.gz. The scanner cannot read a compressed file, treats it as one that could hold the proof test, and so blocks every documents claim in the project. Only a file the test runner can load as a test module can define a test. Limit the comparison to source files with a JavaScript or TypeScript extension (.js, .jsx, .mjs, .cjs, .ts, .tsx, .mts, .cts), or to the extensions the project's runner treats as test sources if the spec already names them. Every other file matching testGlobs, binary or text, can neither hold nor hide a proof test and is ignored. An unreadable or uncertain source file keeps failing safe as PIP-033/R1 says. Measure on this repository that the claim in PROP-240 can be proved afterwards.
