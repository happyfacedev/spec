---
id: PIP-033
title: Verify claims of existing behaviour
module: pipeline
status: active
decisions: [ADR-080]
invariants: [INV-004, INV-015, INV-023]
---
## Intent
A tester who finds an added or changed scenario already satisfied by the base code can finish without rerunning the spec stages. Neither a spec-writer's nor a tester's claim exempts a scenario from the failing-test requirement until the CLI verifies it (PIP-006).

## Behaviour
### S1: The tester can document existing behaviour without another spec stage
Given a proposal whose branch added one scenario and changed another, the latest done spec-writer stage lists only the added one in pipeline.StageRecord.documents, and no implementer has run
And the tester changes a test of the changed scenario, adds a test of the added scenario and a SPEC-STUB line not used by either test, and its done report lists the changed scenario in pipeline.Report.documents and names both mutations required by PIP-019/R1
When the report is checked through pipeline.CheckReport with both scenarios' tests passing on the stage tree and in the proof run
Then pipeline.ReportCheck.ok is true without another spec stage (PIP-006/R3, PIP-006/R10, R1, INV-004)
And one proof run checks both claims with the tester's test files in place and the tester's stub absent; stderr includes "tests: running the proof run on the code before the build" (R1, PIP-024/R2, PIP-024/R4)
And the tester can also list the added scenario if the writer listed neither, provided the CLI verifies both on the proof tree (PIP-006/R11, R1)
But if the branch also added an undocumented scenario whose tests all pass on the stage tree, the report is refused for lack of a failing test of that scenario (PIP-006/R3, INV-004)

### S2: Passing on the tester's tree is not evidence that the base already passed
Given the report of S1 and a passing test of its claimed scenario on the stage tree
When pipeline.CheckReport checks the report with that test, or the test of the writer's claimed scenario, failing on the proof tree, skipped there, or missing from the proof results
Then each check refuses the report with a problem naming the scenario and why its test does not prove it already passes on the base code (R1, INV-004, INV-023)
And when the proof run gives no results at all, the check could not run under PIP-022/R1 with the reason prefixed "on the code before the build: ", and nothing is recorded (R1, PIP-024/R5, INV-015)

### S3: An unchanged passing base test cannot document a changed scenario
Given a proposal whose branch changed a scenario and edited the file holding the only test that covers it by PIP-011, but left that test unchanged, and the test passes on the stage tree and the proof tree
When pipeline.CheckReport checks an otherwise valid done report before the implementer, once with the scenario listed by the latest done spec-writer and once with it listed by the tester
Then each report is refused with a problem naming the scenario and saying it needs a passing test the branch added or changed (R1, PIP-006/R10, INV-004)
But a test of the changed scenario whose definition without its title differs from every base test and that passes on both trees lets the report pass (R1)

### S4: Moving or reformatting a test does not make it new evidence
Given the changed scenario of S3 has a single literally titled base test, and its only passing proof test has that title
When pipeline.CheckReport checks the claim after the branch moves the test to another test file, changes only its quote style, optional trailing commas or whitespace, or does both
Then the report is refused with the same problem as in S3, because the passing test is unchanged from the base (R1, INV-004)
But a move that also changes what the test asserts satisfies the added-or-changed requirement if it still passes on the proof tree (R1)

### S5: An uncertain test match cannot show a change
Given the otherwise valid claim of S3 has only one passing result for the changed scenario
When pipeline.CheckReport checks it with no matching literal test in the result's source file, with more than one such definition in that file or in the base test files, or with a runtime-computed test title
Then that result does not establish an added or changed test and the report is refused (R1, INV-004, INV-023)

### S6: A load failure names the file and the runner's error
Given the stage tree passes and "PRV-001/S4" is the only scenario claimed
And "tests/prv_001.test.ts" declares a test with a literal title that covers the scenario under PIP-011
When pipeline.CheckReport checks an eligible tester report and the proof runner gives that file the status "failed", the load error "Cannot find module '../src/gemini'" and no tests for the scenario
Then the report is refused with the file and reported error in the problem, without SPEC-STUB advice (R1, INV-004)
And a covering group-prefixed title or declared identifier in the file links the load failure to the claim in the same way (R1, PIP-011/S4, PIP-011/S5)
But if the file declares no test with a covering title or identifier and a separate file has an eligible source definition with no proof result, the claim is refused for lack of a pass, without naming the failed file or its error (R1)
And if the claim has no possible literal source definition in any test file, the source check refuses it before the tester's proof run (PIP-048/R1, PIP-048/R2)
And if the covering file's load error names "SPEC-STUB", the problem also says to make the file load without the stub, which is absent on the proof tree (R1, PIP-024/R2)
And the same missing-module failure in a covering file for a build-lane claim gives the problem in PIP-024/S5 (R1)

