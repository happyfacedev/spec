---
id: PIP-057
title: Hand off lint and typecheck failures in tester-owned files
module: pipeline
status: active
invariants: [INV-003, INV-011]
---

## Intent
An implementer can hand a lint or typecheck repair to the tester when every failure is in a file the tester can fix. The tester checks the repair together with the code the implementer handed over.

## Behaviour
### S1: File diagnostics the tester can fix allow a hand-off
Given the otherwise eligible implementer report and changed code of PIP-008/S28
And the committed base's format.Config.testGlobs gives the tester "tests/**", "fixtures/**" and "models/**/*.explore.ts"
And the committed base's format.Config.checkCommands has the plain string "npm run --silent verify-a", which exits nonzero with ESLint stylish errors only in "tests/provider.test.ts" and "fixtures/provider.ts", and a format.StageCheckCommand with command "npm run --silent verify-b" and stages "all", which exits nonzero with a tsc `path(line,col): error` diagnostic only in "models/provider.explore.ts"
When the report is recorded through pipeline.AdvanceTicket
Then the hand-off is recorded as in PIP-008/S28, with the implementer's code in the stage commit, the tester next, no stash or new question, and no run of the test command (R1, PIP-008/R13)
And the same holds when either check exits zero and when the diagnostics give paths relative to the project root or absolute paths inside it (R1)
And the same holds when the ESLint command fails under `--max-warnings 0` with only stylish warnings in those files, or when a summary count differs from the number of diagnostic lines, or when the commands are "npm run verify-a" and "npm run verify-b" without `--silent` and print their "> " script banner lines before the diagnostics (R1)
And the same holds when the only diagnostic names "tests/provider.test.ts" and that path is a symlink to "src/app.ts" (R1, INV-011)

### S2: A failing check must account for every error in a tester-owned file
Given the report and checks of S1
When the report is recorded through pipeline.AdvanceTicket and the typecheck also reports an error in "src/app.ts" after the first five output lines
Then the hand-off is refused as in PIP-008/S31, with the code stashed, the tester not next and a question that identifies the refusing check (R1, PIP-008/R13)
And the same holds if that additional error has no verifiable file, even if its line happens to mention a tester-owned path outside either diagnostic form, if the check cannot complete, or if the ticket's config alone adds "src/app.ts" to format.Config.testGlobs (R1, PIP-005/R9)
And the same holds if a diagnostic names a model file that the base's format.Config.specGlobs reserves to the spec-writer even though format.Config.testGlobs also matches it (R1, INV-003)
And the same holds if a diagnostic names "tests/provider.test.ts" and the committed base's format.Config.protectedGlobs also matches that file (R1, INV-003)
And the same holds if the only failure is a selected format.ProtocolCheckCommand whose model verdict names "tests/provider.test.ts", including a failure on model intent (R1, PIP-008/R13)

### S3: The tester checks its repair with the code from the hand-off
Given the hand-off was made through S1, the implementer changed a return type and the tester has fixed the model harness to use the new type
And the harness passes lint and typecheck with the kept code but fails both with the pre-hand-off code, the required stage-tree tests pass and every other required check succeeds
When the done tester report is checked through pipeline.CheckReport and recorded through pipeline.AdvanceTicket
Then pipeline.ReportCheck.ok is true and the recorded pipeline.StageRecord.passed is true (R2, PIP-008/R14)
But if the harness still fails lint or typecheck with the kept code, pipeline.ReportCheck.ok is false and the problem names the harness (R2, PIP-006/R7)
And a required full stage-tree run is skipped with the PIP-037/R1 notice, while required selected tests still run (R2, PIP-037/R1)

