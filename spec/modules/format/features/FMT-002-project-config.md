---
id: FMT-002
title: Configure the project in spec/config.json
module: format
status: active
decisions: [ADR-017, ADR-078, ADR-081]
retired: [S2, S3, S4, S5, S6, S7, S8, S9, S10, S15, R2, R6]
---
## Intent
One JSON file tells the CLI the spec's format version, how to run the project's tests, which files each role may change, where tickets live and which branch work lands on. Every key but the test command has a default, so a new project needs only two lines.

## Behaviour
### S1: Defaults for every key but the test command
Given config.json is `{ "formatVersion": 2, "testCommand": "npm test" }`
When the CLI reads it
Then format.Config.tickets is the "files" store in "tickets" (R1)
And format.Config.baseBranch is "main"
And format.Config.codeGlobs, format.Config.testGlobs and format.Config.protectedGlobs are empty
And format.Config.generated is not set, and no file of the project is generated beyond spec's own
And format.Config.enforce is { edits: true, commits: true, history: true }
And format.Config.budgets is empty

### S11: Format 3 is current and format 2 remains readable
Given format.Config.formatVersion is 3, format.Config.testCommand is set and format.Config.reviewRiskGlobs is nonempty
When `spec lint` runs on an otherwise clean spec
Then it prints "lint clean" (R3)
But with format.Config.formatVersion 2 the CLI still reads the project and lint reports no format error (R3)

### S12: The project root defaults to the spec root's parent
Given the spec root is "repo/spec" and config.json has no format.Config.projectRoot
And the ticket "TASK-001" in "repo/tickets/TASK-001.md" is missing its required title
When `spec lint` runs
Then stdout has an L020 finding for the missing title at "tickets/TASK-001.md:1", relative to "repo" (R4)

### S13: A configured project root
Given the spec root is "repo/spec" and format.Config.projectRoot is "../app"
And the ticket "TASK-001" in "repo/app/tickets/TASK-001.md" is missing its required title
When `spec lint` runs
Then stdout has an L020 finding for the missing title at "tickets/TASK-001.md:1", relative to "repo/app" (R4)

### S14: maxParallel is optional and a whole number of 1 or more
Given config.json is `{ "formatVersion": 2, "testCommand": "npm test" }`
When the CLI reads it
Then format.Config.maxParallel is not set, which means no cap (R1)
And when config.json also holds `"maxParallel": 2` and a nonempty format.Config.reviewRiskGlobs, `spec lint` on an otherwise clean spec prints "lint clean"
And when it holds `"maxParallel": 0`, `spec lint` reports a finding on format.Config.maxParallel (R5)

### S16: afterMerge is optional and a shell command
Given config.json is `{ "formatVersion": 2, "testCommand": "npm test" }`
When the CLI reads it
Then format.Config.afterMerge is not set (R1)
And when config.json also holds `"afterMerge": "npm run build"` with an empty `generatedGlobs` and no `generated`, `spec lint` reports warning "L034" as described in LNT-003/S27
And when `generatedGlobs` is non-empty or `generated` is set, that configuration warning is absent
And when it holds `"afterMerge": 5`, `spec lint` reports a finding on format.Config.afterMerge (R7)

### S17: generated is optional, needs globs, and its command is optional
Given config.json is `{ "formatVersion": 2, "testCommand": "npm test" }`
When the CLI reads it
Then format.Config.generated is not set (R1)
And when config.json also holds a nonempty format.Config.reviewRiskGlobs and `"generated": { "globs": ["src/generated/**"], "command": "npm run build --silent" }`, `spec lint` on an otherwise clean spec prints "lint clean"
And when it holds `"generated": { "globs": ["src/generated/**"] }`, with no format.GeneratedConfig.command, `spec lint` on an otherwise clean spec prints "lint clean" (R8)
And when "generated" holds an empty format.GeneratedConfig.globs, a glob "../outside/**", or an empty format.GeneratedConfig.command, `spec lint` reports an error "L001" on that member and exits 1 (R8)