### S7: A retitle does not make a test new evidence
Given the claim of S3 and the branch changes only the test's literal title, retaining the scenario ID
When pipeline.CheckReport checks the report and the retitled test is the only test of the scenario that passes on the proof tree
Then the report is refused with the same problem as in S3, because the definition without its title is unchanged (R1, INV-004)

### S8: A copy of a base test is not new evidence
Given the claim of S3 and the branch retains the base test and adds a copy in another test file under a different literal title for the same scenario
When pipeline.CheckReport checks the report and both tests pass on the proof tree
Then the report is refused with the same problem as in S3, because both definitions without their titles match a base test (R1, INV-004)

### S9: The reported name matches a literal title after its group prefix
Given an otherwise valid claim about the changed scenario "PRV-002/S1" and a Dart test with source title "S1 Fallback enabled" in group "PRV-002", whose definition without the title differs from every base test
When pipeline.CheckReport checks the passing proof result with only the pipeline.TestCase.name "PRV-002 S1 Fallback enabled" to identify the test, as in PIP-010/S2
Then the full name covers "PRV-002/S1" by PIP-011/S4 and "S1 Fallback enabled" is the unique matching literal title, so pipeline.ReportCheck.ok is true (R1)
And a passing name "PRV-002 S1 retries Fallback enabled" also proves the claim when its only source match is the changed test with literal title "Fallback enabled" inside the nested groups "PRV-002" and "S1 retries" (R1)
But if the file instead holds both "S1 Fallback enabled" and "Fallback enabled" as literal titles for the first reported name, or holds no matching literal title, the claim is refused (R1, INV-023)

### S10: An identifier-named test cannot document a scenario
Given an otherwise valid claim for an added or changed "PRV-002/S1" whose only passing proof test is declared with the identifier "test_PRV_002_S1_fallback", with no string-literal title
When pipeline.CheckReport checks the claim with that identifier as pipeline.TestCase.name
Then the report is refused with just one problem: "the test \"test_PRV_002_S1_fallback\" needs a literal title to document an existing behaviour claim", even though it covers the scenario by PIP-011/S5 (R1, INV-004)

### S11: A reported path can name a proof test through a symlink
Given the claim of S3 with a substantively changed passing test in "test/prv_test.dart", which matches testGlobs, and "alias" a symlink to "test" in the proof tree
When pipeline.CheckReport checks the claim with reported file path "alias/prv_test.dart" relative to the repository root
Then it uses "test/prv_test.dart" to match the source title and accepts the report (R1)
But with a reported path "alias/missing_test.dart" that does not exist in the proof tree, it refuses the report rather than searching other files (R1, INV-023)

### S12: A suite name alone can be matched to a unique proof definition
Given an otherwise valid claim about a changed scenario with a passing JUnit result that has a suite name but no file path, and exactly one test definition with the result's literal title in the proof tree's test files
And that definition without its title differs from every base test
When pipeline.CheckReport checks the claim
Then the suite name is not treated as a path and the unique match proves the claim (R1, PIP-010/S22)

### S13: With no file path, a missing source match is refused
Given the claim and JUnit report of S12, but no test definition with the result's literal title in the proof tree's test files
When pipeline.CheckReport checks the claim
Then it refuses the report because the result cannot be matched to source (R1, INV-023)

### S14: With no file path, several source matches are refused
Given the claim and JUnit report of S12, but two proof-tree test files hold definitions with the result's literal title
When pipeline.CheckReport checks the claim
Then it refuses the report because the source match is ambiguous (R1, INV-023)

### S15: An unreadable test file or definition cannot prove a claim
Given the claim and JUnit report of S12, but a candidate test file or its matching definition cannot be read in the proof tree or at the merge base
When pipeline.CheckReport checks the claim
Then it refuses the report rather than assuming a unique proof definition or that the test is new (R1, INV-023)