### S4: Dart and Flutter analyze diagnostics are judged by their own path
Given the otherwise eligible implementer report and changed code of PIP-008/S28, and a committed base whose format.Config.testGlobs is "test/**" and whose format.Config.checkCommands is "flutter pub get" and "flutter analyze"
And "flutter pub get" exits zero, and "flutter analyze" exits 1 with these stdout lines and "3 issues found. (ran in 0.4s)" on stderr
```output
Resolving dependencies...
Downloading packages...
  collection 1.17.0 (1.19.1 available)
Got dependencies!
1 package has newer versions incompatible with dependency constraints.
Try `flutter pub outdated` for more information.
Analyzing app...

  error • The function 'two' isn't defined • test/a_test.dart:6:9 • undefined_function
warning • The value of the local variable 's' isn't used • test/a_test.dart:7:9 • unused_local_variable
   info • Unnecessary use of double quotes • test/a_test.dart:7:13 • prefer_single_quotes

```
When the report is recorded through pipeline.AdvanceTicket
Then the hand-off is recorded as in S1 (R1)
And the same holds when the only diagnostic is the info line, and when the second command is "dart analyze", which exits 3 with "  error - test/a_test.dart:6:9 - The function 'two' isn't defined. - undefined_function" followed by the indented context line "           - The declaration of 'two' is here at lib/a.dart:3:26." (R1)
But the hand-off is refused as in S2 when either command also reports a diagnostic in "lib/a.dart", even if its message mentions "test/a_test.dart:6:9", or gives the path as "a_test.dart", as "dart analyze test" does, and the project root has no such file (R1)
And it is refused as in S2 when the output also has the line "Failed to update packages.", or has no diagnostic at all (R1)

## Rules
- R1: On an otherwise eligible implementer hand-off (PIP-008/R13), only plain strings and format.StageCheckCommand entries with stages "all" in the committed base's format.Config.checkCommands qualify for the exception (PIP-046/R1). A failure from a protocol or intent entry refuses the hand-off even if it names a tester-owned file. A qualifying command that completes with a nonzero exit allows the hand-off only when its stdout and stderr together contain at least one diagnostic and every non-ignored line in both streams is attributable to a diagnostic in an existing tester-owned project file. A diagnostic starts with its file path in tsc's `path(line,col): error` form, or appears in ESLint's stylish output as a `line:col  error` line under a file header. A warning-only failure under `--max-warnings 0` uses its stylish warning lines and file headers the same way. A line that `flutter analyze` prints as `<severity> • <message> • <path>:<line>:<col> • <code>`, or `dart analyze` as `<severity> - <path>:<line>:<col> - <message> - <code>`, is also a diagnostic, with or without indentation, for each severity `error`, `warning` and `info`. Its message never decides ownership, even when it contains the separator or a path. Ignore summary lines, including ESLint's warning-limit summary and the analyzers' `<n> issues found.` with or without a run time, diagnostic continuation lines, blank lines, and the package manager's script banner lines that start with "> " (as `npm run` prints without `--silent`). Also ignore the analyzers' `Analyzing <target>...` line and the lines a successful `pub get` prints: resolving, downloading, "Got dependencies" and "Changed <n> dependencies" lines, including those that name a subdirectory, package lines (a name and version, with or without a leading "+" or "-" and a note in parentheses), the heading for packages no longer depended on, the counts of discontinued packages and of packages with newer versions, and the `pub outdated` hint. Any other line that is not a diagnostic, including tsc's `--pretty` form, is unattributed. Judge ownership on each diagnostic's own path relative to the project root. Link targets never decide ownership (INV-011). Apply the committed base's ownership policy (PIP-005/R9, INV-003). A diagnostic in a file under format.Config.protectedGlobs refuses the hand-off even when format.Config.testGlobs matches it. An unattributed or unverifiable failure or a check that cannot complete refuses the hand-off. The other checks under PIP-008/R13 apply.
- R2: For the done tester report after the hand-off, check-report and ticket advance judge lint and typecheck on the stage tree containing the implementer's committed code and the tester's current edits. Apply the tester's ordinary check-command requirements (PIP-006/R7) and use that tree's check outcome for pipeline.StageRecord.passed (PIP-008/R14). Apply PIP-006/R9 and PIP-026 to the test results and old-code evidence.

## Out of scope
- Hand-off eligibility and recording other than the check-command exception and its follow-up lint and typecheck (PIP-008/R13, R14).
