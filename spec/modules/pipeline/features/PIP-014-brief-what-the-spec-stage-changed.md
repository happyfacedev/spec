---
id: PIP-014
title: Tell later stages what a proposal's spec stage changed
module: pipeline
status: active
---
## Intent
On a proposal, the tester, implementer and reviewer each work from what the spec stage changed, and no role should have to copy that list. Their briefs compute it, by comparing the spec on the ticket's branch with the spec where the branch left the base branch, and say what each role does about it: the tester writes failing tests first, the implementer makes them pass (in the build lane it writes both), the reviewer checks the diff against each one. Removed scenarios are listed too, so their tests go with them.

## Behaviour
### S1: The tester is told what is new
Given the spec-writer of "PROP-201" added "PRV-001/S4", titled "Streams from gemini", on its branch
When `spec brief tester PROP-201` runs through pipeline.Brief
Then the brief holds "## New in the spec", then "This ticket's spec stage added or changed these, compared with main. Write their tests before any code changes. They describe behaviour the code does not have yet, so at least one must fail now. Where a test would not compile, add a stub that throws, marked SPEC-STUB."
And the line "- PRV-001/S4 Streams from gemini (added)" (R1)

### S2: The implementer is told the tests are red
Given the same branch after the tester's stage
When `spec brief implementer PROP-201` runs through pipeline.Brief
Then the group's text says "The tester's tests for these fail now. Change the code until every test passes, and replace any stub marked SPEC-STUB. Change a test file only when its test contradicts its scenario or a review finding asks for it, and list it under testEdits." (R1)

### S3: The reviewer is told what to check
Given the same branch
When `spec brief reviewer PROP-201` runs through pipeline.Brief
Then the group's text says "Check that the diff makes each of these true, and that the tests check what the steps say." (R1)

### S4: How each unit changed
Given the branch added one unit, changed another's text, gave a scenario a new title over the same steps, and changed only a screen's layout
When pipeline.Brief runs for the tester
Then their lines end in "(added)", "(changed)", "(reworded: same steps)" and "(reworded: layout only)" (R2)
And features and modules are not listed, since their text changes with any part of them

### S5: Removed scenarios
Given the branch removed "SET-001/S3"
When pipeline.Brief runs for the tester, the implementer and the reviewer
Then each brief's group ends "Removed from the spec: SET-001/S3." followed by, in turn, "Delete their tests: a test must name a scenario the spec has.", "Remove the behaviour they described, unless another scenario still needs it." and "Check that their tests are gone and that no other scenario depended on them." (R1)

### S6: Only proposals, and never the spec-writer
Given a bug, a task, or a proposal whose branch changed no spec unit
When pipeline.Brief runs for any role
Then the brief has no "## New in the spec" group
And the spec-writer's brief never has one (R3)

### S7: Outside a repository
Given the project is not a git repository, or the base branch cannot be found
When pipeline.Brief runs for the tester on a proposal
Then the brief has no "## New in the spec" group and is otherwise complete (R3)

### S8: The tester is told which new scenarios document today's behaviour
Given "PROP-201" has no "implementer" stage in its history, its spec-writer added "PRV-001/S4", titled "Streams from gemini", and "SET-001/S4", titled "Enable gemini", and its done pipeline.StageRecord has pipeline.StageRecord.documents ["SET-001/S4"]
When `spec brief tester PROP-201` runs through pipeline.Brief
Then the group holds the lines "- PRV-001/S4 Streams from gemini (added)" and "- SET-001/S4 Enable gemini (added; documents current behaviour, so its test must pass now)" (R4)
But once a later done spec-writer stage is recorded with no pipeline.StageRecord.documents, the line is "- SET-001/S4 Enable gemini (added)" again (R4)
And when every listed scenario is documented, the group's text is "This ticket's spec stage added or changed these, compared with main. They document behaviour the code already has: write a test for each, and each must pass now." (R4)
And if the branch changed "SET-001/S4" instead of adding it, its documented line ends in "(changed; documents current behaviour, so its test must pass now)" (R4)
And in the docs lane with pipeline.StageRecord.uncoveredScenarios ["PRV-001/S4"] on the approval, the tester's "## New in the spec" lists both added scenarios without the ordinary scenario test instructions. "## Uncovered scenarios" comes immediately after it, before "## Features in scope", and lists only "PRV-001/S4" as in PIP-044/R3 (R4)

### S9: After the implementer, documented scenarios get no special line
Given the "PROP-201" of S8, with a done "implementer" stage in its history and then a "reopened" "tester" entry
When `spec brief tester PROP-201` runs through pipeline.Brief
Then the group holds the line "- SET-001/S4 Enable gemini (added)", without "documents current behaviour", and its text is not the "each must pass now" text of S8 (R4)

### S10: A build stage is told to write tests and code
Given "PROP-215" is in the build lane with no done build stage, its spec-writer added "PRV-001/S4", titled "Streams from gemini", and "SET-001/S4", titled "Enable gemini", removed "SET-001/S3", and its done pipeline.StageRecord has pipeline.StageRecord.documents ["SET-001/S4"]
When `spec brief implementer PROP-215` runs through pipeline.Brief
Then the group's text says "Write a test for each and the code that makes it pass, in this stage. With only the test files on the code as it was before the build, each must have a test that fails on an assertion; then every test must pass." and does not mention "testEdits" (R5)
And it holds the lines "- PRV-001/S4 Streams from gemini (added)" and "- SET-001/S4 Enable gemini (added; documents current behaviour, so its test must pass on the code before the build)" (R5)
And the group ends "Removed from the spec: SET-001/S3. Delete their tests: a test must name a scenario the spec has. Remove the behaviour they described, unless another scenario still needs it." (R5)
And the brief of every later build stage says the same (R5)
But once the ticket has left the build lane, the implementer's group is the one of S2, and a tester's before any done build stage keeps the lines of S8 (R4, R5)