### S16: An absolute path inside the proof tree identifies its test file
Given the claim of S3 with a substantively changed passing test in "tests/core/app.test.ts" in the proof tree
When pipeline.CheckReport checks the claim with the runner's file identity "<proof root>/tests/core/app.test.ts", an absolute path of the form in PIP-006/S35
Then it uses "tests/core/app.test.ts" in the proof tree to match the test and accepts the report (R1, PIP-032/R2)

### S17: An absolute path outside the proof tree refuses the claim
Given the claim of S16 and a file with the same relative path in the stage tree, outside the proof tree
When pipeline.CheckReport checks the claim and the runner reports "<stage root>/tests/core/app.test.ts" as its absolute file path instead
Then it refuses the claim with one problem, "the proof test path \"<stage root>/tests/core/app.test.ts\" is outside the proof tree", even though the same relative file exists inside the proof tree (R1, INV-023)

### S18: JUnit file attributes do not decide proof identity
Given the JUnit claim and passing result of S12, whose containing suite is named "unit"
When pipeline.CheckReport checks the claim with a file attribute on testcase, testsuite, or both, naming paths outside the proof tree
Then the only report identity is the suite name "unit" and the claim still passes by its unique source match (R1, PIP-010/S22)
But if two proof-tree files contain the literal title, the claim is refused as in S14 even when either file attribute names one of those files (R1, INV-023)

### S19: Uncertain JSX and a moved unchanged test supply no proof of change
Given the claim of S3 has one passing proof test named "PRV-002/S1" in "tests/render.test.tsx"
And its merge-base definition is `test('PRV-002/S1', () => { const rendered = <span>Don't</span>; expect(rendered.props.children).toContain('Don'); });`
And the branch changed only indentation outside the JSX text compared with the base definition
When pipeline.CheckReport checks the claim
Then the source comparison is unverifiable and the report is refused (R1, INV-004)
And if the branch also changes the assertion to `toContain('on')`, the source comparison is still unverifiable (R1)
But if the only merge-base test file instead is "tests/fallback.test.ts" containing `const quote = /"/; test('PRV-002/S1', () => { expect(6).toBe(6); });` and the branch replaces that file with "tests/proof-copy.test.ts" containing only the unchanged test call, the report is refused as in S3 because the definitions match (R1)

### S20: An expected failure cannot document existing behaviour
Given an otherwise valid claim whose only passing proof result is "PRV-002/S1 Fallback enabled", and whose test is declared with an expected-failure modifier, either Vitest's `test.fails` or `it.fails`, or Jest's `test.failing`
When pipeline.CheckReport checks the claim
Then it refuses the claim with one problem: "the test \"PRV-002/S1 Fallback enabled\" is declared to fail and cannot prove an existing behaviour claim" (R1, INV-004)
And for a build stage without a claim, if that declaration supplies the only assertion failure for the scenario, the report is refused for lack of red evidence (R1, PIP-024/R3)

### S21: Regex literals and division can appear in verifiable test files
Given an otherwise valid claim for the changed scenario "PRV-002/S1" with one passing result named "PRV-002/S1" and reported file "tests/fallback.test.ts"
And this is the only test file on either tree. It contains `test('PRV-002/S1', () => { expect(6).toBeGreaterThan(0); });` at the merge base and `test('PRV-002/S1', () => { expect(6).toBe(6); });` on the proof tree
When pipeline.CheckReport checks the claim with each of `const pattern = /[\/"')},]\/x/gi;`, `const patterns = [/x/, /y/];`, `function pattern() { return /x/; }`, `if (true) /x/.test('x');`, `if (true) {} /x/.test('x');` or `const n = (12) / 3 / 2;` prepended in turn to both versions of the file
Then pipeline.ReportCheck.ok is true in each case (R1)
But if the proof file instead contains only `export default /test('PRV-002\/S1', () => {})/;` and the runner still reports that passing result, the report is refused for lack of a matching literal test title (R1, INV-023)

