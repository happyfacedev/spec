---
id: PROP-248
type: proposal
title: Proof comparison reads only test source files, so a binary fixture cannot block every documents claim
status: open
stage: null
touches: [PIP-033]
violates: []
depends_on: []
changed: [PIP-033/R1, PIP-033/S23, PIP-033/S24, PIP-033/S25]
questions: []
---
Urgent. On 2026-12-17, after PROP-241 merged, PROP-240's tester could not prove three documents claims: PIP-033/R1 compares a changed test against every merge-base file matching format.Config.testGlobs, and this repository's testGlobs include fixtures/**, which holds the gzip file fixtures/pinned-cli/spec-0ca7c31c.cjs.gz. The scanner cannot read a compressed file, treats it as one that could hold the proof test, and so blocks every documents claim in the project. Only a file the test runner can load as a test module can define a test. Limit the comparison to source files with a JavaScript or TypeScript extension (.js, .jsx, .mjs, .cjs, .ts, .tsx, .mts, .cts), or to the extensions the project's runner treats as test sources if the spec already names them. Every other file matching testGlobs, binary or text, can neither hold nor hide a proof test and is ignored. An unreadable or uncertain source file keeps failing safe as PIP-033/R1 says. Measure on this repository that the claim in PROP-240 can be proved afterwards.
