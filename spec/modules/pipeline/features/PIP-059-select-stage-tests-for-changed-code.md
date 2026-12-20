---
id: PIP-059
title: Select stage tests for changed product code
module: pipeline
status: active
invariants: [INV-023]
---
## Intent
A stage's scenario selection covers features whose product code it changes, even when their tests reach the code through the CLI at run time.

## Behaviour
### S1: A brief code change selects tests across brief features
Given a stage edits "src/cli/brief.ts" outside the ticket's feature scope, the traceability code map ties that path to "pipeline.Brief", and the current spec links "PIP-016", "PIP-012" and "PIP-013" to that contract
And the path matches format.Config.codeGlobs at the resolved base tip, where the matching glob was added after the ticket diverged
And a usable full report maps "PIP-016/S5", "PIP-012/S29", "PIP-013/S11" and "PIP-012/S2" respectively to "tests/cli/brief.test.ts", "tests/cli/brief-spec-review.test.ts", "tests/cli/brief-changed.test.ts" and "tests/cli/merge-recovery-brief.test.ts"
And the combined selection is under half the full file seconds and no full fallback applies
When pipeline.CheckReport or pipeline.AdvanceTicket checks the stage
Then the base revision's format.Config.scenarioTestCommand receives all four files, every other extant report file for a current scenario of a feature linked by R1, and the files otherwise selected by PIP-041, each once (R1, R2, PIP-046/R2)

### S2: A code path without a mapping adds no test files
Given the usual PIP-041 selection is usable and the stage changes two paths matching the base revision's format.Config.codeGlobs
And one path was mapped only at the merge base and is now deleted, and the other has no mapping on either tree
And the usable full report lists tests for the mapped feature and for unrelated features, and adding the mapped files stays below the limit
When pipeline.CheckReport checks the stage
Then the selected command receives exactly the usual selection and the mapped feature's files, and no full command runs (R1, R2, INV-023)
But when both maps are missing or unreadable, the same stage uses exactly the usual selection (R1)

### S3: Code-linked tests count toward the time limit
Given the usual scenario selection is at most half the usable full report's file seconds and no other full fallback applies
And adding the files from changed mapped code, counting each file once, puts the selection over half
When pipeline.CheckReport or pipeline.AdvanceTicket checks the stage
Then only the base revision's unfiltered format.Config.testCommand runs, with the selection-above-half reason of PIP-026/R7 (R2, PIP-041/R5)

## Rules
- R1: For a stage using PIP-041 scenario selection, take project-relative changed paths from PIP-026/R2 that match format.Config.codeGlobs at the resolved base revision (PIP-046/R2), including deletions and both names of a rename. Read the project's "traceability/code-map.json" at the merge base and on the checked tree. Each usable contract or member mapping identifies a symbol and its source file. For each changed path that matches a mapped source file on either tree, take every non-removed feature whose current spec provides, calls, reads, writes, consumes or emits the mapped contract or member (FMT-008/R4). Add the extant in-project files from the same usable report that match any current scenario of those features under PIP-011 to the PIP-041/R3 union. A missing or unreadable map, unusable entry or unmatched path contributes no files.
- R2: Apply PIP-041/R4 and R5 to the entire selection, including these additions. The code map can add files and cannot remove files supplied by PIP-041/R3, set check policy, or supply test results (INV-023). Proof and reuse follow PIP-041/R7 and R8. The first merge run on the candidate stays full (WSP-010/R1).

## Out of scope
- Changed-path selection (PIP-026) and the merge gate (WSP-010)
