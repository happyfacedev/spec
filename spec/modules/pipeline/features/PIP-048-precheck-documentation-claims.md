---
id: PIP-048
title: Check documentation claims before running tests
module: pipeline
status: active
invariants: [INV-004, INV-023]
observes: [pipeline.CheckCouldNotRun, pipeline.InvalidReport]
---
## Intent
A tester can fix a documentation claim that cannot be proved from its test source before paying for a stage test run. The report names what prevents the test from supplying proof.

## Behaviour
### S1: One ineligible claim stops both test runs
Given the tester stage of PIP-033/S1, except that the changed scenario's only covering test was moved and reformatted without changing its definition, and the added scenario has an eligible test
And a separate test run holds the repository's only test turn
When the otherwise valid done report is submitted through pipeline.CheckReport or pipeline.AdvanceTicket, in separate attempts from that state, with the changed scenario claimed first by the tester and then by the latest done spec-writer instead
Then each check refuses the report while the other run still holds its turn, with no stage or proof test command started or test turn requested for this report (R1, PIP-037/R1)
And the refusal problem names the changed scenario and says its candidate is unchanged from the base and the claim needs a passing test the branch added or changed (R2)
And the source check reports no problem for the added scenario (R2)

### S2: A refusal distinguishes a missing match from duplicate base titles
Given an otherwise valid claim for the changed scenario "PRV-002/S1" with only one literal covering test on the stage tree, and with no runner-dependent source name or identity needed to consider it
When the report is checked through pipeline.CheckReport and the base contains two definitions with that same title and different title-free definitions from the stage test
Then pipeline.ReportCheck.problems names the scenario and says that the matching title is ambiguous in the base, and neither test command runs (R1, R2)
But when the base has no duplicate and the only stage test is replaced by a test with an unrelated literal title outside any group, the source problem names the scenario and says that no matching literal test title was found, and neither test command runs (R1, R2)
And when the only stage definition is the identifier of PIP-033/S10 or the expected failure of PIP-033/S20, its corresponding problem is returned before either test command starts (R1, R2)

### S3: An uncertain comparison names the files that could block proof
Given the two versions of the covering test of PIP-033/S21, and two additional test files in the merge base but absent from the stage tree
And one is "tests/render.test.tsx" and holds the possible retitled copy of PIP-033/S22, and the other is "tests/unrelated.test.tsx" and holds only the uncertain JSX and the test titled "Other" from PIP-033/S22
When the otherwise valid tester report is checked through pipeline.CheckReport
Then the report is refused before either test command starts, and the claim's problem names the scenario and says the comparison is unverifiable because of the base file "tests/render.test.tsx", without naming "tests/unrelated.test.tsx" (R1, R2, INV-023)
And if the matching path "tests/fallback.test.ts" is also uncertain at the base, the claim's problem names both blocking base paths (R2)
And in a separate case with the sole blocking file "tests/unreadable.test.ts" from PIP-033/S23, the same refusal names that base path (R2)
But when the base instead contains the certain version of "tests/fallback.test.ts" and only "tests/unrelated.test.tsx" is uncertain, both test commands run and the report passes when the results meet PIP-033/R1 (R2)

### S4: Possible source evidence still needs a finished proof result
Given a changed scenario whose stage tree has one substantively changed covering test in a Dart file with the final extension ".Dart" selected by the base revision's format.Config.testGlobs, using the literal groups of PIP-033/S9
And the ticket starts the tester stage with an earlier branch edit to format.Config.testGlobs that excludes that path
When the otherwise valid tester report is checked through pipeline.CheckReport, with the test passing on the stage tree and then skipped on the proof tree
Then both test commands run and pipeline.ReportCheck.ok is false with a problem naming the scenario and saying that it needs a passing proof test (R1, R2, PIP-033/R1, INV-004)
And with a passing proof result and no failing result for the scenario, the report passes (R1, PIP-033/R1)
But if the outer group name is computed at runtime, both test commands run and a passing proof result with the same covering full name and identity still proves the claim. A passing proof result whose runtime group prefix instead yields a non-covering name leaves the claim unproved (R2, PIP-033/R1)
And if the checked stage tree changes while a proof run that would pass is in progress, neither check nor advance accepts those results for the changed tree, and with no independent refusal advance gives pipeline.CheckCouldNotRun (R3, PIP-026/S10)

### S5: Recording checks the claims against the inputs it will record
Given pipeline.CheckReport passed a done tester report and kept matching stage and proof results
When pipeline.AdvanceTicket checks the same report after an untracked test supplying the only eligible source evidence was removed, with each variant below starting from the same successful initial check
Then the scenario's claim is refused through pipeline.InvalidReport for having no matching literal test, neither test command starts or reuses a result, and no done stage is recorded (R3, PIP-008/R11, INV-023)
And when the tree stays the same but the submitted report adds an eligible claim for another changed scenario whose only test is unchanged from base, advance refuses that claim before starting or reusing either run (R3)
And for a stage without a recorded base revision whose submitted report and stage tree stay the same but whose configured base moves to a revision with format.Config.testGlobs excluding the only eligible test, advance refuses its claim before starting or reusing either run (R3, PIP-046/R2)
But with the original claims and matching stage tree, comparison base and policy, advance records the done tester stage using the matching finished results under PIP-008/R12 and PIP-024/R6 (R3)