### S22: An uncertain base file blocks only when it could hold the test
Given the claim and test definitions of S21 without any prepended statements
And the merge base also has "tests/render.test.tsx" containing `const view = <span>Don't</span>; test('Other', () => {});`, which the branch removes
When pipeline.CheckReport checks the claim using the reported path in S21
Then pipeline.ReportCheck.ok is true (R1)
But if the call after the JSX in that base file is `test('PRV-002\u002fS1', () => {});` instead, the source comparison is unverifiable and the report is refused (R1, INV-004, INV-023)
And if the call after the JSX is `test('Old title', () => { expect(6).toBe(6); });` instead, the source comparison is unverifiable even with the different title and path (R1, INV-004)
And if there is no "tests/render.test.tsx" and the only merge-base test file instead is "tests/fallback.test.ts" containing just `) /x/;`, the slash role is unresolved and the source comparison is unverifiable at the matching path (R1, INV-004, INV-023)

### S23: Proof checks ignore fixtures with unlisted extensions
Given the claim and test definitions of S21 without any prepended statements
And on both trees format.Config.testGlobs also selects a gzip file named "fixtures/pinned.cjs.gz" and "fixtures/copied-test.txt" containing the proof test definition
When pipeline.CheckReport checks the claim
Then pipeline.ReportCheck.ok is true (R1, INV-004)
And it is also true if the passing result instead comes from JUnit with a suite name alone and no file path (R1, PIP-010/S22)
And if the merge base also has an unreadable "tests/unreadable.test.ts" matching format.Config.testGlobs, the report is refused because the source comparison is unverifiable (R1, INV-004, INV-023)

### S24: A test call in a file with an unlisted extension supplies no evidence
Given the claim and test definitions of S21 without any prepended statements
And on both trees format.Config.testGlobs also selects "tests/fallback.test.rb", which contains the same test call as the one in "tests/fallback.test.ts" on the proof tree
When pipeline.CheckReport checks the claim using the reported path in S21
Then pipeline.ReportCheck.ok is true because the matching base call in "tests/fallback.test.rb" is excluded from the comparison (R1)
But when the passing result names "tests/fallback.test.rb" as its file path instead, the report is refused without falling back to "tests/fallback.test.ts" (R1, INV-004, INV-023)
And the same reported path is refused if "tests/fallback.test.rb" is instead a symlink to "tests/fallback.test.ts" in the proof tree (R1)

### S25: Every listed extension qualifies regardless of letter case
Given the claim and test definitions of S21 without any prepended statements
When pipeline.CheckReport checks the claim with the file on both trees and the reported path using each of ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts" and ".TS" in turn instead of ".ts", and the file still matches format.Config.testGlobs
Then pipeline.ReportCheck.ok is true in each case (R1)
But if the proof test definition is unchanged from the merge base, the report is refused as in S3 in each case (R1, INV-004)
And the Dart claim in S11 is accepted with ".Dart" on both trees and in the reported path, and refused as in S3 if the test is unchanged (R1, INV-004)

### S26: A changed body in a curried each declaration proves a claim
Given the changed scenario claim of S3 for "PRV-002/S1" and a single file matching format.Config.testGlobs with one of these declarations on both trees
And the declaration is `it.each(['claude', 'gemini'])('PRV-002/S1 uses %s', body)`, `test.each([{ name: 'claude' }])('PRV-002/S1 uses $name', body)` or `describe.each([{ name: 'claude' }])('PRV-002/S1 uses $name', () => { it('returns a token', body); })`, where `body` stands for the test callback written at that position
And the table and title stay the same, and the callback changes its assertion from `expect(6).toBeGreaterThan(0)` to `expect(6).toBe(6)` and passes on both trees
When pipeline.CheckReport checks the claim with a passing proof result named "PRV-002/S1 uses claude" for the first two declarations or "PRV-002/S1 uses claude returns a token" for the third
Then pipeline.ReportCheck.ok is true in each case, including when the first declaration also reports a passing row named "PRV-002/S1 uses gemini" (R1, R2, PIP-048/R2)
And for the `describe.each` declaration the claim also passes when the branch adds a row to the table and makes the same change to the nested callback (R1, R2)
But with only a passing name that changes the fixed word "uses" to "skips", or with two source declarations matching the same passing name, the claim is refused because it has no unique source match (R1, R2, INV-023)