### S19: generatedGlobs is read as generated without a command
Given config.json holds a nonempty format.Config.reviewRiskGlobs, `"generatedGlobs": ["plugin/generated/**"]` and no `generated`
When the user runs `spec lint` on an otherwise clean spec
Then it reports one warning "L036" at "config.json" with message "generatedGlobs is replaced by generated; it is read as generated.globs without a command" and fix "move its globs into generated.globs and remove generatedGlobs", and exits 0 (R9)
And a conflict under "plugin/generated/" in `spec merge` is handled as `"generated": { "globs": ["plugin/generated/**"] }` would handle it, as WSP-009/S4 shows (R9)
And when it holds `["../outside/**"]`, `spec lint` reports an error "L001" on `generatedGlobs` (R9)

### S22: Every generated path counts as generated for enforcement
Given a ticket "TASK-112" merged by `spec merge` and followed by its commit "TASK-112: after merge", which changes only "plugin/generated/app.js"
When `spec verify-history` checks that commit
Then it accepts it when config.json names "plugin/generated/**" in format.GeneratedConfig.globs, with or without format.GeneratedConfig.command, or in `generatedGlobs` (R12, INS-015/S26)
But when config.json names it under neither key, it lists that commit, naming "plugin/generated/app.js" as a path that is not generated, and exits 1 (R12)

### S21: Enforcement switches and a history baseline are optional
Given config.json omits `enforce` and `enforceSince`
When the CLI reads format.Config
Then format.EnforceConfig.edits, format.EnforceConfig.commits and format.EnforceConfig.history are true
And format.Config.enforce.bypass is not set
And format.Config.enforceSince is not set
And setting any enforcement layer to false is accepted
And setting `enforce.bypass` to `person` is accepted
And any other bypass policy is rejected (R11)

### S20: Legacy dispatch keys are accepted but warned about
Given config.json also holds `"dispatchCommand": "claude -p {ticket}"` and `"models": { "small": "sonnet", "large": "opus", "threshold": 4 }`
When the user runs `spec lint`
Then it reports a warning "L028" for `dispatchCommand` at "config.json" with message "dispatchCommand is ignored since X139; the session drives stages with spec next"
And it reports a warning "L028" for `models` at "config.json" with message "models is ignored since X139; the session drives stages with spec next"
And the command exits 0 (R10)

### S23: Stage test selection is opt-in
Given config.json has format.Config.testCommand "run-all -t ''{filter}'' --outputFile=''{report}''" and no format.Config.stageTestCommand
When the CLI reads the config
Then format.Config.stageTestCommand is unset and stage checks use the full command alone, accepting its quoted placeholders (R13)
And with "stageTestCommand" set to "run-related --report {report} --base {base} -- {files}", the CLI accepts both commands (R13)
But when the stage command uses "--outputFile={report}", "--base={base}", "prefix{files}", "''{files}''" or the unknown "{file}", lint reports an error naming "stageTestCommand" and a stage check runs neither command (R13)
And the same error and refusal hold for a non-string, a blank value, or a stage command with no "{report}" (R13)
And an older pinned CLI that does not know "stageTestCommand" refuses the config as it does any unknown key (R13)

### S24: Flaky reruns are enabled unless disabled
Given a format 2 config without format.Config.flakyRerun, including a config written by an older CLI
When the CLI reads the config
Then the flaky rerun policy for stage and merge test checks is enabled by default, remains enabled with true and is disabled with false (R14)
But a string, number or null makes the config invalid: spec lint reports an error naming the key, and a test run is refused before a command runs or a turn is taken, as for an invalid format.Config.maxTestRuns (R14, PIP-009/R5)
And an older pinned CLI that does not know the key refuses the config as it does any unknown key (R14)

### S25: Test limits are optional and bounded
Given an otherwise clean format 2 config with nonempty format.Config.reviewRiskGlobs, written without either timeout key
When `spec lint` runs
Then it prints "lint clean" and exits 0; format.Config.testTimeout defaults to 600 seconds and format.Config.mergeTestTimeout inherits it (R15)
And with either key set to 60 or 7200 as a JSON number, lint still prints "lint clean" and exits 0 (R15)
But with either key set to 59 or 7201, lint reports error "L001" in "config.json" with the message "config.json <key>: expected a whole number of seconds from 60 to 7200" and exits 1 (R15)
And the same error and exit code hold for 60.5, "60" as a JSON string, false or null (R15)
And a pinned CLI that predates the keys reports them as unknown, just as for format.Config.stageTestCommand in S23 (R15)