### S6: A test declared through the project's own wrapper can prove a claim
Given an otherwise valid tester claim for the changed scenario "PRV-002/S1", whose only covering test on the merge base and the stage tree is a call `testUi('PRV-002/S1 Fallback enabled', body)` in one Dart test file, where `body` stands for the callback written there
And the branch changes what the callback asserts, and the resolved base revision's format.Config.testFunctions is ["testUi"]
When the report is checked through pipeline.CheckReport and the proof run reports that file's test "PRV-002/S1 Fallback enabled" as passed
Then the report passes, and it also passes when the call is written `support.testUi(...)` on both trees or both trees hold the same calls in a TypeScript test file (R4, PIP-033/R1)
But if the callback is the same on both trees, even when the branch changes the definition of `testUi` itself, the report is refused because the test is unchanged from the base (R4, PIP-033/S3, INV-004)
And if the wrapper makes the runner report the passing test as "PRV-002/S1 Fallback enabled (variant: TargetPlatform.macOS)", or the proof run reports no such test, the report is refused (R4, PIP-033/R1, INV-023)
And if the title on the stage tree is `'PRV-002/S1 $label'`, computed at run time, the report is refused even when the runner reports a covering name (R4, INV-023)
And if the same file also declares `testWidgets('PRV-002/S1 Fallback enabled', other)`, the report is refused because the title is ambiguous (R4, PIP-033/R1)
And if the base revision's config omits format.Config.testFunctions, the report is refused for having no matching complete literal title, even when the ticket branch's own config names "testUi" (R4, PIP-046/R1, INV-023)

## Rules
- R1: On a done tester report whose provisional documents claims require proof under PIP-006/R10, pipeline.CheckReport and pipeline.AdvanceTicket check the source evidence for every claim in that set, including the latest done spec-writer's claims. Do this before requesting a test turn or starting or reusing any stage-tree or proof test run. If any claim is refused by R2, return its report problems without either run. Otherwise apply the required stage and proof checks. A source check never establishes a passing test or satisfies the proof requirement of PIP-033/R1 (INV-004).
- R2: Use the test source that PIP-024/R2 keeps from the checked stage tree and the same merge base and resolved base revision's committed format.Config.testGlobs as the proof. Apply PIP-011 to literal test titles and names formed with their literal group prefixes. Apply the source eligibility, title matching and changed-definition comparison of PIP-033/R1, including its file extensions and its rules for excluding uncertain base files that could not hold the test. For a changed scenario an eligible definition must also be new or changed. A runner-dependent prefix or file identity that could still make a literal source definition qualify defers the claim to the proof run. A computed test title alone supplies no eligible literal definition. If no definition can qualify for a claim, give a problem naming the scenario and the source cause or causes: no matching complete literal title, a title with ambiguous matches, an identifier without a literal test title, an expected-failure declaration, only unchanged definitions for a changed scenario, or an unverifiable source comparison. For an unverifiable comparison, distinguish proof source from base source and name each repository-relative base file that prevents the claim from being established. Keep the identifier and expected-failure problems of PIP-033/S10 and PIP-033/S20 for those cases. If the required policy or trees themselves cannot be established, follow PIP-046/R3 or PIP-022/R1 before any test run.
- R3: Both commands derive the claims and source inputs for their own invocation, including the complete stage tree with staged, unstaged and non-ignored untracked changes, the merge base and the resolved base revision's committed policy. The report can propose eligible scenario IDs, but cannot supply comparison inputs or attest to a source check. Within an invocation, source checking and proof use the same inputs. If those inputs change before the check finishes, apply PIP-026/S10 to the changed inputs. Advance repeats the source check even when a run is kept. It can reuse finished test results only under PIP-008/R12 and PIP-024/R6 and must still verify the current claims under PIP-033/R1 (INV-023).
- R4: For this check and the proof of PIP-033/R1, a call to a function named by format.Config.testFunctions declares a test just as a call to a test function the CLI already knows does, with its first argument as the title. The same rules for complete literal titles, group prefixes, unique matches and changed definitions apply. Read the names only from the resolved base revision's committed config (PIP-046/R1) and apply them to every tree the claim compares. The call is the whole definition: a change to the named function itself changes no test. Naming a function proves nothing by itself: the claim still needs the passing proof result under that title that PIP-033/R1 requires. A call to any other function declares no test, whatever its first argument.

## Out of scope
- Claim eligibility and the build lane's proof run (PIP-006/R11, PIP-024/R3)
- The docs lane's proof requirement without a separate documentation declaration (PIP-044/R4)
