---
id: PIP-057
title: Hand off lint and typecheck failures in tester-owned files
module: pipeline
status: active
invariants: [INV-003]
---

## Intent
An implementer can hand a lint or typecheck repair to the tester when every failure is in a file the tester can fix. The tester checks the repair together with the code the implementer handed over.

## Behaviour
### S1: File diagnostics the tester can fix allow a hand-off
Given the otherwise eligible implementer report and changed code of PIP-008/S28
And the committed base's format.Config.testGlobs gives the tester "tests/**", "fixtures/**" and "models/**/*.explore.ts"
And the project's configured lint command exits nonzero with file errors only in "tests/provider.test.ts" and "fixtures/provider.ts", and its typecheck exits nonzero with a file error only in "models/provider.explore.ts"
When the report is recorded through pipeline.AdvanceTicket
Then the hand-off is recorded as in PIP-008/S28, with the implementer's code in the stage commit, the tester next, no stash or new question, and no run of the test command (R1, PIP-008/R13)
And the same holds when either check exits zero and when the diagnostics give paths relative to the project root or absolute paths inside it (R1)

### S2: A failing check must account for every error in a tester-owned file
Given the report and checks of S1
When the report is recorded through pipeline.AdvanceTicket and the typecheck also reports an error in "src/app.ts" after the first five output lines
Then the hand-off is refused as in PIP-008/S31, with the code stashed, the tester not next and a question that identifies the refusing check (R1, PIP-008/R13)
And the same holds if that additional error has no verifiable file, if the check cannot complete, or if the ticket's config alone adds "src/app.ts" to format.Config.testGlobs (R1, PIP-005/R9)
And the same holds if a diagnostic names a model file that the base's format.Config.specGlobs reserves to the spec-writer even though format.Config.testGlobs also matches it (R1, INV-003)

### S3: The tester checks its repair with the code from the hand-off
Given a recorded S1 hand-off whose implementer changed a return type and whose tester has fixed the model harness to use the new type
And the harness typechecks with the kept code but fails with the pre-hand-off code, the authoritative stage-tree tests pass and every other required check succeeds
When the done tester report is checked through pipeline.CheckReport and recorded through pipeline.AdvanceTicket
Then pipeline.ReportCheck.ok is true and the recorded pipeline.StageRecord.passed is true (R2, PIP-008/R14)
But if the harness still fails typecheck with the kept code while the tests pass, pipeline.ReportCheck.ok is false and the problem names the harness (R2, PIP-006/R7)

## Rules
- R1: On an otherwise eligible implementer hand-off (PIP-008/R13), a project lint or typecheck command from format.Config.checkCommands that completes with a nonzero exit allows the hand-off only if its output identifies at least one error and accounts for every error as a diagnostic in an existing tester-owned project file. Read both stdout and stderr in full. Resolve each diagnostic's file relative to the project root as in PIP-006/R7 and apply the committed base's ownership policy (PIP-005/R9, INV-003). An incidental mention of a tester-owned path is insufficient. A diagnostic outside the tester's ownership, an unattributed or unverifiable failure, or a check that could not run to completion refuses the hand-off. Apply the other checks under PIP-008/R13.
- R2: For the done tester report after the hand-off, check-report and ticket advance judge typecheck on the stage tree containing the implementer's committed code and the tester's current edits. Apply the tester's ordinary check-command requirements (PIP-006/R7) and use that tree's check outcome for pipeline.StageRecord.passed (PIP-008/R14).

## Out of scope
- Hand-off eligibility and recording other than the lint and typecheck exception and its follow-up typecheck (PIP-008/R13, R14).