### S26: Set a test limit in the shared config
Given a project where shared config writes are allowed
When `spec config set testTimeout 1200` or `spec config set mergeTestTimeout 1800` runs through cli.ConfigSet
Then the selected member of format.Config is written as a JSON number in spec/config.json, stdout is "set <key> in spec/config.json" and the exit code is 0 (R15, CLI-008/R4)
But `spec config set <key> 7201` prints "config.json <key>: expected a whole number of seconds from 60 to 7200" as the error before the usage text, exits 2 and changes no file (R15, CLI-008/R4)

### S27: Stage cache scope defaults to excluding tickets
Given config.json omits format.Config.checkCache
When the CLI reads it
Then stage checks use the "tickets-excluded" policy (R16, PIP-008/R12)
And the CLI accepts either "tickets-excluded" or "strict" as an explicit value (R16)
But any other value produces an L001 error naming "checkCache" (R16)

### S28: Load wait settings are optional and nonnegative
Given an otherwise clean format 2 config
When `spec lint` reads it
Then it accepts format.Config.testLoad omitted, set to an empty object, or set to any subset of format.TestLoadConfig.max1m, format.TestLoadConfig.max5m and format.TestLoadConfig.maxWaitSeconds with nonnegative numeric values, including zero and fractions (R17)
But for a non-object, an unknown member, or a negative, nonfinite or nonnumeric value in any member, lint reports an L001 error identifying the invalid key and exits 1 (R17)
And `spec test` through pipeline.RunTests refuses that invalid config before taking a turn, waiting for load or starting the test command, as for any invalid config (R17, PIP-009/R5)
And a pinned CLI that predates format.Config.testLoad rejects it as an unknown key; older configs without the key need no change (R17)

### S29: Scenario file selection is opt-in and accepts a report destination
Given the project's config.json matches the merge base, format.Config.stageTestCommand is valid and format.Config.scenarioTestCommand is omitted
When spec reads the config and checks a stage
Then the prior stage mode applies and both format.Config.alwaysRunTestGlobs and format.Config.fullSuiteGlobs default to empty (R18, PIP-026)
And setting only the glob lists does not enable scenario selection (R18)
And when the ticket alone adds format.Config.scenarioTestCommand or format.Config.alwaysRunTestGlobs, scenario selection stays disabled and the config edit forces only the unfiltered format.Config.testCommand (R18, PIP-041/R1, PIP-041/R5)
But when the base tip, merge base and checked config set the command to 'run-tests {testFiles} --outputFile="{report}"' and config.json is unchanged from the merge base, lint accepts it and an eligible stage uses it instead of the changed-path command (R18, PIP-041/R1)
And with the command set and format.Config.fullSuiteGlobs still empty, lint warns as in LNT-003/S34 (R18)

### S30: Bad scenario selection config is a configuration error
Given format.Config.scenarioTestCommand in the checked project's config is blank, lacks "{report}" or "{testFiles}", uses "{testFiles}" more than once, quotes it, embeds it in a word, or includes an unknown placeholder
When the CLI lints the config or checks a stage
Then lint reports L001 naming "scenarioTestCommand", and the stage check runs neither the selected nor the full command (R18, LNT-004/R1, PIP-026/R5)
And a non-array glob list or a list containing a non-string, empty string, absolute path, backslash, "." segment or ".." segment gives L001 naming that key instead (R18)
But when only the resolved base revision's config fails this validation and the checked config is valid, the stage reports the base configuration problem and runs no test command (R18, PIP-041/R5, PIP-046/R3)
And an implementer's done report still gets the final-review problem of PIP-043/S8 when the base revision's config is the invalid one (R18, PIP-043/R2)

### S31: Final review path patterns are an optional shared setting
Given an otherwise clean spec with shared "spec/config.json"
When the developer runs `spec lint` with format.Config.reviewRiskGlobs omitted, set to [], or set to ["src/gate/**", "src/cli/next.ts"]
Then lint accepts the config in each case and warns under LNT-004/S33 when the list is omitted or empty (R19)
But when the key is a string or the list contains an empty string, an absolute path, a backslash or a "." or ".." path segment, lint reports an error "L001" on that key and exits 1 (R19)
And in the PIP-043/S10 case where the ticket only edits "src/gate/check.ts" and inherits an empty risk list from the merge base, advance requires review when the resolved base config classifies that path as code and matches it with format.Config.reviewRiskGlobs (R19, PIP-046/R1, PIP-046/R2)

