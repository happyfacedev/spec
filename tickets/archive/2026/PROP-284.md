---
id: PROP-284
type: proposal
title: A report whose mutations, C1 outcome or changed list is wrong is refused before the stage's tests run
status: done
stage: null
touches: [PIP-037]
violates: []
depends_on: []
changed: [PIP-037/R1, PIP-037/S1, PIP-038/R3, PIP-038/S7, pipeline.Problem, pipeline.Problem.kind]
questions: []
---
D16 (cheap checks first). On 2026-12-19 PROP-281's tester advance ran the full suite for 738 s and was then refused only because its report's mutations list named PIP-036/R9, a rule, not a scenario. The fix needed no change to the work, only to the report, and the retry ran the suite again.

src/core/report.ts PROBLEM_CLASSES classes 'mutations', 'neighbours' (a C1 na against reached features) and 'ledger' (changed list vs branch edits) as 'work', so the stage's commands run before the refusal. Each of these is a fact about the report's own fields, computed without running anything, exactly like 'cites' and 'checklist', which are structural.

Specify (PIP-037/R1): a mutations entry that names no scenario, a missing required mutation, a C1 na against reached features and a changed list that disagrees with the branch's spec edits are structural problems; the check stops before any command and the refusal costs no test run. Keep the one-refusal rule for problems about the work itself (paths, stubs, lint, tests, proof).