### S27: An unchanged curried each definition supplies no new evidence
Given each declaration and passing reported name of S26, but the test callback is identical on both trees
When pipeline.CheckReport checks the claim with only a reformat of the declaration or a change to the table that still produces the reported name, or with only a change to the `describe.each` group callback outside the nested test definition
Then pipeline.ReportCheck.ok is false with a problem naming the scenario and identifying its test definition as unchanged from the base (R1, R2, INV-004)

### S28: A reported test shim identifies its partitioned suite
Given the changed scenario and definitions of S21, but the only test declaration on each tree is in "tests/fallback-suite.ts" and "tests/fallback-part-1.test.ts" loads it with `await import('./fallback-suite')`
And both files match format.Config.testGlobs under the resolved base revision's policy
When pipeline.CheckReport checks the claim and the passing proof result reports "tests/fallback-part-1.test.ts" as its file path
Then pipeline.ReportCheck.ok is true because the reported name matches the changed definition in "tests/fallback-suite.ts" (R1, R3, PIP-048/R2)
And the same claim passes when the shim instead uses `import './fallback-suite'`, `import './fallback-suite.js'` or `import './fallback-suite.ts'` (R3)
And if the suite definition is unchanged from the merge base, the claim is refused as in S3 (R1, R3, INV-004)
But if the shim imports an eligible "tests/other-suite.ts" with no matching title instead of "tests/fallback-suite.ts", the passing result cannot prove the claim and the problem names the shim and says it and its eligible suite files have no matching definition (R1, R3, INV-023)
And replacing the original import with `export * from './fallback-suite'`, `require('./fallback-suite')`, `await import(suitePath)`, or the original import written only in a comment or a string leaves the claim unproved (R3, INV-023)
And if both the shim and the directly imported suite declare the reported title, the claim is refused because the match is ambiguous (R1, R3, INV-023)

### S29: A newly reported row does not make an unchanged test new
Given the `it.each` declaration and changed scenario of S26, with the same test callback and title on both trees
And the branch adds only a `'gpt'` row to the table, so "PRV-002/S1 uses gpt" is produced only on the proof tree
When pipeline.CheckReport checks the claim with "PRV-002/S1 uses gpt" as its only passing proof result
Then pipeline.ReportCheck.ok is false because the test definition is unchanged from the base (R1, R2, INV-004)

### S30: Unsupported or ambiguous each titles supply no evidence
Given the changed callback and otherwise valid claim of S26, with a single source definition and a passing proof name that covers the scenario
When pipeline.CheckReport checks the claim with any of `%d`, `%i`, `%p`, `%#`, `%%` or `$a.b` in the title in place of its supported placeholder
Then pipeline.ReportCheck.ok is false because the title is runtime-computed for proof purposes (R1, R2, INV-023)
And the claim is also refused with the template `'PRV-002/S1 %s uses %s'` and the passing name "PRV-002/S1 claude uses gemini uses gpt", because either occurrence of " uses " could separate the placeholder values (R2, INV-023)
And the claim is refused with the template `'%s uses claude'` and the passing name "PRV-002/S1 fallback uses claude", because "PRV-002/S1" could be a group prefix or part of the placeholder value (R2, INV-023)

### S31: An indirect import cannot identify the reported test
Given the shim, suite and passing result of S28, but the shim imports only "tests/helper-suite.ts", an eligible file which has no test declaration and directly imports "tests/fallback-suite.ts"
When pipeline.CheckReport checks the claim with the passing result attributed to the shim
Then pipeline.ReportCheck.ok is false with a problem naming the shim and saying it and its directly imported eligible suites have no matching definition (R1, R3, INV-023)

### S32: A suite outside the proof tree cannot identify the reported test
Given a build-lane claim with the shim and passing result of S28, but the only suite with a matching definition is a sibling of the proof tree
And for the symlink case, proof worktree setup makes the link at "tests/fallback-suite.ts" to that outside file
When pipeline.CheckReport checks the claim with the shim importing that suite via `await import('../../fallback-suite')`, or via `await import('./fallback-suite')` through a symlink at "tests/fallback-suite.ts" to the same outside file
Then pipeline.ReportCheck.ok is false in each case because the suite resolves outside the proof tree and supplies no matching definition (R1, R3, INV-023)