### S32: This project assigns model files by their purpose
Given this project's shared "spec/config.json"
When the paths under "models/" are matched against format.Config.codeGlobs, format.Config.specGlobs and format.Config.testGlobs
Then the model runners, guards, impact, behaviour-diff and mutation tools, shared explorer, runner settings, workspace shell tools and checker, and completeness TypeScript code match code globs alone
And Quint files, TypeScript invariant files, "models/known-gaps.json", "models/approvals.json" and "models/completeness/known-unspecified.json" match spec globs alone
And gate manifests, stage-order exploration and fault inputs, replay tools and fixtures, the corpus under "models/bench/" and the tracked stats replay baseline match test globs alone
And "models/completeness/protocol-controls.json" matches none of the three sets of globs and uses the implementer fallback (PIP-005/R7)
And "models/.gitignore", "models/APPROVALS.md" and the standalone reports and documentation outside benchmark and replay directories match none and use the implementer fallback (PIP-005/R7), so the base edit guard allows them silently (INS-015/R1)
And every model path matched by format.Config.codeGlobs also matches format.Config.reviewRiskGlobs (PIP-043/R2)
### S33: Set and validate the hand-off limit
Given an otherwise clean format 2 or 3 config that omits format.Config.maxHandoffs and allows shared config writes
When `spec lint` runs, or the developer runs `spec config set maxHandoffs 1` or `spec config set maxHandoffs 10` through cli.ConfigSet
Then lint accepts the omission with an effective limit of 4, and both set commands write format.Config.maxHandoffs as the requested JSON number in spec/config.json and exit 0 (R20, CLI-008/R4)
But with format.Config.maxHandoffs set to 0, 11, 1.5, "4" as a JSON string, false or null, lint reports an "L001" config error naming maxHandoffs, exits 1 and uses no default (R20)
And `spec config set maxHandoffs 11` exits 2 with a validation error and leaves the config unchanged (R20, CLI-008/R4)

### S34: Set and validate the selected run's share limit
Given an otherwise clean config that omits format.Config.maxSelectedShare
When `spec lint` reads it
Then lint accepts the omission, with an effective limit of 0.8 (R21)
And it accepts 0.5 and 1 as JSON numbers (R21)
But with 0, -0.5, 1.01, "0.8" as a JSON string, false or null, lint reports an "L001" config error naming maxSelectedShare, exits 1 and uses no default (R21)

### S35: A project can name its own test functions
Given an otherwise clean format 3 config with nonempty format.Config.reviewRiskGlobs
When `spec lint` runs with format.Config.testFunctions omitted, set to [] or set to ["testUi"]
Then it prints "lint clean" and exits 0 in each case (R22)
But when the key is the string "testUi", or the list contains "", "test ui", "support.testUi" or the number 5, lint reports an error "L001" naming testFunctions and exits 1 (R22)