### S11: The reviewer sees the tester's verified declarations
Given a proposal whose most recent eligible done tester stage after the latest done spec-writer holds pipeline.StageRecord.documents for an added scenario and a changed scenario
When pipeline.Brief runs for the reviewer
Then it lists both IDs under "Marked documented by the tester; confirm each describes behaviour the base already had" (R6)
But a scenario listed only by the spec-writer does not appear there, and an empty list leaves the heading out (R6)
And the IDs still appear after the implementer runs, but once a later done spec-writer stage is recorded, the earlier tester's declarations no longer appear (R6)

### S12: The spec review gets a token check when the writer lists no documents
Given a proposal whose branch rephrased unquoted words in a step of one scenario without changing its quoted values, IDs or numbers, changed a quoted value in a second scenario, changed an ID in a third, changed a number in a fourth, and only retitled a fifth
And the latest done spec-writer stage has no pipeline.StageRecord.documents
When pipeline.Brief runs for the spec review
Then the brief flags only the first scenario by ID under "Token check: candidates for documents" (R7)
But when the latest done spec-writer stage lists any documents, the brief does not show the hint (R7)

### S13: A rule or a contract is named by its first sentence
Given a branch that added "PRV-002/R2", a rule of two sentences, the first longer than 100 characters, and added "PRV-002/R1", whose first sentence is short
When pipeline.Brief runs for the tester
Then the line for "PRV-002/R1" is "- PRV-002/R1 <its first sentence> (added)" and the line for "PRV-002/R2" is "- PRV-002/R2 " followed by the first 99 characters of its first sentence without trailing spaces, "…" and " (added)" (R8)

### S14: The token check still flags a scenario with a step added or removed
Given a proposal whose latest done spec-writer stage lists no pipeline.StageRecord.documents, and whose branch adds a step to one scenario and removes a step from another without changing either scenario's ordered tokens for quoted values, IDs or numbers
When pipeline.Brief runs for the spec review
Then the brief flags both scenarios under "Token check: candidates for documents" (R7)

### S16: A moved scenario is listed as removed, under its new ID as added
Given the base spec has "SET-001/S3" and rule "SET-001/R1", and the branch moved both to the new feature "SET-003" with `spec split`, as "SET-003/S1" and "SET-003/R1"
And the branch also added "SET-001/S4" and then moved it to "SET-003/S2"
When pipeline.Brief runs for the tester, the implementer and the reviewer
Then each brief's group lists "SET-003/S1", "SET-003/S2" and "SET-003/R1" as "(added)", and has no line for "SET-001/S3", "SET-001/S4" or "SET-001/R1" (R1, R9)
And it ends as in S5, with "Removed from the spec: SET-001/S3." and that role's instruction (R1, R9)

## Rules
- R7: On a proposal whose latest done spec-writer stage lists no documents, the spec-review brief flags a changed scenario under "Token check: candidates for documents" when the ordered tokens for quoted values, IDs and numbers in its steps and their attachments match the base's. The token check misses changes to other unquoted text and steps added or removed without changing those tokens. This is a hint to check documents, not a declaration or a change to the test-first check (PIP-006/R3, PIP-006/R10). An unchanged set of steps with only a title change is reworded under R2, not a candidate.
- R6: On a proposal's reviewer brief, list the IDs in pipeline.StageRecord.documents of the latest eligible done tester stage after the latest done spec-writer stage, if any (PIP-006/R11, PIP-033/R1), under the heading in S11. A later implementer stage does not hide the list.
- R5: In a build stage (PIP-021/R9) the implementer's brief has the text of S10 in place of S2's, marks each scenario documented by the latest done spec-writer stage, and gives both lines about removed scenarios.
- R4: The docs tester's "## New in the spec" keeps the delta and removed-scenario instructions of R1. The test instructions for current scenarios go in "## Uncovered scenarios" under PIP-044/R3, immediately after "## New in the spec" and before "## Features in scope". Otherwise, in the tester's brief of a ticket with no "implementer" stage in its history, a scenario in pipeline.StageRecord.documents of the latest done spec-writer stage in the ticket's history (PIP-006/R10) keeps its "added" or "changed" label and adds "; documents current behaviour, so its test must pass now" inside the parentheses; when every listed unit is such a scenario, the group uses the lead text in S8 instead of asking for a test to fail. The marks are provisional, not proof (PIP-033/R1). Once the implementer has run (PIP-006/R9), the brief says nothing special for documented scenarios: they are listed and described like any other added or changed scenario, since their tests are held like any test (PIP-006/S37).
- R1: Each later role's brief on a proposal lists what the branch added, changed or reworded, compared with the merge base of HEAD and the config's `baseBranch`, with the one line of what that role does about it, and the scenarios it removed with what to do about them.
- R2: A scenario whose steps and their data are unchanged, or a screen whose states and copy are unchanged, is "reworded", never "changed".
- R3: The group appears only on a proposal, only for the tester, implementer and reviewer, and only when there is something to list.

- R8: In the group's list, a rule, a contract and a contract member are named by their text up to the end of its first sentence, cut after 99 characters, without trailing spaces, with "…" when longer than 100, so the group does not grow with the rules it names; every other unit is named by its title.
- R9: A scenario or rule of the base spec that the branch moved to another feature (FMT-004/R5) counts as removed, never as added or changed; the unit under its new ID is the added one. An ID the branch both added and moved is not in the comparison. This holds in the group's list and in every check that uses the same comparison, such as PIP-006/R1, PIP-019/R1 and PIP-023/R1.

## Out of scope
- The checks that use the same comparison (PIP-006, PIP-007)