### S33: A suite excluded by the base revision's test globs supplies no match
Given a build-lane claim for an added scenario with the shim and passing result of S28, and the directly imported suite with the matching definition is present in the merge base and the proof tree
And the resolved base revision's format.Config.testGlobs includes the shim and excludes the suite, while the ticket branch's config includes both
When pipeline.CheckReport checks the claim with the passing result attributed to the shim
Then pipeline.ReportCheck.ok is false because the suite does not match the base revision's format.Config.testGlobs and supplies no matching definition (R1, R3, INV-023)

## Rules
- R1: For the provisional claims in PIP-006/R10, the CLI verifies both roles' claims together in one proof run on the proof tree of PIP-024/R2, with its notice and test-run turn (PIP-024/R4, PIP-009/R3) and its reason when no results are available (PIP-024/R5). Check the tester's claims against source before either stage test run under PIP-048/R1. If the proof result settles a source match that the tester's source check deferred, use PIP-048/R2's causes for a refusal due to source eligibility. The build lane uses its existing proof run for the same check (PIP-024/R3). Match tests to scenarios by their full reported names (PIP-011). Each claimed scenario needs at least one passing proof test with a unique literal source title or supported literal title template (R2), and no failing proof test. For every runner, a literal source title matches the proof result's pipeline.TestCase.name when the name equals the literal title value or ends with a single space followed by that value. Everything before that space is the group prefix, including any nested group names; no group field is used (PIP-010/S2, PIP-011/S4). Use the per-format identity of PIP-010/S22. For JUnit, only the containing `testsuite` name supplies identity; ignore `file` attributes on both `testcase` and `testsuite`. On both the proof tree and the merge base, a test file must match format.Config.testGlobs and have one of these final extensions, compared without regard to letter case: `.js`, `.jsx`, `.mjs`, `.cjs`, `.ts`, `.tsx`, `.mts`, `.cts` or `.dart`. Ignore all other files when matching, searching or comparing test definitions. A match in a file with an unlisted extension supplies no evidence. Resolve relative and absolute runner paths as in PIP-032/R2, using the proof tree as the root (PIP-006/S35 shows the absolute report form). If the reported path has a listed extension and resolves to a test file inside the proof tree, require exactly one matching source definition across that file and its eligible partitioned suite files under R3. A path outside the proof tree refuses the claim with one problem line naming the reported path. A path with an unlisted extension, a missing or unresolvable path, or a path that does not name a test file supplies no evidence. None falls back to another file. With no file path, including a JUnit suite name alone, require exactly one source match across the proof tree's test files. Zero matches, ambiguity, unreadable files or definitions, and runtime-computed test titles are not evidence. A test declared with an expected-failure modifier, such as Vitest's `test.fails` or `it.fails` or Jest's `test.failing`, never supplies passing or red proof evidence. A claim resting on such a passing result is refused with one problem line naming the test and saying it is declared to fail. When an identifier-named test with no string-literal title is the only passing result for a claim, check-report gives one problem naming that test and saying it needs a literal title to document an existing behaviour claim. For a changed scenario at least one qualifying passing test must also be added or changed. Compare it against the test files at the same merge base. A test definition is the full test call including its body, excluding enclosing describe blocks and shared hooks. For curried declarations use R2. Compare definitions with the test title removed, using ordered tokens with whitespace and comments outside literals ignored and optional trailing commas ignored. Single, double and substitution-free backtick strings are equivalent quotes when the literal value is the same. A match with any base definition is unchanged even if the test was moved, copied, retitled or reformatted. Otherwise the test is added or changed only if the comparison is verifiable and there is no ambiguity such as duplicate matching literal titles or templates in the base. In JavaScript and TypeScript, a slash that does not start a comment begins a single regex literal, including its flags, where the preceding syntax requires an operand or permits the start of a statement and cannot continue a value by division. This includes the start of a file and expression positions after `(`, `,`, `=`, `:`, `[`, `!`, `&`, `|`, `?`, `=>`, `return`, `typeof`, `throw` or `export default`. Use the syntactic role of the preceding token, including whether `)` ends a control header or an expression, and whether `{`, `}` or `;` starts or ends a statement or belongs to an expression. A newline alone does not determine the role. Within a regex, escaped characters and characters inside a character class do not end the literal. Where the syntax establishes division or division assignment, read it as an operator. An unresolved slash role or JSX text whose boundaries cannot be determined makes the file uncertain. If any proof file that must be searched is uncertain, a unique source match cannot be established. An uncertain base file makes a change unverifiable only if its contents are unavailable, it has the same repository-relative path as the matched proof file, its text contains a quoted span that decodes as a literal title or supported `each` template matching the reported name under R1 or R2, even if the span cannot be identified as a test title, or its text contains every verbatim identifier and punctuator retained from the title-free proof definition. The last condition also covers a possible moved and retitled copy. For that condition, consider only tokens whose spelling the definition comparison preserves, and check for their spellings anywhere in the file text. If any of these conditions hold, absence of a parsed match in that file cannot prove a change. Readable, certain base files still participate in the comparison under every title (INV-004, INV-023). A skip, a stage-tree pass, a kept result from a different tree or a claim in a report is not evidence. A claimed test must live in a file that compiles and loads without the tester's SPEC-STUB, which is absent on the proof tree. If no test result covers a claim, link a reported load failure to that claim only if the failed test file declares a covering literal title, group-prefixed title or identifier under PIP-011. The tester's problem names the linked file and reported error, adding advice to make it load without the stub only if that error names SPEC-STUB. A build-lane claim with a linked load failure and no covering result gets the problem of PIP-024/S5 instead. Other scenarios' results do not decide these claims. The proof run is not rerun under PIP-032. A failed claim is a report problem (PIP-008/R11); the ordinary tester checks still use the stage tree. The reviewer still confirms the tester's verified declarations describe behaviour the base already had (PIP-014/S11).
- R2: For `it.each(table)(title, body)` and `test.each(table)(title, body)`, compare the second call, which supplies the title and body, under R1's title removal and normalization rules. The first call's table supplies no change evidence, even when a new row produces a passing name absent at the merge base. For `describe.each(table)(title, body)`, compare each nested test's own definition under R1. Edits confined to its enclosing group or table supply no change evidence. A supported `each` title template is a string literal with fixed title text and `%s` or `$name` placeholders, where `name` is a single property name. Treat other placeholder forms, including `%d`, `%i`, `%p`, `%#`, `%%` and `$a.b`, as runtime-computed titles that supply no evidence. Match the fixed text exactly and in order over the whole title, with each placeholder standing for the text the runner reported in that position, including empty text. Apply this to a test title after any group prefix as in R1 and to an enclosing `describe.each` title in the corresponding group portion before its nested test title. A match requires exactly one way to divide the reported name among the group prefix, fixed text and placeholders. The full reported name must still cover the scenario by PIP-011. Multiple passing rows may identify one declaration. Multiple matching declarations are ambiguous under R1. An eligibility check without runner names may defer an otherwise eligible template match to the proof run under PIP-048/R2.
- R3: When a runner supplies an eligible `.test.ts` path, also seek its source match in `*-suite.ts` files that the reported file directly imports. Accept only static side-effect imports such as `import './x-suite'` or `import './x-suite.js'` and awaited dynamic imports such as `await import('./x-suite')`. The specifier must be a relative string literal and the sole argument of a dynamic import. It may omit the extension, use `.ts`, or use `.js` when it unambiguously identifies the corresponding `.ts` source. Re-exports such as `export * from`, `require()` calls, computed specifiers, and import text inside comments or strings supply no match. Both the reported path and the suite path must match the resolved base revision's format.Config.testGlobs and resolve inside the proof tree after following symlinks and resolving `..` segments. Exclude an outside or nonmatching target before searching its source. Indirect imports and unrelated files also supply no match for that reported path. Apply R1's uniqueness check across the reported file and its directly imported eligible suites. The passing proof result supplies evidence of registration under the reported shim's runtime setup, such as a `SPEC_TEST_PART` setting. Compare the matched suite definition against the merge base as in R1. If the reported file declares such an import but no source definition matches, the proof refusal names the reported path and says no matching definition was found there or in a directly imported eligible suite. The source check under PIP-048/R2 may defer which eligible file supplies the test until the runner reports its identity.

## Out of scope
- Who may declare a scenario and which tests must still fail first (PIP-006)
- Whether the tests check what the scenario says (PIP-014/S11, PIP-019)