## Rules
- R22: format.Config.testFunctions is an optional array of plain function names: letters, digits, "_" or "$", not starting with a digit, with no import prefix. An empty array is allowed and is the default. Set the key only after each checkout's pinned CLI recognises it (R13).
- R21: format.Config.maxSelectedShare is optional and accepts a number above 0 and at most 1, with default 0.8 when omitted. Invalid values fail schema validation. Setting it alone does not enable selection (R18). Set the key only after each pinned CLI recognises it (R13).
- R20: format.Config.maxHandoffs is optional and accepts whole numbers from 1 through 10 inclusive, with default 4 when omitted. Invalid values fail schema validation. The shared `config set` command accepts the key under CLI-008/R4. Set the key only after each pinned CLI recognises it (R13).
- R19: format.Config.reviewRiskGlobs is an optional array of project-relative POSIX globs of the form in R8. An empty array is allowed and is the default. Lint warns under LNT-004/R4 when the effective list is empty. Stage checks read this key (PIP-043/R2) and R18's keys (PIP-041/R1) from the committed config at the revision resolved under PIP-046/R1 and PIP-046/R2. Set it after each checkout's pinned CLI recognises it.
- R18: format.Config.scenarioTestCommand is optional. When present it is a non-blank shell command with one unquoted whole-word {testFiles} placeholder and a {report} placeholder. Substitute {testFiles} as separate literal arguments and {report} as in PIP-009/R2, including quoted or embedded uses of {report}. No other placeholder is allowed; shell parameter expansion is distinct (R13). format.Config.alwaysRunTestGlobs and format.Config.fullSuiteGlobs are optional arrays of project-relative POSIX globs of the R8 form; either array may be empty. Setting either list alone does not enable selection. Stage checks use these keys from the base revision under PIP-041/R1 and apply PIP-041/R5 before choosing a mode. Lint warns under LNT-003/R14 when the config it checks sets the scenario command and has no full-suite globs. Invalid values fail config validation. Older pinned CLIs refuse unknown keys as in R13.
- R17: format.Config.testLoad is an optional object. Its only allowed members are the three optional finite, nonnegative numbers in format.TestLoadConfig; invalid values are config schema errors, not defaults (PIP-009/R5). Set the key only once each checkout's pinned CLI recognises it.
- R16: checkCache is optional and accepts only "tickets-excluded" and "strict". Omission uses "tickets-excluded" as in PIP-008/R12. Set the key only after each pinned CLI recognises it.
- R15: `testTimeout` and `mergeTestTimeout` are optional whole numbers of seconds from 60 through 7200 inclusive, with the defaults in format.Config. Both are shared config keys and can be set through CLI-008/R4. An invalid value fails schema validation, not a fallback to the default. Set either key only once each checkout's pinned CLI recognises it.
- R14: flakyRerun, when present, is a boolean. Any other value makes the config fail schema validation, so test runs are refused under PIP-009/R5. Set it only after every checkout's pinned CLI recognises it.
- R13: stageTestCommand, when set, is a non-blank shell command with a {report} placeholder. It may also use {base} and {files}. Each placeholder is one whole unquoted shell word. Embedded or quoted placeholders, and any other braced identifier used as a placeholder (such as {file}, distinct from shell parameter expansion), are lint errors. An invalid key is not an opt-out. The required testCommand (R1) keeps its existing {report} and {filter} substitutions, including quoted or embedded uses (PIP-009/R2). An older pinned CLI refuses an unknown config key; set stageTestCommand only after every checkout's pinned CLI recognises it.
- R8: generated, when set, holds at least one glob in format.GeneratedConfig.globs, each a non-empty project-relative POSIX glob without an absolute path, a backslash, or a `.` or `..` path segment, and may hold a non-empty shell command in format.GeneratedConfig.command; without the command a conflict in a generated file takes one side and nothing is rebuilt (WSP-009/R1)
- R9: generatedGlobs remains accepted for old config files, its globs of the R8 form; it is read as more format.GeneratedConfig.globs without a command, so a conflict only in its paths takes one side and runs no command, even when format.Config.generated sets one. Lint reports one L036 warning while it is set, telling the user to move its globs into generated.globs
- R12: Every path that format.GeneratedConfig.globs or `generatedGlobs` matches is generated, with or without a command, wherever spec tells generated paths from others: merge and sync conflicts (WSP-006/R2, WSP-009/R1) and history enforcement, which accepts an afterMerge commit only when it changes generated paths alone (INS-015/S26, INS-016/R5). For merge and sync conflicts and for history enforcement, the built-in generated paths include `.spec/bin/` and the legacy skill's `.claude/skills/<skillName>/scripts/` directory.
- R11: enforce may contain edits, commits and history booleans (each defaulting to true) and optional bypass: person; enforceSince, when set, is a non-empty git ref
- R7: afterMerge, when set, is a string: a shell command
- R1: testCommand is the only required key; the rest default as the config contract states.
- R3: This CLI writes format 3 and continues to read format 2. Lint accepts either config version.
- R4: Paths in config.json are relative to the project root: projectRoot resolved against the spec root; else, for a spec root at .claude/skills/<name>/, the folder holding .claude; else the spec root's parent.
- R5: maxParallel, when set, is a whole number of 1 or more
- R10: dispatchCommand and models remain accepted as legacy config keys, are ignored since X139, and produce an L028 warning that the session drives stages with spec next

## Out of scope
- The findings for a config.json that is missing, invalid, of another format version, or holds a key or value its contract does not allow: LNT-004
- What each role may change under the globs: pipeline
- How a ticket store is read and written: tickets
- The --tickets option and SPEC_ROOT: cli
- Running the test command: pipeline
